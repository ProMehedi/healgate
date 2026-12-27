import { expect, test } from '@playwright/test';

test.describe('nexttpl-flake', () => {
  test.describe.configure({ retries: 1 });
  test('next-tpl--06-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4515/');
    const linkName = testInfo.retry > 0 ? 'Documentation' : 'Documentation (booting)';
    await expect(page.getByRole('link', { name: linkName })).toBeVisible();
  });
});
