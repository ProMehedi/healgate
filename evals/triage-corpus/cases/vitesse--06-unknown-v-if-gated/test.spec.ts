import { test } from '@playwright/test';

test('vitesse--06-unknown-v-if-gated', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  await page.getByRole('button', { name: 'Admin Panel' }).click();
});
