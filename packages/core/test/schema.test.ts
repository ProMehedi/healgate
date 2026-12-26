import { describe, expect, it } from 'vitest';
import {
  assertFailureBundle,
  assertLatestRunPointer,
  type FailureBundle,
  isFailureBundle,
  isLatestRunPointer,
  type LatestRunPointer,
  parseFailureBundleJsonl,
  SCHEMA_VERSION,
  SchemaValidationError,
  serializeFailureBundleJsonl,
} from '../src/index.js';

function makeValidBundle(overrides: Partial<FailureBundle> = {}): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: '2026-12-27T01-55-00-000Z-a1b2c3',
    timestamp: '2026-12-27T01:55:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: 'v20.19.0',
    rootDir: '/workspace/app',
    retriesConfigured: 1,
    test: {
      id: 'checkout-spec-submit-order',
      title: 'submits order',
      titlePath: ['checkout.spec.ts', 'Checkout', 'submits order'],
      file: 'tests/checkout.spec.ts',
      absoluteFile: '/workspace/app/tests/checkout.spec.ts',
      line: 24,
      column: 7,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 5120,
        startTime: 1798314900000,
        errors: [
          {
            message:
              "TimeoutError: locator.click: Timeout 5000ms exceeded.\nwaiting for getByRole('button', { name: 'Pay now' })",
            stack: 'TimeoutError: ...\n    at tests/checkout.spec.ts:28:53',
            location: {
              file: 'tests/checkout.spec.ts',
              absoluteFile: '/workspace/app/tests/checkout.spec.ts',
              line: 28,
              column: 53,
            },
          },
        ],
      },
    ],
    failingStep: {
      title: "locator.getByRole('button', { name: 'Pay now' }).click()",
      category: 'pw:api',
      startTime: 1798314900100,
      endTime: 1798314905100,
      errorMessage: 'Timeout 5000ms exceeded.',
      location: {
        file: 'tests/checkout.spec.ts',
        absoluteFile: '/workspace/app/tests/checkout.spec.ts',
        line: 28,
        column: 53,
      },
    },
    signals: {
      source: 'trace',
      traceCapabilities: {
        found: true,
        hasNetwork: true,
        hasBodies: true,
        bodiesTruncated: false,
        hasConsole: true,
        hasDomSnapshot: true,
        parserVersion: 10,
        warnings: [],
      },
      counts: {
        totalNetwork: 14,
        totalConsoleErrors: 1,
        totalPageErrors: 0,
      },
      networkEvents: [
        {
          url: 'http://127.0.0.1:4173/api/graphql',
          origin: 'http://127.0.0.1:4173',
          method: 'POST',
          status: 200,
          resourceType: 'fetch',
          mimeType: 'application/json',
          startTime: 1798314900200,
          durationMs: 42,
          responseBody: '{"errors":[{"message":"Insufficient funds"}]}',
          bodyTruncated: false,
          inFailingWindow: true,
        },
        {
          url: 'http://127.0.0.1:4173/api/cancel',
          origin: 'http://127.0.0.1:4173',
          method: 'POST',
          status: -1,
          resourceType: 'fetch',
          startTime: 1798314900300,
          failureText: 'net::ERR_ABORTED',
          inFailingWindow: true,
        },
      ],
      consoleEvents: [
        {
          type: 'error',
          text: 'Checkout failed',
          timestamp: 1798314900250,
          location: {
            url: 'http://127.0.0.1:4173/assets/checkout.js',
            lineNumber: 120,
            columnNumber: 14,
          },
          inFailingWindow: true,
        },
      ],
      pageErrors: [],
      domContext: {
        url: 'http://127.0.0.1:4173/checkout',
        title: 'Checkout',
        format: 'aria-yaml',
        content: '- main:\n  - button "Complete purchase"',
        nodeCount: 48,
        previousNodeCount: 50,
      },
      tracePath: 'test-results/checkout-submits-order/trace.zip',
      screenshotPath: 'test-results/checkout-submits-order/test-failed-1.png',
    },
    redactionSummary: {
      totalRedactions: 2,
      ruleCounts: {
        'header:authorization': 1,
        'header:set-cookie': 1,
      },
    },
    ...overrides,
  };
}

