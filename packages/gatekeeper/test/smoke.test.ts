import { describe, expect, it } from 'vitest';
import { VERDICTS } from '../src/index.js';

describe('@healgate/gatekeeper bootstrap', () => {
  it('defines the five deterministic v1 verdict labels', () => {
    expect(VERDICTS).toEqual(['FLAKE', 'APP_ERROR', 'VALUE_MISMATCH', 'UI_DRIFT', 'UNKNOWN']);
  });
});
