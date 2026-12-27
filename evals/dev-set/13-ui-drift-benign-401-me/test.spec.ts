import { test } from '@playwright/test';

test('13-ui-drift-benign-401-me', async ({ page }) => {
  await page.goto('/scenario/13-ui-drift-benign-401-me');
  await page.waitForURL('**/login');
  await page.getByRole('button', { name: 'Log in' }).click();
});