describe('FailureBundle schema validation (schemaVersion 1)', () => {
  it('accepts a full trace-backed FailureBundle with shard metadata', () => {
    const bundle = makeValidBundle({ shard: { current: 2, total: 4 } });
    expect(assertFailureBundle(bundle)).toEqual(bundle);
    expect(isFailureBundle(bundle)).toBe(true);
  });

  it('accepts a minimal error-only FailureBundle without trace or failingStep', () => {
    const bundle = makeValidBundle({
      failingStep: undefined,
      signals: {
        source: 'error-only',
        traceCapabilities: {
          found: false,
          hasNetwork: false,
          hasBodies: false,
          bodiesTruncated: false,
          hasConsole: false,
          hasDomSnapshot: false,
          parserVersion: null,
          warnings: ["No trace.zip found. Enable use: { trace: 'retain-on-failure' }."],
        },
        counts: {
          totalNetwork: 0,
          totalConsoleErrors: 0,
          totalPageErrors: 0,
        },
        networkEvents: [],
        consoleEvents: [],
        pageErrors: [],
      },
      redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    });

    expect(assertFailureBundle(bundle)).toEqual(bundle);
  });

  it('accepts a flaky FailureBundle with failed attempt 0 and passed attempt 1', () => {
    const bundle = makeValidBundle({
      status: 'flaky',
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 3100,
          startTime: 1798314900000,
          errors: [{ message: 'Transient timeout' }],
        },
        {
          retry: 1,
          status: 'passed',
          durationMs: 850,
          startTime: 1798314904000,
          errors: [],
        },
      ],
    });

    expect(assertFailureBundle(bundle).status).toBe('flaky');
  });

  it('rejects unknown or mismatched schemaVersion with an actionable SchemaValidationError', () => {
    const future = { ...makeValidBundle(), schemaVersion: 2 };
    expect(() => assertFailureBundle(future)).toThrow(SchemaValidationError);
    expect(() => assertFailureBundle(future)).toThrow(/Unsupported schemaVersion 2.*supported: 1/i);
    expect(isFailureBundle(future)).toBe(false);

    const legacy = { ...makeValidBundle(), schemaVersion: 0 };
    expect(() => assertFailureBundle(legacy)).toThrow(/Unsupported schemaVersion 0/i);

    const missing = { ...makeValidBundle() } as Record<string, unknown>;
    delete missing.schemaVersion;
    expect(() => assertFailureBundle(missing)).toThrow(/schemaVersion/i);
  });

  it('rejects invalid statuses, retries, shards, and nested signal shapes with field paths', () => {
    expect(() => assertFailureBundle({ ...makeValidBundle(), status: 'passed' })).toThrow(/status/);
    expect(() => assertFailureBundle({ ...makeValidBundle(), retriesConfigured: -1 })).toThrow(
      /retriesConfigured/,
    );
    expect(() =>
      assertFailureBundle({ ...makeValidBundle(), shard: { current: 5, total: 4 } }),
    ).toThrow(/shard/);
    expect(() => assertFailureBundle({ ...makeValidBundle(), attempts: [] })).toThrow(/attempts/);

    const badDom = makeValidBundle();
    badDom.signals = {
      ...badDom.signals,
      domContext: {
        url: 'http://127.0.0.1:4173/',
        format: 'raw-html' as 'aria-yaml',
        content: '<div></div>',
      },
    };
    expect(() => assertFailureBundle(badDom)).toThrow(/signals\.domContext\.format/);

    const badRedaction = makeValidBundle({
      redactionSummary: { totalRedactions: -1, ruleCounts: {} },
    });
    expect(() => assertFailureBundle(badRedaction)).toThrow(/redactionSummary\.totalRedactions/);

    const badRuleCount = makeValidBundle({
      redactionSummary: { totalRedactions: 1, ruleCounts: { jwt: 1.5 } },
    });
    expect(() => assertFailureBundle(badRuleCount)).toThrow(/redactionSummary\.ruleCounts\.jwt/);
  });

  it('round-trips JSONL serialization and reports line numbers on malformed JSONL', () => {
    const b1 = makeValidBundle({ runId: 'run-1' });
    const b2 = makeValidBundle({ runId: 'run-2', status: 'timedOut' });
    const serialized = serializeFailureBundleJsonl([b1, b2]);

    expect(serialized.endsWith('\n')).toBe(true);
    expect(parseFailureBundleJsonl(`${serialized}\n   \n`)).toEqual([b1, b2]);

    const brokenJson = `${JSON.stringify(b1)}\n{not-json}\n`;
    expect(() => parseFailureBundleJsonl(brokenJson)).toThrow(/line 2/i);

    const badVersionLine = `${JSON.stringify(b1)}\n${JSON.stringify({ ...b2, schemaVersion: 99 })}\n`;
    expect(() => parseFailureBundleJsonl(badVersionLine)).toThrow(/line 2.*schemaVersion 99/i);
  });
});

describe('LatestRunPointer validation (latest.json)', () => {
  const validPointer: LatestRunPointer = {
    schemaVersion: SCHEMA_VERSION,
    runId: '2026-12-27T01-55-00-000Z-a1b2c3',
    timestamp: '2026-12-27T01:55:00.000Z',
    file: 'runs/2026-12-27T01-55-00-000Z-a1b2c3.jsonl',
    bundleCount: 3,
  };

  it('accepts a valid latest.json pointer', () => {
    expect(assertLatestRunPointer(validPointer)).toEqual(validPointer);
    expect(isLatestRunPointer(validPointer)).toBe(true);
  });

  it('rejects unsupported schemaVersion and path traversal in file', () => {
    expect(() => assertLatestRunPointer({ ...validPointer, schemaVersion: 2 })).toThrow(
      /Unsupported schemaVersion 2/,
    );
    expect(() => assertLatestRunPointer({ ...validPointer, file: '../secret.jsonl' })).toThrow(
      /file/,
    );
    expect(() =>
      assertLatestRunPointer({ ...validPointer, file: 'runs/../../escape.jsonl' }),
    ).toThrow(/file/);
    expect(() => assertLatestRunPointer({ ...validPointer, file: '/etc/passwd' })).toThrow(/file/);
    expect(() => assertLatestRunPointer({ ...validPointer, file: 'runs\\win.jsonl' })).toThrow(
      /file/,
    );
    expect(isLatestRunPointer({ ...validPointer, file: '../bad.jsonl' })).toBe(false);
  });
});
