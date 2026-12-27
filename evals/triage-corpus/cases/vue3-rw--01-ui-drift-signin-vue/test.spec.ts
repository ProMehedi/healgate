import { test } from '@playwright/test';

test('vue3-rw--01-ui-drift-signin-vue', async ({ page }) => {
  await page.goto('http://127.0.0.1:4513/#/login');
  await page.getByPlaceholder('Email').fill('demo@example.com');
  await page.getByPlaceholder('Password').fill('demo1234');
  await page.getByRole('button', { name: 'Log in' }).click();
});
