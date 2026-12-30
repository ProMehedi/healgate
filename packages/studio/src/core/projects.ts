import { execFile as execFileCb } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  type AiProviderId,
  DEFAULT_MODELS,
  HEALGATE_DIR,
  HEALGATE_FLOWS_DIR,
  HEALGATE_RUNS_DIR,
  type HealGateStudioConfig,
  loadConfig,
  saveConfig,
} from './config.js';
import { detectProject } from './detect.js';
import { renderPlaywrightConfig } from './init.js';

const execFileAsync = promisify(execFileCb);

export const REGISTRY_FILE = 'projects.json';

export type ProjectKind = 'repo' | 'url';

export interface RegisteredProject {
  id: string;
  name: string;
  kind: ProjectKind;
  projectDir: string;
  baseURL: string;
  createdAt: string;
  lastOpenedAt: string;
}

export interface GlobalPreferences {
  defaultProvider?: AiProviderId;
  defaultModel?: string;
}

export interface ProjectRegistry {
  schemaVersion: 1;
  activeProjectId: string | null;
  preferences: GlobalPreferences;
  projects: RegisteredProject[];
}

export interface ExecCommandInput {
  file: string;
  args: string[];
  cwd: string;
}

export type CommandExecutor = (input: ExecCommandInput) => Promise<{
  stdout: string;
  stderr: string;
}>;

const defaultExec: CommandExecutor = async ({ file, args, cwd }) => {
  const result = await execFileAsync(file, args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
};

export function getHealgateHomeDir(): string {
  const override = process.env.HEALGATE_HOME;
  if (override && override.trim().length > 0) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), '.healgate');
}

export function getProjectRegistryPath(): string {
  return path.join(getHealgateHomeDir(), REGISTRY_FILE);
}

export function getWorkspacesRootDir(): string {
  return path.join(getHealgateHomeDir(), 'workspaces');
}

export function getGlobalEnvLocalPath(): string {
  return path.join(getHealgateHomeDir(), '.env.local');
}

export function emptyRegistry(): ProjectRegistry {
  return { schemaVersion: 1, activeProjectId: null, preferences: {}, projects: [] };
}

export function loadProjectRegistry(): ProjectRegistry {
  const registryPath = getProjectRegistryPath();
  if (!fs.existsSync(registryPath)) return emptyRegistry();
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return emptyRegistry();
    const obj = parsed as Record<string, unknown>;
    if (obj.schemaVersion !== 1 || !Array.isArray(obj.projects)) return emptyRegistry();
    const projects: RegisteredProject[] = [];
    for (const entry of obj.projects) {
      if (!entry || typeof entry !== 'object') continue;
      const p = entry as Record<string, unknown>;
      if (
        typeof p.id !== 'string' ||
        typeof p.name !== 'string' ||
        (p.kind !== 'repo' && p.kind !== 'url') ||
        typeof p.projectDir !== 'string' ||
        typeof p.baseURL !== 'string'
      ) {
        continue;
      }
      projects.push({
        id: p.id,
        name: p.name,
        kind: p.kind,
        projectDir: p.projectDir,
        baseURL: p.baseURL,
        createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
        lastOpenedAt:
          typeof p.lastOpenedAt === 'string' ? p.lastOpenedAt : new Date().toISOString(),
      });
    }
    const preferences: GlobalPreferences =
      obj.preferences && typeof obj.preferences === 'object'
        ? {
            defaultProvider:
              typeof (obj.preferences as Record<string, unknown>).defaultProvider === 'string'
                ? ((obj.preferences as Record<string, unknown>).defaultProvider as AiProviderId)
                : undefined,
            defaultModel:
              typeof (obj.preferences as Record<string, unknown>).defaultModel === 'string'
                ? ((obj.preferences as Record<string, unknown>).defaultModel as string)
                : undefined,
          }
        : {};
    return {
      schemaVersion: 1,
      activeProjectId: typeof obj.activeProjectId === 'string' ? obj.activeProjectId : null,
      preferences,
      projects,
    };
  } catch {
    return emptyRegistry();
  }
}

export function saveProjectRegistry(registry: ProjectRegistry): string {
  const homeDir = getHealgateHomeDir();
  fs.mkdirSync(homeDir, { recursive: true });
  const registryPath = getProjectRegistryPath();
  const tmpPath = `${registryPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(registry, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, registryPath);
  try {
    fs.chmodSync(registryPath, 0o600);
  } catch {
    // chmod is best-effort hardening on POSIX filesystems
  }
  return registryPath;
}

export function validateRemoteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL "${rawUrl}". Expected an http:// or https:// website URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid URL "${rawUrl}". Protocol must be http: or https:.`);
  }
  if (!parsed.hostname) {
    throw new Error(`Invalid URL "${rawUrl}". Missing hostname.`);
  }
  return trimmed.replace(/\/+$/, '');
}

