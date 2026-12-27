import { expect, test } from '@playwright/test';

test('todomvc--02-value-mismatch-count', async ({ page }) => {
  await page.goto('http://127.0.0.1:4510/');
  const input = page.getByPlaceholder('What needs to be done?');
  await input.fill('Task A');
  await input.press('Enter');
  await input.fill('Task B');
  await input.press('Enter');
  await expect(page.getByTestId('footer')).toContainText('3 items left');
});
