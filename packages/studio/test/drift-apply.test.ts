import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyDriftFix, previewDriftFix } from '../src/core/drift-apply.js';
import { emptyVerdictCounts, type RunRecord, saveRun } from '../src/core/runs.js';

const tempDirs: string[] = [];

const ORIGINAL_SPEC = [
  "import { test } from '@playwright/test';",
  '',
  "test('checkout submit', async ({ page }) => {",
  "  await page.goto('/');",
  "  await page.getByRole('button', { name: 'Submit' }).click();",
  '});',
  '',
].join('\n');

function setupDriftProject(verdict: 'UI_DRIFT' | 'APP_ERROR'): { dir: string; specPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  const specPath = path.join(dir, 'tests', 'checkout.spec.ts');
  fs.writeFileSync(specPath, ORIGINAL_SPEC, 'utf8');

  const run: RunRecord = {
    schemaVersion: 1,
    runId: 'run-drift-1',
    startedAt: '2026-12-28T00:00:00.000Z',
    finishedAt: '2026-12-28T00:00:02.000Z',
    durationMs: 2000,
    status: 'failed',
    exitCode: 1,
    tokensUsed: 0,
    flowSlug: 'checkout',
    specFilter: 'tests/checkout.spec.ts',
    command: 'playwright test tests/checkout.spec.ts',
    testCounts: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0 },
    outputTail: '1 failed',
    triage: {
      available: true,
      counts: { ...emptyVerdictCounts(), [verdict]: 1 },
      clusters: [],
      verdicts: [
        {
          testFile: 'tests/checkout.spec.ts',
          testLine: 3,
          testTitle: 'checkout submit',
          verdict,
          summary:
            verdict === 'UI_DRIFT'
              ? 'UI drift proven: "Submit" renamed to "Create Project"'
              : 'App-origin HTTP 500 on POST /api/checkout',
          rootCauseKey: verdict === 'UI_DRIFT' ? 'drift:Button.tsx:14' : 'app:http:500',
          evidenceIds: verdict === 'UI_DRIFT' ? ['diff:Button.tsx:14'] : ['network[1]'],
          ...(verdict === 'UI_DRIFT'
            ? {
                diffCandidate: {
                  file: 'src/Button.tsx',
                  line: 14,
                  oldLiteral: 'Submit',
                  newLiteral: 'Create Project',
                  evidenceId: 'diff:Button.tsx:14',
                  excerpt: '-<button>Submit</button>\n+<button>Create Project</button>',
                },
              }
            : {}),
          diffExcerpts: [],
          hypotheses: [],
        },
      ],
    },
  };
  saveRun(dir, run);
  return { dir, specPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('deterministic $0 1-click UI_DRIFT apply', () => {
  it('previews and applies a proven 1-line UI_DRIFT rename at 0 tokens when Playwright verification passes', async () => {
    const { dir, specPath } = setupDriftProject('UI_DRIFT');

    const preview = previewDriftFix(dir, 'run-drift-1');
    expect(preview.tokensUsed).toBe(0);
    expect(preview.line).toBe(5);
    expect(preview.unifiedDiff).toContain(
      "-  await page.getByRole('button', { name: 'Submit' }).click();",
    );
    expect(preview.unifiedDiff).toContain(
      "+  await page.getByRole('button', { name: 'Create Project' }).click();",
    );
    // Preview must not touch disk
    expect(fs.readFileSync(specPath, 'utf8')).toBe(ORIGINAL_SPEC);

    const applied = await applyDriftFix({
      projectDir: dir,
      runId: 'run-drift-1',
      runTestsFn: async () => ({
        schemaVersion: 1,
        runId: 'run-verify-ok',
        startedAt: '2026-12-28T00:00:05.000Z',
        finishedAt: '2026-12-28T00:00:06.000Z',
        durationMs: 1000,
        status: 'passed',
        exitCode: 0,
        tokensUsed: 0,
        flowSlug: 'checkout',
        specFilter: 'tests/checkout.spec.ts',
        command: 'playwright test tests/checkout.spec.ts',
        testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
        outputTail: '1 passed',
        triage: null,
      }),
    });

    expect(applied.applied).toBe(true);
    expect(applied.rolledBack).toBe(false);
    expect(applied.tokensUsed).toBe(0);
    expect(fs.readFileSync(specPath, 'utf8')).toContain("name: 'Create Project'");
  });

  it('rolls back byte-for-byte if live Playwright verification fails after applying drift fix', async () => {
    const { dir, specPath } = setupDriftProject('UI_DRIFT');

    const result = await applyDriftFix({
      projectDir: dir,
      runId: 'run-drift-1',
      runTestsFn: async () => ({
        schemaVersion: 1,
        runId: 'run-verify-fail',
        startedAt: '2026-12-28T00:00:05.000Z',
        finishedAt: '2026-12-28T00:00:06.000Z',
        durationMs: 1000,
        status: 'failed',
        exitCode: 1,
        tokensUsed: 0,
        flowSlug: 'checkout',
        specFilter: 'tests/checkout.spec.ts',
        command: 'playwright test tests/checkout.spec.ts',
        testCounts: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0 },
        outputTail: '1 failed',
        triage: null,
      }),
    });

    expect(result.applied).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(fs.readFileSync(specPath, 'utf8')).toBe(ORIGINAL_SPEC);
  });

  it('strictly enforces Pre-Heal Gate by refusing to patch APP_ERROR verdicts', () => {
    const { dir } = setupDriftProject('APP_ERROR');
    expect(() => previewDriftFix(dir, 'run-drift-1')).toThrow(/Pre-Heal Gate BLOCKED/);
  });
});
