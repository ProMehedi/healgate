import fs from 'node:fs';
import path from 'node:path';
import type { FailureBundle, SourceLocation } from '@healgate/core';
import ts from 'typescript';

export const FAILURE_TYPES = [
  'LOCATOR_ACTION_TIMEOUT',
  'LOCATOR_ASSERTION',
  'VALUE_ASSERTION',
  'STRICT_MODE_VIOLATION',
  'OTHER',
] as const;

export type FailureType = (typeof FAILURE_TYPES)[number];

export type LocatorMethod =
  | 'getByRole'
  | 'getByText'
  | 'getByLabel'
  | 'getByPlaceholder'
  | 'getByTestId'
  | 'getByTitle'
  | 'getByAltText'
  | 'locator';

export interface ExtractedLocator {
  method: LocatorMethod;
  role?: string;
  name?: string;
  label?: string;
  text?: string;
  placeholder?: string;
  testId?: string;
  title?: string;
  altText?: string;
  selector?: string;
  exact?: boolean;
  /** True when the target literal is computed dynamically (variable, template expr, call). */
  hasDynamicArgs: boolean;
  rawExpression: string;
}

export interface FailureTypeClassification {
  failureType: FailureType;
  actionOrMatcher?: string;
  locator?: ExtractedLocator;
  /** Static string literal passed to `toHaveText`/`toContainText`/`toHaveURL` etc., when present. */
  expectedValue?: string;
  location?: SourceLocation;
}

export interface ClassifyFailureTypeOptions {
  /** Override source file text (primarily for unit tests). */
  sourceText?: string;
}

const LOCATOR_ASSERTION_MATCHERS = new Set([
  'toBeVisible',
  'toBeHidden',
  'toBeEnabled',
  'toBeDisabled',
  'toBeEditable',
  'toBeChecked',
  'toBeFocused',
  'toBeAttached',
  'toBeInViewport',
  'toBeEmpty',
]);

const VALUE_ASSERTION_MATCHERS = new Set([
  'toHaveText',
  'toContainText',
  'toHaveValue',
  'toHaveValues',
  'toHaveAttribute',
  'toHaveClass',
  'toContainClass',
  'toHaveCount',
  'toHaveCSS',
  'toHaveId',
  'toHaveJSProperty',
  'toHaveRole',
  'toHaveAccessibleName',
  'toHaveAccessibleDescription',
  'toHaveTitle',
  'toHaveURL',
  'toHaveScreenshot',
  'toBe',
  'toEqual',
  'toStrictEqual',
  'toContain',
  'toMatch',
  'toBeTruthy',
  'toBeFalsy',
  'toBeNull',
  'toBeDefined',
  'toBeUndefined',
  'toHaveLength',
  'toBeGreaterThan',
  'toBeLessThan',
]);

const LOCATOR_ACTION_METHODS = new Set([
  'click',
  'dblclick',
  'fill',
  'clear',
  'type',
  'press',
  'pressSequentially',
  'check',
  'uncheck',
  'setChecked',
  'selectOption',
  'hover',
  'focus',
  'blur',
  'tap',
  'dragTo',
  'scrollIntoViewIfNeeded',
  'setInputFiles',
  'waitFor',
  'textContent',
  'innerText',
  'inputValue',
  'getAttribute',
  'selectText',
]);

const LOCATOR_FACTORY_METHODS = new Set<LocatorMethod>([
  'getByRole',
  'getByText',
  'getByLabel',
  'getByPlaceholder',
  'getByTestId',
  'getByTitle',
  'getByAltText',
  'locator',
]);

const LEGACY_PAGE_SELECTOR_ACTIONS = new Set([
  'click',
  'fill',
  'type',
  'check',
  'uncheck',
  'waitForSelector',
]);

function readStaticString(expr: ts.Expression | undefined): string | undefined {
  if (!expr) return undefined;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  return undefined;
}

