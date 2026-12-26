import { describe, expect, it } from 'vitest';
import HealGateReporter from '../src/index.js';

describe('@healgate/reporter bootstrap', () => {
  it('constructs a default Playwright reporter instance', () => {
    const reporter = new HealGateReporter();
    expect(reporter.schemaVersion).toBe(1);
    expect(reporter.printsToStdio()).toBe(false);
  });
});
