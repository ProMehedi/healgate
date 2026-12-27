import { expect, test } from '@playwright/test';

test('06-app-error-pageerror', async ({ page }) => {
  await page.goto('/scenario/06-app-error-pageerror');
  await page.waitForTimeout(80);
  await expect(page.getByRole('button', { name: 'Create Report' })).toBeVisible();
});
