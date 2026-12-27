import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type FailureBundle,
  SCHEMA_VERSION,
  serializeFailureBundleJsonl,
  writeRunBundles,
} from '@healgate/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expandArtifactGlob, type FetchLike, REPORT_MARKER, runAction } from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-action-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function writeSpecFile(rootDir: string, relPath = 'tests/checkout.spec.ts'): string {
  const specPath = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(
    specPath,
    [
      "import { test } from '@playwright/test';",
      "test('submits order', async ({ page }) => {",
      "  await page.getByRole('button', { name: 'Submit' }).click();",
      '});',
      '',
    ].join('\n'),
  );
  return specPath;
}

function makeBundle(
  rootDir: string,
  specPath: string,
  overrides: Partial<FailureBundle> = {},
): FailureBundle {
  const relSpec = path.relative(rootDir, specPath).replaceAll('\\', '/');
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: '2026-12-27T10-15-00-000Z-act1',
    timestamp: '2026-12-27T10:15:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: process.version,
    rootDir: rootDir.replaceAll('\\', '/'),
    retriesConfigured: 1,
    test: {
      id: 'checkout-1',
      title: 'submits order',
      titlePath: [relSpec, 'submits order'],
      file: relSpec,
      absoluteFile: specPath.replaceAll('\\', '/'),
      line: 2,
      column: 1,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1500,
        startTime: 1000,
        errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Submit' })" }],
      },
    ],
    failingStep: {
      title: "locator.getByRole('button', { name: 'Submit' }).click()",
      startTime: 1100,
      endTime: 2600,
      errorMessage: 'Timeout 1500ms exceeded.',
      location: {
        file: relSpec,
        absoluteFile: specPath.replaceAll('\\', '/'),
        line: 3,
        column: 55,
      },
    },
    signals: {
      source: 'trace',
      traceCapabilities: {
        found: true,
        hasNetwork: true,
        hasBodies: true,
        bodiesTruncated: false,
        hasConsole: false,
        hasDomSnapshot: true,
        parserVersion: 10,
        warnings: [],
      },
      counts: { totalNetwork: 1, totalConsoleErrors: 0, totalPageErrors: 0 },
      networkEvents: [
        {
          url: 'http://127.0.0.1:4310/checkout',
          origin: 'http://127.0.0.1:4310',
          method: 'GET',
          status: 200,
          resourceType: 'document',
          startTime: 1050,
          inFailingWindow: true,
        },
      ],
      consoleEvents: [],
      pageErrors: [],
      domContext: {
        url: 'http://127.0.0.1:4310/checkout',
        format: 'aria-yaml',
        content: '- main:\n  - button "Create Project"',
        nodeCount: 20,
        previousNodeCount: 20,
      },
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    ...overrides,
  };
}

function makePrEnv(
  tempDir: string,
  options: {
    prNumber?: number;
    isFork?: boolean;
    extra?: Record<string, string>;
  } = {},
) {
  const eventPath = path.join(tempDir, 'github-event.json');
  const outputPath = path.join(tempDir, 'github-output.txt');
  const summaryPath = path.join(tempDir, 'github-summary.md');

  const prNumber = options.prNumber ?? 42;
  fs.writeFileSync(
    eventPath,
    JSON.stringify({
      pull_request: {
        number: prNumber,
        head: {
          repo: {
            full_name: options.isFork ? 'external-contributor/demo-app' : 'ProMehedi/demo-app',
          },
        },
        base: {
          ref: 'main',
          repo: { full_name: 'ProMehedi/demo-app' },
        },
      },
      repository: { full_name: 'ProMehedi/demo-app' },
    }),
  );
  fs.writeFileSync(outputPath, '', 'utf8');
  fs.writeFileSync(summaryPath, '', 'utf8');

  return {
    env: {
      GITHUB_REPOSITORY: 'ProMehedi/demo-app',
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      GITHUB_BASE_REF: 'main',
      'INPUT_GITHUB-TOKEN': 'ghs_test_token_value',
      ...options.extra,
    } as Record<string, string>,
    outputPath,
    summaryPath,
  };
}

