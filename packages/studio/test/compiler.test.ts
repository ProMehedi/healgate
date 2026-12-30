import { describe, expect, it } from 'vitest';
import { splitCommandArgs } from '../src/ai/app-server.js';
import { compilePlaywrightSpec, type RecordedStep } from '../src/ai/compiler.js';
import {
  defaultStartPathFromBaseUrl,
  formatAriaSnapshot,
  formatToolError,
  hasSubstantiveAriaContent,
  normalizeAppPath,
} from '../src/ai/explorer.js';

describe('Playwright compiler & exploration safety guards', () => {
  it('compiles verified browser steps into clean idiomatic Playwright code', () => {
    const steps: RecordedStep[] = [
      { kind: 'goto', path: '/' },
      { kind: 'clickRole', role: 'button', name: 'Get Started' },
      { kind: 'fillLabel', label: 'Email', value: 'demo@example.com' },
      { kind: 'clickRole', role: 'button', name: 'Submit', exact: true },
      { kind: 'assertVisibleRole', role: 'heading', name: 'Welcome back' },
      { kind: 'assertUrlContains', substring: '/dashboard?tab=1' },
    ];

    const code = compilePlaywrightSpec({
      testTitle: 'signs in and reaches dashboard',
      prompt: 'Open home, sign in, and verify dashboard heading',
      steps,
    });

    expect(code).toContain("import { expect, test } from '@playwright/test';");
    expect(code).toContain('await page.goto("/");');
    expect(code).toContain('await page.getByRole("button", { name: "Get Started" }).click();');
    expect(code).toContain('await page.getByLabel("Email").fill("demo@example.com");');
    expect(code).toContain(
      'await page.getByRole("button", { name: "Submit", exact: true }).click();',
    );
    expect(code).toContain(
      'await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();',
    );
    expect(code).toContain('await expect(page).toHaveURL(new RegExp("/dashboard\\\\?tab=1"));');
    expect(code).not.toContain('waitForTimeout');
    expect(code).not.toContain('.first()');
  });

  it('emits an empty storageState override for logged-out flows (useAuth: false)', () => {
    const steps: RecordedStep[] = [
      { kind: 'goto', path: '/login' },
      { kind: 'fillLabel', label: 'Email', value: 'demo@example.com' },
      { kind: 'clickRole', role: 'button', name: 'Sign in' },
      { kind: 'assertUrlContains', substring: '/dashboard' },
    ];

    const code = compilePlaywrightSpec({
      testTitle: 'signs in via the login form',
      prompt: 'Test the login form without a saved session',
      steps,
      useAuth: false,
    });

    const override = 'test.use({ storageState: { cookies: [], origins: [] } });';
    expect(code).toContain(override);
    expect(code.indexOf(override)).toBeGreaterThan(code.indexOf('import'));
    expect(code.indexOf(override)).toBeLessThan(code.indexOf('test("signs in via the login form"'));
  });

  it('omits the storageState override unless the flow is explicitly logged out', () => {
    const steps: RecordedStep[] = [{ kind: 'goto', path: '/' }];

    const defaultCode = compilePlaywrightSpec({
      testTitle: 'opens home',
      prompt: 'Open home',
      steps,
    });
    expect(defaultCode).not.toContain('storageState');

    const authedCode = compilePlaywrightSpec({
      testTitle: 'opens home',
      prompt: 'Open home',
      steps,
      useAuth: true,
    });
    expect(authedCode).not.toContain('storageState');
  });

  it('safely escapes malicious quotes and newlines in prompts and locators', () => {
    const code = compilePlaywrightSpec({
      testTitle: 'handles "quoted" titles',
      prompt: 'Line 1\nprocess.exit(1)',
      steps: [
        { kind: 'goto', path: '/' },
        { kind: 'assertVisibleText', text: 'Hello "world"); process.exit(1); //' },
      ],
    });

    // Prompt newlines are flattened into a single comment line
    expect(code).toContain('// Prompt: Line 1 process.exit(1)');
    // Untrusted text is JSON-escaped inside string literal
    expect(code).toContain(
      'await expect(page.getByText("Hello \\"world\\"); process.exit(1); //")).toBeVisible();',
    );
  });

  it('blocks navigating outside the target app origin', () => {
    expect(normalizeAppPath('/pricing?plan=pro', 'http://localhost:3000')).toBe(
      '/pricing?plan=pro',
    );
    expect(normalizeAppPath('http://localhost:3000/login', 'http://localhost:3000')).toBe('/login');
    expect(() => normalizeAppPath('https://evil.example/steal', 'http://localhost:3000')).toThrow(
      /Refusing to navigate outside target app origin/,
    );
  });

  it('splits dev server commands cleanly without shell interpolation', () => {
    expect(splitCommandArgs('pnpm run dev')).toEqual(['pnpm', 'run', 'dev']);
    expect(splitCommandArgs('next dev -p "3005"')).toEqual(['next', 'dev', '-p', '3005']);
  });

  it('derives default starting route from baseURL subpaths', () => {
    expect(defaultStartPathFromBaseUrl('https://searchmydeal.com/hakkaheritage')).toBe(
      '/hakkaheritage',
    );
    expect(defaultStartPathFromBaseUrl('https://searchmydeal.com/hakkaheritage?tab=menu')).toBe(
      '/hakkaheritage?tab=menu',
    );
    expect(defaultStartPathFromBaseUrl('http://localhost:3000')).toBe('/');
    expect(defaultStartPathFromBaseUrl('http://localhost:3000/')).toBe('/');
  });

  it('distinguishes SPA splash/loading shells from substantive rendered pages', () => {
    expect(hasSubstantiveAriaContent('')).toBe(false);
    expect(hasSubstantiveAriaContent('(ARIA snapshot unavailable)')).toBe(false);
    expect(
      hasSubstantiveAriaContent(
        '- main:\n  - img "ZipZappos Logo"\n- region "Notifications alt+T"\n- alert',
      ),
    ).toBe(false);
    expect(hasSubstantiveAriaContent('- main:\n  - progressbar\n  - status: Loading...')).toBe(
      false,
    );
    expect(hasSubstantiveAriaContent('- main:\n  - text: Loading...')).toBe(false);

    expect(
      hasSubstantiveAriaContent(
        '- dialog "Order details":\n  - heading "Order details" [level=2]\n  - button "Start Order"',
      ),
    ).toBe(true);
    expect(hasSubstantiveAriaContent('- heading "Welcome" [level=1]')).toBe(true);
    expect(hasSubstantiveAriaContent('- textbox "Email"')).toBe(true);
  });

  it('preserves head, tail (e.g. floating cart bar), and active dialogs when bounding large ARIA snapshots', () => {
    const header = '- banner:\n  - heading "Hakka Heritage" [level=1]\n';
    const middle = Array.from(
      { length: 120 },
      (_, i) => `  - heading "Item ${i}" [level=4]\n  - button "Add"\n`,
    ).join('');
    const tail =
      '- button "View cart with 2 items, total CA$21.98"\n- region "Notifications alt+T"';
    const full = `${header}${middle}${tail}`;

    const formatted = formatAriaSnapshot(full, 1200);
    expect(formatted.length).toBeLessThanOrEqual(1260);
    expect(formatted).toContain('Hakka Heritage');
    expect(formatted).toContain('View cart with 2 items');
    expect(formatted).toContain('chars omitted from middle of page');

    const withDialog = formatAriaSnapshot(full, 1200, '- dialog "Cart":\n  - button "Checkout"');
    expect(withDialog).toContain('Active dialog(s):');
    expect(withDialog).toContain('button "Checkout"');
  });

  it('compiles explicit nth disambiguation and sets extended timeout for long multi-step flows', () => {
    const longSteps: RecordedStep[] = [
      { kind: 'goto', path: '/hakkaheritage' },
      { kind: 'clickRole', role: 'button', name: 'Start Order' },
      { kind: 'clickRole', role: 'heading', name: 'KUNG PAO BEEF', nth: 0 },
      { kind: 'clickRole', role: 'button', name: 'Add to Cart' },
      { kind: 'clickRole', role: 'heading', name: 'VEG HOT AND SOUR SOUP' },
      { kind: 'clickRole', role: 'radio', name: 'Medium' },
      { kind: 'clickRole', role: 'button', name: 'Add to Cart' },
      { kind: 'clickRole', role: 'button', name: 'View cart' },
      { kind: 'clickRole', role: 'button', name: 'Checkout' },
      { kind: 'clickRole', role: 'button', name: 'No thanks, continue' },
      { kind: 'fillLabel', label: 'First Name', value: 'Test' },
      { kind: 'assertVisibleText', text: 'Order confirmed', nth: 0 },
    ];

    const code = compilePlaywrightSpec({
      testTitle: 'places multi-item pickup order',
      prompt: 'Add items and checkout',
      steps: longSteps,
    });
    expect(code).toContain('test.setTimeout(60_000);');
    expect(code).toContain(
      'await page.getByRole("heading", { name: "KUNG PAO BEEF" }).nth(0).click();',
    );
    expect(code).toContain('await expect(page.getByText("Order confirmed").nth(0)).toBeVisible();');
    expect(code).not.toContain('.first()');

    const tip = formatToolError(
      'locator.click: Error: strict mode violation: resolved to 147 elements',
    );
    expect(tip).toContain('Multiple elements matched');
  });
});
