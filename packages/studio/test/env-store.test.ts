import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, loadConfig, saveConfig } from '../src/core/config.js';
import {
  getEnvLocalPath,
  getGlobalEnvLocalPath,
  getPublicSettings,
  maskSecret,
  readEnvLocal,
  readGlobalEnvLocal,
  resolveProviderApiKey,
  updateSettings,
  writeEnvLocal,
  writeGlobalEnvLocal,
} from '../src/core/env-store.js';
import { loadProjectRegistry, registerLocalRepoProject } from '../src/core/projects.js';

const tempDirs: string[] = [];
const originalHome = process.env.HEALGATE_HOME;

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  if (process.env.HEALGATE_HOME === undefined || !tempDirs.includes(process.env.HEALGATE_HOME)) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
    tempDirs.push(home);
    process.env.HEALGATE_HOME = home;
  }
  saveConfig(dir, {
    schemaVersion: 1,
    framework: 'next',
    packageManager: 'pnpm',
    baseURL: 'http://localhost:3000',
    devCommand: 'pnpm run dev',
    testDir: 'tests',
    playwrightConfig: 'playwright.config.ts',
    defaultProvider: 'openai',
    defaultModel: DEFAULT_MODELS.openai,
  });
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

describe('local BYOK env-store', () => {
  it('stores keys in .healgate/.env.local with 0600 perms and never returns raw keys in public settings', () => {
    const dir = makeTempProject();
    const rawKey = 'sk-proj-supersecret-9876543210abcd';

    const updated = updateSettings(
      dir,
      {
        defaultProvider: 'anthropic',
        apiKeys: {
          openai: rawKey,
          anthropic: 'sk-ant-test-key-xyz9876',
        },
        scope: 'project',
      },
      {},
    );

    const envPath = getEnvLocalPath(dir);
    expect(fs.existsSync(envPath)).toBe(true);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(envPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    // Serialized public payload must NEVER contain raw secret
    const serialized = JSON.stringify(updated);
    expect(serialized).not.toContain(rawKey);
    expect(serialized).not.toContain('sk-ant-test-key-xyz9876');

    expect(updated.defaultProvider).toBe('anthropic');
    expect(updated.defaultModel).toBe(DEFAULT_MODELS.anthropic);

    const openaiStatus = updated.providers.find((p) => p.provider === 'openai');
    expect(openaiStatus?.configured).toBe(true);
    expect(openaiStatus?.source).toBe('env-local');
    expect(openaiStatus?.masked).toBe('sk-...abcd');

    // Server-side resolution reads exact key
    expect(resolveProviderApiKey(dir, 'openai', {})).toEqual({
      key: rawKey,
      source: 'env-local',
    });

    // Clearing key removes it from .env.local
    const afterClear = updateSettings(dir, { apiKeys: { openai: null }, scope: 'project' }, {});
    expect(afterClear.providers.find((p) => p.provider === 'openai')?.configured).toBe(false);
  });

  it('falls back to process.env and rejects newline injection in keys', () => {
    const dir = makeTempProject();
    const settings = getPublicSettings(dir, { GEMINI_API_KEY: 'AIzaSyFakeKey123456' });
    const google = settings.providers.find((p) => p.provider === 'google');
    expect(google?.configured).toBe(true);
    expect(google?.source).toBe('process-env');
    expect(google?.masked).toBe('AIz...3456');

    expect(maskSecret('short')).toBe('****');
    expect(() => updateSettings(dir, { apiKeys: { openai: 'sk-good\nEVIL=1' } }, {})).toThrow(
      /newlines/,
    );
  });

  it('saves keys to global ~/.healgate/.env.local by default (shared across projects)', () => {
    const dir = makeTempProject();
    const rawKey = 'sk-global-shared-key-1234567890abc';

    const updated = updateSettings(dir, { apiKeys: { deepseek: rawKey } }, {});
    expect(updated.providers.find((p) => p.provider === 'deepseek')?.source).toBe('global-env');

    const globalPath = getGlobalEnvLocalPath();
    expect(fs.existsSync(globalPath)).toBe(true);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(globalPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }
    expect(readGlobalEnvLocal().get('DEEPSEEK_API_KEY')).toBe(rawKey);
    // Project-local env file must stay untouched by the default global scope
    expect(readEnvLocal(dir).size).toBe(0);
  });

  it('resolves keys with precedence project .env.local > global ~/.healgate/.env.local > process.env', () => {
    const dir = makeTempProject();

    // process.env only
    expect(resolveProviderApiKey(dir, 'openai', { OPENAI_API_KEY: 'sk-process-env-key' })).toEqual({
      key: 'sk-process-env-key',
      source: 'process-env',
    });

    // global beats process.env
    writeGlobalEnvLocal(new Map([['OPENAI_API_KEY', 'sk-global-key-1234567890']]));
    expect(resolveProviderApiKey(dir, 'openai', { OPENAI_API_KEY: 'sk-process-env-key' })).toEqual({
      key: 'sk-global-key-1234567890',
      source: 'global-env',
    });

    // project-local beats global
    writeEnvLocal(dir, new Map([['OPENAI_API_KEY', 'sk-project-key-123456789']]));
    expect(resolveProviderApiKey(dir, 'openai', { OPENAI_API_KEY: 'sk-process-env-key' })).toEqual({
      key: 'sk-project-key-123456789',
      source: 'env-local',
    });

    // getPublicSettings surfaces the winning source
    const settings = getPublicSettings(dir, { OPENAI_API_KEY: 'sk-process-env-key' });
    expect(settings.providers.find((p) => p.provider === 'openai')?.source).toBe('env-local');
  });

  it('clearing a global-scope key only touches the global file and mirrors provider/model to preferences', () => {
    const dir = makeTempProject();
    writeGlobalEnvLocal(new Map([['ANTHROPIC_API_KEY', 'sk-ant-global-key-987654321']]));
    writeEnvLocal(dir, new Map([['ANTHROPIC_API_KEY', 'sk-ant-project-local-key']]));

    const afterClear = updateSettings(dir, { apiKeys: { anthropic: null } }, {});
    expect(afterClear.providers.find((p) => p.provider === 'anthropic')?.configured).toBe(true);
    expect(afterClear.providers.find((p) => p.provider === 'anthropic')?.source).toBe('env-local');
    expect(readGlobalEnvLocal().has('ANTHROPIC_API_KEY')).toBe(false);

    // Provider/model updates mirror into global preferences for future projects
    updateSettings(dir, { defaultProvider: 'deepseek', defaultModel: 'deepseek-reasoner' }, {});
    const registry = loadProjectRegistry();
    expect(registry.preferences.defaultProvider).toBe('deepseek');
    expect(registry.preferences.defaultModel).toBe('deepseek-reasoner');
  });

  it('updates baseURL on .healgate/config.json and syncs the registry entry', () => {
    const dir = makeTempProject();
    registerLocalRepoProject(dir);

    const updated = updateSettings(dir, { baseURL: 'https://staging.myapp.com/' }, {});
    expect(loadConfig(dir)?.baseURL).toBe('https://staging.myapp.com');
    expect(updated.providers.find((p) => p.provider === 'openai')).toBeDefined();

    const registry = loadProjectRegistry();
    const entry = registry.projects.find((p) => path.resolve(p.projectDir) === path.resolve(dir));
    expect(entry?.baseURL).toBe('https://staging.myapp.com');
  });
});
