import { test } from '@playwright/test';

test('07-app-error-deleted-checkout', async ({ page }) => {
  await page.goto('/scenario/07-app-error-deleted-checkout');
  await page.getByRole('button', { name: 'Proceed to Checkout' }).click();
});
