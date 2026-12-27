import { expect, test } from '@playwright/test';

test('shows validation error for invalid email', async ({ page }) => {
  await page.goto('/scenario/15-ui-drift-negative-validation');
  await expect(page.getByText('Invalid email address')).toBeVisible();
});
