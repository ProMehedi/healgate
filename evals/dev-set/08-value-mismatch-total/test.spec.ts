import { expect, test } from '@playwright/test';

test('08-value-mismatch-total', async ({ page }) => {
  await page.goto('/scenario/08-value-mismatch-total');
  await expect(page.getByTestId('total')).toHaveText('$49');
});
