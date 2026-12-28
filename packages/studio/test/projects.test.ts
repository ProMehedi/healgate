import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import {
  createUrlWorkspaceProject,
  deriveSlugFromUrl,
  getGlobalEnvLocalPath,
  getHealgateHomeDir,
  getWorkspacesRootDir,
  loadProjectRegistry,
  registerLocalRepoProject,
  removeRegisteredProject,
  saveProjectRegistry,
  setGlobalPreferences,
  validateRemoteUrl,
} from '../src/core/projects.js';

const tempDirs: string[] = [];
const originalHome = process.env.HEALGATE_HOME;

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
  tempDirs.push(dir);
  process.env.HEALGATE_HOME = dir;
  return dir;
}

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-repo-'));
  tempDirs.push(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'demo-repo',
      scripts: { dev: 'next dev' },
      dependencies: { next: '16' },
    }),
    'utf8',
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
  if (originalHome === undefined) delete process.env.HEALGATE_HOME;
  else process.env.HEALGATE_HOME = originalHome;
});

describe('global project registry & URL workspaces', () => {
  it('validates remote URLs strictly (http/https only) and strips trailing slashes', () => {
    expect(validateRemoteUrl('https://promehedi.com/')).toBe('https://promehedi.com');
    expect(validateRemoteUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => validateRemoteUrl('file:///etc/passwd')).toThrow(
      /Protocol must be http: or https:/,
    );
    expect(() => validateRemoteUrl('javascript:alert(1)')).toThrow(
      /Protocol must be http: or https:/,
    );
    expect(() => validateRemoteUrl('not a url')).toThrow(/Invalid URL/);
  });

  it('derives deterministic slugs from hostnames', () => {
    expect(deriveSlugFromUrl('https://staging.myapp.com')).toBe('staging-myapp-com');
    expect(deriveSlugFromUrl('http://localhost:3000')).toBe('localhost');
    expect(deriveSlugFromUrl('https://promehedi.com/path')).toBe('promehedi-com');
  });

  it('creates URL workspaces under HEALGATE_HOME with config, playwright config, and tests dir', async () => {
    const home = makeTempHome();
    const result = await createUrlWorkspaceProject({
      url: 'https://promehedi.com',
      skipInstall: true,
    });

    expect(result.project.kind).toBe('url');
    expect(result.project.id).toBe('promehedi-com');
    expect(result.project.baseURL).toBe('https://promehedi.com');
    expect(result.runtimeInstalled).toBe(false);

    const workspace = path.join(getWorkspacesRootDir(), 'promehedi-com');
    expect(fs.existsSync(path.join(workspace, 'tests'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, '.healgate', 'flows'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, '.healgate', 'runs'))).toBe(true);
    expect(fs.existsSync(result.playwrightConfigPath)).toBe(true);

    const config = loadConfig(workspace);
    expect(config?.framework).toBe('generic');
    expect(config?.baseURL).toBe('https://promehedi.com');
    expect(config?.devCommand).toBeNull();
    expect(config?.playwrightConfig).toBe('playwright.config.mjs');

    const pwConfig = fs.readFileSync(result.playwrightConfigPath, 'utf8');
    expect(pwConfig).toContain(
      'baseURL: process.env.PLAYWRIGHT_BASE_URL || "https://promehedi.com"',
    );

    const registry = loadProjectRegistry();
    expect(registry.projects.map((p) => p.id)).toEqual(['promehedi-com']);
    expect(registry.activeProjectId).toBe('promehedi-com');
    expect(getHealgateHomeDir()).toBe(home);
  });

  it('resolves unique slugs when two websites share a hostname and seeds global preferences', async () => {
    makeTempHome();
    setGlobalPreferences({ defaultProvider: 'deepseek', defaultModel: 'deepseek-reasoner' });

    const first = await createUrlWorkspaceProject({
      url: 'https://staging.myapp.com',
      skipInstall: true,
    });
    const second = await createUrlWorkspaceProject({
      url: 'https://staging.myapp.com/',
      skipInstall: true,
    });

    expect(first.project.id).toBe('staging-myapp-com');
    expect(second.project.id).toBe('staging-myapp-com-2');

    const secondConfig = loadConfig(second.project.projectDir);
    expect(secondConfig?.defaultProvider).toBe('deepseek');
    expect(secondConfig?.defaultModel).toBe('deepseek-reasoner');
  });

  it('deduplicates local repo registration by resolved path and never duplicates entries', () => {
    makeTempHome();
    const repo = makeTempProject();

    const first = registerLocalRepoProject(repo);
    expect(first.kind).toBe('repo');
    expect(first.name).toBe('demo-repo');
    expect(first.baseURL).toBe('http://localhost:3000');

    const second = registerLocalRepoProject(`${repo}/`, 'Renamed Repo');
    expect(second.id).toBe(first.id);
    expect(second.name).toBe('Renamed Repo');

    const registry = loadProjectRegistry();
    expect(registry.projects).toHaveLength(1);
    expect(registry.activeProjectId).toBe(first.id);
  });

  it('guards deletion: URL workspaces are removable from disk, repos and outside paths never are', async () => {
    makeTempHome();
    const repo = makeTempProject();
    const workspace = await createUrlWorkspaceProject({
      url: 'https://shop.example.com',
      skipInstall: true,
    });

    // Repo project must refuse file deletion even when deleteWorkspaceFiles is requested
    const repoProject = registerLocalRepoProject(repo);
    expect(() => removeRegisteredProject(repoProject.id, { deleteWorkspaceFiles: true })).toThrow(
      /only URL workspaces/,
    );

    // URL workspace deletes cleanly from disk
    const removed = removeRegisteredProject(workspace.project.id, { deleteWorkspaceFiles: true });
    expect(removed.deletedFiles).toBe(true);
    expect(fs.existsSync(workspace.project.projectDir)).toBe(false);

    const registry = loadProjectRegistry();
    expect(registry.projects.map((p) => p.id)).toEqual([repoProject.id]);
    expect(registry.activeProjectId).toBe(repoProject.id);
  });

  it('refuses to remove the last remaining project', () => {
    makeTempHome();
    const repo = makeTempProject();
    const repoProject = registerLocalRepoProject(repo);
    expect(() => removeRegisteredProject(repoProject.id)).toThrow(/only remaining project/);
  });

  it('stores the registry with 0600 permissions and atomic rename', () => {
    makeTempHome();
    const repo = makeTempProject();
    registerLocalRepoProject(repo);
    const registryPath = path.join(getHealgateHomeDir(), 'projects.json');
    expect(fs.existsSync(registryPath)).toBe(true);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(registryPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }
    expect(fs.existsSync(getGlobalEnvLocalPath())).toBe(false);
    expect(loadProjectRegistry().projects).toHaveLength(1);
    saveProjectRegistry(loadProjectRegistry());
    expect(loadProjectRegistry().projects).toHaveLength(1);
  });

  it('deduplicates repo IDs when two local repositories share the same basename', () => {
    makeTempHome();
    const parentA = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-a-'));
    const parentB = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-b-'));
    tempDirs.push(parentA, parentB);
    const repoA = path.join(parentA, 'web');
    const repoB = path.join(parentB, 'web');
    fs.mkdirSync(repoA, { recursive: true });
    fs.mkdirSync(repoB, { recursive: true });

    const first = registerLocalRepoProject(repoA);
    const second = registerLocalRepoProject(repoB);
    expect(first.id).toBe('web');
    expect(second.id).toBe('web-2');
    expect(loadProjectRegistry().projects.map((p) => p.id)).toEqual(['web', 'web-2']);
  });

  it('reuses existing URL workspace when reuseExisting is true', async () => {
    makeTempHome();
    const first = await createUrlWorkspaceProject({
      url: 'https://promehedi.com/',
      skipInstall: true,
      reuseExisting: true,
    });
    const second = await createUrlWorkspaceProject({
      url: 'https://promehedi.com',
      skipInstall: true,
      reuseExisting: true,
    });
    expect(second.project.id).toBe(first.project.id);
    expect(second.project.projectDir).toBe(first.project.projectDir);
    expect(loadProjectRegistry().projects).toHaveLength(1);
  });
});
