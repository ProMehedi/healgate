import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createByokLanguageModel } from '../src/ai/provider.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import { updateSettings } from '../src/core/env-store.js';

const tempDirs: string[] = [];
const originalHome = process.env.HEALGATE_HOME;

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-provider-'));
  tempDirs.push(dir);
  // Isolate global key resolution (~/.healgate/.env.local) from the real user home
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
  tempDirs.push(home);
  process.env.HEALGATE_HOME = home;
  saveConfig(dir, {
    schemaVersion: 1,
    framework: 'next',
    packageManager: 'pnpm',
    baseURL: 'http://localhost:3000',
    devCommand: 'pnpm run dev',
    testDir: 'tests',
    playwrightConfig: 'playwright.config.ts',
    defaultProvider: 'deepseek',
    defaultModel: DEFAULT_MODELS.deepseek,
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

describe('BYOK provider factory', () => {
  it('resolves DeepSeek using DEEPSEEK_API_KEY and OpenAI-compatible chat model', () => {
    const dir = makeTempProject();
    updateSettings(dir, { apiKeys: { deepseek: 'sk-deepseek-test-123456' } }, {});

    const resolved = createByokLanguageModel(dir, undefined, {});
    expect(resolved.provider).toBe('deepseek');
    expect(resolved.modelId).toBe('deepseek-chat');
    // Must use /chat/completions provider (deepseek.chat), not OpenAI Responses API
    expect((resolved.model as { provider?: string }).provider).toBe('deepseek.chat');
  });

  it('fails fast with DEEPSEEK_API_KEY hint when missing', () => {
    const dir = makeTempProject();
    expect(() => createByokLanguageModel(dir, undefined, {})).toThrow(/DEEPSEEK_API_KEY/);
  });
});
