import { type RedactOptions, redactFailureBundle, redactText } from '@healgate/core';
import {
  type GitRunner,
  loadGatekeeperConfig,
  type ReproRunner,
  type TriageReport,
  triageRun,
} from '@healgate/gatekeeper';
import {
  type FetchLike,
  formatAnnotation,
  getActionInput,
  parseBooleanInput,
  readGitHubContext,
  type UpsertCommentResult,
  upsertPrComment,
  writeActionOutputs,
  writeStepSummary,
} from './github.js';
import { checkShallowClone, probeAppReachability } from './guards.js';
import { formatActionMarkdown, formatVerdictSummaryLine } from './markdown.js';
import { loadBundlesForAction } from './shards.js';

export interface RunActionOptions {
  cwd?: string;
  env?: Readonly<Record<string, string | undefined>>;
  fetchFn?: FetchLike;
  gitRunner?: GitRunner;
  reproRunner?: ReproRunner;
  rawDiff?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
}

export interface ActionOutputs {
  'verdict-summary': string;
  'app-errors-count': string;
  'ui-drifts-count': string;
  'unknown-count': string;
  'flakes-count': string;
  'value-mismatch-count': string;
}

export interface RunActionResult {
  report: TriageReport;
  outputs: ActionOutputs;
  commentMarkdown: string;
  summaryMarkdown: string;
  commentResult: UpsertCommentResult;
  warnings: string[];
  effectiveNoRepro: boolean;
  isShallowClone: boolean;
}

/**
 * Executes the comment-only v1 `healgate` GitHub Action:
 *   1. Reads inputs, GitHub PR context, and optional `gatekeeper.config.*`.
 *   2. Loads failure bundles (single `.gatekeeper/` store or multi-shard `artifact-glob`).
 *   3. Runs operational guards (shallow-clone warning + app reachability probe).
 *   4. Re-redacts bundles and runs deterministic Stages 1–3 triage + clustering.
 *   5. Writes `$GITHUB_STEP_SUMMARY`, upserts one PR comment (`<!-- gatekeeper-report -->`)
 *      with graceful fork-PR fallback, and emits all structured `$GITHUB_OUTPUT` values.
 */
