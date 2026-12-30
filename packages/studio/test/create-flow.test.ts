import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, it } from 'vitest';
import { createFlowFromPrompt, DuplicateFlowNameError } from '../src/ai/create-flow.js';
import type { BrowserSession } from '../src/ai/explorer.js';
import { saveAuthStorageState } from '../src/core/auth-store.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import { loadFlow, saveFlow } from '../src/core/flows.js';

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  saveConfig(dir, {
    schemaVersion: 1,
    framework: 'next',
    packageManager: 'pnpm',
    baseURL: 'http://localhost:3000',
    devCommand: 'pnpm run dev',
    testDir: 'tests',
    playwrightConfig: 'playwright.config.ts',
    defaultProvider: 'openai',
    defaultModel: DEFAULT_MODELS.openai,
  });
  return dir;
}

function makeMockUsage(input: number, output: number) {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('createFlowFromPrompt (BYOK AI explorer + deterministic Playwright compiler)', () => {
  it('explores via ARIA snapshots, compiles standard spec, records one-time tokens, and verifies at $0', async () => {
    const dir = makeTempProject();
    let clickedCreate = false;

    const mockSession: BrowserSession = {
      goto: async () => {},
      getUrl: () => (clickedCreate ? 'http://localhost:3000/created' : 'http://localhost:3000/'),
      getAriaSnapshot: async () =>
        clickedCreate
          ? '- heading "Project Created" [level=1]'
          : '- heading "Home" [level=1]\n- button "Create Project"',
      clickRole: async (_role, name) => {
        if (name === 'Create Project') clickedCreate = true;
      },
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async (_role, name) => {
        if (!clickedCreate || name !== 'Project Created') {
          throw new Error(`Heading "${name}" not visible`);
        }
      },
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'clickRole',
              input: JSON.stringify({ role: 'button', name: 'Create Project' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(220, 40),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-2',
              toolName: 'assertVisibleRole',
              input: JSON.stringify({ role: 'heading', name: 'Project Created' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(260, 45),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-3',
              toolName: 'finish',
              input: JSON.stringify({
                flowName: 'Create Project',
                testTitle: 'creates a new project from home page',
                summary: 'Clicked Create Project and verified the Project Created heading.',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(300, 60),
          warnings: [],
        },
      ],
    });

    const events: string[] = [];
    const result = await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Click Create Project and verify the Project Created heading appears',
      skipServerBoot: true,
      sessionOverride: mockSession,
      languageModelOverride: {
        provider: 'openai',
        modelId: 'gpt-4o',
        model: mockModel,
      },
      onEvent: (e) => events.push(e.type),
      runTestsFn: async ({ target }) => ({
        schemaVersion: 1,
        runId: 'run-verify-1',
        startedAt: '2026-12-28T00:00:00.000Z',
        finishedAt: '2026-12-28T00:00:01.000Z',
        durationMs: 1000,
        status: 'passed',
        exitCode: 0,
        tokensUsed: 0,
        flowSlug: 'create-project',
        specFilter: target ?? null,
        command: `playwright test ${target ?? ''}`,
        testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
        outputTail: '1 passed (1.0s)',
        triage: null,
      }),
    });

    expect(result.verified).toBe(true);
    expect(result.flow.slug).toBe('create-project');
    expect(result.flow.specFile).toBe('tests/create-project.spec.ts');
    expect(result.stepsCount).toBe(3); // goto + clickRole + assertVisibleRole
    expect(result.flow.aiUsage?.totalTokens).toBe(925);
    expect(result.verificationRun?.tokensUsed).toBe(0);

    // Spec file written on disk is clean standard Playwright
    const onDisk = fs.readFileSync(path.join(dir, 'tests', 'create-project.spec.ts'), 'utf8');
    expect(onDisk).toContain('await page.goto("/");');
    expect(onDisk).toContain('await page.getByRole("button", { name: "Create Project" }).click();');
    expect(onDisk).toContain(
      'await expect(page.getByRole("heading", { name: "Project Created" })).toBeVisible();',
    );

    // Metadata saved in .healgate/flows/create-project.json
    const saved = loadFlow(dir, 'create-project');
    expect(saved?.aiUsage?.totalTokens).toBe(925);
    expect(events).toContain('compiled');
    expect(events).toContain('verifying');
    expect(events).toContain('complete');
  });

  it('fails fast with a clear message when BYOK API key is missing', async () => {
    const dir = makeTempProject();
    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      await expect(
        createFlowFromPrompt({
          projectDir: dir,
          prompt: 'Verify homepage loads',
          skipServerBoot: true,
        }),
      ).rejects.toThrow(/No BYOK API key configured for "openai"/);
    } finally {
      if (prevKey !== undefined) process.env.OPENAI_API_KEY = prevKey;
    }
  });

  it('rejects and writes no spec when the model reports cannotComplete', async () => {
    const dir = makeTempProject();

    const mockSession: BrowserSession = {
      goto: async () => {},
      getUrl: () => 'http://localhost:3000/',
      getAriaSnapshot: async () => '- heading "Home" [level=1]',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'cannotComplete',
              input: JSON.stringify({ reason: 'No /login route exists on the live app' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(120, 20),
          warnings: [],
        },
      ],
    });

    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        prompt: 'Log in on /login',
        skipServerBoot: true,
        verify: false,
        sessionOverride: mockSession,
        languageModelOverride: {
          provider: 'openai',
          modelId: 'gpt-4o',
          model: mockModel,
        },
      }),
    ).rejects.toThrow(/Could not complete flow on live app: No \/login route exists/);

    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.healgate', 'flows'))).toBe(false);
  });

  it('rejects and writes no spec when maxSteps is reached without finish', async () => {
    const dir = makeTempProject();

    const mockSession: BrowserSession = {
      goto: async () => {},
      getUrl: () => 'http://localhost:3000/',
      getAriaSnapshot: async () => '- heading "Home" [level=1]\n- button "Create Project"',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'clickRole',
              input: JSON.stringify({ role: 'button', name: 'Create Project' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(150, 25),
          warnings: [],
        },
      ],
    });

    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        prompt: 'Click Create Project and verify',
        skipServerBoot: true,
        verify: false,
        maxSteps: 1,
        sessionOverride: mockSession,
        languageModelOverride: {
          provider: 'openai',
          modelId: 'gpt-4o',
          model: mockModel,
        },
      }),
    ).rejects.toThrow(/stopped after 1 steps without completing the requested flow/);

    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.healgate', 'flows'))).toBe(false);
  });

  it('rejects and writes no spec when finish is called with zero assertion steps', async () => {
    const dir = makeTempProject();

    const mockSession: BrowserSession = {
      goto: async () => {},
      getUrl: () => 'http://localhost:3000/',
      getAriaSnapshot: async () => '- heading "Home" [level=1]\n- button "Create Project"',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'clickRole',
              input: JSON.stringify({ role: 'button', name: 'Create Project' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(150, 25),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-2',
              toolName: 'finish',
              input: JSON.stringify({
                flowName: 'Create Project',
                testTitle: 'creates a new project',
                summary: 'Clicked Create Project.',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(180, 30),
          warnings: [],
        },
      ],
    });

    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        prompt: 'Click Create Project',
        skipServerBoot: true,
        verify: false,
        sessionOverride: mockSession,
        languageModelOverride: {
          provider: 'openai',
          modelId: 'gpt-4o',
          model: mockModel,
        },
      }),
    ).rejects.toThrow(/finished without recording any assertion/);

    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.healgate', 'flows'))).toBe(false);
  });

  it('does not record a failed HTTP 404 goto as a step and recovers via cannotComplete', async () => {
    const dir = makeTempProject();

    const mockSession: BrowserSession = {
      goto: async (url) => {
        if (url.includes('/missing')) {
          throw new Error(`HTTP 404 on ${url}`);
        }
      },
      getUrl: () => 'http://localhost:3000/',
      getAriaSnapshot: async () => '- heading "Home" [level=1]',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'goto',
              input: JSON.stringify({ path: '/missing' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(120, 20),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-2',
              toolName: 'cannotComplete',
              input: JSON.stringify({ reason: 'Route /missing returns HTTP 404 on the live app' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(150, 25),
          warnings: [],
        },
      ],
    });

    const stepEvents: { message?: string; ok?: boolean; hasStep: boolean }[] = [];

    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        prompt: 'Open /missing and verify',
        skipServerBoot: true,
        verify: false,
        sessionOverride: mockSession,
        languageModelOverride: {
          provider: 'openai',
          modelId: 'gpt-4o',
          model: mockModel,
        },
        onEvent: (e) => {
          if (e.type === 'step') {
            stepEvents.push({ message: e.message, ok: e.ok, hasStep: e.step !== undefined });
          }
        },
      }),
    ).rejects.toThrow(/Could not complete flow on live app: Route \/missing returns HTTP 404/);

    const failedGotoEvents = stepEvents.filter(
      (e) => e.ok === false && e.hasStep === false && /Navigate to \/missing/.test(e.message ?? ''),
    );
    expect(failedGotoEvents.length).toBe(1);

    const recordedSteps = stepEvents.filter((e) => e.hasStep && e.ok === true);
    expect(recordedSteps.map((e) => e.message)).toEqual(['Opened /']);

    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.healgate', 'flows'))).toBe(false);
  });

  it('defaults starting route from baseURL subpath, blocks redundant reload & speculative goto loops, and allows non-recorded waitForContent', async () => {
    const dir = makeTempProject();
    saveConfig(dir, {
      schemaVersion: 1,
      framework: 'generic',
      packageManager: 'npm',
      baseURL: 'https://searchmydeal.com/hakkaheritage',
      devCommand: null,
      testDir: 'tests',
      playwrightConfig: 'playwright.config.mjs',
      defaultProvider: 'openai',
      defaultModel: DEFAULT_MODELS.openai,
    });

    const visitedUrls: string[] = [];
    let currentUrl = 'https://searchmydeal.com/hakkaheritage';
    let hydrated = false;
    let clickedOrder = false;

    const mockSession: BrowserSession = {
      goto: async (url) => {
        visitedUrls.push(url);
        currentUrl = url;
      },
      getUrl: () => currentUrl,
      getAriaSnapshot: async () => {
        if (!hydrated) return '- main:\n  - img "ZipZappos Logo"';
        if (clickedOrder) return '- heading "Menu" [level=1]\n- heading "Soup" [level=2]';
        return '- dialog "Order details":\n  - button "Start Order"';
      },
      waitForContent: async () => {
        hydrated = true;
      },
      clickRole: async (_role, name) => {
        if (name === 'Start Order') clickedOrder = true;
      },
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async (_role, name) => {
        if (!clickedOrder || name !== 'Menu') throw new Error('Menu not visible');
      },
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        // Attempt 1: redundant reload of same path -> must be blocked without recording a step
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'goto',
              input: JSON.stringify({ path: '/hakkaheritage' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 20),
          warnings: [],
        },
        // Attempt 2: call waitForContent -> hydrates page without recording waitForTimeout
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-2',
              toolName: 'waitForContent',
              input: JSON.stringify({ seconds: 4 }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(120, 20),
          warnings: [],
        },
        // Attempt 3: click Start Order
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-3',
              toolName: 'clickRole',
              input: JSON.stringify({ role: 'button', name: 'Start Order' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(140, 25),
          warnings: [],
        },
        // Attempt 4: assert Menu visible
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-4',
              toolName: 'assertVisibleRole',
              input: JSON.stringify({ role: 'heading', name: 'Menu' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(160, 25),
          warnings: [],
        },
        // Attempt 5: finish
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-5',
              toolName: 'finish',
              input: JSON.stringify({
                flowName: 'Storefront Menu',
                testTitle: 'opens storefront and starts order',
                summary:
                  'Waited for SPA hydration, clicked Start Order, and verified Menu heading.',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(180, 30),
          warnings: [],
        },
      ],
    });

    const result = await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Open storefront and start an order',
      skipServerBoot: true,
      verify: false,
      sessionOverride: mockSession,
      languageModelOverride: {
        provider: 'openai',
        modelId: 'gpt-4o',
        model: mockModel,
      },
    });

    // Opened /hakkaheritage automatically (NOT /) and never reloaded it
    expect(visitedUrls).toEqual(['https://searchmydeal.com/hakkaheritage']);
    expect(result.stepsCount).toBe(3); // goto + clickRole + assertVisibleRole (no duplicate goto, no wait step)
    expect(result.specCode).toContain('await page.goto("/hakkaheritage");');
    expect(result.specCode).not.toContain('waitForTimeout');
  });

  it('blocks runaway speculative goto loops without interaction', async () => {
    const dir = makeTempProject();
    const visitedUrls: string[] = [];
    let currentUrl = 'http://localhost:3000/';

    const mockSession: BrowserSession = {
      goto: async (url) => {
        visitedUrls.push(url);
        currentUrl = url;
      },
      getUrl: () => currentUrl,
      getAriaSnapshot: async () => '- heading "Not Found" [level=1]',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c1',
              toolName: 'goto',
              input: JSON.stringify({ path: '/shop' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 15),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c2',
              toolName: 'goto',
              input: JSON.stringify({ path: '/cart' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 15),
          warnings: [],
        },
        // 3rd consecutive goto without interaction -> must be blocked!
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c3',
              toolName: 'goto',
              input: JSON.stringify({ path: '/login' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 15),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c4',
              toolName: 'cannotComplete',
              input: JSON.stringify({ reason: 'Storefront routes are missing on the live app' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 20),
          warnings: [],
        },
      ],
    });

    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        prompt: 'Checkout on storefront',
        skipServerBoot: true,
        verify: false,
        sessionOverride: mockSession,
        languageModelOverride: {
          provider: 'openai',
          modelId: 'gpt-4o',
          model: mockModel,
        },
      }),
    ).rejects.toThrow(/Storefront routes are missing/);

    // /login was blocked before navigating
    expect(visitedUrls).toEqual([
      'http://localhost:3000/',
      'http://localhost:3000/shop',
      'http://localhost:3000/cart',
    ]);
  });

  it('rejects duplicate explicit flow names before spending AI tokens and disambiguates colliding AI-generated names', async () => {
    const dir = makeTempProject();
    saveFlow(dir, {
      schemaVersion: 1,
      slug: 'checkout-flow',
      name: 'Checkout flow',
      prompt: 'Existing checkout',
      specFile: 'tests/checkout-flow.spec.ts',
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
      createdBy: 'ai',
      aiUsage: null,
    });

    let browserTouched = false;
    const mockSession: BrowserSession = {
      goto: async () => {
        browserTouched = true;
      },
      getUrl: () => 'http://localhost:3000/',
      getAriaSnapshot: async () => '- heading "Home" [level=1]',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    // 1. Explicit duplicate name (even with different casing) fails fast at $0 tokens
    await expect(
      createFlowFromPrompt({
        projectDir: dir,
        name: 'checkout flow',
        prompt: 'Test checkout',
        skipServerBoot: true,
        verify: false,
        sessionOverride: mockSession,
      }),
    ).rejects.toBeInstanceOf(DuplicateFlowNameError);
    expect(browserTouched).toBe(false);

    // 2. When name is omitted and AI picks a colliding flowName, BOTH slug and display name disambiguate cleanly
    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c1',
              toolName: 'assertVisibleRole',
              input: JSON.stringify({ role: 'heading', name: 'Home' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 15),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c2',
              toolName: 'finish',
              input: JSON.stringify({
                flowName: 'Checkout flow',
                testTitle: 'verifies checkout flow',
                summary: 'Verified home heading.',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 20),
          warnings: [],
        },
      ],
    });

    const created = await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Verify homepage',
      skipServerBoot: true,
      verify: false,
      sessionOverride: mockSession,
      languageModelOverride: { provider: 'openai', modelId: 'gpt-4o', model: mockModel },
    });
    expect(created.flow.slug).toBe('checkout-flow-2');
    expect(created.flow.name).toBe('Checkout flow 2');
  });

  it('announces saved login session and propagates useAuth to verification without leaking secrets', async () => {
    const dir = makeTempProject();
    const secretCookie = 'SUPER_SECRET_COOKIE_NEVER_SEND_TO_AI';
    saveAuthStorageState(dir, {
      cookies: [
        {
          name: 'session_id',
          value: secretCookie,
          domain: 'localhost',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    });

    const makeMockSession = (): BrowserSession => ({
      goto: async () => {},
      getUrl: () => 'http://localhost:3000/dashboard',
      getAriaSnapshot: async () => '- heading "Dashboard" [level=1]',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    });

    const makeModel = (flowName: string) =>
      new MockLanguageModelV4({
        provider: 'openai',
        modelId: 'gpt-4o',
        doGenerate: [
          {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'c1',
                toolName: 'assertVisibleRole',
                input: JSON.stringify({ role: 'heading', name: 'Dashboard' }),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: makeMockUsage(100, 15),
            warnings: [],
          },
          {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'c2',
                toolName: 'finish',
                input: JSON.stringify({
                  flowName,
                  testTitle: `verifies ${flowName}`,
                  summary: 'Verified dashboard heading.',
                }),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: makeMockUsage(100, 20),
            warnings: [],
          },
        ],
      });

    // 1. Default (useAuth = true): emits status event without secrets and passes useAuth: true
    const authMessages: string[] = [];
    let verifyUseAuth: boolean | undefined;
    await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Check dashboard while signed in',
      skipServerBoot: true,
      sessionOverride: makeMockSession(),
      languageModelOverride: { provider: 'openai', modelId: 'gpt-4o', model: makeModel('Dash 1') },
      onEvent: (e) => {
        if (e.message) authMessages.push(e.message);
      },
      runTestsFn: async (opts) => {
        verifyUseAuth = opts.useAuth;
        return {
          schemaVersion: 1,
          runId: 'run-auth-1',
          startedAt: '2026-12-28T00:00:00.000Z',
          finishedAt: '2026-12-28T00:00:01.000Z',
          durationMs: 500,
          status: 'passed',
          exitCode: 0,
          tokensUsed: 0,
          flowSlug: 'dash-1',
          specFilter: opts.target ?? null,
          command: 'playwright test',
          testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
          outputTail: '1 passed',
          triage: null,
        };
      },
    });
    expect(authMessages.some((m) => m.includes('.healgate/auth/default.json'))).toBe(true);
    expect(authMessages.join('\n')).not.toContain(secretCookie);
    expect(verifyUseAuth).toBe(true);

    // 2. Logged-out mode (useAuth = false): skips saved session notice and passes useAuth: false
    const loggedOutMessages: string[] = [];
    let verifyLoggedOut: boolean | undefined;
    await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Check public login page',
      useAuth: false,
      skipServerBoot: true,
      sessionOverride: makeMockSession(),
      languageModelOverride: { provider: 'openai', modelId: 'gpt-4o', model: makeModel('Dash 2') },
      onEvent: (e) => {
        if (e.message) loggedOutMessages.push(e.message);
      },
      runTestsFn: async (opts) => {
        verifyLoggedOut = opts.useAuth;
        return {
          schemaVersion: 1,
          runId: 'run-auth-2',
          startedAt: '2026-12-28T00:00:00.000Z',
          finishedAt: '2026-12-28T00:00:01.000Z',
          durationMs: 500,
          status: 'passed',
          exitCode: 0,
          tokensUsed: 0,
          flowSlug: 'dash-2',
          specFilter: opts.target ?? null,
          command: 'playwright test',
          testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
          outputTail: '1 passed',
          triage: null,
        };
      },
    });
    expect(loggedOutMessages.some((m) => m.includes('.healgate/auth/'))).toBe(false);
    expect(verifyLoggedOut).toBe(false);
  });

  it('persists useAuth: false in the flow record and emits an empty storageState override in the spec (B5)', async () => {
    const dir = makeTempProject();

    const mockSession: BrowserSession = {
      goto: async () => {},
      getUrl: () => 'http://localhost:3000/login',
      getAriaSnapshot: async () => '- heading "Sign in" [level=1]\n- textbox "Email"',
      clickRole: async () => {},
      clickText: async () => {},
      fillLabel: async () => {},
      fillPlaceholder: async () => {},
      selectOption: async () => {},
      pressKey: async () => {},
      assertVisibleRole: async () => {},
      assertVisibleText: async () => {},
      close: async () => {},
    };

    const mockModel = new MockLanguageModelV4({
      provider: 'openai',
      modelId: 'gpt-4o',
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c1',
              toolName: 'assertVisibleRole',
              input: JSON.stringify({ role: 'heading', name: 'Sign in' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 15),
          warnings: [],
        },
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c2',
              toolName: 'finish',
              input: JSON.stringify({
                flowName: 'Public Login',
                testTitle: 'shows the public login form while logged out',
                summary: 'Verified the public login form.',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: makeMockUsage(100, 20),
          warnings: [],
        },
      ],
    });

    const result = await createFlowFromPrompt({
      projectDir: dir,
      prompt: 'Check the public login form while logged out',
      useAuth: false,
      skipServerBoot: true,
      sessionOverride: mockSession,
      languageModelOverride: { provider: 'openai', modelId: 'gpt-4o', model: mockModel },
      runTestsFn: async () => ({
        schemaVersion: 1,
        runId: 'run-b5-1',
        startedAt: '2026-12-28T00:00:00.000Z',
        finishedAt: '2026-12-28T00:00:01.000Z',
        durationMs: 500,
        status: 'passed',
        exitCode: 0,
        tokensUsed: 0,
        flowSlug: 'public-login',
        specFilter: null,
        command: 'playwright test',
        testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
        outputTail: '1 passed',
        triage: null,
      }),
    });

    expect(result.flow.useAuth).toBe(false);
    const saved = loadFlow(dir, result.flow.slug);
    expect(saved?.useAuth).toBe(false);

    const specCode = fs.readFileSync(path.join(dir, result.flow.specFile), 'utf8');
    expect(specCode).toContain('test.use({ storageState: { cookies: [], origins: [] } });');
  });
});
