import { expect, test } from '@playwright/test';

test('kitchensink--03-app-error-api-500', async ({ page }) => {
  await page.goto('http://127.0.0.1:4511/commands/network-requests.html');
  await page.evaluate(() =>
    fetch('http://127.0.0.1:4520/api/comments', {
      headers: { Authorization: 'Bearer CANARY_JWT.aaa.bbb' },
    }),
  );
  await expect(page.getByText('Comments loaded successfully')).toBeVisible();
});
