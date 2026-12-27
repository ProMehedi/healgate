const path = require('node:path');

const reporterEntry = path.resolve(__dirname, '../../packages/reporter/dist/index.cjs');
const outputDir = process.env.DEV_GATEKEEPER_DIR || path.join(__dirname, '.gatekeeper-dev-cjs');

module.exports = {
  testDir: __dirname,
  testMatch: ['09-ui-drift-button-tsx/test.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15_000,
  expect: { timeout: 1_200 },
  use: {
    baseURL: process.env.DEV_UI_ORIGIN || 'http://127.0.0.1:4410',
    trace: 'retain-on-failure',
    actionTimeout: 1_200,
  },
  reporter: [['line'], [reporterEntry, { outputDir }]],
};
