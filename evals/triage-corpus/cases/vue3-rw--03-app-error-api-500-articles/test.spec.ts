import { expect, test } from '@playwright/test';

test('vue3-rw--03-app-error-api-500-articles', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/login');
  await page.evaluate(() => fetch('http://127.0.0.1:4520/api/articles'));
  await expect(page.getByText('Global Feed Articles')).toBeVisible();
});
