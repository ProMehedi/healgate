import fs from 'node:fs';
import path from 'node:path';
import {
  type AttemptRecord,
  type AttemptStatus,
  DEFAULT_RETENTION_RUNS,
  DEFAULT_STORE_DIR_NAME,
  extractTraceSignals,
  type FailingStep,
  type FailureBundle,
  type FailureBundleStatus,
  type FailureSignals,
  generateRunId,
  type NormalizedError,
  normalizeLocation,
  normalizeRepoPath,
  parseErrorContextYaml,
  type RedactOptions,
  redactFailureBundle,
  SCHEMA_VERSION,
  type ShardInfo,
  shouldPrintGitignoreTip,
  stripAnsi,
  type TestMetadata,
  writeRunBundles,
} from '@healgate/core';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';

export interface HealGateReporterOptions {
  /** Directory where `.gatekeeper` bundles are stored (default: `<rootDir>/.gatekeeper`). */
  outputDir?: string;
  /** Number of recent JSONL run files to retain (default: 20). */
  retentionRuns?: number;
  /** Additional user regexes to redact before persisting bundles. */
  redactPatterns?: ReadonlyArray<string | RegExp>;
  /** Additional user key names to redact before persisting bundles. */
  redactKeys?: ReadonlyArray<string>;
  /** Optional sink for the at-most-one concise warning/tip message. */
  warn?: (message: string) => void;
}

interface AttachmentRef {
  name: string;
  contentType: string;
  path?: string;
  body?: Buffer;
}

interface BufferedTest {
  test: TestMetadata;
  retriesConfigured: number;
  attempts: AttemptRecord[];
  lastFailedStatus: 'failed' | 'timedOut' | 'interrupted';
  lastFailingStep?: FailingStep;
  lastFailedAttachments: AttachmentRef[];
  hasFailure: boolean;
  passedAfterFailure: boolean;
}

const MISSING_TRACE_WARNING =
  "No trace.zip found for failed attempt. Enable use: { trace: 'retain-on-failure' } in playwright.config.ts.";

function normalizeAttemptStatus(status: TestResult['status']): AttemptStatus {
  if (
    status === 'passed' ||
    status === 'failed' ||
    status === 'timedOut' ||
    status === 'interrupted' ||
    status === 'skipped'
  ) {
    return status;
  }
  return 'failed';
}

function isFailedAttemptStatus(
  status: AttemptStatus,
): status is 'failed' | 'timedOut' | 'interrupted' {
  return status === 'failed' || status === 'timedOut' || status === 'interrupted';
}

function normalizeTestError(err: TestError, rootDir: string): NormalizedError {
  const message =
    typeof err.message === 'string'
      ? stripAnsi(err.message)
      : typeof err.value === 'string'
        ? stripAnsi(err.value)
        : 'Unknown test error';
  const stack = typeof err.stack === 'string' ? stripAnsi(err.stack) : undefined;
  const value = typeof err.value === 'string' ? stripAnsi(err.value) : undefined;
  const location = err.location ? normalizeLocation(err.location, rootDir) : undefined;

  return {
    message,
    ...(stack !== undefined ? { stack } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(location !== undefined ? { location } : {}),
  };
}

function walkDeepestFailingStep(steps: readonly TestStep[]): TestStep | undefined {
  let match: TestStep | undefined;
  for (const step of steps) {
    const childMatch =
      Array.isArray(step.steps) && step.steps.length > 0
        ? walkDeepestFailingStep(step.steps)
        : undefined;
    if (childMatch !== undefined) {
      match = childMatch;
    } else if (step.error !== undefined) {
      match = step;
    }
  }
  return match;
}

function findDeepestFailingStep(
  steps: readonly TestStep[],
  rootDir: string,
): FailingStep | undefined {
  if (!Array.isArray(steps) || steps.length === 0) return undefined;

  // Prefer test body / Before Hooks over post-failure After Hooks cleanup noise
  const primarySteps = steps.filter(
    (s) => !(s.category === 'hook' && s.title.toLowerCase().includes('after hooks')),
  );
  const raw = walkDeepestFailingStep(primarySteps) ?? walkDeepestFailingStep(steps);
  if (!raw) return undefined;

  const startMs = raw.startTime instanceof Date ? raw.startTime.getTime() : Date.now();
  const durationMs =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration)
      ? Math.max(0, raw.duration)
      : 0;
  const errorMessage =
    typeof raw.error?.message === 'string' ? stripAnsi(raw.error.message) : undefined;
  const location = raw.location ? normalizeLocation(raw.location, rootDir) : undefined;

  return {
    title: stripAnsi(raw.title || 'Unnamed step'),
    ...(typeof raw.category === 'string' && raw.category.length > 0
      ? { category: raw.category }
      : {}),
    startTime: startMs,
    endTime: startMs + durationMs,
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    ...(location !== undefined ? { location } : {}),
  };
}

