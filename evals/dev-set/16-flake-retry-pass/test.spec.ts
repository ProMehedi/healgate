import { expect, test } from '@playwright/test';

test.describe('flake-retry', () => {
  test.describe.configure({ retries: 1 });

  test('16-flake-retry-pass', async ({ page }) => {
    await page.goto('/scenario/16-flake-retry-pass');
    await expect(page.getByRole('button', { name: 'Flaky Ready' })).toBeVisible();
  });
});
