import { type DomContext, type FailureBundle, SCHEMA_VERSION } from '@healgate/core';
import {
  classifyFailureType,
  type ExtractedLocator,
  type FailureTypeClassification,
} from './failure-type.js';
import { checkFlakeStage, type FlakeCheckResult, type ReproRunner } from './flake.js';
import {
  correlateGitDiff,
  type DiffCandidate,
  type DiffCorrelationResult,
  type GitRunner,
} from './git-diff.js';
import type { OriginConfig } from './origins.js';
import { classifySignals, type SignalClassificationResult } from './signals.js';

export const VERDICTS = ['FLAKE', 'APP_ERROR', 'VALUE_MISMATCH', 'UI_DRIFT', 'UNKNOWN'] as const;

export type Verdict = (typeof VERDICTS)[number];

export interface DecisionStep {
  stage:
    | 'Stage 1 (Flake)'
    | 'Stage 2a (Signals)'
    | 'Stage 2b (AST)'
    | 'Stage 2c (Diff)'
    | 'Stage 3 (Verdict)';
  result: string;
  evidenceIds: string[];
}

export interface DomConfirmationResult {
  confirmed: boolean;
  matchCount: number;
  matchedLabels?: string[];
  evidenceId?: string;
  reason: string;
}

export interface VerdictReport {
  testId: string;
  testTitle: string;
  testFile: string;
  testLine: number;
  projectName: string;
  verdict: Verdict;
  summary: string;
  evidenceIds: string[];
  rootCauseKey: string;
  diffCandidate?: DiffCandidate;
  diffExcerpts: string[];
  hypotheses: string[];
  stage1: FlakeCheckResult;
  stage2: {
    signals: SignalClassificationResult;
    failureType: FailureTypeClassification;
    diff?: DiffCorrelationResult;
    domConfirmation?: DomConfirmationResult;
  };
  decisionTrace: DecisionStep[];
}

export interface EvidenceDetail {
  id: string;
  summary: string;
  count: number;
}

export interface FailureCluster {
  clusterId: string;
  rootCauseKey: string;
  verdict: Verdict;
  summary: string;
  count: number;
  evidenceIds: string[];
  evidenceDetails: EvidenceDetail[];
  tests: Array<{
    testId: string;
    testTitle: string;
    testFile: string;
    testLine: number;
  }>;
  diffExcerpts: string[];
  hypotheses: string[];
}

export interface TriageReport {
  schemaVersion: typeof SCHEMA_VERSION;
  generatedAt: string;
  verdicts: VerdictReport[];
  clusters: FailureCluster[];
  counts: Record<Verdict, number>;
}

export interface TriageOptions extends OriginConfig {
  cwd?: string;
  baseRef?: string;
  noRepro?: boolean;
  reproTimeoutMs?: number;
  reproRunner?: ReproRunner;
  gitRunner?: GitRunner;
  rawDiff?: string;
  sourceText?: string;
  uiKeyChecker?: (key: string) => Promise<boolean> | boolean;
  env?: Readonly<Record<string, string | undefined>>;
}

const ARIA_LINE_RE = /^\s*-\s+([a-zA-Z][a-zA-Z0-9_-]*)(?:\s+"([^"]*)"|\s+'([^']*)'|\s*:\s*(.*))?/;
const FRAME_TEXT_LINE_RE = /^\s*-\s+([a-zA-Z][a-zA-Z0-9_-]*)(?:\s+"([^"]*)")?(?:\s+\[([^\]]*)\])?/;

const HTML_TAG_TO_ARIA_ROLE: Record<string, string> = {
  a: 'link',
  button: 'button',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  textarea: 'textbox',
  select: 'combobox',
  input: 'textbox',
  nav: 'navigation',
  main: 'main',
  form: 'form',
  img: 'img',
};

const NUMERIC_OR_UUID_SEGMENT_RE =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,})$/i;

const DESTRUCTIVE_LABEL_RE = /\b(?:delete|remove|destroy|revoke|drop|purge|erase)\b/i;
const DISMISS_LABEL_RE = /\b(?:cancel|close|dismiss|back|abort|nevermind|keep)\b/i;

