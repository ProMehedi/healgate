import fs from 'node:fs';
import path from 'node:path';
import { type RedactOptions, redactText } from '@healgate/core';
import {
  type TriageReport,
  VERDICTS,
  type Verdict,
  type VerdictReport,
} from '@healgate/gatekeeper';

export interface FormatOptions {
  color: boolean;
  explain: boolean;
  verbose: boolean;
  cwd?: string;
  redactOptions?: RedactOptions;
}

const ESC = String.fromCharCode(0x1b);

const ANSI = {
  reset: `${ESC}[0m`,
  bold: `${ESC}[1m`,
  dim: `${ESC}[2m`,
  red: `${ESC}[31m`,
  green: `${ESC}[32m`,
  yellow: `${ESC}[33m`,
  magenta: `${ESC}[35m`,
  cyan: `${ESC}[36m`,
} as const;

const VERDICT_COLOR: Record<Verdict, string> = {
  APP_ERROR: ANSI.red,
  VALUE_MISMATCH: ANSI.yellow,
  UI_DRIFT: ANSI.cyan,
  UNKNOWN: ANSI.magenta,
  FLAKE: ANSI.green,
};

const DEFAULT_TESTS_PER_CLUSTER = 5;
const DEFAULT_EVIDENCE_DETAILS = 3;
const VERBOSE_EVIDENCE_DETAILS = 10;
const MAX_SPEC_FILE_BYTES = 512 * 1024;

export function shouldUseColor(
  isTTY: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  // Respect https://no-color.org/
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') {
    return false;
  }
  if (env.FORCE_COLOR === '0') {
    return false;
  }
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '') {
    return true;
  }
  return isTTY;
}

function paint(text: string, code: string, enabled: boolean): string {
  return enabled ? `${code}${text}${ANSI.reset}` : text;
}

function badge(verdict: Verdict, color: boolean): string {
  return paint(`[${verdict}]`, `${ANSI.bold}${VERDICT_COLOR[verdict]}`, color);
}

