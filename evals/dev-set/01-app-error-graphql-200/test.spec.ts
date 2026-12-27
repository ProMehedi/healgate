import { expect, test } from '@playwright/test';

test('01-app-error-graphql-200', async ({ page }) => {
  await page.goto('/scenario/01-app-error-graphql-200');
  await expect(page.getByRole('button', { name: 'Order Confirmed' })).toBeVisible();
});
