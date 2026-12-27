import { test } from '@playwright/test';

test('svelte-rw--02-ui-drift-graphql-empty', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await page.evaluate(() =>
    fetch('http://127.0.0.1:4520/graphql?mode=empty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ viewer { id } }' }),
    }),
  );
  await page.getByRole('link', { name: 'Register' }).click();
});
