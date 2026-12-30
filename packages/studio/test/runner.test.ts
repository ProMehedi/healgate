import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getAuthStatePath,
  isPlaywrightConfigWiredForAuth,
  saveAuthStorageState,
} from '../src/core/auth-store.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import {
  buildPlaywrightRunCommand,
  parsePlaywrightCounts,
  type RunnerEvent,
  resolveHealgateCliPath,
  runTests,
} from '../src/core/runner.js';
import { emptyVerdictCounts, listRuns, loadLatestRun, saveRun } from '../src/core/runs.js';

const tempDirs: string[] = [];
const originalHealgateHome = process.env.HEALGATE_HOME;

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'tests', 'home.spec.ts'),
    "import { test } from '@playwright/test';\ntest('home', async () => {});\n",
    'utf8',
  );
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

describe('zero-token runner & run history', () => {
  it('runs Playwright at 0 tokens, streams events, skips triage on pass, and saves run history', async () => {
    const dir = makeTempProject();
    const events: RunnerEvent[] = [];
    let triageCalled = false;

    const record = await runTests({
      projectDir: dir,
      target: 'home',
      onEvent: (e) => events.push(e),
      spawnExecutor: async ({ onStdout }) => {
        onStdout('Running 2 tests using 1 worker\n  2 passed (1.4s)\n');
        return { exitCode: 0 };
      },
      triageExecutor: async () => {
        triageCalled = true;
        return { available: true, counts: emptyVerdictCounts(), clusters: [], verdicts: [] };
      },
    });

    expect(record.status).toBe('passed');
    expect(record.exitCode).toBe(0);
    expect(record.tokensUsed).toBe(0);
    expect(record.flowSlug).toBe('home');
    expect(record.specFilter).toBe('tests/home.spec.ts');
    expect(record.testCounts).toEqual({ total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0 });
    expect(record.triage).toBeNull();
    expect(triageCalled).toBe(false);
    expect(events.map((e) => e.type)).toEqual(['start', 'stdout', 'done']);

    const latest = loadLatestRun(dir);
    expect(latest?.runId).toBe(record.runId);
    expect(listRuns(dir)).toHaveLength(1);
  });

  it('automatically invokes healgate triage on failure and preserves Pre-Heal Gate verdicts', async () => {
    const dir = makeTempProject();
    const events: RunnerEvent[] = [];

    const record = await runTests({
      projectDir: dir,
      onEvent: (e) => events.push(e),
      spawnExecutor: async ({ onStdout, onStderr }) => {
        onStdout('  1 failed\n  1 passed (2.3s)\n');
        onStderr('Error: locator timeout\n');
        return { exitCode: 1 };
      },
      triageExecutor: async () => ({
        available: true,
        counts: { ...emptyVerdictCounts(), APP_ERROR: 1 },
        clusters: [
          {
            clusterId: 'C1',
            rootCauseKey: 'app:http:500',
            verdict: 'APP_ERROR',
            summary: 'App-origin HTTP 500 on POST /api/checkout',
            count: 1,
            evidenceIds: ['network[1]'],
            evidenceDetails: [
              { id: 'network[1]', summary: 'HTTP 500 on POST /api/checkout', count: 1 },
            ],
            diffExcerpts: [],
            hypotheses: [],
            tests: [{ testFile: 'tests/home.spec.ts', testLine: 2, testTitle: 'home' }],
          },
        ],
        verdicts: [],
      }),
    });

    expect(record.status).toBe('failed');
    expect(record.tokensUsed).toBe(0);
    expect(record.testCounts).toEqual({ total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 });
    expect(record.triage?.available).toBe(true);
    expect(record.triage?.counts.APP_ERROR).toBe(1);
    expect(events.map((e) => e.type)).toEqual([
      'start',
      'stdout',
      'stderr',
      'triage-start',
      'triage-done',
      'done',
    ]);
  });

  it('does not attach stale triage when .gatekeeper/latest.json was not refreshed during the run', async () => {
    const dir = makeTempProject();
    const latestFile = path.join(dir, '.gatekeeper', 'latest.json');
    fs.mkdirSync(path.join(dir, '.gatekeeper'), { recursive: true });
    fs.writeFileSync(
      latestFile,
      `${JSON.stringify({
        schemaVersion: 1,
        runId: 'run-2026-12-28-00-00-00-000-stale',
        timestamp: '2026-12-28T00:00:00.000Z',
        file: 'runs/run-2026-12-28-00-00-00-000-stale.jsonl',
        bundleCount: 1,
      })}\n`,
      'utf8',
    );

    let triageCalled = false;
    const record = await runTests({
      projectDir: dir,
      spawnExecutor: async () => {
        // Playwright exits non-zero before the reporter writes anything
        // (compile error / config error / webServer timeout).
        return { exitCode: 1 };
      },
      triageExecutor: async () => {
        triageCalled = true;
        return {
          available: true,
          counts: { ...emptyVerdictCounts(), APP_ERROR: 1 },
          clusters: [],
          verdicts: [],
        };
      },
    });

    expect(record.status).toBe('failed');
    expect(triageCalled).toBe(false);
    expect(record.triage).toBeNull();
    const pointer = JSON.parse(fs.readFileSync(latestFile, 'utf8')) as { runId: string };
    expect(pointer.runId).toContain('stale');
  });

  it('runs triage when .gatekeeper/latest.json is refreshed during the run', async () => {
    const dir = makeTempProject();
    const latestFile = path.join(dir, '.gatekeeper', 'latest.json');
    fs.mkdirSync(path.join(dir, '.gatekeeper'), { recursive: true });
    fs.writeFileSync(
      latestFile,
      `${JSON.stringify({
        schemaVersion: 1,
        runId: 'run-2026-12-28-00-00-00-000-stale',
        timestamp: '2026-12-28T00:00:00.000Z',
        file: 'runs/run-2026-12-28-00-00-00-000-stale.jsonl',
        bundleCount: 1,
      })}\n`,
      'utf8',
    );

    const record = await runTests({
      projectDir: dir,
      spawnExecutor: async ({ onStdout }) => {
        onStdout('  1 failed (1.0s)\n');
        fs.writeFileSync(
          latestFile,
          `${JSON.stringify({
            schemaVersion: 1,
            runId: 'run-2026-12-29-00-00-00-000-fresh',
            timestamp: '2026-12-29T00:00:00.000Z',
            file: 'runs/run-2026-12-29-00-00-00-000-fresh.jsonl',
            bundleCount: 2,
          })}\n`,
          'utf8',
        );
        return { exitCode: 1 };
      },
      triageExecutor: async () => ({
        available: true,
        counts: { ...emptyVerdictCounts(), UI_DRIFT: 2 },
        clusters: [],
        verdicts: [],
      }),
    });

    expect(record.triage?.available).toBe(true);
    expect(record.triage?.counts.UI_DRIFT).toBe(2);
  });

  it('parses Playwright counts with ANSI escape sequences and prunes run retention', () => {
    const parsed = parsePlaywrightCounts(
      '\u001b[31m  1 failed\u001b[39m\n\u001b[33m  1 flaky\u001b[39m\n\u001b[32m  3 passed\u001b[39m (4.1s)\n  2 skipped\n',
    );
    expect(parsed).toEqual({ total: 7, passed: 3, failed: 1, flaky: 1, skipped: 2 });

    const dir = makeTempProject();
    for (let i = 1; i <= 5; i += 1) {
      saveRun(
        dir,
        {
          schemaVersion: 1,
          runId: `run-2026-12-28-000${i}`,
          startedAt: `2026-12-28T00:00:0${i}.000Z`,
          finishedAt: `2026-12-28T00:00:0${i}.500Z`,
          durationMs: 500,
          status: 'passed',
          exitCode: 0,
          tokensUsed: 0,
          flowSlug: null,
          specFilter: null,
          command: 'playwright test',
          testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
          outputTail: '',
          triage: null,
        },
        3,
      );
    }
    const runs = listRuns(dir);
    expect(runs).toHaveLength(3);
    expect(runs[0]?.runId).toBe('run-2026-12-28-0005');
  });

  it('resolves bundled healgate CLI binary and never runs Playwright via Bun', () => {
    const healgatePath = resolveHealgateCliPath();
    expect(fs.existsSync(healgatePath)).toBe(true);

    const bunCmd = buildPlaywrightRunCommand('/nonexistent', 'bun', {
      specFile: 'tests/home.spec.ts',
      headed: true,
    });
    expect(bunCmd.file).toBe('npx');
    expect(bunCmd.args).toEqual(['playwright', 'test', 'tests/home.spec.ts', '--headed']);
  });

  it('walks up parent directories to resolve the shared Playwright runtime for URL workspaces', () => {
    const workspaceRoot = makeTempProject();
    const slugDir = path.join(workspaceRoot, 'workspaces', 'demo-site');
    fs.mkdirSync(path.join(workspaceRoot, 'node_modules', '@playwright', 'test'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(slugDir, 'tests'), { recursive: true });
    const sharedCli = path.join(workspaceRoot, 'node_modules', '@playwright', 'test', 'cli.js');
    fs.writeFileSync(sharedCli, '#!/usr/bin/env node\n', 'utf8');

    const cmd = buildPlaywrightRunCommand(slugDir, 'npm', { specFile: 'tests/home.spec.ts' });
    expect(cmd.file).toBe(process.execPath);
    expect(cmd.args[0]).toBe(sharedCli);
  });

  it('forwards PLAYWRIGHT_BASE_URL from config so target edits apply without rewriting configs', async () => {
    const dir = makeTempProject();
    saveConfig(dir, {
      schemaVersion: 1,
      framework: 'generic',
      packageManager: 'npm',
      baseURL: 'https://staging.myapp.com',
      devCommand: null,
      testDir: 'tests',
      playwrightConfig: 'playwright.config.ts',
      defaultProvider: 'openai',
      defaultModel: DEFAULT_MODELS.openai,
    });

    let capturedEnv: NodeJS.ProcessEnv | undefined;
    await runTests({
      projectDir: dir,
      target: 'home',
      spawnExecutor: async (input) => {
        capturedEnv = input.env;
        input.onStdout('  1 passed (1.0s)\n');
        return { exitCode: 0 };
      },
      triageExecutor: async () => ({
        available: true,
        counts: emptyVerdictCounts(),
        clusters: [],
        verdicts: [],
      }),
    });

    expect(capturedEnv?.PLAYWRIGHT_BASE_URL).toBe('https://staging.myapp.com');
  });

  it('runs triage fallback cleanly on URL workspaces (no .git, no .gatekeeper) without throwing', async () => {
    const dir = makeTempProject();
    const record = await runTests({
      projectDir: dir,
      spawnExecutor: async ({ onStdout }) => {
        onStdout('  1 failed (1.0s)\n');
        return { exitCode: 1 };
      },
      // Default triage executor: no .gatekeeper/latest.json → graceful unavailable report
    });

    expect(record.status).toBe('failed');
    expect(record.triage?.available).toBe(false);
    expect(record.triage?.error).toContain('No .gatekeeper/latest.json found');
    expect(record.triage?.counts.UNKNOWN).toBe(0);
    expect(fs.existsSync(path.join(dir, '.gatekeeper'))).toBe(false);
  });

  it('forwards HEALGATE_STORAGE_STATE by default when a saved session exists and omits it when useAuth is false', async () => {
    const dir = makeTempProject();
    saveAuthStorageState(dir, {
      cookies: [
        {
          name: 'sid',
          value: 'secret-val',
          domain: 'localhost',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    });

    let envWithAuth: NodeJS.ProcessEnv | undefined;
    await runTests({
      projectDir: dir,
      target: 'home',
      spawnExecutor: async (input) => {
        envWithAuth = input.env;
        input.onStdout('  1 passed (0.5s)\n');
        return { exitCode: 0 };
      },
    });
    expect(envWithAuth?.HEALGATE_STORAGE_STATE).toBe(getAuthStatePath(dir));

    let envLoggedOut: NodeJS.ProcessEnv | undefined;
    await runTests({
      projectDir: dir,
      target: 'home',
      useAuth: false,
      spawnExecutor: async (input) => {
        envLoggedOut = input.env;
        input.onStdout('  1 passed (0.5s)\n');
        return { exitCode: 0 };
      },
    });
    expect(envLoggedOut?.HEALGATE_STORAGE_STATE).toBeUndefined();
  });

  it('upgrades pre-v0.4.0 managed URL workspace configs before passing HEALGATE_STORAGE_STATE', async () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-runner-'));
    tempDirs.push(fakeHome);
    process.env.HEALGATE_HOME = fakeHome;

    const wsDir = path.join(fakeHome, 'workspaces', 'legacy-site');
    fs.mkdirSync(path.join(wsDir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, 'tests', 'home.spec.ts'),
      "import { test } from '@playwright/test';\ntest('home', async () => {});\n",
      'utf8',
    );
    fs.writeFileSync(
      path.join(wsDir, 'playwright.config.mjs'),
      [
        "import { defineConfig } from '@playwright/test';",
        '// Generated by healgate init — standard Playwright config (runs at $0 token cost).',
        'export default defineConfig({',
        '  use: {',
        '    baseURL: process.env.PLAYWRIGHT_BASE_URL || "https://legacy.example.com",',
        "    trace: 'retain-on-failure',",
        '  },',
        '});',
      ].join('\n'),
      'utf8',
    );
    saveAuthStorageState(wsDir, {
      cookies: [
        {
          name: 'sid',
          value: 'tok',
          domain: 'legacy.example.com',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    });

    expect(isPlaywrightConfigWiredForAuth(wsDir)).toBe(false);
    await runTests({
      projectDir: wsDir,
      target: 'home',
      spawnExecutor: async ({ onStdout }) => {
        onStdout('  1 passed (0.4s)\n');
        return { exitCode: 0 };
      },
    });
    expect(isPlaywrightConfigWiredForAuth(wsDir)).toBe(true);
  });

  it('runs multiple selected flows in a single zero-token Playwright invocation and persists flowSlugs/specFilters', async () => {
    const dir = makeTempProject();
    fs.writeFileSync(
      path.join(dir, 'tests', 'checkout.spec.ts'),
      "import { test } from '@playwright/test';\ntest('checkout', async () => {});\n",
      'utf8',
    );

    let capturedArgs: string[] = [];
    const record = await runTests({
      projectDir: dir,
      targets: ['home', 'checkout', 'home'],
      spawnExecutor: async ({ args, onStdout }) => {
        capturedArgs = args;
        onStdout('  2 passed (1.2s)\n');
        return { exitCode: 0 };
      },
    });

    expect(capturedArgs).toContain('tests/home.spec.ts');
    expect(capturedArgs).toContain('tests/checkout.spec.ts');
    expect(capturedArgs.filter((a) => a === 'tests/home.spec.ts')).toHaveLength(1);
    expect(record.status).toBe('passed');
    expect(record.tokensUsed).toBe(0);
    expect(record.flowSlug).toBeNull();
    expect(record.flowSlugs).toEqual(['home', 'checkout']);
    expect(record.specFilters).toEqual(['tests/home.spec.ts', 'tests/checkout.spec.ts']);
    expect(record.specFilter).toBe('tests/home.spec.ts, tests/checkout.spec.ts');
  });
});
