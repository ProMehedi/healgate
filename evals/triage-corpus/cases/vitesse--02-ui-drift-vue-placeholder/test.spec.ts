import { test } from '@playwright/test';

test('vitesse--02-ui-drift-vue-placeholder', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  await page.getByPlaceholder('Enter your name').fill('Alice');
});
