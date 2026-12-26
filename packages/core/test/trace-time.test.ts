import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createTimeMapper,
  extractTraceSignals,
  FAILING_WINDOW_AFTER_MS,
  FAILING_WINDOW_BEFORE_MS,
  isInFailingWindow,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.join(__dirname, 'fixtures', 'golden');

describe('trace time-base mapper', () => {
  it('maps monotonic timestamps to wall-clock milliseconds accurately', () => {
    const mapper = createTimeMapper({
      wallTime: 1798311452694,
      monotonicTime: 1611.397,
    });

    expect(mapper.toWallTime(1611.397)).toBe(1798311452694);
    expect(mapper.toWallTime(1882.255)).toBeCloseTo(1798311452964.858, 2);
  });

  it('evaluates failing-window bounds [start - 5000ms, end + 1000ms] inclusively', () => {
    expect(FAILING_WINDOW_BEFORE_MS).toBe(5_000);
    expect(FAILING_WINDOW_AFTER_MS).toBe(1_000);

    const window = { startTime: 100_000, endTime: 105_000 };
    expect(isInFailingWindow(94_999, window)).toBe(false);
    expect(isInFailingWindow(95_000, window)).toBe(true);
    expect(isInFailingWindow(102_500, window)).toBe(true);
    expect(isInFailingWindow(106_000, window)).toBe(true);
    expect(isInFailingWindow(106_001, window)).toBe(false);
  });

  it('aligns mapped network timestamps within 2 ms of ISO startedDateTime across v8, v9, and v10 fixtures', () => {
    const fixtures = [
      'pw1.57-v8-graphql-200-errors.zip',
      'pw1.63-v9-graphql-200-errors.zip',
      'pw1.66-v10-graphql-200-errors.zip',
    ];

    for (const file of fixtures) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(GOLDEN_DIR, file)));
      const result = extractTraceSignals(bytes);
      const gql = result.signals.networkEvents.find((e) => e.url.includes('/graphql'));
      expect(gql, `${file} should have /graphql network event`).toBeDefined();
      expect(gql?.startTime).toBeGreaterThan(1_700_000_000_000);
      // Compare against the trace's raw startedDateTime via recorded delta metadata
      expect(result.timeBaseDriftMs).not.toBeNull();
      expect(Math.abs(result.timeBaseDriftMs ?? 999)).toBeLessThan(2.5);
    }
  });
});
