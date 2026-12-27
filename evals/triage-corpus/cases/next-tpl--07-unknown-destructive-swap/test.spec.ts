import { test } from '@playwright/test';

test('next-tpl--07-unknown-destructive-swap', async ({ page }) => {
  await page.goto('http://127.0.0.1:4515/');
  await page.getByRole('button', { name: 'Delete Account' }).click();
});
