import { test } from '@playwright/test';

test('19-unknown-delete-near-cancel', async ({ page }) => {
  await page.goto('/scenario/19-unknown-delete-near-cancel');
  await page.getByRole('button', { name: 'Delete Account' }).click();
});