function createMockGitRunner(options: { isShallow?: boolean; diff?: string } = {}) {
  return async (args: readonly string[]) => {
    if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
      return { exitCode: 0, stdout: options.isShallow ? 'true\n' : 'false\n', stderr: '' };
    }
    if (args[0] === 'merge-base') {
      return { exitCode: 0, stdout: 'abc1234\n', stderr: '' };
    }
    if (args[0] === 'diff') {
      return { exitCode: 0, stdout: options.diff ?? '', stderr: '' };
    }
    return { exitCode: 1, stdout: '', stderr: 'unsupported' };
  };
}

describe('packages/action — Comment-Only GitHub Action (Step 3.2)', () => {
  it('posts a new PR comment on APP_ERROR, upserts (PATCH) on re-run, and writes outputs + step summary', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const bundle = makeBundle(rootDir, specPath);
    bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/checkout',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });

    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const { env, outputPath, summaryPath } = makePrEnv(rootDir);
    const apiCalls: Array<{ method: string; url: string; body?: string }> = [];
    let existingComments: Array<{ id: number; body: string }> = [];

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      apiCalls.push({ method, url, ...(init?.body ? { body: init.body } : {}) });

      if (method === 'GET' && url.includes('/issues/42/comments')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(existingComments),
          json: async () => existingComments,
        };
      }
      if (method === 'POST' && url.includes('/issues/42/comments')) {
        const parsed = JSON.parse(init?.body ?? '{}') as { body: string };
        existingComments = [{ id: 901, body: parsed.body }];
        return {
          ok: true,
          status: 201,
          text: async () => JSON.stringify({ id: 901, html_url: 'https://github.com/c/901' }),
          json: async () => ({ id: 901, html_url: 'https://github.com/c/901' }),
        };
      }
      if (method === 'PATCH' && url.includes('/issues/comments/901')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 901, html_url: 'https://github.com/c/901' }),
          json: async () => ({ id: 901, html_url: 'https://github.com/c/901' }),
        };
      }
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    };

    // First run -> POST new comment
    const run1 = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      stdout: () => {},
    });

    expect(run1.commentResult.status).toBe('created');
    expect(run1.commentResult.commentId).toBe(901);
    expect(run1.outputs['app-errors-count']).toBe('1');
    expect(run1.outputs['ui-drifts-count']).toBe('0');
    expect(run1.outputs['verdict-summary']).toContain('1 APP_ERROR');
    expect(run1.commentMarkdown).toContain(REPORT_MARKER);
    expect(run1.commentMarkdown).toContain('APP_ERROR');
    expect(run1.commentMarkdown).toContain('**BLOCKED**');
    expect(run1.commentMarkdown).toContain('network[1]');

    const outputFile = fs.readFileSync(outputPath, 'utf8');
    expect(outputFile).toContain('app-errors-count=1');
    expect(outputFile).toContain('ui-drifts-count=0');
    expect(outputFile).toContain('verdict-summary=1 APP_ERROR');

    const summaryFile = fs.readFileSync(summaryPath, 'utf8');
    expect(summaryFile).toContain('healgate — Playwright Triage Report');
    expect(summaryFile).toContain('APP_ERROR');

    // Second run -> PATCH existing comment #901 (upsert, no duplicate)
    const run2 = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      stdout: () => {},
    });

    expect(run2.commentResult.status).toBe('updated');
    expect(run2.commentResult.commentId).toBe(901);
    expect(apiCalls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(apiCalls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('includes a read-only 1-line suggested locator diff for UI_DRIFT without modifying spec files', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const originalSpecContent = fs.readFileSync(specPath, 'utf8');

    const bundle = makeBundle(rootDir, specPath);
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const renameDiff = [
      'diff --git a/src/Button.tsx b/src/Button.tsx',
      '--- a/src/Button.tsx',
      '+++ b/src/Button.tsx',
      '@@ -10,3 +10,3 @@ export function SaveBar() {',
      '-  return <button>Submit</button>;',
      '+  return <button>Create Project</button>;',
      ' }',
    ].join('\n');

    const { env } = makePrEnv(rootDir);
    const fetchFn: FetchLike = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 55 }),
        json: async () => ({ id: 55 }),
      };
    };

    const res = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner({ diff: renameDiff }),
      stdout: () => {},
    });

    expect(res.outputs['ui-drifts-count']).toBe('1');
    expect(res.commentMarkdown).toContain('UI_DRIFT');
    expect(res.commentMarkdown).toContain('**SAFE TO HEAL**');
    expect(res.commentMarkdown).toContain('Suggested 1-line locator update (read-only');
    expect(res.commentMarkdown).toContain(
      "- await page.getByRole('button', { name: 'Submit' }).click();",
    );
    expect(res.commentMarkdown).toContain(
      "+ await page.getByRole('button', { name: 'Create Project' }).click();",
    );

    // Comment-only v1 MUST NEVER edit repository files
    expect(fs.readFileSync(specPath, 'utf8')).toBe(originalSpecContent);
  });

  it('aggregates 2 shard JSONL bundles, deduplicates overlapping bundles, and posts ONE clustered comment', async () => {
    const rootDir = makeTempDir();
    const spec1 = writeSpecFile(rootDir, 'tests/checkout.spec.ts');
    const spec2 = writeSpecFile(rootDir, 'tests/billing.spec.ts');

    const shard1Bundle = makeBundle(rootDir, spec1, {
      runId: 'run-shard-1',
      shard: { current: 1, total: 2 },
      test: {
        id: 't-checkout',
        title: 'checkout submits order',
        titlePath: ['tests/checkout.spec.ts', 'checkout submits order'],
        file: 'tests/checkout.spec.ts',
        absoluteFile: spec1.replaceAll('\\', '/'),
        line: 2,
        column: 1,
        projectName: 'chromium',
      },
    });
    shard1Bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/orders/101',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });

    const shard2Bundle = makeBundle(rootDir, spec2, {
      runId: 'run-shard-2',
      shard: { current: 2, total: 2 },
      test: {
        id: 't-billing',
        title: 'billing submits invoice',
        titlePath: ['tests/billing.spec.ts', 'billing submits invoice'],
        file: 'tests/billing.spec.ts',
        absoluteFile: spec2.replaceAll('\\', '/'),
        line: 2,
        column: 1,
        projectName: 'chromium',
      },
    });
    shard2Bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/orders/202',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });

    const shardDir1 = path.join(rootDir, '.gatekeeper-shards', 'shard-1');
    const shardDir2 = path.join(rootDir, '.gatekeeper-shards', 'shard-2');
    fs.mkdirSync(shardDir1, { recursive: true });
    fs.mkdirSync(shardDir2, { recursive: true });
    fs.writeFileSync(
      path.join(shardDir1, 'run-shard-1.jsonl'),
      serializeFailureBundleJsonl([shard1Bundle]),
    );
    // Include an accidental duplicate of shard1Bundle in shard2 directory to test deduplication
    fs.writeFileSync(
      path.join(shardDir2, 'run-shard-2.jsonl'),
      serializeFailureBundleJsonl([shard2Bundle, shard1Bundle]),
    );

    const { env } = makePrEnv(rootDir, {
      extra: {
        'INPUT_ARTIFACT-GLOB': '.gatekeeper-shards/**/*.jsonl',
        'INPUT_NO-REPRO': 'true',
      },
    });

    let postCount = 0;
    const fetchFn: FetchLike = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      postCount += 1;
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 77 }),
        json: async () => ({ id: 77 }),
      };
    };

    const res = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      stdout: () => {},
    });

    expect(postCount).toBe(1);
    expect(res.report.verdicts).toHaveLength(2);
    // Both /api/orders/101 and /api/orders/202 normalize to /api/orders/:id -> ONE cluster!
    expect(res.report.clusters).toHaveLength(1);
    expect(res.report.clusters[0]?.count).toBe(2);
    expect(res.outputs['app-errors-count']).toBe('2');
    expect(res.commentMarkdown).toContain('Merged shards: `1/2, 2/2`');
    expect(res.commentMarkdown).toContain('2 failure(s) grouped into 1 root-cause cluster(s)');
  });

  it('emits a shallow-clone warning and falls back to UNKNOWN on clean timeouts', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const bundle = makeBundle(rootDir, specPath);
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const { env } = makePrEnv(rootDir);
    let logs = '';
    const fetchFn: FetchLike = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 88 }),
        json: async () => ({ id: 88 }),
      };
    };

    const res = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner({ isShallow: true }),
      stdout: (chunk) => {
        logs += chunk;
      },
    });

    expect(res.isShallowClone).toBe(true);
    expect(logs).toContain('::warning::');
    expect(logs).toContain('fetch-depth: 0');
    expect(res.outputs['unknown-count']).toBe('1');
    expect(res.commentMarkdown).toContain('Operational Warnings');
    expect(res.commentMarkdown).toContain('fetch-depth: 0');
  });

  it('probes app reachability when retriesConfigured === 0 and degrades cleanly to noRepro if unreachable', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const bundle = makeBundle(rootDir, specPath, { retriesConfigured: 0 });
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const { env } = makePrEnv(rootDir, {
      extra: { 'INPUT_NO-REPRO': 'false' },
    });

    const reproSpy = vi.fn();
    let logs = '';
    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:4310')) {
        throw new Error('connect ECONNREFUSED 127.0.0.1:4310');
      }
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 99 }),
        json: async () => ({ id: 99 }),
      };
    };

    const res = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      reproRunner: reproSpy,
      stdout: (chunk) => {
        logs += chunk;
      },
    });

    expect(res.effectiveNoRepro).toBe(true);
    expect(reproSpy).not.toHaveBeenCalled();
    expect(logs).toContain('::warning::');
    expect(logs).toContain('unreachable');
  });

  it('degrades gracefully on fork PRs with HTTP 403 read-only token and writes full Step Summary', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const bundle = makeBundle(rootDir, specPath);
    bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/orders',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const { env, summaryPath } = makePrEnv(rootDir, { isFork: true });
    let logs = '';
    const fetchFn: FetchLike = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ message: 'Resource not accessible by integration' }),
        json: async () => ({ message: 'Resource not accessible by integration' }),
      };
    };

    const res = await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      stdout: (chunk) => {
        logs += chunk;
      },
    });

    expect(res.commentResult.status).toBe('skipped_readonly_permission');
    expect(res.commentResult.httpStatus).toBe(403);
    expect(logs).toContain('::warning::');
    expect(logs).toContain('fork PRs');
    expect(res.outputs['app-errors-count']).toBe('1');
    expect(fs.readFileSync(summaryPath, 'utf8')).toContain('APP_ERROR');
  });

  it('redacts canary secrets and escapes HTML/prompt-injection across PR comments, summaries, and outputs', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSpecFile(rootDir);
    const syntheticProviderKey = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
    const syntheticBearer = [
      'Bearer ',
      'eyJhbGciOiJIUzI1NiJ9',
      '.eyJzdWIiOiIxMjMifQ',
      '.sig123',
    ].join('');

    const bundle = makeBundle(rootDir, specPath, {
      test: {
        id: 'sec-1',
        title: '<script>alert(1)</script> <!-- fake-marker --> | pipe',
        titlePath: ['tests/checkout.spec.ts', '<script>alert(1)</script>'],
        file: 'tests/checkout.spec.ts',
        absoluteFile: specPath.replaceAll('\\', '/'),
        line: 2,
        column: 1,
        projectName: 'chromium',
      },
    });
    bundle.signals.pageErrors.push({
      name: 'Error',
      message: `Leaked ${syntheticProviderKey} and ${syntheticBearer} <img src=x onerror=alert(1)>`,
      timestamp: 1300,
      inFailingWindow: true,
    });

    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: bundle.runId,
      timestamp: bundle.timestamp,
      bundles: [bundle],
    });

    const { env, outputPath, summaryPath } = makePrEnv(rootDir);
    let postedComment = '';
    const fetchFn: FetchLike = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
      }
      postedComment = (JSON.parse(init?.body ?? '{}') as { body: string }).body;
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 100 }),
        json: async () => ({ id: 100 }),
      };
    };

    let logs = '';
    await runAction({
      cwd: rootDir,
      env,
      fetchFn,
      gitRunner: createMockGitRunner(),
      stdout: (chunk) => {
        logs += chunk;
      },
    });

    const allOutputs = [
      postedComment,
      fs.readFileSync(summaryPath, 'utf8'),
      fs.readFileSync(outputPath, 'utf8'),
      logs,
    ].join('\n');

    expect(allOutputs).not.toContain(syntheticProviderKey);
    expect(allOutputs).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(postedComment).not.toContain('<script>');
    expect(postedComment).not.toContain('<img src=x');
    expect(postedComment).toContain('&lt;script&gt;');
    expect(postedComment).toContain('&lt;!-- fake-marker --&gt;');

    // Reject path traversal in artifact-glob
    expect(() => expandArtifactGlob(rootDir, '../outside/**/*.jsonl')).toThrow(/path traversal/i);
  });
});
