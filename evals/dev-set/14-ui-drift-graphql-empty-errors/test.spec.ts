import { test } from '@playwright/test';

test('14-ui-drift-graphql-empty-errors', async ({ page }) => {
  await page.goto('/scenario/14-ui-drift-graphql-empty-errors');
  await page.getByRole('button', { name: 'Pay now' }).click();
});
