import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  SUPPORTED_PLAYWRIGHT_FLOOR,
  SUPPORTED_TRACE_VERSIONS,
} from '../src/index.js';

describe('@healgate/core bootstrap', () => {
  it('exports the locked schema and Playwright trace floor constants', () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(SUPPORTED_PLAYWRIGHT_FLOOR).toBe('1.57.0');
    expect(SUPPORTED_TRACE_VERSIONS).toEqual([8, 9, 10]);
  });
});
