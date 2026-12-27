import { expect, test } from '@playwright/test';

test.describe('todomvc-flake', () => {
  test.describe.configure({ retries: 1 });
  test('todomvc--05-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4510/');
    if (testInfo.retry > 0) {
      const input = page.getByPlaceholder('What needs to be done?');
      await input.fill('Recovered on retry');
      await input.press('Enter');
    }
    await expect(page.getByText('Recovered on retry')).toBeVisible();
  });
});
