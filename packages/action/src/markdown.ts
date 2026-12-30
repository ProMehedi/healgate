import fs from 'node:fs';
import path from 'node:path';
import { type RedactOptions, redactText } from '@healgate/core';
import {
  type TriageReport,
  VERDICTS,
  type Verdict,
  type VerdictReport,
} from '@healgate/gatekeeper';
import { REPORT_MARKER } from './github.js';

export const MAX_COMMENT_CHARS = 60_000;
const MAX_SPEC_FILE_BYTES = 512 * 1024;
const MAX_TESTS_PER_CLUSTER = 5;

export interface FormatActionMarkdownOptions {
  cwd: string;
  warnings?: readonly string[];
  shardLabels?: readonly string[];
  sourceFiles?: readonly string[];
  redactOptions?: RedactOptions;
  includeMarker?: boolean;
}

const VERDICT_META: Record<Verdict, { gate: string; label: string }> = {
  APP_ERROR: { gate: '**BLOCKED**', label: 'Backend/app error or crash' },
  VALUE_MISMATCH: { gate: '**BLOCKED**', label: 'Assertion value mismatch' },
  UI_DRIFT: { gate: '**SAFE TO HEAL**', label: 'Diff + DOM proven locator rename' },
  UNKNOWN: { gate: '**BLOCKED**', label: 'Insufficient evidence (human review)' },
  FLAKE: { gate: '**BLOCKED**', label: 'Transient flake (passed on retry)' },
};

/**
 * Escapes untrusted trace/diff/test strings for safe Markdown inline rendering
 * (neutralizing raw HTML tags, HTML comment markers, table pipes, and newlines).
 */
