import { expect, test } from '@playwright/test';

test.describe('kitchensink-flake', () => {
  test.describe.configure({ retries: 1 });
  test('kitchensink--06-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4511/commands/querying.html');
    const heading = testInfo.retry > 0 ? 'Querying' : 'Querying (slow)';
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  });
});