function isDestructiveToCancelSwap(oldLiteral: string, newLiteral: string): boolean {
  return (
    (DESTRUCTIVE_LABEL_RE.test(oldLiteral) && DISMISS_LABEL_RE.test(newLiteral)) ||
    (DISMISS_LABEL_RE.test(oldLiteral) && DESTRUCTIVE_LABEL_RE.test(newLiteral))
  );
}

function getLocatorTargetLiteral(locator: ExtractedLocator | undefined): string | undefined {
  if (!locator || locator.hasDynamicArgs) return undefined;
  return (
    locator.name ??
    locator.text ??
    locator.label ??
    locator.placeholder ??
    locator.testId ??
    locator.title ??
    locator.altText
  );
}

function matchesLabel(actual: string, expected: string, exact: boolean): boolean {
  const a = actual.trim();
  const e = expected.trim();
  if (a.length === 0 || e.length === 0) return false;
  if (exact) return a === e;
  return a.toLowerCase().includes(e.toLowerCase());
}

const MAX_DISPLAYED_MATCHED_LABELS = 5;
const MAX_MATCHED_LABEL_LEN = 60;

function sanitizeMatchedLabel(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_MATCHED_LABEL_LEN) return collapsed;
  return `${collapsed.slice(0, MAX_MATCHED_LABEL_LEN - 1)}…`;
}

function formatMatchedLabels(labels: readonly string[]): string {
  const shown = labels.slice(0, MAX_DISPLAYED_MATCHED_LABELS).map((l) => JSON.stringify(l));
  const remaining = labels.length - shown.length;
  return remaining > 0 ? `${shown.join(', ')}, +${remaining} more` : shown.join(', ');
}

function extractStrictModeMatches(bundle: FailureBundle): string[] {
  const texts: string[] = [];
  if (bundle.failingStep?.errorMessage) texts.push(bundle.failingStep.errorMessage);
  for (const attempt of bundle.attempts) {
    for (const err of attempt.errors) {
      texts.push(err.message);
    }
  }

  const found: string[] = [];
  const seen = new Set<string>();
  const lineRe = /^\s*\d+\)\s+(.+)$/gm;
  for (const text of texts) {
    if (!/strict mode violation/i.test(text)) continue;
    for (const m of text.matchAll(lineRe)) {
      const rawLine = m[1]?.trim();
      if (!rawLine) continue;
      // Prefer Playwright's concise `aka getByRole(...)` locator when present
      const akaMatch = /\baka\s+(.+)$/.exec(rawLine);
      const label = sanitizeMatchedLabel(akaMatch?.[1] ?? rawLine);
      if (label && !seen.has(label)) {
        seen.add(label);
        found.push(label);
      }
      if (found.length >= MAX_DISPLAYED_MATCHED_LABELS) return found;
    }
  }
  return found;
}

/**
 * Confirms that a candidate replacement literal from `git diff` appears
 * **exactly once** in the failure DOM snapshot with a matching ARIA role.
 * Fails closed (`confirmed: false`) on 0 matches, >=2 ambiguous matches,
 * role mismatch, or missing snapshot.
 */
