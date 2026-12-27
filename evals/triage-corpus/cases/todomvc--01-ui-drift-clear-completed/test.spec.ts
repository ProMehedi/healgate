import { test } from '@playwright/test';

test('todomvc--01-ui-drift-clear-completed', async ({ page }) => {
  await page.goto('http://127.0.0.1:4510/');
  const input = page.getByPlaceholder('What needs to be done?');
  await input.fill('Ship v1 triage');
  await input.press('Enter');
  await page.getByRole('checkbox').last().check();
  await page.getByRole('button', { name: 'Remove completed' }).click();
});
