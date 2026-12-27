import { expect, test } from '@playwright/test';

test('svelte-rw--05-value-mismatch-title', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await expect(page).toHaveTitle('Login • RealWorld');
});
