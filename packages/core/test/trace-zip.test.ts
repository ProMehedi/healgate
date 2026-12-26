import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractTraceSignals, readZipEntriesSafely } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.join(__dirname, 'fixtures', 'golden');

describe('safe ZIP extraction and truncated-ZIP salvage', () => {
  it('salvages partial trace/network entries from corrupt-truncated-no-eocd.zip (code 13)', () => {
    const truncatedBytes = new Uint8Array(
      fs.readFileSync(path.join(GOLDEN_DIR, 'corrupt-truncated-no-eocd.zip')),
    );

    const zipRes = readZipEntriesSafely(truncatedBytes, {
      filter: (name) => name === 'test.trace' || /^\d+-trace\.(trace|network)$/.test(name),
    });

    expect(zipRes.salvagedViaStreaming).toBe(true);
    expect(zipRes.warnings.some((w) => /truncated|streaming/i.test(w))).toBe(true);
    expect(zipRes.entries.has('test.trace')).toBe(true);
    expect(zipRes.entries.has('1-trace.trace')).toBe(true);
    expect(zipRes.entries.has('1-trace.network')).toBe(true);

    const extracted = extractTraceSignals(truncatedBytes);
    expect(extracted.signals.source).toBe('trace');
    expect(extracted.signals.traceCapabilities.found).toBe(true);
    expect(extracted.signals.traceCapabilities.hasNetwork).toBe(true);
    expect(extracted.signals.traceCapabilities.warnings.length).toBeGreaterThan(0);
    expect(extracted.signals.networkEvents.length).toBeGreaterThan(0);
  });

  it('degrades cleanly to error-only on 0-byte and random garbage buffers without throwing', () => {
    for (const badBytes of [new Uint8Array(0), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])]) {
      const extracted = extractTraceSignals(badBytes);
      expect(extracted.signals.source).toBe('error-only');
      expect(extracted.signals.traceCapabilities.found).toBe(false);
      expect(extracted.signals.traceCapabilities.warnings.length).toBeGreaterThan(0);
    }
  });

  it('rejects path-traversal entry names without extracting them', () => {
    const evilZip = zipSync({
      '../escape.txt': strToU8('evil'),
      '/etc/passwd': strToU8('evil'),
      'resources/../../escape.json': strToU8('evil'),
      'test.trace': strToU8(
        `${JSON.stringify({ type: 'context-options', version: 10, origin: 'testRunner', wallTime: 1000, monotonicTime: 10 })}\n`,
      ),
    });

    const res = readZipEntriesSafely(evilZip);
    expect(res.entries.has('test.trace')).toBe(true);
    expect(res.entries.has('../escape.txt')).toBe(false);
    expect(res.entries.has('/etc/passwd')).toBe(false);
    expect(res.entries.has('resources/../../escape.json')).toBe(false);
    expect(res.warnings.some((w) => /unsafe path/i.test(w))).toBe(true);
  });

  it('enforces entry-count, per-entry, and cumulative byte caps against zip bombs', () => {
    // Highly compressible 2 MB JSON payload inside a tiny ZIP
    const bigJson = JSON.stringify({ data: 'A'.repeat(2_000_000) });
    const bombZip = zipSync(
      {
        '0-trace.trace': strToU8(
          `${JSON.stringify({ type: 'context-options', version: 8, origin: 'library', browserName: 'chromium', wallTime: 1700000000000, monotonicTime: 100 })}\n`,
        ),
        '0-trace.network': strToU8(
          `${JSON.stringify({
            type: 'resource-snapshot',
            snapshot: {
              startedDateTime: '2026-12-26T18:57:32.000Z',
              _monotonicTime: 150,
              time: 10,
              request: { method: 'GET', url: 'http://127.0.0.1:4311/large', headers: [] },
              response: {
                status: 200,
                headers: [{ name: 'Content-Type', value: 'application/json' }],
                content: { mimeType: 'application/json', _sha1: 'huge.json' },
              },
            },
          })}\n`,
        ),
        'resources/huge.json': strToU8(bigJson),
      },
      { level: 9 },
    );

    const extracted = extractTraceSignals(bombZip, { maxResourceBodyBytes: 128 * 1024 });
    expect(extracted.signals.source).toBe('trace');
    expect(extracted.signals.traceCapabilities.bodiesTruncated).toBe(true);
    expect(extracted.signals.networkEvents[0]?.bodyTruncated).toBe(true);
    expect(extracted.signals.networkEvents[0]?.responseBody).toBeUndefined();

    // Entry count cap check
    const manyFiles: Record<string, Uint8Array> = {};
    for (let i = 0; i < 30; i += 1) {
      manyFiles[`resources/file-${i}.txt`] = strToU8('ok');
    }
    const manyZip = zipSync(manyFiles);
    const capped = readZipEntriesSafely(manyZip, { maxEntries: 10 });
    expect(capped.entries.size).toBeLessThanOrEqual(10);
    expect(capped.warnings.some((w) => /entry cap/i.test(w))).toBe(true);
  });

  it('tolerates corrupt trailing JSONL lines inside a valid ZIP', () => {
    const traceWithTruncatedTail = [
      JSON.stringify({
        type: 'context-options',
        version: 10,
        origin: 'library',
        browserName: 'chromium',
        wallTime: 1700000000000,
        monotonicTime: 100,
      }),
      JSON.stringify({
        type: 'console',
        messageType: 'error',
        text: 'Valid error line',
        time: 200,
      }),
      '{"type":"console","messageType":"error","text":"cut off mid-line',
    ].join('\n');

    const zipBytes = zipSync({ '1-trace.trace': strToU8(traceWithTruncatedTail) });
    const extracted = extractTraceSignals(zipBytes);
    expect(extracted.signals.consoleEvents).toHaveLength(1);
    expect(extracted.signals.consoleEvents[0]?.text).toBe('Valid error line');
    expect(
      extracted.signals.traceCapabilities.warnings.some((w) => /malformed jsonl/i.test(w)),
    ).toBe(true);
  });
});
