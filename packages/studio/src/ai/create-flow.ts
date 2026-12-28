import fs from 'node:fs';
import path from 'node:path';
import type { LanguageModel } from 'ai';
import { type AiProviderId, loadConfig } from '../core/config.js';
import { detectProject } from '../core/detect.js';
import { type FlowRecord, listFlows, saveFlow, slugifyFlowName } from '../core/flows.js';
import { type RunTestsOptions, runTests } from '../core/runner.js';
import type { RunRecord } from '../core/runs.js';
import { ensureAppServer } from './app-server.js';
import { compilePlaywrightSpec, type RecordedStep } from './compiler.js';
import { type BrowserSession, exploreAndRecord } from './explorer.js';
import { createByokLanguageModel } from './provider.js';

export interface CreateFlowEvent {
  type: 'status' | 'step' | 'compiled' | 'verifying' | 'complete' | 'error';
  timestamp: string;
  message?: string;
  step?: RecordedStep;
  ok?: boolean;
  partialCode?: string;
  specCode?: string;
  result?: CreateFlowResult;
}

export interface CreateFlowOptions {
  projectDir: string;
  prompt: string;
  name?: string;
  startPath?: string;
  provider?: AiProviderId;
  model?: string;
  headed?: boolean;
  verify?: boolean;
  maxSteps?: number;
  onEvent?: (event: CreateFlowEvent) => void;
  // Injectable dependencies for deterministic tests
  languageModelOverride?: {
    provider: AiProviderId;
    modelId: string;
    model: LanguageModel;
  };
  sessionOverride?: BrowserSession;
  skipServerBoot?: boolean;
  runTestsFn?: (options: RunTestsOptions) => Promise<RunRecord>;
}

export interface CreateFlowResult {
  flow: FlowRecord;
  specCode: string;
  stepsCount: number;
  verified: boolean;
  verificationRun: RunRecord | null;
  summary: string;
}

function chooseUniqueSlug(projectDir: string, testDir: string, preferred: string): string {
  const base = slugifyFlowName(preferred);
  const existing = new Set(listFlows(projectDir, testDir).map((f) => f.slug));
  if (!existing.has(base)) return base;
  let n = 2;
  while (existing.has(`${base}-${n}`)) {
    n += 1;
  }
  return `${base}-${n}`;
}

export async function createFlowFromPrompt(options: CreateFlowOptions): Promise<CreateFlowResult> {
  const projectDir = path.resolve(options.projectDir);
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new Error('Test prompt must not be empty.');
  }

  const emit = options.onEvent ?? (() => {});
  const config = loadConfig(projectDir);
  const detected = config ? null : detectProject(projectDir);
  const baseURL = config?.baseURL ?? detected?.baseURL ?? 'http://localhost:3000';
  const devCommand = config?.devCommand ?? detected?.devCommand ?? null;
  const testDir = config?.testDir ?? detected?.testDir ?? 'tests';

  const resolvedModel =
    options.languageModelOverride ??
    createByokLanguageModel(projectDir, {
      provider: options.provider,
      model: options.model,
    });

  emit({
    type: 'status',
    timestamp: new Date().toISOString(),
    message: `Using ${resolvedModel.provider}/${resolvedModel.modelId} (BYOK) to explore ${baseURL}`,
  });

  const serverHandle = options.skipServerBoot
    ? { reused: true, stop: async () => {} }
    : await ensureAppServer({
        projectDir,
        baseURL,
        devCommand,
        onStatus: (msg) =>
          emit({ type: 'status', timestamp: new Date().toISOString(), message: msg }),
      });

  try {
    const liveSteps: RecordedStep[] = [];
    const draftTitle = options.name?.trim() || prompt.slice(0, 64);

    const explored = await exploreAndRecord({
      projectDir,
      prompt,
      baseURL,
      startPath: options.startPath,
      model: resolvedModel.model,
      provider: resolvedModel.provider,
      modelId: resolvedModel.modelId,
      headed: options.headed,
      maxSteps: options.maxSteps,
      session: options.sessionOverride,
      onStep: (message, step, meta) => {
        let partialCode: string | undefined;
        if (step) {
          liveSteps.push(step);
          try {
            partialCode = compilePlaywrightSpec({
              testTitle: draftTitle,
              prompt,
              steps: liveSteps,
            });
          } catch {
            // Keep streaming even if preview compilation fails
          }
        }
        emit({
          type: 'step',
          timestamp: new Date().toISOString(),
          message,
          ...(step ? { step } : {}),
          ...(meta ? { ok: meta.ok } : {}),
          ...(partialCode ? { partialCode } : {}),
        });
      },
    });

    const slug = chooseUniqueSlug(projectDir, testDir, options.name ?? explored.flowName);
    const specFile = `${testDir.replace(/^\.\/+/, '').replace(/\/+$/, '')}/${slug}.spec.ts`;
    const absSpecPath = path.resolve(projectDir, specFile);

    const specCode = compilePlaywrightSpec({
      testTitle: explored.testTitle,
      prompt,
      steps: explored.steps,
    });

    fs.mkdirSync(path.dirname(absSpecPath), { recursive: true });
    fs.writeFileSync(absSpecPath, specCode, 'utf8');

    const now = new Date().toISOString();
    const flow: FlowRecord = {
      schemaVersion: 1,
      slug,
      name: options.name?.trim() || explored.flowName,
      testTitle: explored.testTitle,
      prompt,
      specFile,
      steps: explored.steps,
      createdAt: now,
      updatedAt: now,
      createdBy: 'ai',
      aiUsage: explored.aiUsage,
    };
    saveFlow(projectDir, flow);

    emit({
      type: 'compiled',
      timestamp: new Date().toISOString(),
      message: `Compiled ${specFile} (${explored.steps.length} verified steps, ${explored.aiUsage.totalTokens} creation tokens)`,
      specCode,
    });

    let verificationRun: RunRecord | null = null;
    let verified = false;
    if (options.verify !== false) {
      emit({
        type: 'verifying',
        timestamp: new Date().toISOString(),
        message: `Verifying ${specFile} with plain Playwright ($0 tokens)...`,
      });
      const execRun = options.runTestsFn ?? runTests;
      verificationRun = await execRun({
        projectDir,
        target: specFile,
        headed: options.headed,
        triageOnFailure: true,
      });
      verified = verificationRun.status === 'passed';
    }

    const result: CreateFlowResult = {
      flow,
      specCode,
      stepsCount: explored.steps.length,
      verified,
      verificationRun,
      summary: explored.summary,
    };

    emit({
      type: 'complete',
      timestamp: new Date().toISOString(),
      message: verified
        ? `Verified! ${specFile} passes with plain Playwright at $0/run.`
        : `Saved ${specFile}${options.verify === false ? ' (verification skipped)' : ' (live verification failed — inspect run)'}.`,
      result,
    });

    return result;
  } finally {
    await serverHandle.stop();
  }
}
