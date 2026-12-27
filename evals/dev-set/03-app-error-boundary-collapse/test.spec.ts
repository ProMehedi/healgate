import { test } from '@playwright/test';

test('03-app-error-boundary-collapse', async ({ page }) => {
  await page.goto('/scenario/03-app-error-boundary-collapse');
  await page.getByRole('button', { name: 'Apply Coupon' }).click();
  await page.getByRole('button', { name: 'Pay now' }).click();
});
