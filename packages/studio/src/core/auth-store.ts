import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_AUTH_PROFILE, HEALGATE_AUTH_DIR, HEALGATE_DIR, loadConfig } from './config.js';
import { ensureGitignoreEntries } from './init.js';
import { getWorkspacesRootDir } from './projects.js';

export interface StorageStateCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

export interface StorageStateLocalStorageItem {
  name: string;
  value: string;
}

export interface StorageStateOrigin {
  origin: string;
  localStorage: StorageStateLocalStorageItem[];
}

export interface PlaywrightStorageState {
  cookies: StorageStateCookie[];
  origins: StorageStateOrigin[];
}

export interface AuthSessionStatus {
  configured: boolean;
  profile: string;
  relPath: string;
  savedAt: string | null;
  cookieCount: number;
  originCount: number;
  origins: string[];
  expired: boolean;
  expiresAt: string | null;
  playwrightConfigWired: boolean;
}

const PROFILE_REGEX = /^[a-z0-9][a-z0-9_-]{0,47}$/;

const STANDARD_PLAYWRIGHT_CONFIGS = [
  'playwright.config.ts',
  'playwright.config.mjs',
  'playwright.config.js',
  'playwright.config.cjs',
  'playwright.config.mts',
  'playwright.config.cts',
];

function isPathInside(child: string, parent: string): boolean {
  const resolvedChild = path.resolve(child);
  const resolvedParent = path.resolve(parent);
  if (resolvedChild === resolvedParent) return false;
  return resolvedChild.startsWith(`${resolvedParent}${path.sep}`);
}

export function assertValidProfile(profile: string): string {
  if (typeof profile !== 'string' || !PROFILE_REGEX.test(profile)) {
    throw new Error(
      `Invalid auth profile "${String(profile)}". Use 1-48 lowercase letters, digits, hyphens, or underscores.`,
    );
  }
  return profile;
}

export function getAuthDir(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR, HEALGATE_AUTH_DIR);
}

export function getAuthStateRelPath(profile: string = DEFAULT_AUTH_PROFILE): string {
  const valid = assertValidProfile(profile);
  return `${HEALGATE_DIR}/${HEALGATE_AUTH_DIR}/${valid}.json`;
}

export function getAuthStatePath(
  projectDir: string,
  profile: string = DEFAULT_AUTH_PROFILE,
): string {
  const valid = assertValidProfile(profile);
  const authDir = path.resolve(getAuthDir(projectDir));
  const candidate = path.resolve(authDir, `${valid}.json`);
  if (!isPathInside(candidate, authDir)) {
    throw new Error(`Resolved auth state path escapes auth directory for profile "${valid}".`);
  }
  return candidate;
}

function isValidStorageState(value: unknown): value is PlaywrightStorageState {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.cookies) || !Array.isArray(obj.origins)) return false;
  for (const cookie of obj.cookies) {
    if (!cookie || typeof cookie !== 'object') return false;
    const c = cookie as Record<string, unknown>;
    if (
      typeof c.name !== 'string' ||
      typeof c.value !== 'string' ||
      typeof c.domain !== 'string' ||
      typeof c.path !== 'string'
    ) {
      return false;
    }
  }
  for (const origin of obj.origins) {
    if (!origin || typeof origin !== 'object') return false;
    const o = origin as Record<string, unknown>;
    if (typeof o.origin !== 'string' || !Array.isArray(o.localStorage)) {
      return false;
    }
  }
  return true;
}

