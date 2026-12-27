import { expect, test } from '@playwright/test';

test('11-ui-drift-locator-assertion', async ({ page }) => {
  await page.goto('/scenario/11-ui-drift-locator-assertion');
  await expect(page.getByRole('button', { name: 'Pay now' })).toBeVisible();
});
