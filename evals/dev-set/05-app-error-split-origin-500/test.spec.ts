import { expect, test } from '@playwright/test';

test('05-app-error-split-origin-500', async ({ page }) => {
  await page.goto('/scenario/05-app-error-split-origin-500');
  await expect(page.getByRole('button', { name: 'View Receipt' })).toBeVisible();
});
