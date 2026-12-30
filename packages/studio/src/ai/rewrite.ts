import fs from 'node:fs';
import path from 'node:path';
import { generateText, type LanguageModel } from 'ai';
import { type AiProviderId, loadConfig } from '../core/config.js';
import { detectProject } from '../core/detect.js';
import { createUnifiedDiff } from '../core/diff.js';
import {
  type FlowSummary,
  type FlowTokenUsage,
  listFlows,
  loadFlow,
  readFlowSpecCode,
  saveFlow,
} from '../core/flows.js';
import { type RunTestsOptions, runTests } from '../core/runner.js';
import type { RunRecord } from '../core/runs.js';
import { createByokLanguageModel } from './provider.js';

export interface RewritePreviewOptions {
  projectDir: string;
  slug: string;
  instruction: string;
  provider?: AiProviderId;
  model?: string;
  languageModelOverride?: {
    provider: AiProviderId;
    modelId: string;
    model: LanguageModel;
  };
}

export interface RewritePreviewResult {
  flow: FlowSummary;
  specFile: string;
  beforeContent: string;
  afterContent: string;
  unifiedDiff: string;
  aiUsage: FlowTokenUsage;
}

export interface ApplySpecEditOptions {
  projectDir: string;
  slug: string;
  beforeContent: string;
  afterContent: string;
  instruction?: string;
  aiUsage?: FlowTokenUsage;
  verify?: boolean;
  useAuth?: boolean;
  authProfile?: string;
  rollbackOnFailure?: boolean;
  runTestsFn?: (options: RunTestsOptions) => Promise<RunRecord>;
}

export interface ApplySpecEditResult {
  applied: boolean;
  rolledBack: boolean;
  specFile: string;
  unifiedDiff: string;
  verificationRun: RunRecord | null;
  failureSummary?: string;
  message: string;
}

function summarizeRunFailure(run: RunRecord): string {
  const cluster = run.triage?.available ? run.triage.clusters[0] : undefined;
  if (cluster?.summary) {
    return `[${cluster.verdict}] ${cluster.summary}`;
  }
  const lines = run.outputTail.split(/\r?\n/).map((l) => l.trim());
  const errLine = lines.find((l) => /^Error:|^TimeoutError:/.test(l));
  const locLine = lines.find((l) => /^Locator:/.test(l));
  if (errLine && locLine) return `${errLine} (${locLine})`;
  if (errLine) return errLine;
  const firstFail = lines.find((l) => /not found|timed out|exceeded|404|failed/i.test(l));
  return firstFail ?? `Playwright exited with code ${run.exitCode}.`;
}

