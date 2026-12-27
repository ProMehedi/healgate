import { expect, test } from '@playwright/test';

test('vue3-rw--05-value-mismatch-url', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/login');
  await expect(page).toHaveURL('http://127.0.0.1:4513/#/dashboard');
});
