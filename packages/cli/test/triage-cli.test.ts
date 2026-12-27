import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type FailureBundle, SCHEMA_VERSION, stripAnsi, writeRunBundles } from '@healgate/core';
import { afterEach, describe, expect, it } from 'vitest';
import { loadGatekeeperConfig, runCli } from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-cli-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createIo(options: { isTTY?: boolean; env?: Record<string, string | undefined> } = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (chunk: string) => {
        stdout += chunk;
      },
      stderr: (chunk: string) => {
        stderr += chunk;
      },
      isTTY: options.isTTY ?? false,
      env: options.env ?? {},
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

function writeSampleSpec(rootDir: string): string {
  const specPath = path.join(rootDir, 'tests', 'checkout.spec.ts');
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(
    specPath,
    [
      "import { test, expect } from '@playwright/test';",
      "test('checkout', async ({ page }) => {",
      "  await page.getByRole('button', { name: 'Pay now' }).click();",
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
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: '2026-12-27T09-20-00-000Z-cli1',
    timestamp: '2026-12-27T09:20:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: process.version,
    rootDir: rootDir.replaceAll('\\', '/'),
    retriesConfigured: 1,
    test: {
      id: 'checkout-1',
      title: 'submits checkout',
      titlePath: ['checkout.spec.ts', 'submits checkout'],
      file: 'tests/checkout.spec.ts',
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
        errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Pay now' })" }],
      },
    ],
    failingStep: {
      title: "locator.getByRole('button', { name: 'Pay now' }).click()",
      startTime: 1100,
      endTime: 2600,
      errorMessage: 'Timeout 1500ms exceeded.',
      location: {
        file: 'tests/checkout.spec.ts',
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
        content: '- main:\n  - button "Complete purchase"',
        nodeCount: 20,
        previousNodeCount: 20,
      },
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    ...overrides,
  };
}

describe('healgate triage CLI (Step 1.7)', () => {
  it('returns exit 1 on APP_ERROR, supports --json, --explain, --verbose, --run-id, and --input', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSampleSpec(rootDir);
    const storeDir = path.join(rootDir, '.gatekeeper');
    const runId = '2026-12-27T09-20-00-000Z-app1';

    const boomBundle = makeBundle(rootDir, specPath, { runId });
    boomBundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/checkout',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });

    const written = writeRunBundles({
      storeDir,
      runId,
      timestamp: '2026-12-27T09:20:00.000Z',
      bundles: [boomBundle],
    });

    // 1. Default triage via latest.json (non-TTY -> no ANSI escape codes)
    const run1 = createIo({ isTTY: false });
    const code1 = await runCli(['triage', '--cwd', rootDir, '--no-repro'], run1.io);
    expect(code1).toBe(1);
    expect(run1.getStdout()).toContain('[APP_ERROR]');
    expect(run1.getStdout()).toContain('network[1]');
    expect(run1.getStdout()).toContain('• network[1]: POST http://127.0.0.1:4311/api/checkout');
    expect(run1.getStdout()).toBe(stripAnsi(run1.getStdout()));

    // 2. --json mode outputs valid machine-readable TriageReport
    const runJson = createIo();
    const codeJson = await runCli(
      ['triage', '--cwd', rootDir, '--run-id', runId, '--no-repro', '--json'],
      runJson.io,
    );
    expect(codeJson).toBe(1);
    const parsed = JSON.parse(runJson.getStdout()) as {
      counts: Record<string, number>;
      clusters: Array<{ verdict: string; evidenceIds: string[] }>;
    };
    expect(parsed.counts.APP_ERROR).toBe(1);
    expect(parsed.clusters[0]?.verdict).toBe('APP_ERROR');
    expect(parsed.clusters[0]?.evidenceIds).toContain('network[1]');

    // 3. --explain & --verbose via --input
    const runExplain = createIo();
    const codeExplain = await runCli(
      [
        'triage',
        '--cwd',
        rootDir,
        '--input',
        written.runFile,
        '--no-repro',
        '--explain',
        '--verbose',
      ],
      runExplain.io,
    );
    expect(codeExplain).toBe(1);
    expect(runExplain.getStdout()).toContain('Stage 1 (Flake)');
    expect(runExplain.getStdout()).toContain('Stage 2a (Signals)');
    expect(runExplain.getStdout()).toContain('Stage 3 (Verdict)');
  });

  it('returns exit 0 when only FLAKE verdicts are present', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSampleSpec(rootDir);
    const storeDir = path.join(rootDir, '.gatekeeper');
    const runId = '2026-12-27T09-20-00-000Z-flk1';

    const flaky = makeBundle(rootDir, specPath, {
      runId,
      status: 'flaky',
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 1200,
          startTime: 1000,
          errors: [{ message: 'transient' }],
        },
        { retry: 1, status: 'passed', durationMs: 400, startTime: 3000, errors: [] },
      ],
    });
    writeRunBundles({
      storeDir,
      runId,
      timestamp: '2026-12-27T09:20:00.000Z',
      bundles: [flaky],
    });

    const out = createIo();
    const code = await runCli(['triage', '--cwd', rootDir, '--no-repro'], out.io);
    expect(code).toBe(0);
    expect(out.getStdout()).toContain('[FLAKE]');
  });

  it('respects NO_COLOR even on TTY and emits color badges on TTY without NO_COLOR', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSampleSpec(rootDir);
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: '2026-12-27T09-20-00-000Z-clr1',
      timestamp: '2026-12-27T09:20:00.000Z',
      bundles: [
        makeBundle(rootDir, specPath, {
          status: 'flaky',
          attempts: [
            { retry: 0, status: 'failed', durationMs: 100, startTime: 1000, errors: [] },
            { retry: 1, status: 'passed', durationMs: 100, startTime: 2000, errors: [] },
          ],
        }),
      ],
    });

    const withColor = createIo({ isTTY: true, env: {} });
    await runCli(['triage', '--cwd', rootDir, '--no-repro'], withColor.io);
    expect(withColor.getStdout()).not.toBe(stripAnsi(withColor.getStdout()));

    const noColor = createIo({ isTTY: true, env: { NO_COLOR: '1' } });
    await runCli(['triage', '--cwd', rootDir, '--no-repro'], noColor.io);
    expect(noColor.getStdout()).toBe(stripAnsi(noColor.getStdout()));
  });

  it('loads gatekeeper.config.json and gatekeeper.config.ts (applying ignoredEndpoints and redactPatterns)', async () => {
    const rootDir = makeTempDir();
    const specPath = writeSampleSpec(rootDir);

    // 1. JSON config
    const jsonCfgPath = path.join(rootDir, 'gatekeeper.config.json');
    fs.writeFileSync(
      jsonCfgPath,
      JSON.stringify({
        appOrigins: ['https://api.example.com'],
        ignoredEndpoints: ['/api/noisy-healthcheck'],
        redactPatterns: ['CORP_SECRET_\\d+'],
        redactKeys: ['corpToken'],
        retentionRuns: 10,
      }),
    );
    const loadedJson = await loadGatekeeperConfig(rootDir);
    expect(loadedJson.config.appOrigins).toEqual(['https://api.example.com']);
    expect(loadedJson.config.ignoredEndpoints).toEqual(['/api/noisy-healthcheck']);
    expect(loadedJson.config.retentionRuns).toBe(10);

    // 2. TypeScript config via explicit --config
    const tsCfgPath = path.join(rootDir, 'custom.gatekeeper.config.ts');
    fs.writeFileSync(
      tsCfgPath,
      [
        'export default {',
        "  ignoredEndpoints: ['/api/noisy-500'],",
        '  redactPatterns: [/CUSTOM_LEAK_\\d+/g],',
        '};',
        '',
      ].join('\n'),
    );

    const bundle = makeBundle(rootDir, specPath, {
      status: 'flaky',
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 100,
          startTime: 1000,
          errors: [{ message: 'CUSTOM_LEAK_9999' }],
        },
        { retry: 1, status: 'passed', durationMs: 100, startTime: 2000, errors: [] },
      ],
    });
    bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/noisy-500',
      origin: 'http://127.0.0.1:4311',
      method: 'GET',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });
    writeRunBundles({
      storeDir: path.join(rootDir, '.gatekeeper'),
      runId: '2026-12-27T09-20-00-000Z-cfg1',
      timestamp: '2026-12-27T09:20:00.000Z',
      bundles: [bundle],
    });

    const out = createIo();
    const code = await runCli(
      ['triage', '--cwd', rootDir, '--config', tsCfgPath, '--no-repro', '--json'],
      out.io,
    );
    expect(code).toBe(0);
    expect(out.getStdout()).not.toContain('CUSTOM_LEAK_9999');
    const parsed = JSON.parse(out.getStdout()) as {
      verdicts: Array<{ stage2: { signals: { hasAppError: boolean } } }>;
    };
    expect(parsed.verdicts[0]?.stage2.signals.hasAppError).toBe(false);
  });

  it('returns exit 2 on usage errors, missing latest.json, or invalid config, and exit 0 on --help/--version', async () => {
    const emptyDir = makeTempDir();

    const help = createIo();
    expect(await runCli(['--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('healgate triage');

    const ver = createIo();
    expect(await runCli(['--version'], ver.io)).toBe(0);
    expect(ver.getStdout()).toContain('healgate');

    const badCmd = createIo();
    expect(await runCli(['fix'], badCmd.io)).toBe(2);
    expect(badCmd.getStderr()).toMatch(/v1|triage/i);

    const badFlag = createIo();
    expect(await runCli(['triage', '--bogus-flag'], badFlag.io)).toBe(2);

    const missingLatest = createIo();
    expect(await runCli(['triage', '--cwd', emptyDir], missingLatest.io)).toBe(2);
    expect(missingLatest.getStderr()).toMatch(/latest\.json|no triage bundles/i);

    const missingCfg = createIo();
    expect(
      await runCli(
        ['triage', '--cwd', emptyDir, '--config', path.join(emptyDir, 'missing.json')],
        missingCfg.io,
      ),
    ).toBe(2);
  });
});
