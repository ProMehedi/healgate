import { expect, test } from '@playwright/test';

test('next-tpl--02-ui-drift-i18n-json', async ({ page }) => {
  await page.goto('http://127.0.0.1:4515/');
  await expect(page.getByRole('link', { name: 'Read Docs' })).toBeVisible();
});
