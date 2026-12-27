import { test } from '@playwright/test';

test('09-ui-drift-button-tsx', async ({ page }) => {
  await page.goto('/scenario/09-ui-drift-button-tsx');
  await page.getByRole('button', { name: 'Pay now' }).click();
});