function readSuggestedLocatorPatch(
  cwd: string | undefined,
  verdict: VerdictReport | undefined,
): { file: string; line: number; before: string; after: string } | undefined {
  if (!cwd || !verdict || verdict.verdict !== 'UI_DRIFT') return undefined;
  const candidate = verdict.diffCandidate;
  const loc = verdict.stage2.failureType.location;
  if (!candidate || !loc || loc.line < 1) return undefined;

  try {
    const rootReal = fs.realpathSync(cwd);
    const resolved = path.resolve(cwd, loc.file);
    if (!fs.existsSync(resolved)) return undefined;
    const fileReal = fs.realpathSync(resolved);
    if (fileReal !== rootReal && !fileReal.startsWith(`${rootReal}${path.sep}`)) {
      return undefined;
    }
    const stat = fs.statSync(fileReal);
    if (!stat.isFile() || stat.size > MAX_SPEC_FILE_BYTES) return undefined;

    const lines = fs.readFileSync(fileReal, 'utf8').split(/\r?\n/);
    const rawLine = lines[loc.line - 1];
    if (!rawLine) return undefined;

    const singleOld = `'${candidate.oldLiteral}'`;
    const doubleOld = `"${candidate.oldLiteral}"`;
    if (rawLine.includes(singleOld)) {
      return {
        file: loc.file,
        line: loc.line,
        before: rawLine.trim(),
        after: rawLine.replace(singleOld, `'${candidate.newLiteral}'`).trim(),
      };
    }
    if (rawLine.includes(doubleOld)) {
      return {
        file: loc.file,
        line: loc.line,
        before: rawLine.trim(),
        after: rawLine.replace(doubleOld, `"${candidate.newLiteral}"`).trim(),
      };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Formats a `TriageReport` into a concise, scannable terminal report grouped
 * by root-cause cluster with cited evidence snippets. Re-redacts final output
 * as defense-in-depth before printing.
 */
export function formatTriageReport(report: TriageReport, options: FormatOptions): string {
  const { color, explain, verbose, cwd, redactOptions } = options;

  if (report.verdicts.length === 0) {
    return 'healgate triage: no failures recorded.\n';
  }

  const lines: string[] = [];

  const title = paint('healgate triage', ANSI.bold, color);
  const summaryParts = VERDICTS.filter((v) => report.counts[v] > 0).map(
    (v) => `${badge(v, color)} ${report.counts[v]}`,
  );

  lines.push(
    `${title} · ${report.verdicts.length} failure(s) · ${report.clusters.length} cluster(s)`,
  );
  lines.push(`Summary: ${summaryParts.join('  ')}`);
  lines.push('');

  const verdictByClusterKey = new Map<string, VerdictReport>();
  for (const v of report.verdicts) {
    if (!verdictByClusterKey.has(v.rootCauseKey)) {
      verdictByClusterKey.set(v.rootCauseKey, v);
    }
  }

  for (const cluster of report.clusters) {
    const plural = cluster.count === 1 ? '1 test' : `${cluster.count} tests`;
    lines.push(
      `${paint(cluster.clusterId, ANSI.bold, color)} ${badge(cluster.verdict, color)} ${paint(`(${plural})`, ANSI.dim, color)} ${cluster.summary}`,
    );

    if (cluster.evidenceIds.length > 0) {
      lines.push(`  ${paint('Evidence:', ANSI.dim, color)} ${cluster.evidenceIds.join(', ')}`);
    }

    const details = cluster.evidenceDetails ?? [];
    if (details.length > 0 && (verbose || details.length > 1 || cluster.verdict === 'APP_ERROR')) {
      const limit = verbose ? VERBOSE_EVIDENCE_DETAILS : DEFAULT_EVIDENCE_DETAILS;
      for (const detail of details.slice(0, limit)) {
        const repeatTag = detail.count > 1 ? ` (×${detail.count})` : '';
        lines.push(`    • ${paint(detail.id, ANSI.dim, color)}${repeatTag}: ${detail.summary}`);
      }
      if (details.length > limit) {
        lines.push(
          `    ${paint(`... and ${details.length - limit} more signal(s) (pass --verbose to list all)`, ANSI.dim, color)}`,
        );
      }
    }

    const visibleTests = verbose
      ? cluster.tests
      : cluster.tests.slice(0, DEFAULT_TESTS_PER_CLUSTER);
    for (const t of visibleTests) {
      lines.push(`  - ${t.testFile}:${t.testLine} · ${t.testTitle}`);
    }
    if (!verbose && cluster.tests.length > DEFAULT_TESTS_PER_CLUSTER) {
      const hidden = cluster.tests.length - DEFAULT_TESTS_PER_CLUSTER;
      lines.push(
        `  ${paint(`... and ${hidden} more test(s) (pass --verbose to list all)`, ANSI.dim, color)}`,
      );
    }

    if (cluster.hypotheses.length > 0) {
      for (const h of cluster.hypotheses) {
        lines.push(`  ${paint('Note:', ANSI.dim, color)} ${h}`);
      }
    }

    const suggestion = readSuggestedLocatorPatch(
      cwd,
      verdictByClusterKey.get(cluster.rootCauseKey),
    );
    if (suggestion) {
      lines.push(
        `  ${paint(`Suggested 1-line locator update (read-only, ${suggestion.file}:${suggestion.line}):`, ANSI.dim, color)}`,
      );
      lines.push(`    ${paint(`- ${suggestion.before}`, ANSI.red, color)}`);
      lines.push(`    ${paint(`+ ${suggestion.after}`, ANSI.green, color)}`);
    }

    if (
      cluster.diffExcerpts.length > 0 &&
      (verbose || cluster.verdict === 'UI_DRIFT' || cluster.verdict === 'VALUE_MISMATCH')
    ) {
      lines.push(`  ${paint('Diff excerpt:', ANSI.dim, color)}`);
      for (const excerpt of cluster.diffExcerpts) {
        for (const diffLine of excerpt.split('\n')) {
          lines.push(`    ${diffLine}`);
        }
      }
    }

    lines.push('');
  }

  if (explain) {
    lines.push(paint('Decision Trace (--explain)', ANSI.bold, color));
    for (const v of report.verdicts) {
      lines.push(`  ${badge(v.verdict, color)} ${v.testFile}:${v.testLine} · ${v.testTitle}`);
      for (const step of v.decisionTrace) {
        const evPart = step.evidenceIds.length > 0 ? ` [${step.evidenceIds.join(', ')}]` : '';
        lines.push(`    ${paint(step.stage, ANSI.dim, color)}: ${step.result}${evPart}`);
      }
    }
    lines.push('');
  }

  const raw = `${lines.join('\n').trimEnd()}\n`;
  return redactText(raw, redactOptions).value;
}

/**
 * Formats a `TriageReport` as redacted JSON for `--json` output.
 */
export function formatTriageJson(report: TriageReport, redactOptions?: RedactOptions): string {
  const raw = `${JSON.stringify(report, null, 2)}\n`;
  return redactText(raw, redactOptions).value;
}
