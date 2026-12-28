interface DiffOp {
  type: 'equal' | 'delete' | 'insert';
  line: string;
  oldLine: number;
  newLine: number;
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function computeLineDiff(beforeLines: string[], afterLines: string[]): DiffOp[] {
  const n = beforeLines.length;
  const m = afterLines.length;

  // Build LCS DP table (spec files are small — typically < 400 lines)
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (beforeLines[i] === afterLines[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = Math.max(down, right);
      }
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'equal', line: beforeLines[i] ?? '', oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ type: 'delete', line: beforeLines[i] ?? '', oldLine: i + 1, newLine: j + 1 });
      i += 1;
    } else {
      ops.push({ type: 'insert', line: afterLines[j] ?? '', oldLine: i + 1, newLine: j + 1 });
      j += 1;
    }
  }

  while (i < n) {
    ops.push({ type: 'delete', line: beforeLines[i] ?? '', oldLine: i + 1, newLine: j + 1 });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: 'insert', line: afterLines[j] ?? '', oldLine: i + 1, newLine: j + 1 });
    j += 1;
  }

  return ops;
}

export function createUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
  contextLines = 3,
): string {
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  const ops = computeLineDiff(beforeLines, afterLines);

  const changedIndices: number[] = [];
  for (let idx = 0; idx < ops.length; idx += 1) {
    if (ops[idx]?.type !== 'equal') changedIndices.push(idx);
  }
  if (changedIndices.length === 0) return '';

  // Group nearby changes into hunks
  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const out: string[] = [`--- a/${normalizedPath}`, `+++ b/${normalizedPath}`];

  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    const first = slice[0];
    if (!first) continue;

    const oldStart = first.oldLine;
    const newStart = first.newLine;
    const oldCount = slice.filter((op) => op.type !== 'insert').length;
    const newCount = slice.filter((op) => op.type !== 'delete').length;

    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      if (op.type === 'equal') out.push(` ${op.line}`);
      else if (op.type === 'delete') out.push(`-${op.line}`);
      else out.push(`+${op.line}`);
    }
  }

  return `${out.join('\n')}\n`;
}
