import { expect, test } from '@playwright/test';

test('next-tpl--05-value-mismatch-heading', async ({ page }) => {
  await page.goto('http://127.0.0.1:4515/');
  await expect(page.locator('h1')).toContainText('Next.js 15 Starter');
});