export function confirmTargetInDom(
  domContext: DomContext | undefined,
  locator: ExtractedLocator,
  newLiteral: string,
): DomConfirmationResult {
  if (!domContext || domContext.content.trim().length === 0) {
    return {
      confirmed: false,
      matchCount: 0,
      reason: 'DOM snapshot is unavailable; cannot confirm replacement target.',
    };
  }

  const exact = locator.exact === true;
  const requiredRole = locator.method === 'getByRole' ? locator.role?.toLowerCase() : undefined;
  const lines = domContext.content.split(/\r?\n/);

  if (domContext.format === 'aria-yaml') {
    if (locator.method === 'getByTestId') {
      return {
        confirmed: false,
        matchCount: 0,
        reason:
          'ARIA YAML snapshot does not carry data-testid attributes; cannot confirm testId target.',
      };
    }

    const matchedLabels: string[] = [];
    for (const line of lines) {
      const m = ARIA_LINE_RE.exec(line);
      if (!m?.[1]) continue;
      const role = m[1].toLowerCase();
      const label = (m[2] ?? m[3] ?? m[4] ?? '').trim();

      if (requiredRole !== undefined) {
        if (role !== requiredRole) continue;
        if (matchesLabel(label, newLiteral, exact)) {
          matchedLabels.push(sanitizeMatchedLabel(label));
        }
      } else if (matchesLabel(label, newLiteral, exact)) {
        matchedLabels.push(sanitizeMatchedLabel(label));
      }
    }

    const matchCount = matchedLabels.length;
    if (matchCount === 1) {
      return {
        confirmed: true,
        matchCount: 1,
        matchedLabels,
        evidenceId: `dom:${domContext.format}:${requiredRole ?? locator.method}:${newLiteral}`,
        reason: `Confirmed exactly 1 matching ${requiredRole ?? locator.method} "${newLiteral}" in ARIA snapshot.`,
      };
    }

    return {
      confirmed: false,
      matchCount,
      ...(matchCount > 0 ? { matchedLabels } : {}),
      reason:
        matchCount === 0
          ? `Replacement "${newLiteral}" was not found with matching role (${requiredRole ?? locator.method}) in ARIA snapshot.`
          : `Replacement "${newLiteral}" matched ${matchCount} controls in ARIA snapshot (${formatMatchedLabels(matchedLabels)}; expected exactly 1).`,
    };
  }

  // Fallback format: `frame-snapshot-text`
  const matchedLabels: string[] = [];
  for (const line of lines) {
    const m = FRAME_TEXT_LINE_RE.exec(line);
    if (!m?.[1]) continue;
    const rawRole = m[1].toLowerCase();
    const mappedRole = HTML_TAG_TO_ARIA_ROLE[rawRole] ?? rawRole;
    const label = (m[2] ?? '').trim();
    const meta = m[3] ?? '';

    if (locator.method === 'getByTestId') {
      const tidMatch = /\btestid=([^\s\]]+)/.exec(meta);
      if (tidMatch?.[1] === newLiteral) {
        matchedLabels.push(sanitizeMatchedLabel(label || tidMatch[1]));
      }
      continue;
    }

    if (requiredRole !== undefined) {
      if (mappedRole !== requiredRole && rawRole !== requiredRole) continue;
      if (matchesLabel(label, newLiteral, exact)) {
        matchedLabels.push(sanitizeMatchedLabel(label));
      }
    } else if (matchesLabel(label, newLiteral, exact)) {
      matchedLabels.push(sanitizeMatchedLabel(label));
    }
  }

  const matchCount = matchedLabels.length;
  if (matchCount === 1) {
    return {
      confirmed: true,
      matchCount: 1,
      matchedLabels,
      evidenceId: `dom:${domContext.format}:${requiredRole ?? locator.method}:${newLiteral}`,
      reason: `Confirmed exactly 1 matching ${requiredRole ?? locator.method} "${newLiteral}" in frame snapshot.`,
    };
  }

  return {
    confirmed: false,
    matchCount,
    ...(matchCount > 0 ? { matchedLabels } : {}),
    reason:
      matchCount === 0
        ? `Replacement "${newLiteral}" was not found with matching role (${requiredRole ?? locator.method}) in frame snapshot.`
        : `Replacement "${newLiteral}" matched ${matchCount} elements in frame snapshot (${formatMatchedLabels(matchedLabels)}; expected exactly 1).`,
  };
}

function normalizeUrlForCluster(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const normalizedPath = parsed.pathname
      .split('/')
      .map((seg) => (NUMERIC_OR_UUID_SEGMENT_RE.test(seg) ? ':id' : seg))
      .join('/');
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return rawUrl.split('?')[0] ?? rawUrl;
  }
}

function computeAppErrorRootCauseKey(
  bundle: FailureBundle,
  stage1: FlakeCheckResult,
  signals: SignalClassificationResult,
  diff?: DiffCorrelationResult,
): string {
  if (stage1.outcome === 'INFRA_ERROR') {
    return `infra:${stage1.reason}`;
  }

  const primary = signals.appErrors[0];
  if (primary) {
    if (primary.evidenceId.startsWith('network[')) {
      const idx = Number(/^network\[(\d+)\]$/.exec(primary.evidenceId)?.[1] ?? -1);
      const net = idx >= 0 ? bundle.signals.networkEvents[idx] : undefined;
      if (net) {
        return `net:${primary.kind}:${net.method}:${net.status}:${normalizeUrlForCluster(net.url)}`;
      }
    }
    if (primary.kind === 'ERROR_BOUNDARY_HEURISTIC') {
      const urlPath = bundle.signals.domContext?.url
        ? normalizeUrlForCluster(bundle.signals.domContext.url)
        : 'unknown-page';
      return `errorBoundary:${urlPath}`;
    }
    return `sig:${primary.kind}:${primary.summary.slice(0, 100)}`;
  }

  if (diff?.outcome === 'DELETED_ONLY') {
    return `deleted:${diff.evidenceIds[0] ?? 'ui'}`;
  }

  return `appError:${bundle.test.file}:${bundle.test.line}`;
}

