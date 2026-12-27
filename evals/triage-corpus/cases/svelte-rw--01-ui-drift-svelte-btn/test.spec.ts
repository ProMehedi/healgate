import { test } from '@playwright/test';

test('svelte-rw--01-ui-drift-svelte-btn', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await page.getByRole('button', { name: 'Log in' }).click();
});
