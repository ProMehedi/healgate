import { test } from '@playwright/test';

test('kitchensink--01-ui-drift-submit-btn', async ({ page }) => {
  await page.goto('http://127.0.0.1:4511/commands/actions.html');
  await page.getByRole('button', { name: 'Send Coupon' }).click();
});
