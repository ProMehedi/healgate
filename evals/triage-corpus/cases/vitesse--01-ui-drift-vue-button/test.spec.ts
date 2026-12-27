import { test } from '@playwright/test';

test('vitesse--01-ui-drift-vue-button', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  await page.getByPlaceholder("What's your name?").fill('Alice');
  await page.getByRole('button', { name: 'Continue' }).click();
});
