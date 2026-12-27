import { test } from '@playwright/test';

test('svelte-rw--04-app-error-boundary-collapse', async ({ page }) => {
  await page.goto('http://127.0.0.1:4514/login');
  await page.getByPlaceholder('Email').fill('crash@example.com');
  await page.evaluate(() => {
    console.error('ErrorBoundary caught error during component render: TypeError: null ref');
    document.body.innerHTML = '<main><h1>Something went wrong</h1><button>Retry</button></main>';
  });
  await page.getByRole('button', { name: 'Sign in' }).click();
});