function isPathInside(child: string, parent: string): boolean {
  const resolvedChild = path.resolve(child);
  const resolvedParent = path.resolve(parent);
  if (resolvedChild === resolvedParent) return false;
  return resolvedChild.startsWith(`${resolvedParent}${path.sep}`);
}

export function findRegisteredProjectByDir(projectDir: string): RegisteredProject | null {
  const resolved = path.resolve(projectDir);
  const registry = loadProjectRegistry();
  return registry.projects.find((p) => path.resolve(p.projectDir) === resolved) ?? null;
}

export function findProjectById(id: string): RegisteredProject | null {
  const registry = loadProjectRegistry();
  return registry.projects.find((p) => p.id === id) ?? null;
}

function nowIso(): string {
  return new Date().toISOString();
}

export interface RegisterProjectOptions {
  makeActive?: boolean;
}

function resolveUniqueRepoId(baseId: string, registry: ProjectRegistry): string {
  if (!registry.projects.some((p) => p.id === baseId)) return baseId;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${baseId}-${i}`;
    if (!registry.projects.some((p) => p.id === candidate)) return candidate;
  }
  return `${baseId}-${Date.now()}`;
}

export function registerLocalRepoProject(
  projectDir: string,
  name?: string,
  options: RegisterProjectOptions = {},
): RegisteredProject {
  const makeActive = options.makeActive !== false;
  const resolved = path.resolve(projectDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Project directory does not exist: ${resolved}`);
  }

  const registry = loadProjectRegistry();
  const existing = registry.projects.find((p) => path.resolve(p.projectDir) === resolved);
  if (existing) {
    existing.lastOpenedAt = nowIso();
    if (name?.trim()) existing.name = name.trim();
    if (makeActive) registry.activeProjectId = existing.id;
    saveProjectRegistry(registry);
    return existing;
  }

  const detected = detectProject(resolved);
  const config = loadConfig(resolved);
  const rawId =
    path
      .basename(resolved)
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project';
  const id = resolveUniqueRepoId(rawId, registry);
  const project: RegisteredProject = {
    id,
    name: name?.trim() || detected.name,
    kind: 'repo',
    projectDir: resolved,
    baseURL: config?.baseURL ?? detected.baseURL,
    createdAt: nowIso(),
    lastOpenedAt: nowIso(),
  };
  registry.projects.push(project);
  if (makeActive) registry.activeProjectId = project.id;
  saveProjectRegistry(registry);
  return project;
}

export function deriveSlugFromUrl(url: string): string {
  const parsed = new URL(url);
  const slug = parsed.hostname
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'site';
}

function resolveUniqueWorkspaceSlug(slug: string): string {
  const workspacesRoot = getWorkspacesRootDir();
  const registry = loadProjectRegistry();
  let candidate = slug;
  for (let i = 2; i <= 99; i += 1) {
    const dirTaken = fs.existsSync(path.join(workspacesRoot, candidate));
    const idTaken = registry.projects.some((p) => p.id === candidate);
    if (!dirTaken && !idTaken) return candidate;
    candidate = `${slug}-${i}`;
  }
  throw new Error(`Could not derive a unique workspace slug for "${slug}".`);
}

export interface CreateUrlWorkspaceOptions {
  url: string;
  name?: string;
  skipInstall?: boolean;
  makeActive?: boolean;
  reuseExisting?: boolean;
  exec?: CommandExecutor;
}

export interface UrlWorkspaceResult {
  project: RegisteredProject;
  configPath: string;
  playwrightConfigPath: string;
  runtimeInstalled: boolean;
  warnings: string[];
}

function resolveNpmCommand(): { file: string; args: string[] } {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { file: process.execPath, args: [candidate] };
    }
  }
  return { file: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: [] };
}

