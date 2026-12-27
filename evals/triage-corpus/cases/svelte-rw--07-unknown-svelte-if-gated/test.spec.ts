import { test } from '@playwright/test';

test('svelte-rw--07-unknown-svelte-if-gated', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await page.getByRole('link', { name: 'New Post' }).click();
});
