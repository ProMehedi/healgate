import { describe, expect, it } from 'vitest';
import { splitCommandArgs } from '../src/ai/app-server.js';
import { compilePlaywrightSpec, type RecordedStep } from '../src/ai/compiler.js';
import { normalizeAppPath } from '../src/ai/explorer.js';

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
});
