import { test } from '@playwright/test';

test('vue3-rw--02-ui-drift-benign-401-redirect', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/login');
  await page.evaluate(() => fetch('http://127.0.0.1:4520/api/user'));
  await page.getByRole('button', { name: 'Log in' }).click();
});
