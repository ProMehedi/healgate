import { test } from '@playwright/test';

test('todomvc--06-unknown-strict-mode', async ({ page }) => {
  await page.goto('http://127.0.0.1:4510/');
  const input = page.getByPlaceholder('What needs to be done?');
  await input.fill('Task A');
  await input.press('Enter');
  await page.getByRole('link').click();
});
