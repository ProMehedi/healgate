import { expect, test } from '@playwright/test';

test('vitesse--04-value-mismatch-subtitle', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  await expect(page.locator('em')).toHaveText('Vite Starter Kit');
});