function readAttachmentBytes(att: AttachmentRef): Uint8Array | undefined {
  if (att.body instanceof Uint8Array) {
    return new Uint8Array(att.body.buffer, att.body.byteOffset, att.body.byteLength);
  }
  if (typeof att.path === 'string' && att.path.length > 0) {
    const buf = fs.readFileSync(att.path);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return undefined;
}

function readAttachmentText(att: AttachmentRef): string | undefined {
  if (att.body instanceof Uint8Array) {
    return Buffer.from(att.body).toString('utf8');
  }
  if (typeof att.path === 'string' && att.path.length > 0) {
    return fs.readFileSync(att.path, 'utf8');
  }
  return undefined;
}

function makeErrorOnlySignals(warnings: string[], errorContextMarkdown?: string): FailureSignals {
  const ariaYaml =
    errorContextMarkdown !== undefined ? parseErrorContextYaml(errorContextMarkdown) : null;
  return {
    source: 'error-only',
    traceCapabilities: {
      found: false,
      hasNetwork: false,
      hasBodies: false,
      bodiesTruncated: false,
      hasConsole: false,
      hasDomSnapshot: ariaYaml !== null,
      parserVersion: null,
      warnings,
    },
    counts: {
      totalNetwork: 0,
      totalConsoleErrors: 0,
      totalPageErrors: 0,
    },
    networkEvents: [],
    consoleEvents: [],
    pageErrors: [],
    ...(ariaYaml !== null
      ? {
          domContext: {
            url: '',
            format: 'aria-yaml' as const,
            content: ariaYaml,
          },
        }
      : {}),
  };
}

function normalizeOptionalArtifactPath(
  att: AttachmentRef | undefined,
  rootDir: string,
): string | undefined {
  if (!att?.path) return undefined;
  return normalizeRepoPath(att.path, rootDir).relative;
}

function resolveProjectRootDir(config: FullConfig): string {
  // In Playwright, `config.rootDir` is the resolved `testDir` (e.g. `<repo>/tests`),
  // whereas `config.configFile` points to `<repo>/playwright.config.{ts,js,mjs,cjs}`.
  if (typeof config.configFile === 'string' && config.configFile.length > 0) {
    return path.dirname(path.resolve(config.configFile));
  }

  const cwd = process.cwd();
  if (typeof config.rootDir === 'string' && config.rootDir.length > 0) {
    const resolvedRoot = path.resolve(config.rootDir);
    const resolvedCwd = path.resolve(cwd);
    if (resolvedRoot.startsWith(`${resolvedCwd}${path.sep}`)) {
      return resolvedCwd;
    }
    return resolvedRoot;
  }

  return cwd;
}

export class HealGateReporter implements Reporter {
  readonly schemaVersion = SCHEMA_VERSION;

  private readonly options: HealGateReporterOptions;
  private readonly redactOptions: RedactOptions;
  private readonly buffered = new Map<string, BufferedTest>();

  private rootDir: string = process.cwd();
  private playwrightVersion = 'unknown';
  private shard?: ShardInfo;
  private runId: string = generateRunId();
  private warned = false;

  constructor(options: HealGateReporterOptions = {}) {
    this.options = options;
    this.redactOptions = {
      ...(options.redactPatterns ? { redactPatterns: options.redactPatterns } : {}),
      ...(options.redactKeys ? { redactKeys: options.redactKeys } : {}),
    };
  }

  printsToStdio(): boolean {
    return false;
  }

  private emitOneNotice(message: string): void {
    if (this.warned) return;
    this.warned = true;
    try {
      if (this.options.warn) {
        this.options.warn(message);
      } else {
        process.stderr.write(`${message}\n`);
      }
    } catch {
      // Never allow logging sink failures to affect Playwright.
    }
  }

  onBegin(config: FullConfig, _suite: Suite): void {
    try {
      this.buffered.clear();
      this.warned = false;
      this.rootDir = resolveProjectRootDir(config);
      this.playwrightVersion = config.version || 'unknown';
      this.shard = config.shard
        ? { current: config.shard.current, total: config.shard.total }
        : undefined;
      this.runId = generateRunId();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.emitOneNotice(`[healgate] warning: failed during onBegin (${detail}).`);
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    // Skip recording during Stage 1 isolated flake repro runs so latest.json is never overwritten
    if (process.env.HEALGATE_REPRO === '1') {
      return;
    }
    // Fast path: ignore passing/skipped tests on attempt 0 (<15 ms budget on 100-test suites)
    if (result.retry === 0 && (result.status === 'passed' || result.status === 'skipped')) {
      return;
    }

    try {
      const status = normalizeAttemptStatus(result.status);
      const existing = this.buffered.get(test.id);

      // Ignore skipped retries if the test never failed earlier
      if (!existing && !isFailedAttemptStatus(status)) {
        return;
      }

      const rawErrors: TestError[] =
        Array.isArray(result.errors) && result.errors.length > 0
          ? result.errors
          : result.error
            ? [result.error]
            : [];

      const attempt: AttemptRecord = {
        retry: typeof result.retry === 'number' && result.retry >= 0 ? result.retry : 0,
        status,
        durationMs:
          typeof result.duration === 'number' && Number.isFinite(result.duration)
            ? Math.max(0, result.duration)
            : 0,
        startTime: result.startTime instanceof Date ? result.startTime.getTime() : Date.now(),
        errors: rawErrors.map((e) => normalizeTestError(e, this.rootDir)),
      };

      let entry = existing;
      if (!entry) {
        const project = test.parent?.project?.();
        const loc = normalizeLocation(test.location, this.rootDir);
        const rawTitlePath = typeof test.titlePath === 'function' ? test.titlePath() : [test.title];
        const titlePath = rawTitlePath.filter((seg) => seg.length > 0);
        const retriesConfigured =
          typeof test.retries === 'number' && test.retries >= 0
            ? test.retries
            : typeof project?.retries === 'number' && project.retries >= 0
              ? project.retries
              : 0;

        entry = {
          test: {
            id: test.id,
            title: test.title,
            titlePath,
            file: loc.file,
            absoluteFile: loc.absoluteFile,
            line: loc.line,
            column: loc.column,
            projectName: project?.name ?? '',
          },
          retriesConfigured,
          attempts: [],
          lastFailedStatus: 'failed',
          lastFailedAttachments: [],
          hasFailure: false,
          passedAfterFailure: false,
        };
        this.buffered.set(test.id, entry);
      }

      entry.attempts.push(attempt);

      if (isFailedAttemptStatus(status)) {
        entry.hasFailure = true;
        entry.lastFailedStatus = status;
        const step = findDeepestFailingStep(result.steps ?? [], this.rootDir);
        if (step !== undefined) {
          entry.lastFailingStep = step;
        }
        entry.lastFailedAttachments = (result.attachments ?? []).map((att) => ({
          name: att.name,
          contentType: att.contentType,
          ...(att.path !== undefined ? { path: att.path } : {}),
          ...(att.body !== undefined ? { body: att.body } : {}),
        }));
      } else if (status === 'passed' && entry.hasFailure) {
        entry.passedAfterFailure = true;
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.emitOneNotice(`[healgate] warning: failed to buffer test result (${detail}).`);
    }
  }

  onEnd(result: FullResult): void {
    if (process.env.HEALGATE_REPRO === '1') {
      return;
    }
    try {
      const timestamp = new Date().toISOString();
      const storeDir = this.options.outputDir ?? path.join(this.rootDir, DEFAULT_STORE_DIR_NAME);
      const retentionRuns = this.options.retentionRuns ?? DEFAULT_RETENTION_RUNS;
      const candidates = [...this.buffered.values()].filter((entry) => entry.hasFailure);
      if (candidates.length === 0) {
        if (result.status === 'passed' || result.status === 'failed') {
          writeRunBundles({
            storeDir,
            runId: this.runId,
            timestamp,
            bundles: [],
            ...(this.shard !== undefined ? { shard: this.shard } : {}),
            retentionRuns,
            redactOptions: this.redactOptions,
          });
        }
        return;
      }

      const normalizedRootDir = this.rootDir.replaceAll('\\', '/');
      const bundles: FailureBundle[] = [];
      let anyMissingTrace = false;

      for (const entry of candidates) {
        const bundleStatus: FailureBundleStatus = entry.passedAfterFailure
          ? 'flaky'
          : entry.lastFailedStatus;

        const traceAtt = entry.lastFailedAttachments.find(
          (a) =>
            a.name === 'trace' ||
            (a.contentType === 'application/zip' && a.name.toLowerCase().includes('trace')),
        );
        const errorContextAtt = entry.lastFailedAttachments.find((a) => a.name === 'error-context');
        const screenshotAtt = entry.lastFailedAttachments.find(
          (a) => a.name === 'screenshot' || a.contentType.startsWith('image/'),
        );
        const videoAtt = entry.lastFailedAttachments.find(
          (a) => a.name === 'video' || a.contentType.startsWith('video/'),
        );

        let errorContextMarkdown: string | undefined;
        if (errorContextAtt) {
          try {
            errorContextMarkdown = readAttachmentText(errorContextAtt);
          } catch {
            // Fall back to trace-embedded error-context or frame-snapshot.
          }
        }

        let signals: FailureSignals;
        if (!traceAtt) {
          anyMissingTrace = true;
          signals = makeErrorOnlySignals([MISSING_TRACE_WARNING], errorContextMarkdown);
        } else {
          try {
            const zipBytes = readAttachmentBytes(traceAtt);
            if (!zipBytes) {
              anyMissingTrace = true;
              signals = makeErrorOnlySignals([MISSING_TRACE_WARNING], errorContextMarkdown);
            } else {
              const failingWindow = entry.lastFailingStep
                ? {
                    startTime: entry.lastFailingStep.startTime,
                    endTime: entry.lastFailingStep.endTime,
                  }
                : undefined;
              signals = extractTraceSignals(zipBytes, {
                ...(failingWindow !== undefined ? { failingWindow } : {}),
                ...(errorContextMarkdown !== undefined ? { errorContextMarkdown } : {}),
              }).signals;
            }
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            signals = makeErrorOnlySignals(
              [`Could not read trace attachment (${detail}); degraded to error-only.`],
              errorContextMarkdown,
            );
          }
        }

        const tracePath = normalizeOptionalArtifactPath(traceAtt, this.rootDir);
        const screenshotPath = normalizeOptionalArtifactPath(screenshotAtt, this.rootDir);
        const videoPath = normalizeOptionalArtifactPath(videoAtt, this.rootDir);
        if (tracePath !== undefined) signals.tracePath = tracePath;
        if (screenshotPath !== undefined) signals.screenshotPath = screenshotPath;
        if (videoPath !== undefined) signals.videoPath = videoPath;

        const rawBundle: FailureBundle = {
          schemaVersion: SCHEMA_VERSION,
          runId: this.runId,
          timestamp,
          ...(this.shard !== undefined ? { shard: this.shard } : {}),
          playwrightVersion: this.playwrightVersion,
          nodeVersion: process.version,
          rootDir: normalizedRootDir,
          retriesConfigured: entry.retriesConfigured,
          test: entry.test,
          status: bundleStatus,
          attempts: entry.attempts,
          ...(entry.lastFailingStep !== undefined ? { failingStep: entry.lastFailingStep } : {}),
          signals,
          redactionSummary: { totalRedactions: 0, ruleCounts: {} },
        };

        bundles.push(redactFailureBundle(rawBundle, this.redactOptions));
      }

      const written = writeRunBundles({
        storeDir,
        runId: this.runId,
        timestamp,
        bundles,
        ...(this.shard !== undefined ? { shard: this.shard } : {}),
        retentionRuns,
        redactOptions: this.redactOptions,
      });

      if (shouldPrintGitignoreTip(this.rootDir, written.wasNewStoreDir)) {
        this.emitOneNotice(
          '[healgate] tip: add ".gatekeeper/" to your .gitignore to keep local triage bundles untracked.',
        );
      } else if (anyMissingTrace) {
        this.emitOneNotice(
          '[healgate] tip: no trace.zip found; add "use: { trace: \'retain-on-failure\' }" to playwright.config.ts for full network/console/DOM triage.',
        );
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.emitOneNotice(`[healgate] warning: failed to write triage bundles (${detail}).`);
    }
  }
}

export default HealGateReporter;
