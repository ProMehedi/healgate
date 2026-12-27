import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractTraceSignals,
  type FailureBundle,
  type FailureSignals,
  SCHEMA_VERSION,
} from '@healgate/core';
import { describe, expect, it } from 'vitest';
import {
  classifyOrigin,
  classifySignals,
  DEFAULT_THIRD_PARTY_BLOCKLIST,
  getRegistrableDomain,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.resolve(__dirname, '..', '..', 'core', 'test', 'fixtures', 'golden');

function makeBundleWithSignals(
  signals: FailureSignals,
  overrides: Partial<FailureBundle> = {},
): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: 'sig-test',
    timestamp: '2026-12-27T02:20:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: 'v20.19.0',
    rootDir: '/workspace/app',
    retriesConfigured: 0,
    test: {
      id: 't1',
      title: 'checkout happy path',
      titlePath: ['checkout.spec.ts', 'checkout happy path'],
      file: 'tests/checkout.spec.ts',
      absoluteFile: '/workspace/app/tests/checkout.spec.ts',
      line: 10,
      column: 5,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1500,
        startTime: 1798316000000,
        errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Submit' })" }],
      },
    ],
    signals,
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    ...overrides,
  };
}

function makeEmptySignals(overrides: Partial<FailureSignals> = {}): FailureSignals {
  return {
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
    counts: { totalNetwork: 0, totalConsoleErrors: 0, totalPageErrors: 0 },
    networkEvents: [],
    consoleEvents: [],
    pageErrors: [],
    domContext: {
      url: 'https://app.acme.com/checkout',
      format: 'aria-yaml',
      content: '- main:\n  - button "Pay now"',
      nodeCount: 20,
      previousNodeCount: 20,
    },
    ...overrides,
  };
}

describe('origin classification (origins.ts)', () => {
  it('computes eTLD+1 cleanly for standard domains, multi-part suffixes, and loopback/IP hosts', () => {
    expect(getRegistrableDomain('api.acme.com')).toBe('acme.com');
    expect(getRegistrableDomain('app.shop.co.uk')).toBe('shop.co.uk');
    expect(getRegistrableDomain('my-app.vercel.app')).toBe('my-app.vercel.app');
    expect(getRegistrableDomain('127.0.0.1')).toBe('127.0.0.1');
    expect(getRegistrableDomain('localhost')).toBe('localhost');
  });

  it('classifies same-origin, loopback sibling ports, same eTLD+1, third-party blocklist, and user overrides', () => {
    expect(DEFAULT_THIRD_PARTY_BLOCKLIST.length).toBeGreaterThan(10);

    // Loopback sibling port (127.0.0.1:4310 UI -> 127.0.0.1:4311 API)
    expect(
      classifyOrigin({
        url: 'http://127.0.0.1:4311/boom',
        origin: 'http://127.0.0.1:4311',
        pageOrigin: 'http://127.0.0.1:4310',
      }).kind,
    ).toBe('app');

    // Same eTLD+1
    expect(
      classifyOrigin({
        url: 'https://api.acme.com/v1/orders',
        origin: 'https://api.acme.com',
        pageOrigin: 'https://app.acme.com',
      }).kind,
    ).toBe('app');

    // Separate apps on shared PaaS suffix must NOT share eTLD+1
    expect(
      classifyOrigin({
        url: 'https://other-tenant.vercel.app/img.png',
        origin: 'https://other-tenant.vercel.app',
        pageOrigin: 'https://my-app.vercel.app',
      }).kind,
    ).toBe('external');

    // Transparent third-party blocklist
    expect(
      classifyOrigin({
        url: 'https://o123.ingest.sentry.io/api/1/envelope/',
        origin: 'https://o123.ingest.sentry.io',
        pageOrigin: 'https://app.acme.com',
      }).kind,
    ).toBe('third-party');

    // User appOrigins overrides external/third-party, ignoredOrigins/ignoredEndpoints overrides app
    expect(
      classifyOrigin({
        url: 'https://api.partner-backend.dev/graphql',
        origin: 'https://api.partner-backend.dev',
        pageOrigin: 'https://app.acme.com',
        appOrigins: ['https://api.partner-backend.dev'],
      }).kind,
    ).toBe('app');

    expect(
      classifyOrigin({
        url: 'https://api.acme.com/v1/telemetry',
        origin: 'https://api.acme.com',
        pageOrigin: 'https://app.acme.com',
        ignoredEndpoints: ['/v1/telemetry'],
      }).kind,
    ).toBe('ignored');
  });
});