/**
 * Runs Stages 1–3 deterministically on a single `FailureBundle`, producing a
 * fail-closed `VerdictReport` with cited evidence IDs and `--explain` decision trace.
 */
export async function triageBundle(
  bundle: FailureBundle,
  options: TriageOptions = {},
): Promise<VerdictReport> {
  const decisionTrace: DecisionStep[] = [];
  const baseFields = {
    testId: bundle.test.id,
    testTitle: bundle.test.title,
    testFile: bundle.test.file,
    testLine: bundle.test.line,
    projectName: bundle.test.projectName,
  };

  // Stage 1: Flake & Infra check
  const stage1 = await checkFlakeStage(bundle, {
    noRepro: options.noRepro,
    cwd: options.cwd ?? bundle.rootDir,
    timeoutMs: options.reproTimeoutMs,
    runner: options.reproRunner,
  });
  decisionTrace.push({
    stage: 'Stage 1 (Flake)',
    result: `${stage1.outcome}: ${stage1.reason}`,
    evidenceIds: stage1.evidenceIds,
  });

  // Always collect Stage 2a & 2b for rich diagnostics (even for FLAKE/INFRA)
  const signals = classifySignals(bundle, {
    appOrigins: options.appOrigins,
    ignoredOrigins: options.ignoredOrigins,
    ignoredEndpoints: options.ignoredEndpoints,
  });
  decisionTrace.push({
    stage: 'Stage 2a (Signals)',
    result: signals.hasAppError
      ? `${signals.appErrors.length} app-origin error signal(s) detected.`
      : 'No app-origin error signals detected.',
    evidenceIds: signals.appErrors.map((e) => e.evidenceId),
  });

  const failureType = classifyFailureType(bundle, { sourceText: options.sourceText });
  decisionTrace.push({
    stage: 'Stage 2b (AST)',
    result: `${failureType.failureType}${failureType.actionOrMatcher ? ` (${failureType.actionOrMatcher})` : ''}`,
    evidenceIds: failureType.location
      ? [`spec:${failureType.location.file}:${failureType.location.line}`]
      : [],
  });

  // Priority 1: FLAKE
  if (stage1.outcome === 'FLAKE') {
    decisionTrace.push({
      stage: 'Stage 3 (Verdict)',
      result: 'FLAKE — test passed on retry or isolated re-run.',
      evidenceIds: stage1.evidenceIds,
    });
    return {
      ...baseFields,
      verdict: 'FLAKE',
      summary: stage1.reason,
      evidenceIds: stage1.evidenceIds,
      rootCauseKey: `flake:${bundle.test.id}`,
      diffExcerpts: [],
      hypotheses: [],
      stage1,
      stage2: { signals, failureType },
      decisionTrace,
    };
  }

  // Priority 2a: INFRA_ERROR or app-origin signals -> APP_ERROR (fail-closed)
  if (stage1.outcome === 'INFRA_ERROR' || signals.hasAppError) {
    const evidenceIds = [
      ...(stage1.outcome === 'INFRA_ERROR' ? stage1.evidenceIds : []),
      ...signals.appErrors.map((e) => e.evidenceId),
    ];
    const summary =
      stage1.outcome === 'INFRA_ERROR'
        ? `Environment/infra failure: ${stage1.reason}`
        : (signals.appErrors[0]?.summary ?? 'App-origin error signal detected.');

    // Diagnostic-only git diff context: never downgrades APP_ERROR to UI_DRIFT,
    // but surfaces any concurrent rename so humans aren't left guessing.
    let diagDiff: DiffCorrelationResult | undefined;
    let diagCandidate: DiffCandidate | undefined;
    const diagExcerpts: string[] = [];
    const diagHypotheses: string[] = [];

    if (stage1.outcome !== 'INFRA_ERROR') {
      const diagLiteral = getLocatorTargetLiteral(failureType.locator);
      if (diagLiteral !== undefined) {
        diagDiff = await correlateGitDiff({
          oldLiteral: diagLiteral,
          cwd: options.cwd ?? bundle.rootDir,
          baseRef: options.baseRef,
          rawDiff: options.rawDiff,
          gitRunner: options.gitRunner,
          uiKeyChecker: options.uiKeyChecker,
          env: options.env,
        });
        if (
          (diagDiff.outcome === 'EXACT_RENAME' || diagDiff.outcome === 'I18N_RENAME') &&
          diagDiff.candidates[0]
        ) {
          diagCandidate = diagDiff.candidates[0];
          diagExcerpts.push(diagCandidate.excerpt);
          diagHypotheses.push(
            `App diff also renamed "${diagCandidate.oldLiteral}" -> "${diagCandidate.newLiteral}" (${diagCandidate.evidenceId}), but healing stays BLOCKED because app-origin error signals occurred in the same run.`,
          );
          decisionTrace.push({
            stage: 'Stage 2c (Diff)',
            result: `Diagnostic only (${diagDiff.outcome}): ${diagDiff.reason}`,
            evidenceIds: diagDiff.evidenceIds,
          });
        }
      }
    }

    decisionTrace.push({
      stage: 'Stage 3 (Verdict)',
      result: `APP_ERROR — ${summary}`,
      evidenceIds,
    });
    return {
      ...baseFields,
      verdict: 'APP_ERROR',
      summary,
      evidenceIds,
      rootCauseKey: computeAppErrorRootCauseKey(bundle, stage1, signals),
      ...(diagCandidate !== undefined ? { diffCandidate: diagCandidate } : {}),
      diffExcerpts: diagExcerpts,
      hypotheses: diagHypotheses,
      stage1,
      stage2: { signals, failureType, ...(diagDiff !== undefined ? { diff: diagDiff } : {}) },
      decisionTrace,
    };
  }

  // Stage 2c: git diff correlation (run for locator literals AND expected value literals)
  const targetLiteral =
    failureType.failureType === 'VALUE_ASSERTION'
      ? failureType.expectedValue
      : getLocatorTargetLiteral(failureType.locator);

  const diff: DiffCorrelationResult | undefined =
    targetLiteral !== undefined
      ? await correlateGitDiff({
          oldLiteral: targetLiteral,
          cwd: options.cwd ?? bundle.rootDir,
          baseRef: options.baseRef,
          rawDiff: options.rawDiff,
          gitRunner: options.gitRunner,
          uiKeyChecker: options.uiKeyChecker,
          env: options.env,
        })
      : undefined;

  if (diff) {
    decisionTrace.push({
      stage: 'Stage 2c (Diff)',
      result: `${diff.outcome} (${diff.diffSource}, confidence=${diff.confidence}): ${diff.reason}`,
      evidenceIds: diff.evidenceIds,
    });
  } else {
    decisionTrace.push({
      stage: 'Stage 2c (Diff)',
      result: 'Skipped — no static literal target extracted from failing AST call.',
      evidenceIds: [],
    });
  }

  // Priority 2b: DELETED_ONLY in UI diff -> APP_ERROR (element removed, not renamed)
  if (
    diff?.outcome === 'DELETED_ONLY' &&
    (failureType.failureType === 'LOCATOR_ACTION_TIMEOUT' ||
      failureType.failureType === 'LOCATOR_ASSERTION')
  ) {
    decisionTrace.push({
      stage: 'Stage 3 (Verdict)',
      result: `APP_ERROR — ${diff.reason}`,
      evidenceIds: diff.evidenceIds,
    });
    return {
      ...baseFields,
      verdict: 'APP_ERROR',
      summary: diff.reason,
      evidenceIds: diff.evidenceIds,
      rootCauseKey: computeAppErrorRootCauseKey(bundle, stage1, signals, diff),
      diffExcerpts: diff.excerpts,
      hypotheses: [],
      stage1,
      stage2: { signals, failureType, diff },
      decisionTrace,
    };
  }

  // Priority 3: VALUE_MISMATCH (VALUE_ASSERTION failed with clean signals)
  if (failureType.failureType === 'VALUE_ASSERTION') {
    const specEvidence = failureType.location
      ? [`spec:${failureType.location.file}:${failureType.location.line}`]
      : [];
    const evidenceIds = [...specEvidence, ...(diff?.evidenceIds ?? [])];
    const diffChangedNote =
      diff &&
      (diff.outcome === 'EXACT_RENAME' || diff.outcome === 'I18N_RENAME') &&
      diff.candidates[0]
        ? ` App diff changed "${diff.candidates[0].oldLiteral}" -> "${diff.candidates[0].newLiteral}" (${diff.candidates[0].evidenceId}); verify whether expected value should be updated.`
        : '';
    const expectedPart =
      failureType.expectedValue !== undefined ? ` expected "${failureType.expectedValue}"` : '';
    const summary = `Value assertion ${failureType.actionOrMatcher ?? 'expect'}${expectedPart} failed with clean app signals.${diffChangedNote}`;

    decisionTrace.push({
      stage: 'Stage 3 (Verdict)',
      result: `VALUE_MISMATCH — ${summary}`,
      evidenceIds,
    });

    return {
      ...baseFields,
      verdict: 'VALUE_MISMATCH',
      summary,
      evidenceIds,
      rootCauseKey:
        diff?.candidates[0] !== undefined
          ? `value-diff:${diff.candidates[0].file}:${diff.candidates[0].line}`
          : `value:${bundle.test.file}:${failureType.actionOrMatcher ?? 'assert'}:${failureType.expectedValue ?? bundle.test.line}`,
      ...(diff?.candidates[0] !== undefined ? { diffCandidate: diff.candidates[0] } : {}),
      diffExcerpts: diff?.excerpts ?? [],
      hypotheses: [],
      stage1,
      stage2: { signals, failureType, ...(diff !== undefined ? { diff } : {}) },
      decisionTrace,
    };
  }

  // Priority 4: UI_DRIFT — strictly requires ALL 4 conditions:
  //   1. LOCATOR_ACTION_TIMEOUT or LOCATOR_ASSERTION
  //   2. Clean signals (already checked above)
  //   3. EXACT_RENAME or confirmed I18N_RENAME with a single unambiguous candidate
  //   4. DOM snapshot confirms new target exists exactly once with matching role
  const isLocatorFailure =
    failureType.failureType === 'LOCATOR_ACTION_TIMEOUT' ||
    failureType.failureType === 'LOCATOR_ASSERTION';

  if (
    isLocatorFailure &&
    failureType.locator &&
    diff &&
    (diff.outcome === 'EXACT_RENAME' || diff.outcome === 'I18N_RENAME') &&
    diff.candidates.length === 1 &&
    diff.candidates[0] &&
    (diff.outcome !== 'I18N_RENAME' || diff.candidates[0].uiKeyConfirmed === true)
  ) {
    const candidate = diff.candidates[0];
    if (isDestructiveToCancelSwap(candidate.oldLiteral, candidate.newLiteral)) {
      const reason = `Refused destructive/dismissal swap ("${candidate.oldLiteral}" -> "${candidate.newLiteral}").`;
      decisionTrace.push({
        stage: 'Stage 3 (Verdict)',
        result: `UNKNOWN — ${reason}`,
        evidenceIds: [candidate.evidenceId],
      });
      return {
        ...baseFields,
        verdict: 'UNKNOWN',
        summary: `Blocked: ${reason}`,
        evidenceIds: [candidate.evidenceId],
        rootCauseKey: `unknown:${bundle.test.file}:${bundle.test.line}:destructive-swap`,
        diffCandidate: candidate,
        diffExcerpts: [candidate.excerpt],
        hypotheses: [reason],
        stage1,
        stage2: { signals, failureType, diff },
        decisionTrace,
      };
    }

    const domConfirmation = confirmTargetInDom(
      bundle.signals.domContext,
      failureType.locator,
      candidate.newLiteral,
    );

    if (domConfirmation.confirmed) {
      const evidenceIds = [
        candidate.evidenceId,
        ...(domConfirmation.evidenceId ? [domConfirmation.evidenceId] : []),
      ];
      const summary = `UI drift proven: "${candidate.oldLiteral}" renamed to "${candidate.newLiteral}" in ${candidate.file}:${candidate.line} and confirmed uniquely in DOM snapshot.`;
      decisionTrace.push({
        stage: 'Stage 3 (Verdict)',
        result: `UI_DRIFT — ${summary}`,
        evidenceIds,
      });

      return {
        ...baseFields,
        verdict: 'UI_DRIFT',
        summary,
        evidenceIds,
        rootCauseKey: `drift:${candidate.file}:${candidate.line}:${candidate.oldLiteral}->${candidate.newLiteral}`,
        diffCandidate: candidate,
        diffExcerpts: [candidate.excerpt],
        hypotheses: [],
        stage1,
        stage2: { signals, failureType, diff, domConfirmation },
        decisionTrace,
      };
    }

    // Diff matched a rename, but DOM snapshot failed confirmation -> fail closed to UNKNOWN
    const hypotheses = [
      `Diff renamed "${candidate.oldLiteral}" -> "${candidate.newLiteral}" (${candidate.evidenceId}), but DOM check failed: ${domConfirmation.reason}`,
    ];
    decisionTrace.push({
      stage: 'Stage 3 (Verdict)',
      result: `UNKNOWN — ${domConfirmation.reason}`,
      evidenceIds: [candidate.evidenceId],
    });
    return {
      ...baseFields,
      verdict: 'UNKNOWN',
      summary: `Blocked (insufficient DOM confirmation): ${domConfirmation.reason}`,
      evidenceIds: [candidate.evidenceId],
      rootCauseKey: `unknown:${bundle.test.file}:${bundle.test.line}:dom-unconfirmed`,
      diffCandidate: candidate,
      diffExcerpts: [candidate.excerpt],
      hypotheses,
      stage1,
      stage2: { signals, failureType, diff, domConfirmation },
      decisionTrace,
    };
  }

  // Priority 5: UNKNOWN (fail-closed catch-all with candidate hypotheses)
  const hypotheses: string[] = [];
  if (failureType.failureType === 'STRICT_MODE_VIOLATION') {
    const strictMatches = extractStrictModeMatches(bundle);
    hypotheses.push(
      strictMatches.length > 0
        ? `Locator matched multiple elements (strict mode violation: ${formatMatchedLabels(strictMatches)}); refine selector or add exact/scoping.`
        : 'Locator matched multiple elements (strict mode violation); refine selector or add exact/scoping.',
    );
  } else if (failureType.locator?.hasDynamicArgs) {
    hypotheses.push(
      'Failing locator uses dynamic/computed arguments that cannot be correlated statically.',
    );
  }
  if (diff?.outcome === 'CONDITIONAL_GATED') {
    hypotheses.push(diff.reason);
  } else if (diff?.outcome === 'UNAVAILABLE') {
    hypotheses.push(diff.reason);
  } else if (diff?.outcome === 'UNRELATED') {
    hypotheses.push(
      'No matching rename found in UI or locale git diff; could be timing, state setup, or dynamic UI copy.',
    );
  } else if (diff && diff.candidates.length > 1) {
    hypotheses.push(
      `Multiple candidate renames found in diff (${diff.candidates.map((c) => `"${c.newLiteral}"`).join(', ')}); manual selection required.`,
    );
  } else if (diff?.outcome === 'I18N_RENAME' && diff.candidates[0]?.uiKeyConfirmed !== true) {
    hypotheses.push(
      `Locale value changed ("${diff.candidates[0]?.oldLiteral}" -> "${diff.candidates[0]?.newLiteral}"), but UI key usage could not be confirmed.`,
    );
  }
  if (bundle.signals.source === 'error-only') {
    hypotheses.push(
      "Trace signals unavailable (source: 'error-only'); enable use: { trace: 'retain-on-failure' }.",
    );
  }

  const evidenceIds = [
    ...(failureType.location
      ? [`spec:${failureType.location.file}:${failureType.location.line}`]
      : []),
    ...(diff?.evidenceIds ?? []),
  ];
  const summary =
    hypotheses[0] ?? 'Insufficient deterministic evidence to classify failure safely.';

  decisionTrace.push({
    stage: 'Stage 3 (Verdict)',
    result: `UNKNOWN — ${summary}`,
    evidenceIds,
  });

  return {
    ...baseFields,
    verdict: 'UNKNOWN',
    summary,
    evidenceIds,
    rootCauseKey: `unknown:${bundle.test.file}:${bundle.test.line}:${failureType.failureType}`,
    diffExcerpts: diff?.excerpts ?? [],
    hypotheses,
    stage1,
    stage2: { signals, failureType, ...(diff !== undefined ? { diff } : {}) },
    decisionTrace,
  };
}

