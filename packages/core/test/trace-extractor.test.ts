import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  extractTraceSignals,
  type FailureBundle,
  parseErrorContextYaml,
  redactFailureBundle,
  SCHEMA_VERSION,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.join(__dirname, 'fixtures', 'golden');

function readGolden(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(GOLDEN_DIR, name)));
}

describe('golden fixture matrix (all 20 fixtures across v8, v9, v10 + corrupt)', () => {
  const allGoldenFiles = fs
    .readdirSync(GOLDEN_DIR)
    .filter((f) => f.endsWith('.zip'))
    .sort();

  it('contains all 20 golden fixtures and extracts every single one cleanly without throwing', () => {
    expect(allGoldenFiles).toHaveLength(20);

    for (const file of allGoldenFiles) {
      const { signals } = extractTraceSignals(readGolden(file));
      expect(signals.source, file).toBe('trace');
      expect(signals.traceCapabilities.found, file).toBe(true);
      expect(signals.traceCapabilities.parserVersion, file).toBeOneOf([8, 9, 10]);
    }
  });

  it('extracts GraphQL HTTP 200 error & empty-error bodies across v8, v9, and v10', () => {
    const cases: Array<[string, number]> = [
      ['pw1.57-v8-graphql-200-errors.zip', 8],
      ['pw1.63-v9-graphql-200-errors.zip', 9],
      ['pw1.66-v10-graphql-200-errors.zip', 10],
    ];

    for (const [file, version] of cases) {
      const { signals } = extractTraceSignals(readGolden(file));
      expect(signals.traceCapabilities.parserVersion).toBe(version);
      expect(signals.traceCapabilities.hasNetwork).toBe(true);
      expect(signals.traceCapabilities.hasBodies).toBe(true);

      const gqlRequests = signals.networkEvents.filter((e) => e.url.includes('/graphql'));
      expect(gqlRequests.length).toBeGreaterThanOrEqual(2);
      expect(gqlRequests.every((e) => e.resourceType === 'fetch')).toBe(true);
      expect(gqlRequests.some((e) => e.responseBody?.includes('Inventory lock failed'))).toBe(true);
      expect(gqlRequests.some((e) => e.responseBody?.includes('"errors":[]'))).toBe(true);
    }
  });

  it('extracts text/x-component RSC Flight bodies stored with .htc extension across v8, v9, and v10', () => {
    const cases: Array<[string, number]> = [
      ['pw1.57-v8-rsc-flight-error.zip', 8],
      ['pw1.63-v9-rsc-flight-error.zip', 9],
      ['pw1.66-v10-rsc-flight-error.zip', 10],
    ];

    for (const [file, version] of cases) {
      const { signals } = extractTraceSignals(readGolden(file));
      expect(signals.traceCapabilities.parserVersion).toBe(version);
      const rsc = signals.networkEvents.find((e) => e.url.includes('/action'));
      expect(rsc, file).toBeDefined();
      expect(rsc?.mimeType).toContain('text/x-component');
      expect(rsc?.responseBody).toContain('NEXT_ERR_DIGEST_42');
      expect(rsc?.responseBody).toContain('Server action exploded');
    }
  });

  it('decodes delta frame-snapshot trees to detect Error Boundary DOM collapse across v8, v9, and v10', () => {
    const cases = [
      'pw1.57-v8-boundary-collapse.zip',
      'pw1.63-v9-boundary-collapse.zip',
      'pw1.66-v10-boundary-collapse.zip',
    ];

    for (const file of cases) {
      const { signals } = extractTraceSignals(readGolden(file));
      expect(signals.traceCapabilities.hasDomSnapshot).toBe(true);
      expect(signals.domContext).toBeDefined();
      expect(signals.domContext?.format).toBe('aria-yaml');
      expect(signals.domContext?.content).toContain('Something went wrong');
      expect(signals.domContext?.previousNodeCount).toBe(16);
      expect(signals.domContext?.nodeCount).toBe(11);
      expect(
        signals.consoleEvents.some(
          (c) => c.type === 'error' && c.text.includes('CheckoutBoundary'),
        ),
      ).toBe(true);
    }
  });

  it('falls back cleanly to frame-snapshot-text when error-context.md is absent', () => {
    // Strip the error-context attachment from v10 boundary-collapse fixture
    const raw = unzipSync(readGolden('pw1.66-v10-boundary-collapse.zip'));
    const stripped: Record<string, Uint8Array> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!k.startsWith('attachments/')) stripped[k] = v;
    }
    const noErrorContextZip = zipSync(stripped);

    const { signals } = extractTraceSignals(noErrorContextZip);
    expect(signals.traceCapabilities.hasDomSnapshot).toBe(true);
    expect(signals.domContext?.format).toBe('frame-snapshot-text');
    expect(signals.domContext?.content).toContain('Something went wrong');
    expect(signals.domContext?.content).toContain('Retry');
    expect(signals.domContext?.previousNodeCount).toBe(16);
    expect(signals.domContext?.nodeCount).toBe(11);
  });

  it('extracts second-origin HTTP 500 and deduplicates Chrome duplicate 500 console error', () => {
    for (const file of ['pw1.57-v8-second-origin-500.zip', 'pw1.66-v10-second-origin-500.zip']) {
      const { signals } = extractTraceSignals(readGolden(file));
      const boom = signals.networkEvents.find((e) => e.url.includes('/boom'));
      expect(boom, file).toBeDefined();
      expect(boom?.status).toBe(500);
      expect(boom?.responseBody).toContain('Internal database failure');

      // Duplicate Chrome "status of 500" console error must be deduplicated
      expect(
        signals.consoleEvents.some((c) => c.text.includes('status of 500')),
        file,
      ).toBe(false);
    }
  });

  it('extracts nested pageError shape (v8 without location, v10 with location) and console events', () => {
    const v8 = extractTraceSignals(readGolden('pw1.57-v8-pageerror-and-console.zip')).signals;
    expect(v8.pageErrors).toHaveLength(1);
    expect(v8.pageErrors[0]?.name).toBe('Error');
    expect(v8.pageErrors[0]?.message).toContain('Uncaught boom in render');
    expect(v8.pageErrors[0]?.location).toBeUndefined();
    expect(v8.consoleEvents.some((c) => c.type === 'error' && c.text.includes('App fatal'))).toBe(
      true,
    );

    const v10 = extractTraceSignals(readGolden('pw1.66-v10-pageerror-and-console.zip')).signals;
    expect(v10.pageErrors).toHaveLength(1);
    expect(v10.pageErrors[0]?.message).toContain('Uncaught boom in render');
    expect(v10.pageErrors[0]?.location?.url).toContain('/page-a');
    expect(v10.pageErrors[0]?.location?.lineNumber).toBe(33);
  });

  it('captures aborted requests (status -1, ERR_ABORTED) and socket drops (ERR_CONTENT_LENGTH_MISMATCH)', () => {
    for (const file of ['pw1.57-v8-aborted-request.zip', 'pw1.66-v10-aborted-request.zip']) {
      const { signals } = extractTraceSignals(readGolden(file));
      const aborted = signals.networkEvents.find((e) => e.url.includes('/slow-abort'));
      expect(aborted, file).toBeDefined();
      expect(aborted?.status).toBe(-1);
      expect(aborted?.failureText).toContain('ERR_ABORTED');

      const dropped = signals.networkEvents.find((e) => e.url.includes('/socket-drop'));
      expect(dropped, file).toBeDefined();
      expect(dropped?.failureText).toContain('ERR_CONTENT_LENGTH_MISMATCH');
    }
  });

  it('handles multi-context traces and popups without crashing or dropping second context', () => {
    const v8 = extractTraceSignals(readGolden('pw1.57-v8-popup-multi-context.zip')).signals;
    expect(v8.networkEvents.some((e) => e.url.includes('/popup'))).toBe(true);
    expect(v8.networkEvents.some((e) => e.url === 'http://127.0.0.1:4310/')).toBe(true);
    expect(v8.domContext?.format).toBe('aria-yaml');
    // Playwright 1.57's error-context captures the primary page on popup failures
    expect(v8.domContext?.content).toContain('Checkout');

    const v10 = extractTraceSignals(readGolden('pw1.66-v10-popup-multi-context.zip')).signals;
    expect(v10.networkEvents.some((e) => e.url.includes('/popup'))).toBe(true);
    expect(v10.networkEvents.some((e) => e.url === 'http://127.0.0.1:4310/')).toBe(true);
    expect(v10.domContext?.format).toBe('aria-yaml');
    expect(v10.domContext?.content).toContain('Popup Window');
  });

  it('leaves zero canary secrets after passing extracted golden traces through redactFailureBundle', () => {
    for (const file of [
      'pw1.57-v8-graphql-200-errors.zip',
      'pw1.66-v10-graphql-200-errors.zip',
      'pw1.57-v8-second-origin-500.zip',
      'pw1.66-v10-second-origin-500.zip',
    ]) {
      const { signals } = extractTraceSignals(readGolden(file));
      const bundle: FailureBundle = {
        schemaVersion: SCHEMA_VERSION,
        runId: 'golden-redaction-check',
        timestamp: '2026-12-27T02:00:00.000Z',
        playwrightVersion: '1.66.1',
        nodeVersion: process.version,
        rootDir: '/repo/spike',
        retriesConfigured: 0,
        test: {
          id: file,
          title: file,
          titlePath: [file],
          file: 'spike.spec.mjs',
          absoluteFile: '/repo/spike/spike.spec.mjs',
          line: 1,
          column: 1,
          projectName: 'chromium',
        },
        status: 'failed',
        attempts: [
          { retry: 0, status: 'failed', durationMs: 1000, startTime: Date.now(), errors: [] },
        ],
        signals,
        redactionSummary: { totalRedactions: 0, ruleCounts: {} },
      };

      const redacted = redactFailureBundle(bundle);
      const dumped = JSON.stringify(redacted);
      expect(dumped, file).not.toContain('CANARY_JWT.aaa.bbb');
      expect(dumped, file).not.toContain('CANARY_SECRET_SESSION');
      expect(dumped, file).not.toContain('CANARY_API_TOKEN_999');
      expect(redacted.redactionSummary.totalRedactions, file).toBeGreaterThan(0);
    }
  });
});

describe('parseErrorContextYaml (both Playwright layouts)', () => {
  it('parses Layout A (# Page snapshot heading + yaml fence)', () => {
    const md = '# Page snapshot\n\n```yaml\n- main:\n  - button "Next"\n```\n';
    expect(parseErrorContextYaml(md)).toBe('- main:\n  - button "Next"');
  });

  it('parses Layout B (bare yaml fence directly under # Error details without # Page snapshot)', () => {
    const md =
      '# Error details\n\n```\nError: timeout\n```\n\n```yaml\n- generic:\n  - heading "Checkout"\n```\n';
    expect(parseErrorContextYaml(md)).toBe('- generic:\n  - heading "Checkout"');
  });

  it('returns null on invalid or non-ARIA markdown so caller falls back to frame-snapshot', () => {
    expect(parseErrorContextYaml('# Nothing useful here')).toBeNull();
    expect(parseErrorContextYaml('```yaml\nfoo: bar\n```')).toBeNull();
  });
});
