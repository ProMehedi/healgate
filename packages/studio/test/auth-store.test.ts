import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertValidProfile,
  clearAuthSession,
  ensureUrlWorkspaceStorageStateConfig,
  filterStorageStateToAllowedHosts,
  getAuthSessionStatus,
  getAuthStatePath,
  getRegistrableHost,
  isPlaywrightConfigWiredForAuth,
  type PlaywrightStorageState,
  resolveActiveAuthStatePath,
  saveAuthStorageState,
} from '../src/core/auth-store.js';

const tempDirs: string[] = [];
const originalHealgateHome = process.env.HEALGATE_HOME;

function makeTempDir(prefix = 'healgate-auth-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (originalHealgateHome === undefined) {
    delete process.env.HEALGATE_HOME;
  } else {
    process.env.HEALGATE_HOME = originalHealgateHome;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const CANARY_COOKIE_VALUE = 'CANARY_SESSION_COOKIE_SECRET_9911';
const CANARY_STORAGE_TOKEN = 'CANARY_LOCALSTORAGE_JWT_SECRET_7733';

function sampleState(expiresSec: number): PlaywrightStorageState {
  return {
    cookies: [
      {
        name: 'session_id',
        value: CANARY_COOKIE_VALUE,
        domain: 'app.example.com',
        path: '/',
        expires: expiresSec,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ],
    origins: [
      {
        origin: 'https://app.example.com',
        localStorage: [{ name: 'access_token', value: CANARY_STORAGE_TOKEN }],
      },
    ],
  };
}

describe('auth-store', () => {
  it('saves storageState atomically with 0600 permissions and never leaks secrets in status', () => {
    const dir = makeTempDir();
    fs.mkdirSync(path.join(dir, '.git'));
    const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
    const futureSec = Math.floor(nowMs / 1000) + 3600;

    const status = saveAuthStorageState(dir, sampleState(futureSec), 'default', nowMs);

    expect(status.configured).toBe(true);
    expect(status.profile).toBe('default');
    expect(status.relPath).toBe('.healgate/auth/default.json');
    expect(status.savedAt).not.toBeNull();
    expect(status.cookieCount).toBe(1);
    expect(status.originCount).toBe(1);
    expect(status.origins).toEqual(['https://app.example.com']);
    expect(status.expired).toBe(false);
    expect(status.expiresAt).toBe(new Date(futureSec * 1000).toISOString());
    expect(status.playwrightConfigWired).toBe(false);

    // Zero secret leakage in public status payload
    const serializedStatus = JSON.stringify(status);
    expect(serializedStatus).not.toContain(CANARY_COOKIE_VALUE);
    expect(serializedStatus).not.toContain(CANARY_STORAGE_TOKEN);
    expect(serializedStatus).not.toContain('session_id');
    expect(serializedStatus).not.toContain('access_token');

    // File exists on disk with restrictive POSIX permissions
    const filePath = getAuthStatePath(dir);
    expect(resolveActiveAuthStatePath(dir)).toBe(filePath);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(filePath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    // Auto-updates .gitignore when .git exists (protects repos initialized before v0.4.0)
    const gitignore = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.healgate/auth/');
  });

  it('detects expired vs active persistent cookies and session cookies accurately', () => {
    const dir = makeTempDir();
    const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
    const nowSec = Math.floor(nowMs / 1000);

    // All persistent cookies expired -> expired: true
    const expiredStatus = saveAuthStorageState(dir, sampleState(nowSec - 120), 'default', nowMs);
    expect(expiredStatus.expired).toBe(true);
    expect(expiredStatus.expiresAt).toBe(new Date((nowSec - 120) * 1000).toISOString());

    // Expired tombstone + active future cookie -> expired: false, reports soonest future expiry
    const mixedStatus = saveAuthStorageState(
      dir,
      {
        cookies: [
          ...sampleState(1).cookies,
          {
            name: 'active_auth',
            value: 'ok',
            domain: 'app.example.com',
            path: '/',
            expires: nowSec + 1800,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: 'prefs',
            value: 'dark',
            domain: 'app.example.com',
            path: '/',
            expires: nowSec + 86_400,
            httpOnly: false,
            secure: true,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      },
      'default',
      nowMs,
    );
    expect(mixedStatus.expired).toBe(false);
    expect(mixedStatus.expiresAt).toBe(new Date((nowSec + 1800) * 1000).toISOString());

    // Session-only cookies (expires: -1) -> expired: false, expiresAt: null
    const sessionOnly = saveAuthStorageState(dir, sampleState(-1), 'default', nowMs);
    expect(sessionOnly.expired).toBe(false);
    expect(sessionOnly.expiresAt).toBeNull();
  });

  it('rejects path traversal and invalid profile names', () => {
    const dir = makeTempDir();
    for (const bad of ['', '../evil', 'foo/bar', 'a\\b', '.hidden', 'Admin', 'has space']) {
      expect(() => assertValidProfile(bad)).toThrow(/Invalid auth profile/);
      expect(() => getAuthStatePath(dir, bad)).toThrow(/Invalid auth profile/);
    }
    expect(assertValidProfile('admin-user_1')).toBe('admin-user_1');
  });

  it('reports the httpOnly session expiry over short-lived analytics cookies (B7)', () => {
    const dir = makeTempDir();
    const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
    const nowSec = Math.floor(nowMs / 1000);

    const status = saveAuthStorageState(
      dir,
      {
        cookies: [
          {
            name: 'session',
            value: 'auth-session-value',
            domain: 'app.example.com',
            path: '/',
            expires: nowSec + 30 * 86_400,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: '_ga_tmp',
            value: 'analytics-value',
            domain: '.app.example.com',
            path: '/',
            expires: nowSec + 1800,
            httpOnly: false,
            secure: false,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      },
      'default',
      nowMs,
    );

    expect(status.expired).toBe(false);
    expect(status.expiresAt).toBe(new Date((nowSec + 30 * 86_400) * 1000).toISOString());
  });

  it('falls back to the longest future expiry when no cookie is httpOnly', () => {
    const dir = makeTempDir();
    const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
    const nowSec = Math.floor(nowMs / 1000);

    const status = saveAuthStorageState(
      dir,
      {
        cookies: [
          {
            name: 'short_pref',
            value: 'a',
            domain: 'app.example.com',
            path: '/',
            expires: nowSec + 1800,
            httpOnly: false,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: 'long_pref',
            value: 'b',
            domain: 'app.example.com',
            path: '/',
            expires: nowSec + 10 * 86_400,
            httpOnly: false,
            secure: true,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      },
      'default',
      nowMs,
    );

    expect(status.expired).toBe(false);
    expect(status.expiresAt).toBe(new Date((nowSec + 10 * 86_400) * 1000).toISOString());
  });

  it('computes registrable hosts and filters storage state to allowed app hosts (S3)', () => {
    expect(getRegistrableHost('app.example.com')).toBe('example.com');
    expect(getRegistrableHost('.google.com')).toBe('google.com');
    expect(getRegistrableHost('localhost')).toBe('localhost');
    expect(getRegistrableHost('127.0.0.1')).toBe('127.0.0.1');

    const filtered = filterStorageStateToAllowedHosts(
      {
        cookies: [
          {
            name: 'session',
            value: 'keep-me',
            domain: 'app.example.com',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: 'SID',
            value: 'drop-me',
            domain: '.google.com',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'None',
          },
        ],
        origins: [
          {
            origin: 'https://app.example.com',
            localStorage: [{ name: 'token', value: 'keep' }],
          },
          {
            origin: 'https://accounts.google.com',
            localStorage: [{ name: 'g_state', value: 'drop' }],
          },
        ],
      },
      ['example.com'],
    );

    expect(filtered.cookies.map((c) => c.name)).toEqual(['session']);
    expect(filtered.origins.map((o) => o.origin)).toEqual(['https://app.example.com']);

    // Multi-part public suffixes must not collapse unrelated tenants or .co.uk domains together
    expect(getRegistrableHost('app.myshop.co.uk')).toBe('myshop.co.uk');
    expect(getRegistrableHost('accounts.google.co.uk')).toBe('google.co.uk');
    expect(getRegistrableHost('preview.myapp.vercel.app')).toBe('myapp.vercel.app');
    expect(getRegistrableHost('evil.vercel.app')).toBe('evil.vercel.app');
  });

  it('rejects malformed storageState payloads and handles corrupt files gracefully', () => {
    const dir = makeTempDir();
    expect(() =>
      saveAuthStorageState(dir, { cookies: 'nope' } as unknown as PlaywrightStorageState),
    ).toThrow(/Invalid Playwright storageState/);

    const filePath = getAuthStatePath(dir);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '{corrupt json', 'utf8');

    expect(resolveActiveAuthStatePath(dir)).toBeNull();
    const status = getAuthSessionStatus(dir);
    expect(status.configured).toBe(false);
    expect(status.cookieCount).toBe(0);
  });

  it('clears saved sessions cleanly', () => {
    const dir = makeTempDir();
    expect(clearAuthSession(dir)).toBe(false);

    saveAuthStorageState(dir, sampleState(-1));
    expect(resolveActiveAuthStatePath(dir)).not.toBeNull();

    expect(clearAuthSession(dir)).toBe(true);
    expect(resolveActiveAuthStatePath(dir)).toBeNull();
    expect(getAuthSessionStatus(dir).configured).toBe(false);
    expect(clearAuthSession(dir)).toBe(false);
  });

  it('detects whether playwright.config.* is wired for HEALGATE_STORAGE_STATE', () => {
    const dir = makeTempDir();
    expect(isPlaywrightConfigWiredForAuth(dir)).toBe(false);

    // Commented-out mention does not count as wired
    fs.writeFileSync(
      path.join(dir, 'playwright.config.ts'),
      [
        "import { defineConfig } from '@playwright/test';",
        'export default defineConfig({',
        '  use: {',
        '    // storageState: process.env.HEALGATE_STORAGE_STATE,',
        '  },',
        '});',
      ].join('\n'),
      'utf8',
    );
    expect(isPlaywrightConfigWiredForAuth(dir)).toBe(false);

    fs.writeFileSync(
      path.join(dir, 'playwright.config.ts'),
      [
        "import { defineConfig } from '@playwright/test';",
        'export default defineConfig({',
        '  use: {',
        '    ...(process.env.HEALGATE_STORAGE_STATE ? { storageState: process.env.HEALGATE_STORAGE_STATE } : {}),',
        '  },',
        '});',
      ].join('\n'),
      'utf8',
    );
    expect(isPlaywrightConfigWiredForAuth(dir)).toBe(true);
    expect(getAuthSessionStatus(dir).playwrightConfigWired).toBe(true);
  });

  it('upgrades pre-v0.4.0 managed URL workspace configs without touching user repos', () => {
    const fakeHome = makeTempDir('healgate-home-');
    process.env.HEALGATE_HOME = fakeHome;

    const legacyConfig = [
      "import { defineConfig, devices } from '@playwright/test';",
      '',
      '// Generated by healgate init — standard Playwright config (runs at $0 token cost).',
      'export default defineConfig({',
      '  testDir: "./tests",',
      '  use: {',
      '    baseURL: process.env.PLAYWRIGHT_BASE_URL || "https://example.com",',
      "    trace: 'retain-on-failure',",
      '  },',
      '});',
      '',
    ].join('\n');

    // Managed URL workspace inside $HEALGATE_HOME/workspaces/ -> upgraded once, idempotent
    const managedWorkspace = path.join(fakeHome, 'workspaces', 'example-com');
    fs.mkdirSync(managedWorkspace, { recursive: true });
    fs.writeFileSync(path.join(managedWorkspace, 'playwright.config.mjs'), legacyConfig, 'utf8');

    expect(isPlaywrightConfigWiredForAuth(managedWorkspace)).toBe(false);
    expect(ensureUrlWorkspaceStorageStateConfig(managedWorkspace)).toBe(true);
    expect(isPlaywrightConfigWiredForAuth(managedWorkspace)).toBe(true);
    expect(ensureUrlWorkspaceStorageStateConfig(managedWorkspace)).toBe(false);

    // User repository outside workspaces root -> NEVER mutated
    const userRepo = makeTempDir('user-repo-');
    fs.writeFileSync(path.join(userRepo, 'playwright.config.ts'), legacyConfig, 'utf8');
    expect(ensureUrlWorkspaceStorageStateConfig(userRepo)).toBe(false);
    expect(fs.readFileSync(path.join(userRepo, 'playwright.config.ts'), 'utf8')).toBe(legacyConfig);
  });
});
