import { expect, test } from '@playwright/test';

test('next-tpl--03-app-error-rsc-flight', async ({ page }) => {
  await page.goto('http://127.0.0.1:4515/');
  await page.evaluate(() =>
    fetch('http://127.0.0.1:4520/action', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Next-Action': 'act_next_99' },
      body: '[]',
    }),
  );
  await expect(page.getByText('Action succeeded')).toBeVisible();
});
