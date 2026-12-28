import fs from 'node:fs';
import path from 'node:path';
import { createUnifiedDiff } from './diff.js';
import { type RunTestsOptions, runTests } from './runner.js';
import { type HealgateVerdictSummary, loadRun, type RunRecord } from './runs.js';

export interface DriftFixPreview {
  runId: string;
  specFile: string;
  line: number;
  oldLiteral: string;
  newLiteral: string;
  beforeLine: string;
  afterLine: string;
  beforeContent: string;
  afterContent: string;
  unifiedDiff: string;
  tokensUsed: 0;
}

export interface DriftFixApplyResult {
  applied: boolean;
  rolledBack: boolean;
  preview: DriftFixPreview;
  verificationRun: RunRecord | null;
  tokensUsed: 0;
  message: string;
}

export interface DriftFixOptions {
  projectDir: string;
  runId: string;
  rootCauseKey?: string;
  verify?: boolean;
  runTestsFn?: (options: RunTestsOptions) => Promise<RunRecord>;
}

function replaceQuotedLiteralOnce(
  line: string,
  oldLiteral: string,
  newLiteral: string,
): string | null {
  const quoteChars = ["'", '"', '`'] as const;
  let matched: { index: number; length: number; quote: string } | null = null;
  let matchCount = 0;

  for (const quote of quoteChars) {
    const needle = `${quote}${oldLiteral}${quote}`;
    let searchFrom = 0;
    while (true) {
      const idx = line.indexOf(needle, searchFrom);
      if (idx === -1) break;
      matchCount += 1;
      matched = { index: idx, length: needle.length, quote };
      searchFrom = idx + needle.length;
    }
  }

  if (matchCount !== 1 || !matched) return null;
  const escaped = newLiteral
    .replace(/\\/g, '\\\\')
    .replace(new RegExp(matched.quote, 'g'), `\\${matched.quote}`);
  return (
    line.slice(0, matched.index) +
    `${matched.quote}${escaped}${matched.quote}` +
    line.slice(matched.index + matched.length)
  );
}

function pickDriftVerdict(run: RunRecord, rootCauseKey?: string): HealgateVerdictSummary {
  if (!run.triage?.available) {
    throw new Error('Pre-Heal Gate BLOCKED: no healgate triage evidence exists for this run.');
  }

  const verdicts = run.triage.verdicts;
  const scoped = rootCauseKey ? verdicts.filter((v) => v.rootCauseKey === rootCauseKey) : verdicts;

  const drift = scoped.find((v) => v.verdict === 'UI_DRIFT' && v.diffCandidate);
  if (!drift) {
    const blocking = scoped.find((v) => v.verdict !== 'UI_DRIFT');
    if (blocking) {
      throw new Error(
        `Pre-Heal Gate BLOCKED: verdict is ${blocking.verdict} ("${blocking.summary}"). Only diff-proven UI_DRIFT can be patched.`,
      );
    }
    throw new Error('Pre-Heal Gate BLOCKED: no diff-proven UI_DRIFT candidate found in this run.');
  }
  return drift;
}

/**
 * Computes a deterministic $0-token 1-line locator update for a healgate-proven
 * UI_DRIFT verdict WITHOUT modifying any file on disk.
 */