export function escapeMarkdownInline(raw: string): string {
  return raw
    .replaceAll('\r', '')
    .replaceAll('\n', ' ')
    .replaceAll('```', '` ` `')
    .replaceAll('<!--', '&lt;!--')
    .replaceAll('-->', '--&gt;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .trim();
}

/**
 * Neutralizes fenced code block terminators and HTML comments inside untrusted
 * diff/code excerpts so untrusted data cannot break out into raw Markdown/HTML.
 */
export function escapeMarkdownCodeBlock(raw: string): string {
  return raw
    .replaceAll('\r', '')
    .replaceAll('```', '` ` `')
    .replaceAll('<!--', '< !--')
    .replaceAll('-->', '-- >');
}

function readSuggestedLocatorPatch(
  cwd: string,
  verdict: VerdictReport,
): { file: string; line: number; before: string; after: string } | undefined {
  if (verdict.verdict !== 'UI_DRIFT') return undefined;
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
 * Produces a concise one-line redacted summary string for the `verdict-summary`
 * GitHub Action output.
 */
export function formatVerdictSummaryLine(
  report: TriageReport,
  redactOptions?: RedactOptions,
): string {
  if (report.verdicts.length === 0) {
    return 'No failures recorded (0 failures, 0 clusters)';
  }
  const parts = VERDICTS.filter((v) => report.counts[v] > 0).map((v) => `${report.counts[v]} ${v}`);
  const raw = `${parts.join(', ')} (${report.verdicts.length} failure(s), ${report.clusters.length} cluster(s))`;
  return redactText(raw, redactOptions).value;
}

/**
 * Renders a clustered, escaped, redacted Markdown report suitable for both
 * upserted PR comments (with `<!-- gatekeeper-report -->`) and `$GITHUB_STEP_SUMMARY`.
 */
export function formatActionMarkdown(
  report: TriageReport,
  options: FormatActionMarkdownOptions,
): string {
  const { cwd, warnings = [], shardLabels = [], sourceFiles = [], redactOptions } = options;
  const includeMarker = options.includeMarker !== false;
  const lines: string[] = [];

  if (includeMarker) {
    lines.push(REPORT_MARKER);
  }

  lines.push('## healgate — Playwright Triage Report');
  lines.push('');
  lines.push(
    '> **Pre-Heal Gate (comment-only v1):** Deterministic verdicts from redacted `trace.zip` and `git diff` evidence. No repository files were modified.',
  );

  if (shardLabels.length > 0 || sourceFiles.length > 1) {
    const shardInfo =
      shardLabels.length > 0
        ? `Merged shards: \`${shardLabels.join(', ')}\` (${sourceFiles.length} bundle file(s)).`
        : `Merged ${sourceFiles.length} shard bundle file(s).`;
    lines.push('');
    lines.push(`_${escapeMarkdownInline(shardInfo)}_`);
  }

  lines.push('');

  if (report.verdicts.length === 0) {
    lines.push('No Playwright failures were found in the loaded `.gatekeeper/` triage bundles.');
  } else {
    lines.push('| Verdict | Count | Pre-Heal Gate | Meaning |');
    lines.push('| :--- | ---: | :--- | :--- |');
    for (const v of VERDICTS) {
      const count = report.counts[v];
      if (count === 0) continue;
      const meta = VERDICT_META[v];
      lines.push(`| \`${v}\` | ${count} | ${meta.gate} | ${meta.label} |`);
    }
    lines.push('');
    lines.push(
      `**Total:** ${report.verdicts.length} failure(s) grouped into ${report.clusters.length} root-cause cluster(s).`,
    );
    lines.push('');
    lines.push('### Clustered Findings');
    lines.push('');

    // Build quick lookup from rootCauseKey -> representative VerdictReport for UI_DRIFT suggestions
    const verdictByClusterKey = new Map<string, VerdictReport>();
    for (const v of report.verdicts) {
      if (!verdictByClusterKey.has(v.rootCauseKey)) {
        verdictByClusterKey.set(v.rootCauseKey, v);
      }
    }

    for (const cluster of report.clusters) {
      const meta = VERDICT_META[cluster.verdict];
      const testPlural = cluster.count === 1 ? '1 test' : `${cluster.count} tests`;
      lines.push(
        `#### ${cluster.clusterId} · \`${cluster.verdict}\` (${testPlural}) — Pre-Heal Gate: ${meta.gate}`,
      );
      lines.push('');
      lines.push(`- **Summary:** ${escapeMarkdownInline(cluster.summary)}`);
      if (cluster.evidenceIds.length > 0) {
        const cited = cluster.evidenceIds.map((id) => `\`${escapeMarkdownInline(id)}\``).join(', ');
        lines.push(`- **Evidence:** ${cited}`);
      }

      const details = cluster.evidenceDetails ?? [];
      if (details.length > 1 || (details.length === 1 && (details[0]?.count ?? 1) > 1)) {
        lines.push('- **Signal details:**');
        for (const detail of details.slice(0, 5)) {
          const repeatTag = detail.count > 1 ? ` (×${detail.count})` : '';
          lines.push(
            `  - \`${escapeMarkdownInline(detail.id)}\`${repeatTag}: ${escapeMarkdownInline(detail.summary)}`,
          );
        }
      }

      lines.push('- **Affected tests:**');
      const visibleTests = cluster.tests.slice(0, MAX_TESTS_PER_CLUSTER);
      for (const t of visibleTests) {
        lines.push(
          `  - \`${escapeMarkdownInline(t.testFile)}:${t.testLine}\` — ${escapeMarkdownInline(t.testTitle)}`,
        );
      }
      if (cluster.tests.length > MAX_TESTS_PER_CLUSTER) {
        lines.push(
          `  - _... and ${cluster.tests.length - MAX_TESTS_PER_CLUSTER} more test(s) in this cluster_`,
        );
      }

      if (cluster.hypotheses.length > 0) {
        for (const h of cluster.hypotheses) {
          lines.push(`- **Hypothesis:** ${escapeMarkdownInline(h)}`);
        }
      }

      const representative = verdictByClusterKey.get(cluster.rootCauseKey);
      const suggestion = representative
        ? readSuggestedLocatorPatch(cwd, representative)
        : undefined;
      if (suggestion) {
        lines.push(
          `- **Suggested 1-line locator update (read-only, \`${escapeMarkdownInline(suggestion.file)}:${suggestion.line}\`):**`,
        );
        lines.push('');
        lines.push('```diff');
        lines.push(`- ${escapeMarkdownCodeBlock(suggestion.before)}`);
        lines.push(`+ ${escapeMarkdownCodeBlock(suggestion.after)}`);
        lines.push('```');
      }

      if (cluster.diffExcerpts.length > 0) {
        lines.push('');
        lines.push('<details>');
        lines.push('<summary>Matched diff excerpt</summary>');
        lines.push('');
        lines.push('```diff');
        for (const excerpt of cluster.diffExcerpts) {
          lines.push(escapeMarkdownCodeBlock(excerpt));
        }
        lines.push('```');
        lines.push('</details>');
      }

      lines.push('');
    }
  }

  if (warnings.length > 0) {
    lines.push('### Operational Warnings');
    lines.push('');
    for (const w of warnings) {
      lines.push(`- ${escapeMarkdownInline(w)}`);
    }
    lines.push('');
  }

  const redacted = redactText(`${lines.join('\n').trimEnd()}\n`, redactOptions).value;
  if (redacted.length <= MAX_COMMENT_CHARS) {
    return redacted;
  }

  const truncationFooter =
    '\n\n---\n_Report truncated to fit GitHub comment size limits. Run `npx healgate triage --verbose` locally for full output._\n';
  const closingReserve = 32; // room to close any open code fence or <details> block
  const sliceLen = Math.max(0, MAX_COMMENT_CHARS - truncationFooter.length - closingReserve);
  let head = redacted.slice(0, sliceLen).trimEnd();

  // Close any unclosed fenced code blocks so truncated PR comments render valid Markdown
  const fenceCount = (head.match(/^```/gm) ?? []).length;
  if (fenceCount % 2 === 1) {
    head += '\n```';
  }
  const openDetails = (head.match(/<details>/g) ?? []).length;
  const closeDetails = (head.match(/<\/details>/g) ?? []).length;
  if (openDetails > closeDetails) {
    head += '\n</details>'.repeat(openDetails - closeDetails);
  }

  return `${head}${truncationFooter}`;
}
