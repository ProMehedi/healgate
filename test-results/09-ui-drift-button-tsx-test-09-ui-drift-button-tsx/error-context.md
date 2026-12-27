# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: 09-ui-drift-button-tsx/test.spec.ts >> 09-ui-drift-button-tsx
- Location: 09-ui-drift-button-tsx/test.spec.ts:3:1

# Error details

```
TimeoutError: locator.click: Timeout 1200ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Pay now' })

```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
    - banner [ref=e2]:
        - navigation [ref=e3]:
            - link "Home" [ref=e4] [cursor=pointer]:
                - /url: /home
            - link "Products" [ref=e5] [cursor=pointer]:
                - /url: /products
            - link "Billing" [ref=e6] [cursor=pointer]:
                - /url: /billing
            - link "Settings" [ref=e7] [cursor=pointer]:
                - /url: /settings
    - main [ref=e8]:
        - heading "Checkout" [level=1] [ref=e9]
        - paragraph [ref=e10]: "Total: $49"
        - button "Complete purchase" [ref=e11]
    - contentinfo [ref=e12]: healgate dev-set app
```

# Test source

```ts
  1 | import { test } from '@playwright/test';
  2 | 
  3 | test('09-ui-drift-button-tsx', async ({ page }) => {
  4 |   await page.goto('/scenario/09-ui-drift-button-tsx');
> 5 |   await page.getByRole('button', { name: 'Pay now' }).click();
    |                                                       ^ TimeoutError: locator.click: Timeout 1200ms exceeded.
  6 | });
  7 | 
```
