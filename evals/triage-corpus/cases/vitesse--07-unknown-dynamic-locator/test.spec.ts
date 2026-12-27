import { test } from '@playwright/test';

function computeActionLabel(): string {
  return 'Continue';
}

test('vitesse--07-unknown-dynamic-locator', async ({ page }) => {
  await page.goto('http://127.0.0.1:4512/');
  const label = computeActionLabel();
  await page.getByRole('button', { name: label }).click();
});
