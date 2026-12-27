import { test } from '@playwright/test';

test('18-unknown-feature-flag-gated', async ({ page }) => {
  await page.goto('/scenario/18-unknown-feature-flag-gated');
  await page.getByRole('button', { name: 'Export CSV' }).click();
});
