import { test } from '@playwright/test';

test('kitchensink--02-ui-drift-noisy-3p-500', async ({ page }) => {
  await page.route('https://www.google-analytics.com/**', async (route) => {
    const res = await fetch('http://127.0.0.1:4521/collect', { method: 'POST' });
    await route.fulfill({ status: res.status, contentType: 'text/plain', body: await res.text() });
  });
  await page.goto('http://127.0.0.1:4511/commands/actions.html');
  await page.evaluate(() => fetch('https://www.google-analytics.com/g/collect', { method: 'POST' }).catch(() => {}));
  await page.getByRole('button', { name: 'Show popover' }).click();
});