describe('Stage 2a signal classifier (signals.ts)', () => {
  it('flags app-origin 5xx, GraphQL 200 errors[], RSC Flight errors, pageerror, and Error Boundary heuristic on real golden fixtures', () => {
    const loadGolden = (name: string) =>
      extractTraceSignals(new Uint8Array(fs.readFileSync(path.join(GOLDEN_DIR, name)))).signals;

    // 1. Second-origin 500 (loopback sibling port)
    const boomRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-second-origin-500.zip')),
    );
    expect(boomRes.hasAppError).toBe(true);
    expect(
      boomRes.appErrors.some(
        (e) => e.kind === 'NETWORK_5XX' && e.evidenceId.startsWith('network['),
      ),
    ).toBe(true);

    // 2. GraphQL 200 non-empty errors[] (while ignoring errors: [])
    const gqlRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-graphql-200-errors.zip')),
    );
    expect(gqlRes.hasAppError).toBe(true);
    const gqlFindings = gqlRes.appErrors.filter((e) => e.kind === 'GRAPHQL_200_ERROR');
    expect(gqlFindings).toHaveLength(1);
    expect(gqlFindings[0]?.summary).toContain('Inventory lock failed');

    // 3. RSC Flight error frame
    const rscRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-rsc-flight-error.zip')),
    );
    expect(rscRes.hasAppError).toBe(true);
    expect(rscRes.appErrors.some((e) => e.kind === 'RSC_FLIGHT_ERROR')).toBe(true);

    // 4. Uncaught pageerror + fatal console.error
    const peRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-pageerror-and-console.zip')),
    );
    expect(peRes.hasAppError).toBe(true);
    expect(
      peRes.appErrors.some((e) => e.kind === 'PAGE_ERROR' && e.evidenceId === 'pageError[0]'),
    ).toBe(true);
    expect(peRes.appErrors.some((e) => e.kind === 'CONSOLE_ERROR')).toBe(true);

    // 5. Error Boundary heuristic (>=2 signals, explicitly labeled "heuristic")
    const ebRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-boundary-collapse.zip')),
    );
    expect(ebRes.hasAppError).toBe(true);
    expect(ebRes.errorBoundary?.triggered).toBe(true);
    expect(ebRes.errorBoundary?.matchedSignals.length).toBeGreaterThanOrEqual(2);
    const ebFinding = ebRes.appErrors.find((e) => e.kind === 'ERROR_BOUNDARY_HEURISTIC');
    expect(ebFinding?.summary.toLowerCase()).toContain('heuristic');
    expect(ebFinding?.evidenceId).toMatch(/^errorBoundary:/);

    // 6. Clean renamed-button timeout has ZERO app errors
    const cleanRes = classifySignals(
      makeBundleWithSignals(loadGolden('pw1.66-v10-renamed-button-clean.zip')),
    );
    expect(cleanRes.hasAppError).toBe(false);
    expect(cleanRes.appErrors).toHaveLength(0);
  });

  it('ignores noisy third-party 500s, static-asset 404s, benign logged-out 401 probes, ERR_ABORTED, and GraphQL errors: []', () => {
    const signals = makeEmptySignals({
      networkEvents: [
        // Noisy third-party 500 (Sentry / GA)
        {
          url: 'https://www.google-analytics.com/g/collect',
          origin: 'https://www.google-analytics.com',
          method: 'POST',
          status: 500,
          resourceType: 'fetch',
          startTime: 1000,
          inFailingWindow: true,
        },
        // Static asset 404 (favicon)
        {
          url: 'https://app.acme.com/favicon.ico',
          origin: 'https://app.acme.com',
          method: 'GET',
          status: 404,
          resourceType: 'image',
          startTime: 1010,
          inFailingWindow: true,
        },
        // Benign logged-out 401 probe followed by redirect to /login
        {
          url: 'https://api.acme.com/me',
          origin: 'https://api.acme.com',
          method: 'GET',
          status: 401,
          resourceType: 'fetch',
          startTime: 1020,
          inFailingWindow: true,
        },
        {
          url: 'https://app.acme.com/login',
          origin: 'https://app.acme.com',
          method: 'GET',
          status: 200,
          resourceType: 'document',
          startTime: 1150,
          inFailingWindow: true,
        },
        // Benign client AbortController cancellation
        {
          url: 'https://api.acme.com/search?q=ab',
          origin: 'https://api.acme.com',
          method: 'GET',
          status: -1,
          resourceType: 'fetch',
          startTime: 1200,
          failureText: 'net::ERR_ABORTED',
          inFailingWindow: true,
        },
        // GraphQL HTTP 200 with empty errors: []
        {
          url: 'https://api.acme.com/graphql',
          origin: 'https://api.acme.com',
          method: 'POST',
          status: 200,
          resourceType: 'fetch',
          mimeType: 'application/json',
          startTime: 1250,
          responseBody: '{"data":{"ok":true},"errors":[]}',
          inFailingWindow: true,
        },
      ],
      consoleEvents: [
        // Benign React dev warning
        {
          type: 'error',
          text: 'Warning: Each child in a list should have a unique "key" prop.',
          timestamp: 1260,
          inFailingWindow: true,
        },
        // Third-party console error
        {
          type: 'error',
          text: 'Intercom failed to boot',
          timestamp: 1270,
          location: { url: 'https://widget.intercom.io/widget/abc' },
          inFailingWindow: true,
        },
      ],
    });

    const res = classifySignals(makeBundleWithSignals(signals));
    expect(res.hasAppError).toBe(false);
    expect(res.appErrors).toHaveLength(0);
  });

  it('flags unexpected API 404/401 in window and socket-drop ERR_CONTENT_LENGTH_MISMATCH', () => {
    const signals = makeEmptySignals({
      networkEvents: [
        {
          url: 'https://api.acme.com/v1/orders/123',
          origin: 'https://api.acme.com',
          method: 'GET',
          status: 404,
          resourceType: 'fetch',
          mimeType: 'application/json',
          startTime: 1000,
          inFailingWindow: true,
        },
        {
          url: 'https://api.acme.com/v1/stream',
          origin: 'https://api.acme.com',
          method: 'GET',
          status: 200,
          resourceType: 'fetch',
          startTime: 1050,
          failureText: 'net::ERR_CONTENT_LENGTH_MISMATCH',
          inFailingWindow: true,
        },
      ],
    });

    const res = classifySignals(makeBundleWithSignals(signals));
    expect(res.hasAppError).toBe(true);
    expect(res.appErrors.map((e) => e.kind)).toEqual([
      'NETWORK_4XX_UNEXPECTED',
      'NETWORK_TRANSPORT_ERROR',
    ]);

    // Unexpected 403 must NOT be suppressed merely because the test title mentions "403"
    const permSignals = makeEmptySignals({
      networkEvents: [
        {
          url: 'https://api.acme.com/api/permissions',
          origin: 'https://api.acme.com',
          method: 'GET',
          status: 403,
          resourceType: 'fetch',
          mimeType: 'application/json',
          startTime: 1000,
          inFailingWindow: true,
        },
      ],
    });
    const permRes = classifySignals(
      makeBundleWithSignals(permSignals, {
        test: {
          id: 'perm-403',
          title: 'unexpected-403 hides Delete',
          titlePath: ['perm.spec.ts', 'unexpected-403 hides Delete'],
          file: 'tests/perm.spec.ts',
          absoluteFile: '/workspace/app/tests/perm.spec.ts',
          line: 10,
          column: 5,
          projectName: 'chromium',
        },
        failingStep: {
          title: "locator.getByRole('button', { name: 'Delete' }).click()",
          startTime: 1000,
          endTime: 2200,
          errorMessage: 'Timeout 1200ms exceeded.',
        },
      }),
    );
    expect(permRes.hasAppError).toBe(true);
    expect(permRes.appErrors[0]?.kind).toBe('NETWORK_4XX_UNEXPECTED');
  });

  it('respects intentional negative-test GraphQL validation errors when test asserts an error state', () => {
    const signals = makeEmptySignals({
      networkEvents: [
        {
          url: 'https://api.acme.com/graphql',
          origin: 'https://api.acme.com',
          method: 'POST',
          status: 200,
          resourceType: 'fetch',
          mimeType: 'application/json',
          startTime: 1000,
          responseBody: '{"data":null,"errors":[{"message":"Email is invalid"}]}',
          inFailingWindow: true,
        },
      ],
    });

    const bundle = makeBundleWithSignals(signals, {
      test: {
        id: 'neg-1',
        title: 'shows validation error for invalid email',
        titlePath: ['auth.spec.ts', 'shows validation error for invalid email'],
        file: 'tests/auth.spec.ts',
        absoluteFile: '/workspace/app/tests/auth.spec.ts',
        line: 20,
        column: 5,
        projectName: 'chromium',
      },
      failingStep: {
        title: "expect(page.getByText('Invalid email address')).toBeVisible()",
        startTime: 1000,
        endTime: 2500,
        errorMessage: "Locator: getByText('Invalid email address')",
      },
    });

    const res = classifySignals(bundle);
    expect(res.hasAppError).toBe(false);
  });

  it('ignores dev-server HMR/live-reload WebSocket & console noise (Next.js, Vite, webpack) while still flagging real app WebSocket errors', () => {
    const hmrSignals = makeEmptySignals({
      domContext: {
        url: 'http://127.0.0.1:3000/',
        format: 'aria-yaml',
        content: '- main:\n  - button "Get Started"',
        nodeCount: 22,
        previousNodeCount: 22,
      },
      networkEvents: [
        {
          url: 'ws://127.0.0.1:3000/_next/hmr?id=TkmVGcsvw8J45EzvE23Gn',
          origin: 'ws://127.0.0.1:3000',
          method: 'GET',
          status: -1,
          resourceType: 'websocket',
          startTime: 1000,
          failureText: 'Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE',
          inFailingWindow: true,
        },
        {
          url: 'ws://127.0.0.1:5173/@vite/client',
          origin: 'ws://127.0.0.1:5173',
          method: 'GET',
          status: -1,
          resourceType: 'websocket',
          startTime: 1010,
          failureText: 'net::ERR_CONNECTION_REFUSED',
          inFailingWindow: true,
        },
        {
          url: 'http://127.0.0.1:5173/__vite_ping',
          origin: 'http://127.0.0.1:5173',
          method: 'GET',
          status: 500,
          resourceType: 'fetch',
          startTime: 1020,
          inFailingWindow: true,
        },
        {
          url: 'ws://127.0.0.1:3000/sockjs-node/123/abc/websocket',
          origin: 'ws://127.0.0.1:3000',
          method: 'GET',
          status: -1,
          resourceType: 'websocket',
          startTime: 1030,
          failureText: 'net::ERR_CONNECTION_REFUSED',
          inFailingWindow: true,
        },
      ],
      consoleEvents: [
        {
          type: 'error',
          text: "WebSocket connection to 'ws://127.0.0.1:3000/_next/hmr?id=TkmVGcsvw8J45EzvE23Gn' failed: Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE",
          timestamp: 1005,
          inFailingWindow: true,
        },
        {
          type: 'error',
          text: '%cDownload the React DevTools for a better development experience',
          timestamp: 1006,
          inFailingWindow: true,
        },
      ],
    });

    const hmrRes = classifySignals(makeBundleWithSignals(hmrSignals));
    expect(hmrRes.hasAppError).toBe(false);
    expect(hmrRes.appErrors).toHaveLength(0);
    expect(hmrRes.ignoredCount).toBeGreaterThanOrEqual(6);

    // Real app WebSocket failure (NOT an HMR path) must still be caught as APP_ERROR
    const realWsSignals = makeEmptySignals({
      domContext: {
        url: 'http://127.0.0.1:3000/',
        format: 'aria-yaml',
        content: '- main:\n  - button "Pay now"',
        nodeCount: 20,
        previousNodeCount: 20,
      },
      networkEvents: [
        {
          url: 'ws://127.0.0.1:3000/api/realtime',
          origin: 'ws://127.0.0.1:3000',
          method: 'GET',
          status: -1,
          resourceType: 'websocket',
          startTime: 1000,
          failureText: 'Error during WebSocket handshake: Unexpected response code: 502',
          inFailingWindow: true,
        },
      ],
    });
    const realWsRes = classifySignals(makeBundleWithSignals(realWsSignals));
    expect(realWsRes.hasAppError).toBe(true);
    expect(realWsRes.appErrors[0]?.kind).toBe('NETWORK_TRANSPORT_ERROR');
  });
});
