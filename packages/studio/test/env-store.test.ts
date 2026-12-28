import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import {
  getEnvLocalPath,
  getPublicSettings,
  maskSecret,
  resolveProviderApiKey,
  updateSettings,
} from '../src/core/env-store.js';

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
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
    const afterClear = updateSettings(dir, { apiKeys: { openai: null } }, {});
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
});
