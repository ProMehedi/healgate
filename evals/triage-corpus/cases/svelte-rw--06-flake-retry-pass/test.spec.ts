import { expect, test } from '@playwright/test';

test.describe('svelterw-flake', () => {
  test.describe.configure({ retries: 1 });
  test('svelte-rw--06-flake-retry-pass', async ({ page }, testInfo) => {
    await page.goto('http://127.0.0.1:4514/register');
    const heading = testInfo.retry > 0 ? 'Sign up' : 'Sign up (pending)';
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  });
});
