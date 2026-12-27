import { test } from '@playwright/test';

test('04-app-error-unexpected-403', async ({ page }) => {
  await page.goto('/scenario/04-app-error-unexpected-403');
  await page.getByRole('button', { name: 'Delete' }).click();
});
