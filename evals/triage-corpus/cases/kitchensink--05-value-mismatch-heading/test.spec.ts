import { expect, test } from '@playwright/test';

test('kitchensink--05-value-mismatch-heading', async ({ page }) => {
  await page.goto('http://127.0.0.1:4511/commands/actions.html');
  await expect(page.locator('h1')).toHaveText('User Actions');
});
