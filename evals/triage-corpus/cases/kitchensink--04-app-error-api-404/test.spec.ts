import { expect, test } from '@playwright/test';

test('kitchensink--04-app-error-api-404', async ({ page }) => {
  await page.goto('http://127.0.0.1:4511/commands/network-requests.html');
  await page.evaluate(() => fetch('http://127.0.0.1:4520/api/missing-endpoint'));
  await expect(page.getByText('Resource details')).toBeVisible();
});
