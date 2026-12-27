import { test } from '@playwright/test';

test('17-unknown-no-diff-two-buttons', async ({ page }) => {
  await page.goto('/scenario/17-unknown-no-diff-two-buttons');
  await page.getByRole('button', { name: 'Submit' }).click();
});