const FORBIDDEN_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(?:node:)?child_process\b/,
    reason: 'child_process imports are forbidden in Playwright specs',
  },
  {
    re: /\b(?:node:)?fs(?:\/promises)?\b/,
    reason: 'filesystem imports are forbidden in Playwright specs',
  },
  {
    re: /\b(?:node:)?(?:vm|worker_threads|cluster|dgram|net|tls|dns|os|module)\b/,
    reason: 'low-level Node built-in modules are forbidden in Playwright specs',
  },
  {
    re: /\bcreateRequire\s*\(/,
    reason: 'createRequire() is forbidden in Playwright specs',
  },
  {
    re: /\brequire\s*\(/,
    reason: 'require() is forbidden in Playwright specs',
  },
  {
    re: /\bimport\s*\(/,
    reason: 'dynamic import() is forbidden in Playwright specs',
  },
  { re: /\beval\s*\(/, reason: 'eval() is forbidden in Playwright specs' },
  {
    re: /\b(?:new\s+)?Function\s*\(/,
    reason: 'Function() constructor is forbidden in Playwright specs',
  },
  {
    re: /\bprocess\s*(?:\.\s*(?:binding|dlopen|mainModule|kill|exit|env)|\[)/,
    reason: 'direct process internals and process.env access are forbidden in Playwright specs',
  },
  {
    re: /\bglobalThis\s*(?:\[|\.)/,
    reason: 'globalThis dynamic lookups are forbidden in Playwright specs',
  },
];

const AI_ONLY_FORBIDDEN_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\.\s*storageState\s*\(/,
    reason: 'reading browser storageState() is forbidden in AI-generated specs',
  },
  {
    re: /\bfetch\s*\(/,
    reason:
      'arbitrary fetch() calls are forbidden in AI-generated specs (use Playwright request fixture if needed)',
  },
];

const STATIC_IMPORT_RE = /^\s*import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?(['"])([^'"]+)\1\s*;?/gm;

function normalizeConcatenatedLiterals(code: string): string {
  // Collapse simple string concatenation bypasses such as 'child' + '_process'
  return code.replace(/(["'])([^"'\r\n]*)\1\s*\+\s*(["'])([^"'\r\n]*)\3/g, '"$2$4"');
}

export function stripMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:ts|tsx|typescript|js|javascript)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(
    trimmed,
  );
  const body = fenced?.[1] ?? trimmed;
  return body.endsWith('\n') ? body : `${body}\n`;
}

export function validateRewrittenSpec(code: string, source: 'ai' | 'manual' = 'ai'): void {
  const subject = source === 'ai' ? 'AI rewrite' : 'Playwright spec';
  if (code.trim().length === 0) {
    throw new Error(
      source === 'ai'
        ? 'AI returned an empty Playwright spec.'
        : 'Playwright spec cannot be empty.',
    );
  }
  if (!code.includes('@playwright/test') || !/\btest\s*\(/.test(code)) {
    throw new Error(
      `${subject} does not look like a valid Playwright spec (missing @playwright/test import or test() block).`,
    );
  }

  // Normalize simple concatenated string literals before scanning
  const normalized = normalizeConcatenatedLiterals(code);
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(code) || rule.re.test(normalized)) {
      throw new Error(`Rejected unsafe ${subject}: ${rule.reason}.`);
    }
  }

  if (source === 'ai') {
    for (const rule of AI_ONLY_FORBIDDEN_PATTERNS) {
      if (rule.re.test(code) || rule.re.test(normalized)) {
        throw new Error(`Rejected unsafe ${subject}: ${rule.reason}.`);
      }
    }
    STATIC_IMPORT_RE.lastIndex = 0;
    for (const match of code.matchAll(STATIC_IMPORT_RE)) {
      const specifier = match[2] ?? '';
      if (
        specifier !== '@playwright/test' &&
        !specifier.startsWith('./') &&
        !specifier.startsWith('../')
      ) {
        throw new Error(
          `Rejected unsafe ${subject}: unexpected import "${specifier}" (only @playwright/test or local relative helpers are allowed).`,
        );
      }
    }
  }
}

function findFlowOrThrow(projectDir: string, slug: string): FlowSummary {
  const config = loadConfig(projectDir);
  const testDir = config?.testDir ?? detectProject(projectDir).testDir;
  const flow = listFlows(projectDir, testDir).find((f) => f.slug === slug);
  if (!flow) {
    throw new Error(`Flow "${slug}" not found.`);
  }
  return flow;
}

/**
 * Explicitly rewrites an existing Playwright spec using BYOK AI and returns a
 * unified diff preview WITHOUT modifying any file on disk.
 */
export async function previewAiRewrite(
  options: RewritePreviewOptions,
): Promise<RewritePreviewResult> {
  const projectDir = path.resolve(options.projectDir);
  const instruction = options.instruction.trim();
  if (!instruction) {
    throw new Error('Rewrite instruction must not be empty.');
  }

  const flow = findFlowOrThrow(projectDir, options.slug);
  const beforeContent = readFlowSpecCode(projectDir, flow.specFile);
  if (beforeContent === null) {
    throw new Error(`Spec file "${flow.specFile}" does not exist on disk.`);
  }

  const resolvedModel =
    options.languageModelOverride ??
    createByokLanguageModel(projectDir, {
      provider: options.provider,
      model: options.model,
    });

  const result = await generateText({
    model: resolvedModel.model,
    temperature: 0,
    system: [
      'You are healgate, an expert Playwright TypeScript engineer.',
      'Rewrite the provided Playwright test file strictly according to the user instruction.',
      'Rules:',
      '1. Output ONLY the complete updated TypeScript file content (no prose explanations).',
      '2. Prefer resilient role/label/text locators (getByRole, getByLabel, getByText).',
      '3. Never add page.waitForTimeout(), arbitrary sleeps, or .first() hacks.',
      '4. Never import fs, child_process, or execute shell commands.',
      '5. Keep existing unrelated tests and assertions intact unless asked to change them.',
    ].join('\n'),
    prompt: [
      `Target file: ${flow.specFile}`,
      flow.prompt ? `Original flow prompt: ${flow.prompt}` : '',
      `User change instruction: ${instruction}`,
      '',
      'Current Playwright spec:',
      '```ts',
      beforeContent,
      '```',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const afterContent = stripMarkdownCodeFence(result.text);
  validateRewrittenSpec(afterContent);

  const usage = result.totalUsage ?? result.usage;
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  const totalTokens = usage?.totalTokens ?? inputTokens + outputTokens;

  const unifiedDiff = createUnifiedDiff(flow.specFile, beforeContent, afterContent);

  return {
    flow,
    specFile: flow.specFile,
    beforeContent,
    afterContent,
    unifiedDiff,
    aiUsage: {
      provider: resolvedModel.provider,
      model: resolvedModel.modelId,
      inputTokens,
      outputTokens,
      totalTokens,
      recordedAt: new Date().toISOString(),
    },
  };
}

/**
 * Applies a previously previewed spec edit, verifies it live with plain Playwright
 * ($0 tokens), and performs an atomic byte-exact rollback if verification fails.
 */
export async function applySpecEditWithVerify(
  options: ApplySpecEditOptions,
): Promise<ApplySpecEditResult> {
  const projectDir = path.resolve(options.projectDir);
  const flow = findFlowOrThrow(projectDir, options.slug);
  validateRewrittenSpec(options.afterContent);

  const absSpec = path.resolve(projectDir, flow.specFile);
  if (!absSpec.startsWith(`${projectDir}${path.sep}`)) {
    throw new Error(`Refusing to write outside project root: ${flow.specFile}`);
  }
  if (!fs.existsSync(absSpec)) {
    throw new Error(`Spec file "${flow.specFile}" does not exist on disk.`);
  }

  const currentOnDisk = fs.readFileSync(absSpec, 'utf8');
  if (currentOnDisk !== options.beforeContent) {
    throw new Error(
      `Spec file "${flow.specFile}" changed on disk since preview was generated. Re-run preview before applying.`,
    );
  }

  const unifiedDiff = createUnifiedDiff(flow.specFile, options.beforeContent, options.afterContent);
  fs.writeFileSync(absSpec, options.afterContent, 'utf8');

  let verificationRun: RunRecord | null = null;
  if (options.verify !== false) {
    const execRun = options.runTestsFn ?? runTests;
    try {
      verificationRun = await execRun({
        projectDir,
        target: flow.specFile,
        useAuth: options.useAuth,
        authProfile: options.authProfile,
        triageOnFailure: true,
      });
    } catch (err: unknown) {
      if (options.rollbackOnFailure !== false) {
        fs.writeFileSync(absSpec, options.beforeContent, 'utf8');
      }
      throw err;
    }

    if (verificationRun.status !== 'passed' && options.rollbackOnFailure !== false) {
      fs.writeFileSync(absSpec, options.beforeContent, 'utf8');
      const failureSummary = summarizeRunFailure(verificationRun);
      return {
        applied: false,
        rolledBack: true,
        specFile: flow.specFile,
        unifiedDiff,
        verificationRun,
        failureSummary,
        message: `Verification failed (${failureSummary}) — rolled back ${flow.specFile} byte-for-byte.`,
      };
    }
  }

  // Update managed flow metadata timestamp & latest AI usage when present.
  // The raw spec was rewritten as code, so any persisted visual `steps` are now
  // stale — clear them so Visual mode never silently overwrites hand-edited code.
  const existingMeta = loadFlow(projectDir, flow.slug);
  const now = new Date().toISOString();
  if (existingMeta) {
    saveFlow(projectDir, {
      ...existingMeta,
      updatedAt: now,
      steps: undefined,
      ...(options.aiUsage ? { aiUsage: options.aiUsage } : {}),
    });
  } else if (options.aiUsage) {
    saveFlow(projectDir, {
      schemaVersion: 1,
      slug: flow.slug,
      name: flow.name,
      prompt: options.instruction?.trim() ?? flow.prompt,
      specFile: flow.specFile,
      createdAt: flow.createdAt,
      updatedAt: now,
      createdBy: flow.createdBy,
      aiUsage: options.aiUsage,
    });
  }

  return {
    applied: true,
    rolledBack: false,
    specFile: flow.specFile,
    unifiedDiff,
    verificationRun,
    message:
      options.verify === false
        ? `Updated ${flow.specFile} (verification skipped).`
        : `Applied & verified update to ${flow.specFile} with plain Playwright ($0).`,
  };
}
