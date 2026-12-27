import { expect, test } from '@playwright/test';

test('todomvc--03-app-error-pageerror', async ({ page }) => {
  await page.goto('http://127.0.0.1:4510/');
  await page.evaluate(() => {
    setTimeout(() => {
      throw new TypeError('Cannot read properties of undefined (reading "completed")');
    }, 15);
  });
  await page.waitForTimeout(80);
  await expect(page.getByRole('button', { name: 'Clear completed' })).toBeVisible();
});
