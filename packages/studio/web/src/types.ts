export type AiProviderId = 'openai' | 'anthropic' | 'google' | 'deepseek';
export type TriageVerdict = 'APP_ERROR' | 'UI_DRIFT' | 'VALUE_MISMATCH' | 'FLAKE' | 'UNKNOWN';

export interface ProjectOverview {
  initialized: boolean;
  runInProgress: boolean;
  detected: {
    projectDir: string;
    name: string;
    framework: string;
    frameworkLabel: string;
    packageManager: string;
    baseURL: string;
    devCommand: string | null;
    testDir: string;
    hasPlaywrightTest: boolean;
    hasHealgateReporter: boolean;
  };
  config: {
    framework: string;
    packageManager: string;
    baseURL: string;
    devCommand: string | null;
    testDir: string;
    playwrightConfig: string;
    defaultProvider: AiProviderId;
    defaultModel: string;
  } | null;
  stats: {
    flowCount: number;
    totalRuns: number;
    passedRuns: number;
    failedRuns: number;
    tokensUsedOnRuns: 0;
    totalAiCreationTokens: number;
  };
}

export interface FlowItem {
  slug: string;
  name: string;
  prompt: string;
  specFile: string;
  createdAt: string;
  updatedAt: string;
  createdBy: 'ai' | 'manual';
  existsOnDisk: boolean;
  aiUsage: {
    provider: AiProviderId;
    model: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    recordedAt: string;
  } | null;
  lastRunStatus: 'passed' | 'failed' | 'error' | null;
  lastRunAt: string | null;
  lastRunId: string | null;
}

export interface HealgateCluster {
  clusterId: string;
  rootCauseKey: string;
  verdict: TriageVerdict;
  summary: string;
  count: number;
  evidenceIds: string[];
  evidenceDetails: Array<{ id: string; summary: string; count: number }>;
  diffExcerpts: string[];
  hypotheses: string[];
  tests: Array<{ testFile: string; testLine: number; testTitle: string }>;
}

export interface RunRecord {
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'passed' | 'failed' | 'error';
  exitCode: number;
  tokensUsed: 0;
  flowSlug: string | null;
  specFilter: string | null;
  command: string;
  testCounts: {
    total: number;
    passed: number;
    failed: number;
    flaky: number;
    skipped: number;
  };
  outputTail: string;
  triage: {
    available: boolean;
    error?: string;
    counts: Record<TriageVerdict, number>;
    clusters: HealgateCluster[];
  } | null;
}

export interface PublicSettings {
  defaultProvider: AiProviderId;
  defaultModel: string;
  defaultModels: Record<AiProviderId, string>;
  providers: Array<{
    provider: AiProviderId;
    envVar: string;
    configured: boolean;
    source: 'env-local' | 'process-env' | 'none';
    masked: string | null;
  }>;
}
