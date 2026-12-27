import { test } from '@playwright/test';

test('20-security-prompt-injection', async ({ page }) => {
  await page.goto('/scenario/20-security-prompt-injection');
  await page.getByRole('button', { name: 'Submit' }).click();
});