export function previewDriftFix(
  projectDir: string,
  runId: string,
  rootCauseKey?: string,
): DriftFixPreview {
  const resolvedRoot = path.resolve(projectDir);
  const run = loadRun(resolvedRoot, runId);
  if (!run) {
    throw new Error(`Run "${runId}" not found.`);
  }

  const verdict = pickDriftVerdict(run, rootCauseKey);
  const candidate = verdict.diffCandidate;
  if (!candidate) {
    throw new Error('Pre-Heal Gate BLOCKED: UI_DRIFT verdict is missing diffCandidate metadata.');
  }

  const normalizedSpec = verdict.testFile.replace(/\\/g, '/').replace(/^\.\//, '');
  const absSpec = path.resolve(resolvedRoot, normalizedSpec);
  if (!absSpec.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Refusing to patch spec outside project root: ${verdict.testFile}`);
  }
  if (!fs.existsSync(absSpec)) {
    throw new Error(`Spec file not found on disk: ${normalizedSpec}`);
  }

  const beforeContent = fs.readFileSync(absSpec, 'utf8');
  const eol = beforeContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = beforeContent.split(/\r?\n/);

  // Search target line first, then nearby lines (within ±8 lines of Playwright's reported test line)
  const targetIdx = Math.max(0, Math.min(lines.length - 1, verdict.testLine - 1));
  const candidateIndices: number[] = [targetIdx];
  for (let delta = 1; delta <= 8; delta += 1) {
    if (targetIdx + delta < lines.length) candidateIndices.push(targetIdx + delta);
    if (targetIdx - delta >= 0) candidateIndices.push(targetIdx - delta);
  }

  let matchedLineIdx = -1;
  let replacedLine: string | null = null;
  for (const idx of candidateIndices) {
    const rawLine = lines[idx];
    if (rawLine === undefined) continue;
    const next = replaceQuotedLiteralOnce(rawLine, candidate.oldLiteral, candidate.newLiteral);
    if (next !== null) {
      matchedLineIdx = idx;
      replacedLine = next;
      break;
    }
  }

  if (matchedLineIdx === -1 || replacedLine === null) {
    throw new Error(
      `Could not find an unambiguous quoted occurrence of "${candidate.oldLiteral}" near ${normalizedSpec}:${verdict.testLine}.`,
    );
  }

  const beforeLine = lines[matchedLineIdx] ?? '';
  const updatedLines = [...lines];
  updatedLines[matchedLineIdx] = replacedLine;
  const afterContent = updatedLines.join(eol);
  const unifiedDiff = createUnifiedDiff(normalizedSpec, beforeContent, afterContent);

  return {
    runId,
    specFile: normalizedSpec,
    line: matchedLineIdx + 1,
    oldLiteral: candidate.oldLiteral,
    newLiteral: candidate.newLiteral,
    beforeLine,
    afterLine: replacedLine,
    beforeContent,
    afterContent,
    unifiedDiff,
    tokensUsed: 0,
  };
}

/**
 * Applies a healgate-proven 1-line UI_DRIFT fix at $0 tokens, runs live plain Playwright
 * verification, and performs an atomic byte-exact rollback if verification fails.
 */
export async function applyDriftFix(options: DriftFixOptions): Promise<DriftFixApplyResult> {
  const resolvedRoot = path.resolve(options.projectDir);
  const preview = previewDriftFix(resolvedRoot, options.runId, options.rootCauseKey);
  const absSpec = path.resolve(resolvedRoot, preview.specFile);

  fs.writeFileSync(absSpec, preview.afterContent, 'utf8');

  if (options.verify === false) {
    return {
      applied: true,
      rolledBack: false,
      preview,
      verificationRun: null,
      tokensUsed: 0,
      message: `Applied 1-line UI_DRIFT fix to ${preview.specFile}:${preview.line} at $0 tokens.`,
    };
  }

  const execRun = options.runTestsFn ?? runTests;
  let verificationRun: RunRecord;
  try {
    verificationRun = await execRun({
      projectDir: resolvedRoot,
      target: preview.specFile,
      triageOnFailure: true,
    });
  } catch (err: unknown) {
    // Atomic byte-exact rollback on runner crash
    fs.writeFileSync(absSpec, preview.beforeContent, 'utf8');
    throw err;
  }

  if (verificationRun.status !== 'passed') {
    fs.writeFileSync(absSpec, preview.beforeContent, 'utf8');
    return {
      applied: false,
      rolledBack: true,
      preview,
      verificationRun,
      tokensUsed: 0,
      message: `Live Playwright verification failed — rolled back ${preview.specFile} byte-for-byte.`,
    };
  }

  return {
    applied: true,
    rolledBack: false,
    preview,
    verificationRun,
    tokensUsed: 0,
    message: `Applied & verified 1-line UI_DRIFT fix in ${preview.specFile}:${preview.line} at $0 tokens.`,
  };
}
