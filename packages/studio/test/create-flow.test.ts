import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, it } from 'vitest';
import { createFlowFromPrompt } from '../src/ai/create-flow.js';
import type { BrowserSession } from '../src/ai/explorer.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import { loadFlow } from '../src/core/flows.js';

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
});
