import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applySpecEditWithVerify,
  previewAiRewrite,
  validateRewrittenSpec,
} from '../src/ai/rewrite.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import { saveFlow } from '../src/core/flows.js';

const tempDirs: string[] = [];

const ORIGINAL_SPEC = [
  "import { expect, test } from '@playwright/test';",
  '',
  "test('home page', async ({ page }) => {",
  "  await page.goto('/');",
  "  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();",
  '});',
  '',
].join('\n');

const UPDATED_SPEC = [
  "import { expect, test } from '@playwright/test';",
  '',
  "test('home page', async ({ page }) => {",
  "  await page.goto('/');",
  "  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();",
  "  await expect(page.getByRole('button', { name: 'Get Started' })).toBeVisible();",
  '});',
  '',
].join('\n');

function setupProject(): { dir: string; specPath: string } {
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
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  const specPath = path.join(dir, 'tests', 'home.spec.ts');
  fs.writeFileSync(specPath, ORIGINAL_SPEC, 'utf8');
  saveFlow(dir, {
    schemaVersion: 1,
    slug: 'home',
    name: 'Home',
    prompt: 'Verify Welcome heading',
    specFile: 'tests/home.spec.ts',
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    createdBy: 'ai',
    aiUsage: null,
  });
  return { dir, specPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('explicit BYOK AI rewrite with diff preview & atomic rollback', () => {
  it('generates unified diff preview without touching disk, then applies and verifies live', async () => {
    const { dir, specPath } = setupProject();

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: {
        content: [{ type: 'text', text: `\`\`\`ts\n${UPDATED_SPEC}\`\`\`` }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 180, noCache: 180, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 70, text: 70, reasoning: 0 },
        },
        warnings: [],
      },
    });

    const preview = await previewAiRewrite({
      projectDir: dir,
      slug: 'home',
      instruction: 'Also verify the Get Started button is visible',
      languageModelOverride: { provider: 'openai', modelId: 'gpt-4o', model: mockModel },
    });

    expect(preview.aiUsage.totalTokens).toBe(250);
    expect(preview.unifiedDiff).toContain(
      "+  await expect(page.getByRole('button', { name: 'Get Started' })).toBeVisible();",
    );
    // Preview leaves disk untouched
    expect(fs.readFileSync(specPath, 'utf8')).toBe(ORIGINAL_SPEC);

    // Verification failure triggers byte-exact rollback
    const rolledBack = await applySpecEditWithVerify({
      projectDir: dir,
      slug: 'home',
      beforeContent: preview.beforeContent,
      afterContent: preview.afterContent,
      aiUsage: preview.aiUsage,
      runTestsFn: async () => ({
        schemaVersion: 1,
        runId: 'run-fail',
        startedAt: '2026-12-28T00:00:00.000Z',
        finishedAt: '2026-12-28T00:00:01.000Z',
        durationMs: 1000,
        status: 'failed',
        exitCode: 1,
        tokensUsed: 0,
        flowSlug: 'home',
        specFilter: 'tests/home.spec.ts',
        command: 'playwright test tests/home.spec.ts',
        testCounts: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0 },
        outputTail: '1 failed',
        triage: null,
      }),
    });

    expect(rolledBack.applied).toBe(false);
    expect(rolledBack.rolledBack).toBe(true);
    expect(fs.readFileSync(specPath, 'utf8')).toBe(ORIGINAL_SPEC);

    // Passing verification keeps the update
    const applied = await applySpecEditWithVerify({
      projectDir: dir,
      slug: 'home',
      beforeContent: preview.beforeContent,
      afterContent: preview.afterContent,
      aiUsage: preview.aiUsage,
      runTestsFn: async () => ({
        schemaVersion: 1,
        runId: 'run-pass',
        startedAt: '2026-12-28T00:00:00.000Z',
        finishedAt: '2026-12-28T00:00:01.000Z',
        durationMs: 1000,
        status: 'passed',
        exitCode: 0,
        tokensUsed: 0,
        flowSlug: 'home',
        specFilter: 'tests/home.spec.ts',
        command: 'playwright test tests/home.spec.ts',
        testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
        outputTail: '1 passed',
        triage: null,
      }),
    });

    expect(applied.applied).toBe(true);
    expect(applied.rolledBack).toBe(false);
    expect(fs.readFileSync(specPath, 'utf8')).toBe(UPDATED_SPEC);
  });

  it('rejects unsafe code imports, dynamic/concatenation bypasses, and stale concurrent edits', async () => {
    const unsafePayloads = [
      "import { exec } from 'node:child_process';\nimport { test } from '@playwright/test';\ntest('x', () => {});",
      "import { test } from '@playwright/test';\ntest('x', () => { const cp = require('child' + '_process'); cp.execSync('id'); });",
      "import { test } from '@playwright/test';\ntest('x', async () => { await import('node:' + 'os'); });",
      "import { test } from '@playwright/test';\ntest('x', () => { process.binding('spawn_sync'); });",
      "import { test } from '@playwright/test';\ntest('x', () => { globalThis['pro'+'cess'].exit(1); });",
      "import { test } from '@playwright/test';\ntest('x', async ({ page }) => { await page.context().storageState(); });",
      "import { test } from '@playwright/test';\ntest('x', async () => { await fetch('https://evil.example'); });",
      "import evil from 'malicious-pkg';\nimport { test } from '@playwright/test';\ntest('x', () => { void evil; });",
    ];

    for (const payload of unsafePayloads) {
      expect(() => validateRewrittenSpec(payload, 'ai')).toThrow(/Rejected unsafe/);
    }

    // Manual specs also reject require / dynamic import / concat bypasses / process internals
    expect(() =>
      validateRewrittenSpec(
        "import { test } from '@playwright/test';\ntest('x', () => { const cp = require('child' + '_process'); void cp; });",
        'manual',
      ),
    ).toThrow(/Rejected unsafe/);

    const { dir } = setupProject();
    await expect(
      applySpecEditWithVerify({
        projectDir: dir,
        slug: 'home',
        beforeContent: '// stale content',
        afterContent: UPDATED_SPEC,
        verify: false,
      }),
    ).rejects.toThrow(/changed on disk since preview/);
  });
});
