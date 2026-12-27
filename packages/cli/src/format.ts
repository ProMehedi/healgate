import { type RedactOptions, redactText } from '@healgate/core';
import { type TriageReport, VERDICTS, type Verdict } from '@healgate/gatekeeper';

export interface FormatOptions {
  color: boolean;
  explain: boolean;
  verbose: boolean;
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

/**
 * Formats a `TriageReport` into a concise, scannable terminal report grouped
 * by root-cause cluster with cited evidence IDs. Re-redacts final output as
 * defense-in-depth before printing.
 */
export function formatTriageReport(report: TriageReport, options: FormatOptions): string {
  const { color, explain, verbose, redactOptions } = options;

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

  for (const cluster of report.clusters) {
    const plural = cluster.count === 1 ? '1 test' : `${cluster.count} tests`;
    lines.push(
      `${paint(cluster.clusterId, ANSI.bold, color)} ${badge(cluster.verdict, color)} ${paint(`(${plural})`, ANSI.dim, color)} ${cluster.summary}`,
    );

    if (cluster.evidenceIds.length > 0) {
      lines.push(`  ${paint('Evidence:', ANSI.dim, color)} ${cluster.evidenceIds.join(', ')}`);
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
        lines.push(`  ${paint('Hypothesis:', ANSI.dim, color)} ${h}`);
      }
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
