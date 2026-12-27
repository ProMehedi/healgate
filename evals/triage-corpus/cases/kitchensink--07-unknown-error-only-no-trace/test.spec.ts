import { test } from '@playwright/test';

test.use({ trace: 'off' });

test('kitchensink--07-unknown-error-only-no-trace', async ({ page }) => {
  await page.goto('http://127.0.0.1:4511/commands/actions.html');
  await page.getByRole('button', { name: 'Nonexistent Action' }).click();
});
