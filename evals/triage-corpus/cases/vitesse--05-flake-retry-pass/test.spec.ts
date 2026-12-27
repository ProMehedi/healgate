import { expect, test } from '@playwright/test';

test.describe('vitesse-flake', () => {
  test.describe.configure({ retries: 1 });
  test('vitesse--05-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4512/');
    if (testInfo.retry > 0) {
      await page.getByPlaceholder("What's your name?").fill('healgate');
      await page.getByRole('button', { name: 'Go' }).click();
    }
    await expect(page.getByText('Hi, healgate')).toBeVisible();
  });
});