async function ensureSharedWorkspacesRuntime(
  exec: CommandExecutor,
  onLog?: (message: string) => void,
): Promise<boolean> {
  const workspacesRoot = getWorkspacesRootDir();
  const pkgJsonPath = path.join(workspacesRoot, 'package.json');
  const playwrightPkg = path.join(
    workspacesRoot,
    'node_modules',
    '@playwright',
    'test',
    'package.json',
  );
  const reporterPkg = path.join(
    workspacesRoot,
    'node_modules',
    '@healgate',
    'reporter',
    'package.json',
  );
  const playwrightCli = path.join(workspacesRoot, 'node_modules', '@playwright', 'test', 'cli.js');

  const missing: string[] = [];
  if (!fs.existsSync(playwrightPkg)) missing.push('@playwright/test');
  if (!fs.existsSync(reporterPkg)) missing.push('@healgate/reporter@^0.3.1');

  if (missing.length > 0) {
    if (!fs.existsSync(pkgJsonPath)) {
      fs.mkdirSync(workspacesRoot, { recursive: true });
      fs.writeFileSync(
        pkgJsonPath,
        `${JSON.stringify(
          { name: 'healgate-workspaces', private: true, dependencies: {} },
          null,
          2,
        )}\n`,
        'utf8',
      );
    }
    onLog?.(`Installing shared Playwright runtime (${missing.join(', ')})...`);
    const npm = resolveNpmCommand();
    await exec({
      file: npm.file,
      args: [...npm.args, 'install', '--no-audit', '--no-fund', ...missing],
      cwd: workspacesRoot,
    });
  }

  if (fs.existsSync(playwrightCli)) {
    const chromiumMarker = path.join(workspacesRoot, '.chromium-installed');
    if (!fs.existsSync(chromiumMarker)) {
      onLog?.('Installing Playwright Chromium browser...');
      await exec({
        file: process.execPath,
        args: [playwrightCli, 'install', 'chromium'],
        cwd: workspacesRoot,
      });
      try {
        fs.writeFileSync(chromiumMarker, new Date().toISOString(), 'utf8');
      } catch {
        // marker is best-effort
      }
    }
    return true;
  }
  return false;
}

