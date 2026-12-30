import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { readLatestRunPointer, readRunBundles, writeRunBundles } from '@healgate/core';
import type {
  FullConfig,
  FullResult,
  Suite,
  TestCase,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';
import { afterEach, describe, expect, it } from 'vitest';
import HealGateReporter from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.resolve(__dirname, '..', '..', 'core', 'test', 'fixtures', 'golden');

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-reporter-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeConfig(rootDir: string, shard: FullConfig['shard'] = null): FullConfig {
  return {
    rootDir,
    version: '1.66.1',
    shard,
  } as unknown as FullConfig;
}

function makeTestCase(
  rootDir: string,
  overrides: {
    id?: string;
    title?: string;
    file?: string;
    line?: number;
    column?: number;
    retries?: number;
    projectName?: string;
  } = {},
): TestCase {
  const file = overrides.file ?? path.join(rootDir, 'tests', 'checkout.spec.ts');
  const title = overrides.title ?? 'submits checkout order';
  const retries = overrides.retries ?? 1;
  const projectName = overrides.projectName ?? 'chromium';

  return {
    id: overrides.id ?? 'test-checkout-1',
    title,
    titlePath: () => ['', projectName, 'checkout.spec.ts', 'Checkout', title],
    location: {
      file,
      line: overrides.line ?? 18,
      column: overrides.column ?? 5,
    },
    retries,
    parent: {
      project: () => ({ name: projectName, retries }),
    },
  } as unknown as TestCase;
}

function makeStep(
  title: string,
  opts: {
    category?: string;
    startTime?: Date;
    duration?: number;
    error?: { message?: string };
    location?: { file: string; line: number; column: number };
    steps?: TestStep[];
  } = {},
): TestStep {
  return {
    title,
    category: opts.category ?? 'pw:api',
    startTime: opts.startTime ?? new Date(1798311452800),
    duration: opts.duration ?? 500,
    error: opts.error,
    location: opts.location,
    steps: opts.steps ?? [],
  } as unknown as TestStep;
}

function makeResult(overrides: Partial<TestResult> = {}): TestResult {
  return {
    retry: 0,
    status: 'passed',
    duration: 120,
    startTime: new Date(1798311452700),
    errors: [],
    steps: [],
    attachments: [],
    ...overrides,
  } as unknown as TestResult;
}

const dummySuite = {} as Suite;
const dummyFullResult = { status: 'failed' } as FullResult;

describe('HealGateReporter (Step 1.3)', () => {
  it('incurs <15ms overhead on a 100-test passing suite and refreshes latest.json with an empty pointer', () => {
    const rootDir = makeTempDir();
    const warnings: string[] = [];
    const reporter = new HealGateReporter({ warn: (m) => warnings.push(m) });

    const start = performance.now();
    reporter.onBegin(makeConfig(rootDir), dummySuite);
    for (let i = 0; i < 100; i += 1) {
      reporter.onTestEnd(
        makeTestCase(rootDir, { id: `pass-${i}`, title: `passing test ${i}` }),
        makeResult({ retry: 0, status: 'passed', duration: 50 }),
      );
    }
    reporter.onEnd({ status: 'passed' } as FullResult);
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(15);
    expect(warnings).toHaveLength(0);
    const pointer = readLatestRunPointer(path.join(rootDir, '.gatekeeper'));
    expect(pointer.bundleCount).toBe(0);
    expect(fs.readdirSync(path.join(rootDir, '.gatekeeper', 'runs'))).toHaveLength(1);
  });

  it('replaces a stale failing-run pointer with a fresh empty pointer after a green run', () => {
    const rootDir = makeTempDir();
    fs.writeFileSync(path.join(rootDir, '.gitignore'), '.gatekeeper/\n');
    const staleRunId = 'run-2026-12-28-00-00-00-000-stale';
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: staleRunId,
      timestamp: '2026-12-28T00:00:00.000Z',
      bundles: [],
    });

    const reporter = new HealGateReporter({ warn: () => {} });
    reporter.onBegin(makeConfig(rootDir), dummySuite);
    reporter.onTestEnd(
      makeTestCase(rootDir, { id: 'pass-1', title: 'passing test' }),
      makeResult({ retry: 0, status: 'passed', duration: 50 }),
    );
    reporter.onEnd({ status: 'passed' } as FullResult);

    const pointer = readLatestRunPointer(path.join(rootDir, '.gatekeeper'));
    expect(pointer.runId).not.toBe(staleRunId);
    expect(pointer.bundleCount).toBe(0);
  });

  it('leaves the previous failure pointer untouched when an interrupted run has no failures', () => {
    const rootDir = makeTempDir();
    fs.writeFileSync(path.join(rootDir, '.gitignore'), '.gatekeeper/\n');
    const staleRunId = 'run-2026-12-28-00-00-00-000-stale';
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: staleRunId,
      timestamp: '2026-12-28T00:00:00.000Z',
      bundles: [],
    });

    const reporter = new HealGateReporter({ warn: () => {} });
    reporter.onBegin(makeConfig(rootDir), dummySuite);
    reporter.onTestEnd(
      makeTestCase(rootDir, { id: 'pass-1', title: 'passing test' }),
      makeResult({ retry: 0, status: 'passed', duration: 50 }),
    );
    reporter.onEnd({ status: 'interrupted' } as FullResult);

    const pointer = readLatestRunPointer(path.join(rootDir, '.gatekeeper'));
    expect(pointer.runId).toBe(staleRunId);
  });

  it('extracts trace.zip, finds deepest failing leaf step (ignoring After Hooks), redacts secrets, and writes JSONL + latest.json', () => {
    const rootDir = makeTempDir();
    const warnings: string[] = [];
    const reporter = new HealGateReporter({ warn: (m) => warnings.push(m) });

    const specAbs = path.join(rootDir, 'tests', 'checkout.spec.ts');
    const tracePath = path.join(GOLDEN_DIR, 'pw1.66-v10-graphql-200-errors.zip');

    const leafStep = makeStep('expect(locator).toBeVisible() failed', {
      category: 'expect',
      startTime: new Date(1798311526150),
      duration: 1500,
      error: { message: '\x1b[31mError: expect(locator).toBeVisible() failed\x1b[39m' },
      location: { file: specAbs, line: 28, column: 42 },
    });
    const parentStep = makeStep('submit checkout step', {
      category: 'test.step',
      startTime: new Date(1798311526100),
      duration: 1600,
      error: { message: 'parent saw error' },
      location: { file: specAbs, line: 20, column: 11 },
      steps: [leafStep],
    });
    const afterHook = makeStep('After Hooks', {
      category: 'hook',
      startTime: new Date(1798311527800),
      duration: 50,
      error: { message: 'hook cleanup noise' },
    });

    reporter.onBegin(makeConfig(rootDir, { current: 2, total: 3 }), dummySuite);
    reporter.onTestEnd(
      makeTestCase(rootDir, { file: specAbs, retries: 0 }),
      makeResult({
        retry: 0,
        status: 'failed',
        duration: 1850,
        startTime: new Date(1798311526000),
        errors: [
          {
            message: '\x1b[31mTimeoutError\x1b[39m: button not visible',
            stack: 'at tests/checkout.spec.ts:28:42',
            location: { file: specAbs, line: 28, column: 42 },
          },
        ],
        steps: [parentStep, afterHook],
        attachments: [
          { name: 'trace', contentType: 'application/zip', path: tracePath },
          {
            name: 'screenshot',
            contentType: 'image/png',
            path: path.join(rootDir, 'test-results', 'shot.png'),
          },
        ],
      }),
    );
    reporter.onEnd(dummyFullResult);

    const storeDir = path.join(rootDir, '.gatekeeper');
    const { pointer, bundles } = readRunBundles(storeDir);
    expect(pointer?.shard).toEqual({ current: 2, total: 3 });
    expect(bundles).toHaveLength(1);

    const bundle = bundles[0];
    expect(bundle).toBeDefined();
    if (!bundle) return;
    expect(bundle.status).toBe('failed');
    expect(bundle.test.file).toBe('tests/checkout.spec.ts');
    expect(bundle.test.absoluteFile).toBe(specAbs.replaceAll('\\', '/'));
    expect(bundle.attempts[0]?.errors[0]?.message).toBe('TimeoutError: button not visible');
    // Deepest failing leaf step (not parent, not After Hooks)
    expect(bundle.failingStep?.title).toBe('expect(locator).toBeVisible() failed');
    expect(bundle.failingStep?.location).toEqual({
      file: 'tests/checkout.spec.ts',
      absoluteFile: specAbs.replaceAll('\\', '/'),
      line: 28,
      column: 42,
    });
    expect(bundle.signals.source).toBe('trace');
    expect(bundle.signals.traceCapabilities.parserVersion).toBe(10);
    expect(bundle.signals.screenshotPath).toBe('test-results/shot.png');
    expect(
      bundle.signals.networkEvents.some((e) => e.responseBody?.includes('Inventory lock failed')),
    ).toBe(true);

    // Zero secret canaries on disk!
    expect(pointer).toBeDefined();
    if (!pointer) return;
    const rawJsonl = fs.readFileSync(path.join(storeDir, pointer.file), 'utf8');
    expect(rawJsonl).not.toContain('CANARY_JWT.aaa.bbb');
    expect(rawJsonl).not.toContain('CANARY_SECRET_SESSION');
    expect(bundle.redactionSummary.totalRedactions).toBeGreaterThan(0);

    // One-time .gitignore tip emitted (at most 1 message), never creates .gitignore
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/\.gitignore/i);
    expect(fs.existsSync(path.join(rootDir, '.gitignore'))).toBe(false);

    // Second run in the same repo must NOT repeat the .gitignore tip
    const warningsRun2: string[] = [];
    const reporter2 = new HealGateReporter({ warn: (m) => warningsRun2.push(m) });
    reporter2.onBegin(makeConfig(rootDir), dummySuite);
    reporter2.onTestEnd(
      makeTestCase(rootDir, { file: specAbs, retries: 0 }),
      makeResult({
        retry: 0,
        status: 'failed',
        errors: [{ message: 'failed again' }],
        attachments: [{ name: 'trace', contentType: 'application/zip', path: tracePath }],
      }),
    );
    reporter2.onEnd(dummyFullResult);
    expect(warningsRun2).toHaveLength(0);
  });

  it('records flaky tests (failed retry 0 then passed retry 1) with status "flaky" and full attempts[]', () => {
    const rootDir = makeTempDir();
    fs.writeFileSync(path.join(rootDir, '.gitignore'), '.gatekeeper/\n');
    const reporter = new HealGateReporter({ warn: () => {} });
    const tc = makeTestCase(rootDir, { id: 'flaky-1', retries: 1 });

    reporter.onBegin(makeConfig(rootDir), dummySuite);
    reporter.onTestEnd(
      tc,
      makeResult({
        retry: 0,
        status: 'failed',
        duration: 2100,
        errors: [{ message: 'Transient network flake' }],
      }),
    );
    reporter.onTestEnd(
      tc,
      makeResult({
        retry: 1,
        status: 'passed',
        duration: 400,
        errors: [],
      }),
    );
    reporter.onEnd({ status: 'passed' } as FullResult);

    const { bundles } = readRunBundles(path.join(rootDir, '.gatekeeper'));
    expect(bundles).toHaveLength(1);
    expect(bundles[0]?.status).toBe('flaky');
    expect(bundles[0]?.attempts).toHaveLength(2);
    expect(bundles[0]?.attempts[0]?.status).toBe('failed');
    expect(bundles[0]?.attempts[1]?.status).toBe('passed');
  });

  it('emits source "error-only" with actionable retain-on-failure warning when no trace is attached', () => {
    const rootDir = makeTempDir();
    fs.writeFileSync(path.join(rootDir, '.gitignore'), '.gatekeeper/\n');
    const warnings: string[] = [];
    const reporter = new HealGateReporter({ warn: (m) => warnings.push(m) });

    reporter.onBegin(makeConfig(rootDir), dummySuite);
    reporter.onTestEnd(
      makeTestCase(rootDir),
      makeResult({
        retry: 0,
        status: 'timedOut',
        errors: [{ message: 'Test timeout of 30000ms exceeded.' }],
        attachments: [
          {
            name: 'error-context',
            contentType: 'text/markdown',
            body: Buffer.from('# Page snapshot\n\n```yaml\n- main:\n  - button "Retry"\n```\n'),
          },
        ],
      }),
    );
    reporter.onEnd(dummyFullResult);

    const { bundles } = readRunBundles(path.join(rootDir, '.gatekeeper'));
    expect(bundles).toHaveLength(1);
    expect(bundles[0]?.status).toBe('timedOut');
    expect(bundles[0]?.signals.source).toBe('error-only');
    expect(
      bundles[0]?.signals.traceCapabilities.warnings.some((w) =>
        w.includes("trace: 'retain-on-failure'"),
      ),
    ).toBe(true);
    // Still opportunistically captures error-context even without trace.zip
    expect(bundles[0]?.signals.domContext?.format).toBe('aria-yaml');
    expect(bundles[0]?.signals.domContext?.content).toContain('button "Retry"');

    // Concise tip emitted once
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("trace: 'retain-on-failure'");
  });

  it('never throws on corrupt/truncated traces, missing trace paths, or unwritable outputDir', () => {
    const rootDir = makeTempDir();
    fs.writeFileSync(path.join(rootDir, '.gitignore'), '.gatekeeper/\n');

    // 1. Truncated ZIP + missing trace path
    const reporter1 = new HealGateReporter({ warn: () => {} });
    reporter1.onBegin(makeConfig(rootDir), dummySuite);
    reporter1.onTestEnd(
      makeTestCase(rootDir, { id: 'corrupt-1' }),
      makeResult({
        retry: 0,
        status: 'failed',
        errors: [{ message: 'Failed with truncated zip' }],
        attachments: [
          {
            name: 'trace',
            contentType: 'application/zip',
            path: path.join(GOLDEN_DIR, 'corrupt-truncated-no-eocd.zip'),
          },
        ],
      }),
    );
    reporter1.onTestEnd(
      makeTestCase(rootDir, { id: 'missing-path-1' }),
      makeResult({
        retry: 0,
        status: 'failed',
        errors: [{ message: 'Trace path vanished' }],
        attachments: [
          {
            name: 'trace',
            contentType: 'application/zip',
            path: path.join(rootDir, 'does-not-exist-trace.zip'),
          },
        ],
      }),
    );
    expect(() => reporter1.onEnd(dummyFullResult)).not.toThrow();

    const { bundles } = readRunBundles(path.join(rootDir, '.gatekeeper'));
    expect(bundles).toHaveLength(2);
    expect(bundles.find((b) => b.test.id === 'corrupt-1')?.signals.source).toBe('trace');
    expect(bundles.find((b) => b.test.id === 'missing-path-1')?.signals.source).toBe('error-only');

    // 2. Unwritable outputDir (point outputDir at an existing regular file!)
    const blockingFile = path.join(rootDir, 'not-a-directory');
    fs.writeFileSync(blockingFile, 'block');
    const warnings: string[] = [];
    const reporter2 = new HealGateReporter({
      outputDir: blockingFile,
      warn: (m) => warnings.push(m),
    });
    reporter2.onBegin(makeConfig(rootDir), dummySuite);
    reporter2.onTestEnd(
      makeTestCase(rootDir, { id: 'unwritable-1' }),
      makeResult({ retry: 0, status: 'failed', errors: [{ message: 'boom' }] }),
    );
    expect(() => reporter2.onEnd(dummyFullResult)).not.toThrow();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/\[healgate\]/i);
  });

  it('writes .gatekeeper/ at project root (configFile dir) rather than testDir when testDir is ./tests', () => {
    const repoRoot = makeTempDir();
    const testsDir = path.join(repoRoot, 'tests');
    const specAbs = path.join(testsDir, 'rename-drift.spec.ts');
    fs.mkdirSync(testsDir, { recursive: true });
    fs.writeFileSync(path.join(repoRoot, '.gitignore'), '.gatekeeper/\n');

    const reporter = new HealGateReporter({ warn: () => {} });
    const configWithTestDir = {
      rootDir: testsDir, // Playwright sets config.rootDir to resolved testDir
      configFile: path.join(repoRoot, 'playwright.config.ts'),
      version: '1.66.1',
      shard: null,
    } as unknown as FullConfig;

    reporter.onBegin(configWithTestDir, dummySuite);
    reporter.onTestEnd(
      makeTestCase(repoRoot, { id: 'drift-1', file: specAbs, retries: 1 }),
      makeResult({
        retry: 0,
        status: 'failed',
        errors: [{ message: 'Timeout' }],
        steps: [
          makeStep("locator.getByRole('button', { name: 'Submit' }).click()", {
            error: { message: 'Timeout' },
            location: { file: specAbs, line: 5, column: 55 },
          }),
        ],
      }),
    );
    reporter.onEnd(dummyFullResult);

    // Must write at <repo>/.gatekeeper/, NOT <repo>/tests/.gatekeeper/
    expect(fs.existsSync(path.join(testsDir, '.gatekeeper'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, '.gatekeeper', 'latest.json'))).toBe(true);

    const { bundles } = readRunBundles(path.join(repoRoot, '.gatekeeper'));
    expect(bundles).toHaveLength(1);
    expect(bundles[0]?.rootDir).toBe(repoRoot.replaceAll('\\', '/'));
    expect(bundles[0]?.test.file).toBe('tests/rename-drift.spec.ts');
    expect(bundles[0]?.failingStep?.location?.file).toBe('tests/rename-drift.spec.ts');
  });
});
