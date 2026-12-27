import { expect, test } from '@playwright/test';

test.describe('vue3rw-flake', () => {
  test.describe.configure({ retries: 1 });
  test('vue3-rw--06-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4513/#/login');
    const name = testInfo.retry > 0 ? 'Sign in' : 'Sign in (loading)';
    await expect(page.getByRole('button', { name })).toBeVisible();
  });
});
