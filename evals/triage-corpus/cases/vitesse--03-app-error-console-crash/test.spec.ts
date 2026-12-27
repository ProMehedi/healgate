import { expect, test } from '@playwright/test';

test('vitesse--03-app-error-console-crash', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  await page.evaluate(() => {
    console.error('[Vue warn]: Unhandled error during execution of render function: TypeError: router is null');
  });
  await expect(page.getByRole('button', { name: 'Launch' })).toBeVisible();
});