function readStaticBoolean(expr: ts.Expression | undefined): boolean | undefined {
  if (!expr) return undefined;
  if (expr.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expr.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

function getPropertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return undefined;
}

function findLocalInitializer(
  sourceFile: ts.SourceFile,
  identifierName: string,
  beforePos: number,
): ts.Expression | undefined {
  let best: { pos: number; init: ts.Expression } | undefined;

  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === identifierName &&
      node.initializer &&
      node.getStart(sourceFile) < beforePos
    ) {
      const pos = node.getStart(sourceFile);
      if (!best || pos > best.pos) {
        best = { pos, init: node.initializer };
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return best?.init;
}

function parseLocatorCall(
  call: ts.CallExpression,
  method: LocatorMethod,
  sourceFile: ts.SourceFile,
): ExtractedLocator {
  const rawExpression = call.getText(sourceFile);
  const arg0 = call.arguments[0];
  const arg1 = call.arguments[1];

  if (method === 'getByRole') {
    const role = readStaticString(arg0);
    let name: string | undefined;
    let exact: boolean | undefined;
    let hasDynamicArgs = arg0 !== undefined && role === undefined;

    if (arg1 && ts.isObjectLiteralExpression(arg1)) {
      for (const prop of arg1.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const propName = getPropertyNameText(prop.name);
        if (propName === 'name') {
          const literal = readStaticString(prop.initializer);
          if (literal !== undefined) {
            name = literal;
          } else {
            hasDynamicArgs = true;
          }
        } else if (propName === 'exact') {
          exact = readStaticBoolean(prop.initializer);
        }
      }
    } else if (arg1 !== undefined) {
      hasDynamicArgs = true;
    }

    return {
      method,
      ...(role !== undefined ? { role } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(exact !== undefined ? { exact } : {}),
      hasDynamicArgs,
      rawExpression,
    };
  }

  const literal = readStaticString(arg0);
  let exact: boolean | undefined;
  if (arg1 && ts.isObjectLiteralExpression(arg1)) {
    for (const prop of arg1.properties) {
      if (ts.isPropertyAssignment(prop) && getPropertyNameText(prop.name) === 'exact') {
        exact = readStaticBoolean(prop.initializer);
      }
    }
  }
  const hasDynamicArgs = arg0 !== undefined && literal === undefined;

  const fieldMap: Record<Exclude<LocatorMethod, 'getByRole'>, keyof ExtractedLocator> = {
    getByText: 'text',
    getByLabel: 'label',
    getByPlaceholder: 'placeholder',
    getByTestId: 'testId',
    getByTitle: 'title',
    getByAltText: 'altText',
    locator: 'selector',
  };

  const base: ExtractedLocator = {
    method,
    ...(exact !== undefined ? { exact } : {}),
    hasDynamicArgs,
    rawExpression,
  };
  if (literal !== undefined) {
    (base as unknown as Record<string, unknown>)[fieldMap[method]] = literal;
  }
  return base;
}

function extractLocatorFromExpr(
  expr: ts.Expression,
  sourceFile: ts.SourceFile,
  visitedVars: Set<string> = new Set(),
): ExtractedLocator | undefined {
  if (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr)) {
    return extractLocatorFromExpr(expr.expression, sourceFile, visitedVars);
  }

  if (ts.isIdentifier(expr)) {
    const varName = expr.text;
    if (visitedVars.has(varName)) return undefined;
    visitedVars.add(varName);
    const init = findLocalInitializer(sourceFile, varName, expr.getStart(sourceFile));
    if (init) {
      return extractLocatorFromExpr(init, sourceFile, visitedVars);
    }
    return undefined;
  }

  if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
    const propName = expr.expression.name.text;
    if (LOCATOR_FACTORY_METHODS.has(propName as LocatorMethod)) {
      return parseLocatorCall(expr, propName as LocatorMethod, sourceFile);
    }
    // Unwrap chained modifiers like .first(), .last(), .nth(0), .filter(...), .and(...)
    return extractLocatorFromExpr(expr.expression.expression, sourceFile, visitedVars);
  }

  return undefined;
}

function unwrapExpectCall(expr: ts.Expression): ts.CallExpression | undefined {
  if (ts.isCallExpression(expr)) {
    if (ts.isIdentifier(expr.expression) && expr.expression.text === 'expect') {
      return expr;
    }
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      ts.isIdentifier(expr.expression.expression) &&
      expr.expression.expression.text === 'expect'
    ) {
      // Handles expect.soft(...) / expect.poll(...)
      return expr;
    }
    return undefined;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    // Handles expect(...).not / expect(...).resolves / expect(...).rejects
    return unwrapExpectCall(expr.expression);
  }
  return undefined;
}

function findEnclosingCallChain(
  sourceFile: ts.SourceFile,
  line1Indexed: number,
  column1Indexed: number,
): ts.CallExpression[] {
  const lineStarts = sourceFile.getLineStarts();
  const lineIdx = Math.min(Math.max(0, line1Indexed - 1), Math.max(0, lineStarts.length - 1));
  const lineStart = lineStarts[lineIdx] ?? 0;
  const targetPos = Math.min(
    Math.max(lineStart, lineStart + Math.max(0, column1Indexed - 1)),
    Math.max(0, sourceFile.text.length - 1),
  );

  // Collect ancestors containing targetPos (outermost -> innermost)
  const ancestorCalls: ts.CallExpression[] = [];
  const walkPos = (node: ts.Node): void => {
    if (targetPos < node.getStart(sourceFile) || targetPos > node.getEnd()) {
      return;
    }
    if (ts.isCallExpression(node)) {
      ancestorCalls.push(node);
    }
    ts.forEachChild(node, walkPos);
  };
  walkPos(sourceFile);

  if (ancestorCalls.length > 0) {
    return ancestorCalls;
  }

  // Fallback: collect CallExpressions overlapping the failing line
  const lineCalls: ts.CallExpression[] = [];
  const walkLine = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line;
      const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line;
      if (startLine <= lineIdx && lineIdx <= endLine) {
        lineCalls.push(node);
      }
    }
    ts.forEachChild(node, walkLine);
  };
  walkLine(sourceFile);
  return lineCalls;
}

