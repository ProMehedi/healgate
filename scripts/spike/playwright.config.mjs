import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

export default {
  testDir: dir,
  testMatch: 'spike.spec.mjs',
  retries: 1,
  workers: 1,
  timeout: 15000,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  reporter: [[process.env.SPIKE_REPORTER || path.join(dir, 'inspector-reporter.mjs')]],
};
