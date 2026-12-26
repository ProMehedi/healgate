export const FAILING_WINDOW_BEFORE_MS = 5_000;
export const FAILING_WINDOW_AFTER_MS = 1_000;

export interface TimeAnchor {
  wallTime: number;
  monotonicTime: number;
}

export interface TimeWindow {
  startTime: number;
  endTime: number;
}

export interface TimeMapper {
  readonly anchor: TimeAnchor;
  toWallTime(monotonicMs: number): number;
}

/**
 * Creates a per-context monotonic → wall-clock mapper using the `context-options`
 * `(wallTime, monotonicTime)` pair. Empirically verified within ~2 ms across
 * Playwright trace versions `v8`, `v9`, and `v10`.
 */
export function createTimeMapper(anchor: TimeAnchor): TimeMapper {
  return {
    anchor,
    toWallTime(monotonicMs: number): number {
      return anchor.wallTime + (monotonicMs - anchor.monotonicTime);
    },
  };
}

/**
 * Checks whether a wall-clock timestamp falls inside the failing step's evidence
 * window `[startTime - 5000ms, endTime + 1000ms]`.
 */
export function isInFailingWindow(
  wallTimeMs: number,
  window: TimeWindow,
  beforeMs = FAILING_WINDOW_BEFORE_MS,
  afterMs = FAILING_WINDOW_AFTER_MS,
): boolean {
  return wallTimeMs >= window.startTime - beforeMs && wallTimeMs <= window.endTime + afterMs;
}
