import { describe, expect, it } from 'vitest';
import { getVersionLine } from '../src/index.js';

describe('healgate cli bootstrap', () => {
  it('formats the version line from bundled core and gatekeeper constants', () => {
    expect(getVersionLine()).toContain('schema v1');
    expect(getVersionLine()).toContain('APP_ERROR');
  });
});
