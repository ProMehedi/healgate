import { type FailureBundle, SCHEMA_VERSION } from '@healgate/core';
import { describe, expect, it } from 'vitest';
import { classifyFailureType } from '../src/index.js';

function makeBundleAt(
  line: number,
  column: number,
  errorMessage = 'Timeout 5000ms exceeded.',
): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: 'ast-test',
    timestamp: '2026-12-27T02:20:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: 'v20.19.0',
    rootDir: '/workspace/app',
    retriesConfigured: 0,
    test: {
      id: 't1',
      title: 'spec',
      titlePath: ['checkout.spec.ts', 'spec'],
      file: 'tests/checkout.spec.ts',
      absoluteFile: '/workspace/app/tests/checkout.spec.ts',
      line: 1,
      column: 1,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1500,
        startTime: 1000,
        errors: [
          {
            message: errorMessage,
            location: {
              file: 'tests/checkout.spec.ts',
              absoluteFile: '/workspace/app/tests/checkout.spec.ts',
              line,
              column,
            },
          },
        ],
      },
    ],
    failingStep: {
      title: 'failing step',
      startTime: 1000,
      endTime: 2500,
      errorMessage,
      location: {
        file: 'tests/checkout.spec.ts',
        absoluteFile: '/workspace/app/tests/checkout.spec.ts',
        line,
        column,
      },
    },
    signals: {
      source: 'error-only',
      traceCapabilities: {
        found: false,
        hasNetwork: false,
        hasBodies: false,
        bodiesTruncated: false,
        hasConsole: false,
        hasDomSnapshot: false,
        parserVersion: null,
        warnings: [],
      },
      counts: { totalNetwork: 0, totalConsoleErrors: 0, totalPageErrors: 0 },
      networkEvents: [],
      consoleEvents: [],
      pageErrors: [],
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
  };
}

const SAMPLE_SPEC = `import { test, expect } from '@playwright/test';

test('checkout suite', async ({ page }) => {
  await page.getByRole('button', { name: 'Pay now', exact: true }).click();
  await expect(page.getByText('Order confirmed')).toBeVisible();
  await expect(page.getByTestId('total-price')).toHaveText('$49.00');
  await page.getByLabel('Email address').fill('a@b.com');
  await page.getByPlaceholder('Search products').fill('widget');
  const submitBtn = page.getByRole('button', { name: 'Create Project' });
  await submitBtn.click();
  const dynamicLabel = getLabel();
  await page.getByRole('button', { name: dynamicLabel }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.goto('/checkout');
});
`;

describe('Stage 2b AST failure-type & locator classifier (failure-type.ts)', () => {
  it('classifies LOCATOR_ACTION_TIMEOUT and extracts getByRole role/name/exact via AST', () => {
    // Line 4: await page.getByRole('button', { name: 'Pay now', exact: true }).click();
    const res = classifyFailureType(makeBundleAt(4, 68), { sourceText: SAMPLE_SPEC });
    expect(res.failureType).toBe('LOCATOR_ACTION_TIMEOUT');
    expect(res.actionOrMatcher).toBe('click');
    expect(res.locator).toMatchObject({
      method: 'getByRole',
      role: 'button',
      name: 'Pay now',
      exact: true,
      hasDynamicArgs: false,
    });
  });

  it('classifies LOCATOR_ASSERTION (toBeVisible) vs VALUE_ASSERTION (toHaveText, toHaveURL)', () => {
    // Line 5: await expect(page.getByText('Order confirmed')).toBeVisible();
    const locAssert = classifyFailureType(makeBundleAt(5, 52), { sourceText: SAMPLE_SPEC });
    expect(locAssert.failureType).toBe('LOCATOR_ASSERTION');
    expect(locAssert.actionOrMatcher).toBe('toBeVisible');
    expect(locAssert.locator).toMatchObject({
      method: 'getByText',
      text: 'Order confirmed',
      hasDynamicArgs: false,
    });

    // Line 6: await expect(page.getByTestId('total-price')).toHaveText('$49.00');
    const valAssert = classifyFailureType(makeBundleAt(6, 50), { sourceText: SAMPLE_SPEC });
    expect(valAssert.failureType).toBe('VALUE_ASSERTION');
    expect(valAssert.actionOrMatcher).toBe('toHaveText');
    expect(valAssert.expectedValue).toBe('$49.00');
    expect(valAssert.locator).toMatchObject({
      method: 'getByTestId',
      testId: 'total-price',
    });

    // Line 13: await expect(page).toHaveURL('/dashboard');
    const urlAssert = classifyFailureType(makeBundleAt(13, 22), { sourceText: SAMPLE_SPEC });
    expect(urlAssert.failureType).toBe('VALUE_ASSERTION');
    expect(urlAssert.actionOrMatcher).toBe('toHaveURL');
    expect(urlAssert.expectedValue).toBe('/dashboard');
  });

  it('extracts getByLabel, getByPlaceholder, local variable locators, and flags dynamic args', () => {
    // Line 7: getByLabel
    const labelRes = classifyFailureType(makeBundleAt(7, 42), { sourceText: SAMPLE_SPEC });
    expect(labelRes.failureType).toBe('LOCATOR_ACTION_TIMEOUT');
    expect(labelRes.locator).toMatchObject({ method: 'getByLabel', label: 'Email address' });

    // Line 8: getByPlaceholder
    const phRes = classifyFailureType(makeBundleAt(8, 50), { sourceText: SAMPLE_SPEC });
    expect(phRes.locator).toMatchObject({
      method: 'getByPlaceholder',
      placeholder: 'Search products',
    });

    // Line 10: await submitBtn.click(); -> resolves const submitBtn = page.getByRole(...)
    const varRes = classifyFailureType(makeBundleAt(10, 19), { sourceText: SAMPLE_SPEC });
    expect(varRes.failureType).toBe('LOCATOR_ACTION_TIMEOUT');
    expect(varRes.locator).toMatchObject({
      method: 'getByRole',
      role: 'button',
      name: 'Create Project',
      hasDynamicArgs: false,
    });

    // Line 12: dynamic variable argument
    const dynRes = classifyFailureType(makeBundleAt(12, 58), { sourceText: SAMPLE_SPEC });
    expect(dynRes.failureType).toBe('LOCATOR_ACTION_TIMEOUT');
    expect(dynRes.locator?.method).toBe('getByRole');
    expect(dynRes.locator?.role).toBe('button');
    expect(dynRes.locator?.name).toBeUndefined();
    expect(dynRes.locator?.hasDynamicArgs).toBe(true);
  });

  it('classifies STRICT_MODE_VIOLATION while preserving AST locator metadata, and OTHER for non-locator calls', () => {
    const strict = classifyFailureType(
      makeBundleAt(
        4,
        68,
        "Error: locator.click: Error: strict mode violation: getByRole('button') resolved to 2 elements",
      ),
      { sourceText: SAMPLE_SPEC },
    );
    expect(strict.failureType).toBe('STRICT_MODE_VIOLATION');
    expect(strict.locator?.method).toBe('getByRole');

    // Line 14: await page.goto('/checkout');
    const other = classifyFailureType(makeBundleAt(14, 14), { sourceText: SAMPLE_SPEC });
    expect(other.failureType).toBe('OTHER');
  });
});
