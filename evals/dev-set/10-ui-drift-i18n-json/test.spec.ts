import { test } from '@playwright/test';

test('10-ui-drift-i18n-json', async ({ page }) => {
  await page.goto('/scenario/10-ui-drift-i18n-json');
  await page.getByRole('button', { name: 'Pay now' }).click();
});