/**
 * Groups `VerdictReport`s by deterministic root-cause signature so one broken
 * endpoint or one renamed button yields one clustered finding instead of many.
 */
export function clusterVerdicts(verdicts: readonly VerdictReport[]): FailureCluster[] {
  const groups = new Map<string, VerdictReport[]>();
  for (const report of verdicts) {
    let list = groups.get(report.rootCauseKey);
    if (!list) {
      list = [];
      groups.set(report.rootCauseKey, list);
    }
    list.push(report);
  }

  const verdictOrder: Record<Verdict, number> = {
    APP_ERROR: 0,
    VALUE_MISMATCH: 1,
    UI_DRIFT: 2,
    UNKNOWN: 3,
    FLAKE: 4,
  };

  const clusters: FailureCluster[] = [];
  let idx = 1;
  for (const [rootCauseKey, members] of groups) {
    const primary = members[0];
    if (!primary) continue;

    const evidenceSet = new Set<string>();
    const detailBySummary = new Map<string, EvidenceDetail>();
    const excerptSet = new Set<string>();
    const hypothesisSet = new Set<string>();
    for (const m of members) {
      for (const id of m.evidenceIds) evidenceSet.add(id);
      for (const err of m.stage2.signals.appErrors) {
        const existing = detailBySummary.get(err.summary);
        if (existing) {
          existing.count += 1;
        } else {
          detailBySummary.set(err.summary, {
            id: err.evidenceId,
            summary: err.summary,
            count: 1,
          });
        }
      }
      if (m.verdict === 'UI_DRIFT' && m.diffCandidate) {
        const key = `${m.diffCandidate.evidenceId}:${m.diffCandidate.oldLiteral}->${m.diffCandidate.newLiteral}`;
        if (!detailBySummary.has(key)) {
          detailBySummary.set(key, {
            id: m.diffCandidate.evidenceId,
            summary: `Renamed "${m.diffCandidate.oldLiteral}" -> "${m.diffCandidate.newLiteral}" in ${m.diffCandidate.file}:${m.diffCandidate.line}`,
            count: 1,
          });
        }
      }
      if (m.stage2.domConfirmation?.confirmed && m.stage2.domConfirmation.evidenceId) {
        const domKey = m.stage2.domConfirmation.evidenceId;
        if (!detailBySummary.has(domKey)) {
          detailBySummary.set(domKey, {
            id: domKey,
            summary: m.stage2.domConfirmation.reason,
            count: 1,
          });
        }
      }
      for (const ex of m.diffExcerpts) excerptSet.add(ex);
      for (const h of m.hypotheses) hypothesisSet.add(h);
    }

    clusters.push({
      clusterId: `C${idx}`,
      rootCauseKey,
      verdict: primary.verdict,
      summary: primary.summary,
      count: members.length,
      evidenceIds: [...evidenceSet],
      evidenceDetails: [...detailBySummary.values()],
      tests: members.map((m) => ({
        testId: m.testId,
        testTitle: m.testTitle,
        testFile: m.testFile,
        testLine: m.testLine,
      })),
      diffExcerpts: [...excerptSet].slice(0, 3),
      hypotheses: [...hypothesisSet],
    });
    idx += 1;
  }

  clusters.sort((a, b) => {
    const orderDiff = verdictOrder[a.verdict] - verdictOrder[b.verdict];
    if (orderDiff !== 0) return orderDiff;
    return b.count - a.count;
  });

  // Re-number cluster IDs cleanly after priority sort
  return clusters.map((cluster, i) => ({
    ...cluster,
    clusterId: `C${i + 1}`,
  }));
}

/**
 * Triages all `FailureBundle`s from a Playwright run and produces a clustered `TriageReport`.
 */
export async function triageRun(
  bundles: readonly FailureBundle[],
  options: TriageOptions = {},
): Promise<TriageReport> {
  const verdicts: VerdictReport[] = [];
  for (const bundle of bundles) {
    verdicts.push(await triageBundle(bundle, options));
  }

  const counts: Record<Verdict, number> = {
    FLAKE: 0,
    APP_ERROR: 0,
    VALUE_MISMATCH: 0,
    UI_DRIFT: 0,
    UNKNOWN: 0,
  };
  for (const v of verdicts) {
    counts[v.verdict] += 1;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    verdicts,
    clusters: clusterVerdicts(verdicts),
    counts,
  };
}