function isStrictModeViolation(bundle: FailureBundle): boolean {
  const texts: string[] = [];
  if (bundle.failingStep?.errorMessage) texts.push(bundle.failingStep.errorMessage);
  for (const attempt of bundle.attempts) {
    for (const err of attempt.errors) {
      texts.push(err.message);
    }
  }
  return texts.some((t) => /strict mode violation/i.test(t));
}

function resolveSpecSource(
  location: SourceLocation,
  rootDir: string,
  overrideText?: string,
): string | null {
  if (overrideText !== undefined) return overrideText;
  const candidates = [location.absoluteFile, path.resolve(rootDir, location.file)];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath, 'utf8');
      }
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

/**
 * Stage 2b — Classifies the failing Playwright call using the TypeScript AST
 * at `failingStep.location` (never error-message regexes) and extracts the exact
 * locator expression and static literal arguments for the diff correlator.
 */
export function classifyFailureType(
  bundle: FailureBundle,
  options: ClassifyFailureTypeOptions = {},
): FailureTypeClassification {
  const lastAttempt = bundle.attempts[bundle.attempts.length - 1];
  const location = bundle.failingStep?.location ?? lastAttempt?.errors[0]?.location;
  const strictMode = isStrictModeViolation(bundle);

  if (!location) {
    return {
      failureType: strictMode ? 'STRICT_MODE_VIOLATION' : 'OTHER',
    };
  }

  const sourceText = resolveSpecSource(location, bundle.rootDir, options.sourceText);
  if (sourceText === null) {
    return {
      failureType: strictMode ? 'STRICT_MODE_VIOLATION' : 'OTHER',
      location,
    };
  }

  const scriptKind = location.file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : location.file.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : location.file.endsWith('.js') ||
          location.file.endsWith('.mjs') ||
          location.file.endsWith('.cjs')
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;

  const sourceFile = ts.createSourceFile(
    location.file,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    scriptKind,
  );

  const calls = findEnclosingCallChain(sourceFile, location.line, location.column);

  // 1. Check enclosing `expect(...).<matcher>(...)` calls first
  for (const call of calls) {
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    const matcher = call.expression.name.text;
    const expectCall = unwrapExpectCall(call.expression.expression);
    if (!expectCall) continue;

    const targetExpr = expectCall.arguments[0];
    const locator = targetExpr ? extractLocatorFromExpr(targetExpr, sourceFile) : undefined;
    const expectedValue = readStaticString(call.arguments[0]);

    if (strictMode) {
      return {
        failureType: 'STRICT_MODE_VIOLATION',
        actionOrMatcher: matcher,
        ...(locator !== undefined ? { locator } : {}),
        location,
      };
    }

    if (LOCATOR_ASSERTION_MATCHERS.has(matcher)) {
      return {
        failureType: 'LOCATOR_ASSERTION',
        actionOrMatcher: matcher,
        ...(locator !== undefined ? { locator } : {}),
        location,
      };
    }

    if (VALUE_ASSERTION_MATCHERS.has(matcher)) {
      return {
        failureType: 'VALUE_ASSERTION',
        actionOrMatcher: matcher,
        ...(locator !== undefined ? { locator } : {}),
        ...(expectedValue !== undefined ? { expectedValue } : {}),
        location,
      };
    }
  }

  // 2. Check locator action calls (`locator.click()`, `btn.fill()`, `page.click('#id')`)
  for (const call of calls) {
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    const method = call.expression.name.text;
    if (!LOCATOR_ACTION_METHODS.has(method)) continue;

    const receiver = call.expression.expression;
    let locator = extractLocatorFromExpr(receiver, sourceFile);

    // Handle legacy `page.click('#submit')` selector call
    if (!locator && LEGACY_PAGE_SELECTOR_ACTIONS.has(method)) {
      const legacySelector = readStaticString(call.arguments[0]);
      if (legacySelector !== undefined) {
        locator = {
          method: 'locator',
          selector: legacySelector,
          hasDynamicArgs: false,
          rawExpression: call.getText(sourceFile),
        };
      }
    }

    if (locator) {
      return {
        failureType: strictMode ? 'STRICT_MODE_VIOLATION' : 'LOCATOR_ACTION_TIMEOUT',
        actionOrMatcher: method,
        locator,
        location,
      };
    }
  }

  return {
    failureType: strictMode ? 'STRICT_MODE_VIOLATION' : 'OTHER',
    location,
  };
}
