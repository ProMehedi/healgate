import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertValidSlug,
  deleteFlow,
  findDuplicateFlow,
  listFlows,
  loadFlow,
  normalizeFlowNameKey,
  readFlowSpecCode,
  resolveFlowOrSpec,
  saveFlow,
  slugifyFlowName,
} from '../src/core/flows.js';

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('flows store & spec discovery', () => {
  it('saves, loads, discovers untracked Playwright specs, and resolves targets', () => {
    const dir = makeTempProject();
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'checkout.spec.ts'),
      "import { test } from '@playwright/test';\ntest('checkout', async () => {});\n",
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'home.spec.ts'),
      "import { test } from '@playwright/test';\ntest('home', async () => {});\n",
      'utf8',
    );

    saveFlow(dir, {
      schemaVersion: 1,
      slug: 'checkout',
      name: 'Checkout Flow',
      prompt: 'Add item to cart and complete checkout',
      specFile: 'tests/checkout.spec.ts',
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
      createdBy: 'ai',
      aiUsage: {
        provider: 'openai',
        model: 'gpt-4o',
        inputTokens: 1200,
        outputTokens: 350,
        totalTokens: 1550,
        recordedAt: '2026-12-28T00:00:00.000Z',
      },
    });

    const loaded = loadFlow(dir, 'checkout');
    expect(loaded?.prompt).toBe('Add item to cart and complete checkout');
    expect(loaded?.aiUsage?.totalTokens).toBe(1550);

    const flows = listFlows(dir, 'tests');
    expect(flows.map((f) => f.slug)).toEqual(['checkout', 'home']);
    expect(flows[0]?.createdBy).toBe('ai');
    expect(flows[0]?.existsOnDisk).toBe(true);
    expect(flows[1]?.createdBy).toBe('manual');
    expect(flows[1]?.aiUsage).toBeNull();

    expect(resolveFlowOrSpec(dir, 'checkout', 'tests')).toEqual({
      flowSlug: 'checkout',
      specFile: 'tests/checkout.spec.ts',
    });
    expect(resolveFlowOrSpec(dir, 'tests/home.spec.ts', 'tests')).toEqual({
      flowSlug: 'home',
      specFile: 'tests/home.spec.ts',
    });

    expect(readFlowSpecCode(dir, 'tests/home.spec.ts')).toContain("test('home'");
  });

  it('blocks path traversal in slugs and spec reads', () => {
    expect(() => assertValidSlug('../escape')).toThrow(/Invalid flow slug/);
    expect(() => assertValidSlug('a/b')).toThrow(/Invalid flow slug/);
    expect(slugifyFlowName('  Login & Reset Password!! ')).toBe('login-reset-password');

    const dir = makeTempProject();
    expect(() => readFlowSpecCode(dir, '../../etc/passwd')).toThrow(/outside project root/);
  });

  it('deletes flow metadata and optionally removes the spec file', () => {
    const dir = makeTempProject();
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    const specPath = path.join(dir, 'tests', 'login.spec.ts');
    fs.writeFileSync(specPath, '// spec\n', 'utf8');

    saveFlow(dir, {
      schemaVersion: 1,
      slug: 'login',
      name: 'Login',
      prompt: 'Log in',
      specFile: 'tests/login.spec.ts',
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
      createdBy: 'ai',
      aiUsage: null,
    });

    expect(deleteFlow(dir, 'login', { deleteSpec: true })).toBe(true);
    expect(loadFlow(dir, 'login')).toBeNull();
    expect(fs.existsSync(specPath)).toBe(false);
  });

  it('deletes untracked spec files by slug when deleteSpec is set (B3)', () => {
    const dir = makeTempProject();
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    const specPath = path.join(dir, 'tests', 'existing.spec.ts');
    fs.writeFileSync(
      specPath,
      "import { test } from '@playwright/test';\ntest('x', () => {});\n",
      'utf8',
    );

    expect(loadFlow(dir, 'existing')).toBeNull();

    expect(deleteFlow(dir, 'existing', { deleteSpec: false, testDir: 'tests' })).toBe(false);
    expect(fs.existsSync(specPath)).toBe(true);

    expect(deleteFlow(dir, 'existing', { deleteSpec: true, testDir: 'tests' })).toBe(true);
    expect(fs.existsSync(specPath)).toBe(false);
    expect(deleteFlow(dir, 'existing', { deleteSpec: true, testDir: 'tests' })).toBe(false);
  });

  it('detects duplicate flow names case-insensitively and across slug collisions', () => {
    const dir = makeTempProject();
    saveFlow(dir, {
      schemaVersion: 1,
      slug: 'checkout-flow',
      name: 'Checkout flow',
      prompt: 'Complete checkout',
      specFile: 'tests/checkout-flow.spec.ts',
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
      createdBy: 'ai',
      aiUsage: null,
    });

    expect(normalizeFlowNameKey('  Checkout   Flow ')).toBe('checkout flow');
    expect(findDuplicateFlow(dir, 'checkout flow')?.slug).toBe('checkout-flow');
    expect(findDuplicateFlow(dir, 'CHECKOUT   FLOW')?.slug).toBe('checkout-flow');
    expect(findDuplicateFlow(dir, 'checkout-flow')?.slug).toBe('checkout-flow');
    expect(findDuplicateFlow(dir, 'Checkout flow', 'tests', 'checkout-flow')).toBeNull();
    expect(findDuplicateFlow(dir, 'Search flow')).toBeNull();
  });
});
