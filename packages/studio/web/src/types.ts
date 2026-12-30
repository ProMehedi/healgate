export type AiProviderId = 'openai' | 'anthropic' | 'google' | 'deepseek';
export type TriageVerdict = 'APP_ERROR' | 'UI_DRIFT' | 'VALUE_MISMATCH' | 'FLAKE' | 'UNKNOWN';
export type ProjectKind = 'repo' | 'url';

export interface RegisteredProject {
  id: string;
  name: string;
  kind: ProjectKind;
  projectDir: string;
  baseURL: string;
  createdAt: string;
  lastOpenedAt: string;
}

export interface RegisteredProjectSummary extends RegisteredProject {
  exists: boolean;
}

export interface ProjectsListResponse {
  activeProjectId: string | null;
  projects: RegisteredProjectSummary[];
}

export interface AuthSessionStatus {
  configured: boolean;
  profile: string;
  relPath: string;
  savedAt: string | null;
  cookieCount: number;
  originCount: number;
  origins: string[];
  expired: boolean;
  expiresAt: string | null;
  playwrightConfigWired: boolean;
}

export interface AuthCaptureState {
  active: boolean;
  profile?: string;
  targetUrl?: string;
  currentUrl?: string;
  startedAt?: string;
}

export interface AuthStatusResponse {
  session: AuthSessionStatus | null;
  capture: AuthCaptureState;
}

export interface ProjectOverview {
  initialized: boolean;
  welcome?: boolean;
  runInProgress: boolean;
  captureActive?: boolean;
  auth?: AuthSessionStatus | null;
  activeProject?: RegisteredProject | null;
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
  } | null;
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

export type AriaRole =
  | 'button'
  | 'link'
  | 'textbox'
  | 'checkbox'
  | 'radio'
  | 'combobox'
  | 'heading'
  | 'tab'
  | 'menuitem'
  | 'listitem'
  | 'option'
  | 'dialog'
  | 'alert'
  | 'status'
  | 'img'
  | 'navigation'
  | 'main'
  | 'form'
  | 'searchbox'
  | 'switch';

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

export interface FlowItem {
  slug: string;
  name: string;
  testTitle?: string;
  prompt: string;
  specFile: string;
  steps?: RecordedStep[];
  useAuth?: boolean;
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
  flowSlugs?: string[];
  specFilter: string | null;
  specFilters?: string[];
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
    source: 'env-local' | 'global-env' | 'process-env' | 'none';
    masked: string | null;
  }>;
}

export type SettingsScope = 'global' | 'project';
