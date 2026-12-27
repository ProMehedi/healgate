import { expect, test } from '@playwright/test';

test('svelte-rw--03-app-error-graphql-200', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await page.evaluate(() =>
    fetch('http://127.0.0.1:4520/graphql?mode=error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'mutation { login }' }),
    }),
  );
  await expect(page.getByRole('link', { name: 'Your Feed' })).toBeVisible();
});
