import { test } from '@playwright/test';

test('12-ui-drift-noisy-third-party-500', async ({ page }) => {
  const thirdParty = process.env.DEV_THIRD_PARTY_ORIGIN || 'http://127.0.0.1:4412';
  await page.route('https://www.google-analytics.com/**', async (route) => {
    const res = await fetch(`${thirdParty}/collect`, { method: 'POST' });
    await route.fulfill({
      status: res.status,
      contentType: 'text/plain',
      body: await res.text(),
    });
  });
  await page.goto('/scenario/12-ui-drift-noisy-third-party-500');
  await page.getByRole('button', { name: 'Pay now' }).click();
});
