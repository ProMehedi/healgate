import { test } from '@playwright/test';

test('vue3-rw--07-unknown-role-swap', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/login');
  await page.getByRole('button', { name: 'Create account?' }).click();
});
