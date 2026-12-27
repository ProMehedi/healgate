import { type FailureBundle, SCHEMA_VERSION } from '@healgate/core';
import { describe, expect, it, vi } from 'vitest';
import { checkFlakeStage, MAX_REPRO_TIMEOUT_MS, type ReproInvocation } from '../src/index.js';

function makeBundle(overrides: Partial<FailureBundle> = {}): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: 'run-1',
    timestamp: '2026-12-27T02:20:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: 'v20.19.0',
    rootDir: '/workspace/app',
    retriesConfigured: 0,
    test: {
      id: 'checkout-1',
      title: 'submits order',
      titlePath: ['checkout.spec.ts', 'submits order'],
      file: 'tests/checkout.spec.ts',
      absoluteFile: '/workspace/app/tests/checkout.spec.ts',
      line: 24,
      column: 5,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1800,
        startTime: 1798316000000,
        errors: [{ message: 'TimeoutError: locator.click: Timeout 1500ms exceeded.' }],
      },
    ],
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
      networkEvents: [],
      consoleEvents: [],
      pageErrors: [],
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    ...overrides,
  };
}

describe('Stage 1 flake and infra check (checkFlakeStage)', () => {
  it('immediately classifies retry-recovered bundles as FLAKE without extra re-runs', async () => {
    const runner = vi.fn();
    const bundle = makeBundle({
      status: 'flaky',
      retriesConfigured: 1,
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 2000,
          startTime: 1798316000000,
          errors: [{ message: 'transient timeout' }],
        },
        {
          retry: 1,
          status: 'passed',
          durationMs: 400,
          startTime: 1798316003000,
          errors: [],
        },
      ],
    });

    const res = await checkFlakeStage(bundle, { runner });
    expect(res.outcome).toBe('FLAKE');
    expect(res.reproRan).toBe(false);
    expect(runner).not.toHaveBeenCalled();
    expect(res.evidenceIds.length).toBeGreaterThan(0);
  });

  it('classifies retriesConfigured > 0 with all failed attempts as DETERMINISTIC without re-running', async () => {
    const runner = vi.fn();
    const bundle = makeBundle({
      retriesConfigured: 2,
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 1500,
          startTime: 1000,
          errors: [{ message: 'fail' }],
        },
        {
          retry: 1,
          status: 'failed',
          durationMs: 1500,
          startTime: 3000,
          errors: [{ message: 'fail' }],
        },
        {
          retry: 2,
          status: 'failed',
          durationMs: 1500,
          startTime: 5000,
          errors: [{ message: 'fail' }],
        },
      ],
    });

    const res = await checkFlakeStage(bundle, { runner });
    expect(res.outcome).toBe('DETERMINISTIC');
    expect(res.reproRan).toBe(false);
    expect(runner).not.toHaveBeenCalled();
  });

  it('honors --no-repro when retriesConfigured === 0', async () => {
    const runner = vi.fn();
    const res = await checkFlakeStage(makeBundle(), { noRepro: true, runner });
    expect(res.outcome).toBe('SKIPPED_REPRO');
    expect(res.reproRan).toBe(false);
    expect(runner).not.toHaveBeenCalled();
  });

  it('runs one isolated re-run targeting <file>:<line>, --project, --retries=0, capped <= 120s', async () => {
    expect(MAX_REPRO_TIMEOUT_MS).toBe(120_000);
    const invocations: ReproInvocation[] = [];

    const passRes = await checkFlakeStage(makeBundle(), {
      cwd: '/workspace/app',
      timeoutMs: 300_000, // must clamp to 120_000
      runner: async (inv) => {
        invocations.push(inv);
        return { exitCode: 0, timedOut: false };
      },
    });

    expect(passRes.outcome).toBe('FLAKE');
    expect(passRes.reproRan).toBe(true);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.args).toEqual([
      'test',
      'tests/checkout.spec.ts:24',
      '--project',
      'chromium',
      '--retries=0',
      '--reporter=line',
    ]);
    expect(invocations[0]?.timeoutMs).toBe(120_000);
    expect(invocations[0]?.env.HEALGATE_REPRO).toBe('1');

    const failRes = await checkFlakeStage(makeBundle(), {
      runner: async () => ({ exitCode: 1, timedOut: false }),
    });
    expect(failRes.outcome).toBe('DETERMINISTIC');
    expect(failRes.reproRan).toBe(true);
  });

  it('detects infra crashes (Target crashed, ECONNREFUSED) before running repro', async () => {
    const runner = vi.fn();

    const crashed = makeBundle({
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 300,
          startTime: 1000,
          errors: [{ message: 'Error: page.click: Target crashed' }],
        },
      ],
    });
    const res1 = await checkFlakeStage(crashed, { runner });
    expect(res1.outcome).toBe('INFRA_ERROR');
    expect(runner).not.toHaveBeenCalled();

    const refused = makeBundle({
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 200,
          startTime: 1000,
          errors: [
            { message: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3000/' },
          ],
        },
      ],
    });
    const res2 = await checkFlakeStage(refused, { runner });
    expect(res2.outcome).toBe('INFRA_ERROR');
    expect(runner).not.toHaveBeenCalled();
  });
});
