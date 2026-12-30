import fs from 'node:fs';
import path from 'node:path';
import type { LanguageModel } from 'ai';
import { getAuthStateRelPath, resolveActiveAuthStatePath } from '../core/auth-store.js';
import { type AiProviderId, DEFAULT_AUTH_PROFILE, loadConfig } from '../core/config.js';
import { detectProject } from '../core/detect.js';
import {
  type FlowRecord,
  findDuplicateFlow,
  listFlows,
  normalizeFlowNameKey,
  saveFlow,
  slugifyFlowName,
} from '../core/flows.js';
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
  useAuth?: boolean;
  authProfile?: string;
  maxSteps?: number;
  abortSignal?: AbortSignal;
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

export class DuplicateFlowNameError extends Error {
  readonly statusCode = 409;
  readonly existingSlug: string;
  readonly existingSpecFile: string;

  constructor(existingName: string, existingSlug: string, existingSpecFile: string) {
    super(
      `A flow named "${existingName}" (${existingSpecFile}) already exists. Choose a different flow name.`,
    );
    this.name = 'DuplicateFlowNameError';
    this.existingSlug = existingSlug;
    this.existingSpecFile = existingSpecFile;
  }
}

function chooseUniqueIdentity(
  projectDir: string,
  testDir: string,
  preferredName: string,
): { slug: string; name: string } {
  const trimmedName = preferredName.trim() || 'Flow';
  const baseSlug = slugifyFlowName(trimmedName);
  const existing = listFlows(projectDir, testDir);
  const existingSlugs = new Set(existing.map((f) => f.slug));
  const existingNames = new Set(existing.map((f) => normalizeFlowNameKey(f.name)));

  if (!existingSlugs.has(baseSlug) && !existingNames.has(normalizeFlowNameKey(trimmedName))) {
    return { slug: baseSlug, name: trimmedName };
  }
  let n = 2;
  while (
    existingSlugs.has(`${baseSlug}-${n}`) ||
    existingNames.has(normalizeFlowNameKey(`${trimmedName} ${n}`))
  ) {
    n += 1;
  }
  return { slug: `${baseSlug}-${n}`, name: `${trimmedName} ${n}` };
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

  // Fail fast before spending any AI tokens if the user explicitly chose an existing name.
  const explicitName = options.name?.trim();
  if (explicitName) {
    const duplicate = findDuplicateFlow(projectDir, explicitName, testDir);
    if (duplicate) {
      throw new DuplicateFlowNameError(duplicate.name, duplicate.slug, duplicate.specFile);
    }
  }

  const resolvedModel =
    options.languageModelOverride ??
    createByokLanguageModel(projectDir, {
      provider: options.provider,
      model: options.model,
    });

  const useAuth = options.useAuth !== false;
  const authProfile = options.authProfile ?? DEFAULT_AUTH_PROFILE;
  const authStatePath = useAuth ? resolveActiveAuthStatePath(projectDir, authProfile) : null;

  emit({
    type: 'status',
    timestamp: new Date().toISOString(),
    message: `Using ${resolvedModel.provider}/${resolvedModel.modelId} (BYOK) to explore ${baseURL}`,
  });

  if (authStatePath) {
    emit({
      type: 'status',
      timestamp: new Date().toISOString(),
      message: `Using saved login session (${getAuthStateRelPath(authProfile)}) — credentials stay local and are never sent to AI`,
    });
  }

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
      storageStatePath: authStatePath ?? undefined,
      model: resolvedModel.model,
      provider: resolvedModel.provider,
      modelId: resolvedModel.modelId,
      headed: options.headed,
      maxSteps: options.maxSteps,
      abortSignal: options.abortSignal,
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
              useAuth,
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

    if (options.abortSignal?.aborted) {
      throw new Error('Flow creation was cancelled.');
    }

    const { slug, name: resolvedName } = chooseUniqueIdentity(
      projectDir,
      testDir,
      explicitName || explored.flowName,
    );
    const specFile = `${testDir.replace(/^\.\/+/, '').replace(/\/+$/, '')}/${slug}.spec.ts`;
    const absSpecPath = path.resolve(projectDir, specFile);

    const specCode = compilePlaywrightSpec({
      testTitle: explored.testTitle,
      prompt,
      steps: explored.steps,
      useAuth,
    });

    fs.mkdirSync(path.dirname(absSpecPath), { recursive: true });
    fs.writeFileSync(absSpecPath, specCode, 'utf8');

    const now = new Date().toISOString();
    const flow: FlowRecord = {
      schemaVersion: 1,
      slug,
      name: resolvedName,
      testTitle: explored.testTitle,
      prompt,
      specFile,
      steps: explored.steps,
      ...(useAuth ? {} : { useAuth: false }),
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
        useAuth,
        authProfile,
        abortSignal: options.abortSignal,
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
