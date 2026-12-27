import { test } from '@playwright/test';

test('vue3-rw--04-app-error-api-403-delete', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/register');
  await page.evaluate(() => fetch('http://127.0.0.1:4520/api/articles/delete-guard', { method: 'DELETE' }));
  await page.getByRole('button', { name: 'Delete Article' }).click();
});
