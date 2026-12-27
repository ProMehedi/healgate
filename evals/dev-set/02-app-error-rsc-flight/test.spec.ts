import { expect, test } from '@playwright/test';

test('02-app-error-rsc-flight', async ({ page }) => {
  await page.goto('/scenario/02-app-error-rsc-flight');
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
});