export async function createUrlWorkspaceProject(
  options: CreateUrlWorkspaceOptions,
): Promise<UrlWorkspaceResult> {
  const url = validateRemoteUrl(options.url);
  const registry = loadProjectRegistry();

  // Optionally reuse an existing managed URL workspace for the exact same normalized URL
  // (used by `healgate studio --url ...` so re-running the CLI doesn't duplicate workspaces).
  if (options.reuseExisting) {
    const existing = registry.projects.find(
      (p) => p.kind === 'url' && p.baseURL === url && fs.existsSync(p.projectDir),
    );
    if (existing) {
      existing.lastOpenedAt = nowIso();
      if (options.name?.trim()) existing.name = options.name.trim();
      if (options.makeActive !== false) registry.activeProjectId = existing.id;
      saveProjectRegistry(registry);
      return {
        project: existing,
        configPath: path.join(existing.projectDir, HEALGATE_DIR, 'config.json'),
        playwrightConfigPath: path.join(existing.projectDir, 'playwright.config.mjs'),
        runtimeInstalled: true,
        warnings: [],
      };
    }
  }

  const slug = resolveUniqueWorkspaceSlug(deriveSlugFromUrl(url));
  const workspacesRoot = getWorkspacesRootDir();
  const workspaceDir = path.join(workspacesRoot, slug);

  const preferences = registry.preferences;
  const defaultProvider: AiProviderId =
    preferences.defaultProvider && DEFAULT_MODELS[preferences.defaultProvider]
      ? preferences.defaultProvider
      : 'openai';
  const defaultModel = preferences.defaultModel?.trim() || DEFAULT_MODELS[defaultProvider];

  const config: HealGateStudioConfig = {
    schemaVersion: 1,
    framework: 'generic',
    packageManager: 'npm',
    baseURL: url,
    devCommand: null,
    testDir: 'tests',
    playwrightConfig: 'playwright.config.mjs',
    defaultProvider,
    defaultModel,
  };

  fs.mkdirSync(path.join(workspaceDir, HEALGATE_DIR, HEALGATE_FLOWS_DIR), { recursive: true });
  fs.mkdirSync(path.join(workspaceDir, HEALGATE_DIR, HEALGATE_RUNS_DIR), { recursive: true });
  fs.mkdirSync(path.join(workspaceDir, 'tests'), { recursive: true });
  const configPath = saveConfig(workspaceDir, config);

  const playwrightConfigPath = path.join(workspaceDir, 'playwright.config.mjs');
  fs.writeFileSync(
    playwrightConfigPath,
    renderPlaywrightConfig({
      testDir: 'tests',
      baseURL: url,
      devCommand: null,
      moduleFormat: 'esm',
    }),
    'utf8',
  );

  const warnings: string[] = [];
  let runtimeInstalled = false;
  if (!options.skipInstall) {
    const exec = options.exec ?? defaultExec;
    try {
      runtimeInstalled = await ensureSharedWorkspacesRuntime(exec);
    } catch (err: unknown) {
      warnings.push(
        `Shared Playwright runtime install failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    warnings.push('Skipped shared runtime install (--skip-install).');
  }

  const project: RegisteredProject = {
    id: slug,
    name: options.name?.trim() || deriveSlugFromUrl(url),
    kind: 'url',
    projectDir: workspaceDir,
    baseURL: url,
    createdAt: nowIso(),
    lastOpenedAt: nowIso(),
  };

  const freshRegistry = loadProjectRegistry();
  const existingById = freshRegistry.projects.find((p) => p.id === project.id);
  if (existingById) {
    Object.assign(existingById, project);
  } else {
    freshRegistry.projects.push(project);
  }
  if (options.makeActive !== false) freshRegistry.activeProjectId = project.id;
  saveProjectRegistry(freshRegistry);

  return { project, configPath, playwrightConfigPath, runtimeInstalled, warnings };
}

export function setActiveProject(id: string): RegisteredProject {
  const registry = loadProjectRegistry();
  const project = registry.projects.find((p) => p.id === id);
  if (!project) {
    throw new Error(`Unknown project id "${id}".`);
  }
  if (project.kind === 'repo' && !fs.existsSync(project.projectDir)) {
    throw new Error(`Project directory no longer exists: ${project.projectDir}`);
  }
  project.lastOpenedAt = nowIso();
  registry.activeProjectId = id;
  saveProjectRegistry(registry);
  return project;
}

export interface UpdateProjectPatch {
  name?: string;
  baseURL?: string;
}

export function updateRegisteredProject(id: string, patch: UpdateProjectPatch): RegisteredProject {
  const registry = loadProjectRegistry();
  const project = registry.projects.find((p) => p.id === id);
  if (!project) {
    throw new Error(`Unknown project id "${id}".`);
  }
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error('Project name must not be empty.');
    project.name = name;
  }
  if (patch.baseURL !== undefined) {
    project.baseURL = validateRemoteUrl(patch.baseURL);
  }
  saveProjectRegistry(registry);
  return project;
}

export interface RemoveProjectOptions {
  deleteWorkspaceFiles?: boolean;
}

export interface RemoveProjectResult {
  removedId: string;
  nextActiveProjectId: string | null;
  deletedFiles: boolean;
}

export function removeRegisteredProject(
  id: string,
  options: RemoveProjectOptions = {},
): RemoveProjectResult {
  const registry = loadProjectRegistry();
  const index = registry.projects.findIndex((p) => p.id === id);
  if (index === -1) {
    throw new Error(`Unknown project id "${id}".`);
  }
  if (registry.projects.length === 1) {
    throw new Error('Cannot remove the only remaining project.');
  }

  const project = registry.projects[index];
  if (!project) {
    throw new Error(`Unknown project id "${id}".`);
  }
  let deletedFiles = false;

  const workspacesRoot = path.resolve(getWorkspacesRootDir());
  const isManagedWorkspace =
    project.kind === 'url' && isPathInside(project.projectDir, workspacesRoot);
  if (options.deleteWorkspaceFiles === true) {
    if (!isManagedWorkspace) {
      throw new Error(
        'Refusing to delete files: only URL workspaces inside ~/.healgate/workspaces can be deleted from disk.',
      );
    }
    fs.rmSync(project.projectDir, { recursive: true, force: true });
    deletedFiles = true;
  }

  registry.projects.splice(index, 1);
  let nextActiveProjectId = registry.activeProjectId;
  if (registry.activeProjectId === id) {
    const next = [...registry.projects].sort((a, b) =>
      b.lastOpenedAt.localeCompare(a.lastOpenedAt),
    )[0];
    nextActiveProjectId = next?.id ?? null;
    registry.activeProjectId = nextActiveProjectId;
    if (next) next.lastOpenedAt = nowIso();
  }
  saveProjectRegistry(registry);
  return { removedId: id, nextActiveProjectId, deletedFiles };
}

export function setGlobalPreferences(preferences: GlobalPreferences): void {
  const registry = loadProjectRegistry();
  if (preferences.defaultProvider !== undefined) {
    registry.preferences.defaultProvider = preferences.defaultProvider;
  }
  if (preferences.defaultModel !== undefined) {
    registry.preferences.defaultModel = preferences.defaultModel;
  }
  saveProjectRegistry(registry);
}

export function syncRegistryProjectFromConfig(projectDir: string): void {
  try {
    const resolved = path.resolve(projectDir);
    const config = loadConfig(resolved);
    if (!config) return;
    const registry = loadProjectRegistry();
    const project = registry.projects.find((p) => path.resolve(p.projectDir) === resolved);
    if (!project) return;
    project.baseURL = config.baseURL;
    saveProjectRegistry(registry);
  } catch {
    // Registry sync is fail-safe — never break settings updates because of it.
  }
}

export { HEALGATE_DIR };