function readValidStorageState(filePath: string): PlaywrightStorageState | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return isValidStorageState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function resolvePlaywrightConfigFile(projectDir: string): string | null {
  try {
    const config = loadConfig(projectDir);
    if (config?.playwrightConfig) {
      const configuredPath = path.join(projectDir, config.playwrightConfig);
      if (fs.existsSync(configuredPath) && fs.statSync(configuredPath).isFile()) {
        return configuredPath;
      }
    }
  } catch {
    // Fall back to standard playwright.config.* discovery when config.json is absent/malformed.
  }

  for (const name of STANDARD_PLAYWRIGHT_CONFIGS) {
    const candidate = path.join(projectDir, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function isPlaywrightConfigWiredForAuth(projectDir: string): boolean {
  const configPath = resolvePlaywrightConfigFile(projectDir);
  if (!configPath) return false;
  try {
    const content = fs.readFileSync(configPath, 'utf8');
    return content
      .split(/\r?\n/)
      .some((line) => !/^\s*\/\//.test(line) && line.includes('HEALGATE_STORAGE_STATE'));
  } catch {
    return false;
  }
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.nz',
  'co.in',
  'com.br',
  'com.sg',
  'com.hk',
  'co.kr',
  'com.mx',
  'com.tr',
  'com.tw',
  'co.za',
  'com.bd',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'onrender.com',
  'fly.dev',
  'herokuapp.com',
  'web.app',
  'firebaseapp.com',
  'github.io',
  'azurewebsites.net',
  'amplifyapp.com',
  'railway.app',
  'replit.app',
  'supabase.co',
]);

export function getRegistrableHost(host: string): string {
  const clean = host.toLowerCase().replace(/^\.+/, '').replace(/\.$/, '');
  if (clean.includes(':')) return clean;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return clean;
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function filterStorageStateToAllowedHosts(
  state: PlaywrightStorageState,
  allowedRoots: readonly string[],
): PlaywrightStorageState {
  if (allowedRoots.length === 0) return state;
  return {
    cookies: state.cookies.filter((cookie) =>
      allowedRoots.includes(getRegistrableHost(cookie.domain)),
    ),
    origins: state.origins.filter((entry) => {
      try {
        return allowedRoots.includes(getRegistrableHost(new URL(entry.origin).hostname));
      } catch {
        return false;
      }
    }),
  };
}

function computeExpiry(
  cookies: readonly StorageStateCookie[],
  nowMs: number,
): { expired: boolean; expiresAt: string | null } {
  const nowSec = nowMs / 1000;
  const persistentCookies: StorageStateCookie[] = [];
  let hasSessionCookie = false;

  for (const cookie of cookies) {
    if (
      typeof cookie.expires === 'number' &&
      Number.isFinite(cookie.expires) &&
      cookie.expires > 0
    ) {
      persistentCookies.push(cookie);
    } else {
      hasSessionCookie = true;
    }
  }

  if (persistentCookies.length === 0) {
    return { expired: false, expiresAt: null };
  }

  const futureCookies = persistentCookies.filter((cookie) => cookie.expires > nowSec);
  if (futureCookies.length > 0) {
    const authLike = futureCookies.filter((cookie) => cookie.httpOnly);
    const pool = authLike.length > 0 ? authLike : futureCookies;
    const chosenSec = Math.max(...pool.map((cookie) => cookie.expires));
    return {
      expired: false,
      expiresAt: new Date(chosenSec * 1000).toISOString(),
    };
  }

  const latestPastSec = Math.max(...persistentCookies.map((cookie) => cookie.expires));
  return {
    expired: !hasSessionCookie,
    expiresAt: new Date(latestPastSec * 1000).toISOString(),
  };
}

export function getAuthSessionStatus(
  projectDir: string,
  profile: string = DEFAULT_AUTH_PROFILE,
  nowMs: number = Date.now(),
): AuthSessionStatus {
  const validProfile = assertValidProfile(profile);
  const relPath = getAuthStateRelPath(validProfile);
  const filePath = getAuthStatePath(projectDir, validProfile);
  const playwrightConfigWired = isPlaywrightConfigWiredForAuth(projectDir);

  const state = readValidStorageState(filePath);
  if (!state) {
    return {
      configured: false,
      profile: validProfile,
      relPath,
      savedAt: null,
      cookieCount: 0,
      originCount: 0,
      origins: [],
      expired: false,
      expiresAt: null,
      playwrightConfigWired,
    };
  }

  let savedAt: string | null = null;
  try {
    savedAt = fs.statSync(filePath).mtime.toISOString();
  } catch {
    savedAt = null;
  }

  const uniqueOrigins = Array.from(
    new Set(state.origins.map((entry) => entry.origin).filter((origin) => origin.length > 0)),
  ).sort();
  const { expired, expiresAt } = computeExpiry(state.cookies, nowMs);

  return {
    configured: true,
    profile: validProfile,
    relPath,
    savedAt,
    cookieCount: state.cookies.length,
    originCount: uniqueOrigins.length,
    origins: uniqueOrigins,
    expired,
    expiresAt,
    playwrightConfigWired,
  };
}

export function resolveActiveAuthStatePath(
  projectDir: string,
  profile: string = DEFAULT_AUTH_PROFILE,
): string | null {
  const filePath = getAuthStatePath(projectDir, profile);
  return readValidStorageState(filePath) ? filePath : null;
}

function shouldEnsureAuthGitignore(projectDir: string): boolean {
  if (isPathInside(projectDir, getWorkspacesRootDir())) {
    return false;
  }
  return (
    fs.existsSync(path.join(projectDir, '.git')) ||
    fs.existsSync(path.join(projectDir, '.gitignore'))
  );
}

export function saveAuthStorageState(
  projectDir: string,
  storageState: PlaywrightStorageState,
  profile: string = DEFAULT_AUTH_PROFILE,
  nowMs: number = Date.now(),
): AuthSessionStatus {
  const validProfile = assertValidProfile(profile);
  if (!isValidStorageState(storageState)) {
    throw new Error(
      'Invalid Playwright storageState payload: expected { cookies: [...], origins: [...] }.',
    );
  }

  const authDir = getAuthDir(projectDir);
  fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(authDir, 0o700);
  } catch {
    // chmod is best-effort hardening on POSIX filesystems
  }

  if (shouldEnsureAuthGitignore(projectDir)) {
    ensureGitignoreEntries(projectDir, [`${HEALGATE_DIR}/${HEALGATE_AUTH_DIR}/`]);
  }

  const filePath = getAuthStatePath(projectDir, validProfile);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(storageState, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // chmod is best-effort hardening on POSIX filesystems
  }

  return getAuthSessionStatus(projectDir, validProfile, nowMs);
}

export function clearAuthSession(
  projectDir: string,
  profile: string = DEFAULT_AUTH_PROFILE,
): boolean {
  const filePath = getAuthStatePath(projectDir, profile);
  if (!fs.existsSync(filePath)) return false;
  fs.rmSync(filePath, { force: true });
  return true;
}

/**
 * Safely upgrades a managed URL workspace config under ~/.healgate/workspaces/
 * created before v0.4.0 so it honors process.env.HEALGATE_STORAGE_STATE.
 * Never mutates user-owned repositories outside the managed workspaces root.
 */
export function ensureUrlWorkspaceStorageStateConfig(projectDir: string): boolean {
  if (!isPathInside(projectDir, getWorkspacesRootDir())) {
    return false;
  }

  const configPath = resolvePlaywrightConfigFile(projectDir);
  if (!configPath) return false;

  let content: string;
  try {
    content = fs.readFileSync(configPath, 'utf8');
  } catch {
    return false;
  }

  if (content.includes('HEALGATE_STORAGE_STATE')) {
    return false;
  }
  if (!content.includes('// Generated by healgate init')) {
    return false;
  }

  const baseUrlLinePattern = /(^[ \t]*baseURL:[^\n]*\n)/m;
  if (!baseUrlLinePattern.test(content)) {
    return false;
  }

  const injected = [
    '    ...(process.env.HEALGATE_STORAGE_STATE',
    '      ? { storageState: process.env.HEALGATE_STORAGE_STATE }',
    '      : {}),',
    '',
  ].join('\n');

  const updated = content.replace(baseUrlLinePattern, `$1${injected}`);
  if (updated === content) return false;

  fs.writeFileSync(configPath, updated, 'utf8');
  return true;
}
