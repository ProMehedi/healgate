import { test, expect } from '@playwright/test';

const UI = 'http://127.0.0.1:4310/page-a';

test('graphql-200-errors', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('graphql'));
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('rsc-flight-error', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('rsc'));
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('second-origin-500', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('boom500'));
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('pageerror-and-console', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('pageerror'));
  await page.waitForTimeout(100);
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('renamed-button-with-boundary-collapse', async ({ page }) => {
  await page.goto(UI);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Trigger Boundary' }).click();
  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });
});

test('renamed-button-clean', async ({ page }) => {
  await page.goto(UI);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });
});

test('binary-and-large-json', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('binary'));
  await page.evaluate(() => window.runScenario('large'));
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('aborted-request', async ({ page }) => {
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('abort'));
  await page.waitForTimeout(250);
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 1500 });
});

test('popup-multi-context', async ({ page, browser }) => {
  await page.goto(UI);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open Popup' }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto('http://127.0.0.1:4310/');
  await expect(popup.getByRole('button', { name: 'Missing' })).toBeVisible({ timeout: 1500 });
  await ctx2.close();
});

test('test-timeout-mid-flush', async ({ page }) => {
  test.setTimeout(2500);
  await page.goto(UI);
  await page.evaluate(() => window.runScenario('graphql'));
  await page.getByRole('button', { name: 'Submit' }).click();
});