export async function runAction(options: RunActionOptions = {}): Promise<RunActionResult> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? env.GITHUB_WORKSPACE ?? process.cwd();
  const stdout =
    options.stdout ??
    ((chunk: string) => {
      process.stdout.write(chunk);
    });

  const warnings: string[] = [];
  let activeRedactOptions: RedactOptions | undefined;
  const emitWarning = (msg: string): void => {
    const safe = redactText(msg, activeRedactOptions).value;
    warnings.push(safe);
    stdout(formatAnnotation('warning', safe));
  };
  const emitNotice = (msg: string): void => {
    const safe = redactText(msg, activeRedactOptions).value;
    stdout(formatAnnotation('notice', safe));
  };

  // 1. Parse inputs & GitHub context
  const token = getActionInput('github-token', env) || env.GITHUB_TOKEN || '';
  const explicitBaseRef = getActionInput('base-ref', env) || undefined;
  const requestedNoRepro = parseBooleanInput(getActionInput('no-repro', env), false);
  const configPath = getActionInput('config-path', env) || undefined;
  const artifactGlob = getActionInput('artifact-glob', env) || undefined;
  const storeDir = getActionInput('store-dir', env) || undefined;
  const explicitAppUrl = getActionInput('app-url', env) || undefined;

  const ghContext = readGitHubContext(env);

  // 2. Load optional repo config
  const { config } = await loadGatekeeperConfig(cwd, configPath);
  const redactOptions: RedactOptions = {
    ...(config.redactPatterns ? { redactPatterns: config.redactPatterns } : {}),
    ...(config.redactKeys ? { redactKeys: config.redactKeys } : {}),
  };
  activeRedactOptions = redactOptions;

  // 3. Load single-store or merged shard bundles
  const loaded = loadBundlesForAction({
    cwd,
    ...(storeDir ? { storeDir } : {}),
    ...(artifactGlob ? { artifactGlob } : {}),
  });
  for (const w of loaded.warnings) {
    emitWarning(w);
  }

  // Defense-in-depth re-redaction before triaging
  const redactedBundles = loaded.bundles.map((b) => redactFailureBundle(b, redactOptions));

  // 4. Operational guards: shallow-clone warning & app reachability probe
  const shallowCheck = await checkShallowClone(cwd, options.gitRunner);
  if (shallowCheck.isShallow && shallowCheck.warning) {
    emitWarning(shallowCheck.warning);
  }

  let effectiveNoRepro = requestedNoRepro;
  // In shard-glob aggregation mode without explicit app-url, default to noRepro when app is unreachable
  const reachability = await probeAppReachability({
    bundles: redactedBundles,
    noRepro: effectiveNoRepro,
    ...(explicitAppUrl ? { explicitAppUrl } : {}),
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });
  if (reachability.checked && !reachability.reachable) {
    effectiveNoRepro = true;
    if (reachability.warning) {
      emitWarning(reachability.warning);
    }
  }

  // 5. Run deterministic Stages 1–3 triage & clustering
  const report = await triageRun(redactedBundles, {
    cwd,
    ...(explicitBaseRef ? { baseRef: explicitBaseRef } : {}),
    noRepro: effectiveNoRepro,
    ...(config.appOrigins ? { appOrigins: config.appOrigins } : {}),
    ...(config.ignoredOrigins ? { ignoredOrigins: config.ignoredOrigins } : {}),
    ...(config.ignoredEndpoints ? { ignoredEndpoints: config.ignoredEndpoints } : {}),
    ...(options.gitRunner ? { gitRunner: options.gitRunner } : {}),
    ...(options.reproRunner ? { reproRunner: options.reproRunner } : {}),
    ...(options.rawDiff !== undefined ? { rawDiff: options.rawDiff } : {}),
    env,
  });

  // 6. Format redacted Markdown for PR comment & Step Summary
  const commentMarkdown = formatActionMarkdown(report, {
    cwd,
    warnings,
    shardLabels: loaded.shardLabels,
    sourceFiles: loaded.sourceFiles,
    redactOptions,
    includeMarker: true,
  });
  const summaryMarkdown = formatActionMarkdown(report, {
    cwd,
    warnings,
    shardLabels: loaded.shardLabels,
    sourceFiles: loaded.sourceFiles,
    redactOptions,
    includeMarker: false,
  });

  // Always write $GITHUB_STEP_SUMMARY (works even on fork PRs and non-PR pushes)
  writeStepSummary(summaryMarkdown, env.GITHUB_STEP_SUMMARY);

  // 7. Upsert PR comment (graceful skip on non-PR, missing token, or fork 403)
  const commentResult = await upsertPrComment({
    context: ghContext,
    ...(token ? { token } : {}),
    body: commentMarkdown,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });

  if (commentResult.status === 'skipped_readonly_permission' || commentResult.status === 'error') {
    emitWarning(commentResult.message);
  } else {
    emitNotice(commentResult.message);
  }

  // 8. Write Action outputs
  const outputs: ActionOutputs = {
    'verdict-summary': formatVerdictSummaryLine(report, redactOptions),
    'app-errors-count': String(report.counts.APP_ERROR),
    'ui-drifts-count': String(report.counts.UI_DRIFT),
    'unknown-count': String(report.counts.UNKNOWN),
    'flakes-count': String(report.counts.FLAKE),
    'value-mismatch-count': String(report.counts.VALUE_MISMATCH),
  };
  writeActionOutputs(outputs as unknown as Record<string, string>, env.GITHUB_OUTPUT);

  return {
    report,
    outputs,
    commentMarkdown,
    summaryMarkdown,
    commentResult,
    warnings,
    effectiveNoRepro,
    isShallowClone: shallowCheck.isShallow,
  };
}

export {
  type FetchLike,
  formatAnnotation,
  type GitHubActionContext,
  getActionInput,
  parseBooleanInput,
  REPORT_MARKER,
  readGitHubContext,
  type UpsertCommentOptions,
  type UpsertCommentResult,
  upsertPrComment,
  writeActionOutputs,
  writeStepSummary,
} from './github.js';
export {
  type AppReachabilityResult,
  checkShallowClone,
  inferAppProbeUrl,
  probeAppReachability,
  type ShallowCloneCheckResult,
} from './guards.js';
export {
  escapeMarkdownCodeBlock,
  escapeMarkdownInline,
  type FormatActionMarkdownOptions,
  formatActionMarkdown,
  formatVerdictSummaryLine,
  MAX_COMMENT_CHARS,
} from './markdown.js';
export {
  expandArtifactGlob,
  globToRegExp,
  type LoadBundlesOptions,
  type LoadBundlesResult,
  loadBundlesForAction,
} from './shards.js';
