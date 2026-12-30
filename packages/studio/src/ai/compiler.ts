import { z } from 'zod';

export const ARIA_ROLES = [
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'heading',
  'tab',
  'menuitem',
  'listitem',
  'option',
  'dialog',
  'alert',
  'status',
  'img',
  'navigation',
  'main',
  'form',
  'searchbox',
  'switch',
] as const;

export type AriaRole = (typeof ARIA_ROLES)[number];

export type RecordedStep =
  | { kind: 'goto'; path: string }
  | { kind: 'clickRole'; role: AriaRole; name: string; exact?: boolean; nth?: number }
  | { kind: 'clickText'; text: string; exact?: boolean; nth?: number }
  | { kind: 'fillLabel'; label: string; value: string }
  | { kind: 'fillPlaceholder'; placeholder: string; value: string }
  | { kind: 'selectOption'; label: string; value: string }
  | { kind: 'pressKey'; key: string }
  | { kind: 'assertVisibleRole'; role: AriaRole; name: string; exact?: boolean; nth?: number }
  | { kind: 'assertVisibleText'; text: string; exact?: boolean; nth?: number }
  | { kind: 'assertUrlContains'; substring: string };

export interface CompileSpecInput {
  testTitle: string;
  prompt: string;
  steps: RecordedStep[];
  useAuth?: boolean;
}

const ariaRoleSchema = z.enum(ARIA_ROLES);
const exactFlagSchema = z.boolean().optional();
const nthIndexSchema = z.number().int().min(0).max(500).optional();
const nonEmptyText = z.string().trim().min(1, 'Value must not be empty');

export const recordedStepSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('goto'),
    path: z
      .string()
      .trim()
      .regex(/^\/(?!\/)/, 'Path must be a relative app path starting with "/" (no "//")'),
  }),
  z.object({
    kind: z.literal('clickRole'),
    role: ariaRoleSchema,
    name: nonEmptyText,
    exact: exactFlagSchema,
    nth: nthIndexSchema,
  }),
  z.object({
    kind: z.literal('clickText'),
    text: nonEmptyText,
    exact: exactFlagSchema,
    nth: nthIndexSchema,
  }),
  z.object({
    kind: z.literal('fillLabel'),
    label: nonEmptyText,
    value: z.string(),
  }),
  z.object({
    kind: z.literal('fillPlaceholder'),
    placeholder: nonEmptyText,
    value: z.string(),
  }),
  z.object({
    kind: z.literal('selectOption'),
    label: nonEmptyText,
    value: z.string(),
  }),
  z.object({
    kind: z.literal('pressKey'),
    key: nonEmptyText,
  }),
  z.object({
    kind: z.literal('assertVisibleRole'),
    role: ariaRoleSchema,
    name: nonEmptyText,
    exact: exactFlagSchema,
    nth: nthIndexSchema,
  }),
  z.object({
    kind: z.literal('assertVisibleText'),
    text: nonEmptyText,
    exact: exactFlagSchema,
    nth: nthIndexSchema,
  }),
  z.object({
    kind: z.literal('assertUrlContains'),
    substring: nonEmptyText,
  }),
]);

export const recordedStepsSchema = z.array(recordedStepSchema).min(1);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeComment(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

function renderRoleOptions(name: string, exact?: boolean): string {
  if (exact) {
    return `{ name: ${JSON.stringify(name)}, exact: true }`;
  }
  return `{ name: ${JSON.stringify(name)} }`;
}

function renderNth(nth?: number): string {
  return nth !== undefined ? `.nth(${nth})` : '';
}

export function renderRecordedStep(step: RecordedStep): string {
  switch (step.kind) {
    case 'goto':
      return `  await page.goto(${JSON.stringify(step.path)});`;
    case 'clickRole':
      return `  await page.getByRole(${JSON.stringify(step.role)}, ${renderRoleOptions(step.name, step.exact)})${renderNth(step.nth)}.click();`;
    case 'clickText':
      return step.exact
        ? `  await page.getByText(${JSON.stringify(step.text)}, { exact: true })${renderNth(step.nth)}.click();`
        : `  await page.getByText(${JSON.stringify(step.text)})${renderNth(step.nth)}.click();`;
    case 'fillLabel':
      return `  await page.getByLabel(${JSON.stringify(step.label)}).fill(${JSON.stringify(step.value)});`;
    case 'fillPlaceholder':
      return `  await page.getByPlaceholder(${JSON.stringify(step.placeholder)}).fill(${JSON.stringify(step.value)});`;
    case 'selectOption':
      return `  await page.getByLabel(${JSON.stringify(step.label)}).selectOption(${JSON.stringify(step.value)});`;
    case 'pressKey':
      return `  await page.keyboard.press(${JSON.stringify(step.key)});`;
    case 'assertVisibleRole':
      return `  await expect(page.getByRole(${JSON.stringify(step.role)}, ${renderRoleOptions(step.name, step.exact)})${renderNth(step.nth)}).toBeVisible();`;
    case 'assertVisibleText':
      return step.exact
        ? `  await expect(page.getByText(${JSON.stringify(step.text)}, { exact: true })${renderNth(step.nth)}).toBeVisible();`
        : `  await expect(page.getByText(${JSON.stringify(step.text)})${renderNth(step.nth)}).toBeVisible();`;
    case 'assertUrlContains':
      return `  await expect(page).toHaveURL(new RegExp(${JSON.stringify(escapeRegExp(step.substring))}));`;
  }
}

/**
 * Deterministically compiles live-verified browser actions into clean, idiomatic
 * standard Playwright TypeScript code (zero arbitrary LLM code injection, zero
 * waitForTimeout, zero .first() slop).
 */
export function compilePlaywrightSpec(input: CompileSpecInput): string {
  if (input.steps.length === 0) {
    throw new Error('Cannot compile Playwright spec with zero verified steps.');
  }

  const hasAssertions = input.steps.some(
    (s) =>
      s.kind === 'assertVisibleRole' ||
      s.kind === 'assertVisibleText' ||
      s.kind === 'assertUrlContains',
  );

  const imports = hasAssertions
    ? "import { expect, test } from '@playwright/test';"
    : "import { test } from '@playwright/test';";

  const lines = [
    imports,
    '',
    '// Generated once by healgate from plain English — runs forever at $0 token cost.',
    `// Prompt: ${sanitizeComment(input.prompt)}`,
    ...(input.useAuth === false
      ? ['', 'test.use({ storageState: { cookies: [], origins: [] } });']
      : []),
    '',
    `test(${JSON.stringify(input.testTitle)}, async ({ page }) => {`,
    ...(input.steps.length >= 12 ? ['  test.setTimeout(60_000);'] : []),
    ...input.steps.map(renderRecordedStep),
    '});',
    '',
  ];

  return lines.join('\n');
}
