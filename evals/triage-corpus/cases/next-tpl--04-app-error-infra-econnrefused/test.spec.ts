import { test } from '@playwright/test';

test('next-tpl--04-app-error-infra-econnrefused', async ({ page }) => {
  await page.goto('http://127.0.0.1:45999/');
});
