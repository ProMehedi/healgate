import { SCHEMA_VERSION } from '@healgate/core';
import type { Reporter } from '@playwright/test/reporter';

export class HealGateReporter implements Reporter {
  readonly schemaVersion = SCHEMA_VERSION;

  printsToStdio(): boolean {
    return false;
  }
}

export default HealGateReporter;
