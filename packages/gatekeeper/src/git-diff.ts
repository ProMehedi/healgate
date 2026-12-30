import { execFile } from 'node:child_process';
import { redactText } from '@healgate/core';

export const DIFF_CORRELATION_OUTCOMES = [
  'EXACT_RENAME',
  'I18N_RENAME',
  'DELETED_ONLY',
  'CONDITIONAL_GATED',
  'UNRELATED',
  'UNAVAILABLE',
] as const;

export type DiffCorrelationOutcome = (typeof DIFF_CORRELATION_OUTCOMES)[number];

export type DiffSourceKind =
  'injected' | 'base-ref' | 'ci-merge-base' | 'working-tree' | 'head-parent' | 'none';

const GIT_REF_SAFE_RE = /^[A-Za-z0-9._/@^{}~:-]+$/;
const GIT_REF_MAX_LENGTH = 256;

export function isSafeGitRefName(ref: string): boolean {
  if (ref.length === 0 || ref.length > GIT_REF_MAX_LENGTH) return false;
  if (ref.startsWith('-')) return false;
  if (!GIT_REF_SAFE_RE.test(ref)) return false;
  if (ref.includes('..')) return false;
  if (ref.startsWith('/') || ref.endsWith('/') || ref.endsWith('.')) return false;
  if (ref.includes('//')) return false;
  if (ref.endsWith('.lock') || ref.includes('.lock/')) return false;
  return true;
}

export interface DiffHunkLine {
  kind: 'context' | 'add' | 'remove';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  header: string;
  headerContext: string;
  oldStart: number;
  newStart: number;
  lines: DiffHunkLine[];
}

export interface ParsedDiffFile {
  oldPath: string;
  newPath: string;
  path: string;
  status: 'modified' | 'added' | 'deleted';
  hunks: DiffHunk[];
}

export interface DiffCandidate {
  file: string;
  line: number;
  oldLiteral: string;
  newLiteral: string;
  evidenceId: string;
  excerpt: string;
  localeKey?: string;
  uiKeyConfirmed?: boolean;
}

export interface GitRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type GitRunner = (
  args: readonly string[],
  options: { cwd: string; timeoutMs: number },
) => Promise<GitRunResult>;

export interface CorrelateGitDiffOptions {
  /** Old literal extracted from the failing locator or value assertion. */
  oldLiteral: string;
  /** Working directory of the target git repository. */
  cwd?: string;
  /** Explicit `--base-ref` override. */
  baseRef?: string;
  /** Direct unified diff text (bypasses `git` execution when provided). */
  rawDiff?: string;
  /** Environment variables for CI base-ref detection (defaults to `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Injectable `git` runner for tests; defaults to `execFile('git', ...)`. */
  gitRunner?: GitRunner;
  /** Optional UI key usage verifier for `I18N_RENAME` confirmation. */
  uiKeyChecker?: (key: string) => Promise<boolean> | boolean;
}

export interface DiffCorrelationResult {
  outcome: DiffCorrelationOutcome;
  diffSource: DiffSourceKind;
  confidence: 'high' | 'low';
  isShallowClone: boolean;
  reason: string;
  candidates: DiffCandidate[];
  evidenceIds: string[];
  excerpts: string[];
}

const MAX_DIFF_BYTES = 4 * 1024 * 1024;
const MAX_FILES_SCANNED = 250;
const GIT_TIMEOUT_MS = 15_000;

const UI_EXTENSIONS = new Set([
  '.tsx',
  '.jsx',
  '.ts',
  '.js',
  '.mts',
  '.mjs',
  '.cjs',
  '.vue',
  '.svelte',
  '.astro',
  '.html',
]);

const LOCALE_EXTENSIONS = new Set(['.json', '.yaml', '.yml']);

const SKIPPED_PATH_SEGMENTS = new Set([
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '.gatekeeper',
  '.git',
  '__snapshots__',
  '.github',
]);

const SKIPPED_BASENAMES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'biome.json',
  'turbo.json',
  'nx.json',
  'manifest.json',
  'composer.json',
  'skills-lock.json',
]);

const TEST_FILE_RE =
  /(?:^|\/)(?:__tests__|e2e|e2e-tests|playwright)\/|(?:\.|_)(?:spec|test)\.[a-z0-9]+$/i;
const CONFIG_FILE_RE =
  /(?:^|\/)(?:tsconfig(?:\.[^/]+)?\.json|\.?eslintrc[^/]*\.json|docker-compose[^/]*\.ya?ml|pnpm-workspace\.yaml)$/i;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;
const CONDITIONAL_GATE_RE =
  /(?:&&|\?[^:]|\bif\s*\(|\bv-if\b|\{#if\b|\b(?:can|has|is|show|enable|feature|flag|allow)[A-Z_])/;
const UI_ATTR_NAMES = [
  'aria-label',
  'placeholder',
  'title',
  'alt',
  'label',
  'data-testid',
  'data-test-id',
  'data-cy',
  'name',
];
const NESTED_I18N_VALUE_KEYS = new Set(['defaultMessage', 'message', 'value', 'text', 'label']);

function defaultGitRunner(
  args: readonly string[],
  options: { cwd: string; timeoutMs: number },
): Promise<GitRunResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      [...args],
      {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        maxBuffer: MAX_DIFF_BYTES * 2,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
        resolve({
          exitCode: typeof code === 'number' ? code : 1,
          stdout: stdout ?? '',
          stderr: stderr || err.message,
        });
      },
    );
  });
}

function getExtension(filePath: string): string {
  const base = filePath.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

function classifyDiffFileKind(filePath: string): 'ui' | 'locale' | 'ignore' {
  const normalized = filePath.replaceAll('\\', '/');
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (SKIPPED_PATH_SEGMENTS.has(seg)) return 'ignore';
  }
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (SKIPPED_BASENAMES.has(base)) return 'ignore';
  if (CONFIG_FILE_RE.test(normalized) || TEST_FILE_RE.test(normalized)) return 'ignore';

  const ext = getExtension(normalized);
  if (UI_EXTENSIONS.has(ext)) return 'ui';
  if (LOCALE_EXTENSIONS.has(ext)) return 'locale';
  return 'ignore';
}

/**
 * Parses a unified `git diff` into structured files and hunks with old/new line numbers.
 */
export function parseUnifiedDiff(rawDiff: string): ParsedDiffFile[] {
  const capped = rawDiff.length > MAX_DIFF_BYTES ? rawDiff.slice(0, MAX_DIFF_BYTES) : rawDiff;
  const lines = capped.split(/\r?\n/);
  const files: ParsedDiffFile[] = [];

  let currentFile: ParsedDiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (files.length >= MAX_FILES_SCANNED) break;
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const oldPath = match?.[1] ?? '';
      const newPath = match?.[2] ?? '';
      currentFile = {
        oldPath,
        newPath,
        path: newPath || oldPath,
        status: 'modified',
        hunks: [],
      };
      files.push(currentFile);
      currentHunk = null;
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith('deleted file mode ')) {
      currentFile.status = 'deleted';
      continue;
    }
    if (line.startsWith('new file mode ')) {
      currentFile.status = 'added';
      continue;
    }
    if (line.startsWith('--- /dev/null')) {
      currentFile.status = 'added';
      continue;
    }
    if (line.startsWith('+++ /dev/null')) {
      currentFile.status = 'deleted';
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      currentHunk = {
        header: line,
        headerContext: (hunkMatch[3] ?? '').trim(),
        oldStart: oldLine,
        newStart: newLine,
        lines: [],
      };
      currentFile.hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({
        kind: 'add',
        text: line.slice(1),
        oldLine: null,
        newLine,
      });
      newLine += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({
        kind: 'remove',
        text: line.slice(1),
        oldLine,
        newLine: null,
      });
      oldLine += 1;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({
        kind: 'context',
        text: line.slice(1),
        oldLine,
        newLine,
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return files;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findBoundedLiteralMatch(
  lineText: string,
  literal: string,
): { start: number; end: number } | null {
  if (literal.length === 0) return null;
  const escaped = escapeRegExp(literal);

  // 1. Quoted string literal: 'literal', "literal", or `literal`
  const quotedRe = new RegExp(`(['"\`])(${escaped})\\1`);
  const quoted = quotedRe.exec(lineText);
  if (quoted && quoted.index !== undefined) {
    const start = quoted.index + 1;
    return { start, end: start + literal.length };
  }

  // 2. JSX text content: >literal< (optional surrounding whitespace)
  const jsxRe = new RegExp(`>(\\s*)(${escaped})(\\s*)<`);
  const jsx = jsxRe.exec(lineText);
  if (jsx && jsx.index !== undefined) {
    const start = jsx.index + 1 + (jsx[1]?.length ?? 0);
    return { start, end: start + literal.length };
  }

  // 3. Standalone JSX text line
  const trimmed = lineText.trim();
  if (trimmed === literal) {
    const start = lineText.indexOf(literal);
    return { start, end: start + literal.length };
  }

  return null;
}

function isPlausibleStaticReplacement(candidate: string, oldLiteral: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed.length > 160) return false;
  if (trimmed === oldLiteral) return false;
  // Reject code/interpolations/JSX markup rather than static string literals
  if (/[{}<>]|\$\{/.test(trimmed)) return false;
  return true;
}

function extractReplacementFromLinePair(
  removedLine: string,
  addedLine: string,
  oldLiteral: string,
  matchRange: { start: number; end: number },
): string | null {
  // Strategy 1: exact prefix + suffix wrapper match (ignoring leading indentation)
  const rawPrefix = removedLine.slice(0, matchRange.start);
  const rawSuffix = removedLine.slice(matchRange.end);
  const remIndent = removedLine.length - removedLine.trimStart().length;
  const prefixNoIndent = rawPrefix.slice(Math.min(remIndent, rawPrefix.length));
  const addedTrimmed = addedLine.trimStart();

  if (
    addedTrimmed.startsWith(prefixNoIndent) &&
    (rawSuffix.length === 0 || addedTrimmed.endsWith(rawSuffix))
  ) {
    const candidate =
      rawSuffix.length > 0
        ? addedTrimmed.slice(prefixNoIndent.length, addedTrimmed.length - rawSuffix.length)
        : addedTrimmed.slice(prefixNoIndent.length);
    if (isPlausibleStaticReplacement(candidate, oldLiteral)) {
      return candidate.trim();
    }
  }

  // Strategy 2: same UI attribute name (aria-label, placeholder, title, data-testid, ...)
  for (const attr of UI_ATTR_NAMES) {
    const attrPattern = new RegExp(`\\b${escapeRegExp(attr)}\\s*=\\s*(['"])([^'"]+)\\1`);
    const remAttr = attrPattern.exec(removedLine);
    if (remAttr?.[2] === oldLiteral) {
      const addAttr = attrPattern.exec(addedLine);
      if (addAttr?.[2] && isPlausibleStaticReplacement(addAttr[2], oldLiteral)) {
        return addAttr[2].trim();
      }
    }
  }

  // Strategy 3: same JSX tag text `>old<` -> `>new<` when attributes on the tag changed
  const remTag = /<([A-Za-z][A-Za-z0-9._-]*)[^>]*>\s*([^<>{}]+?)\s*<\/\1>/.exec(removedLine);
  if (remTag && remTag[2]?.trim() === oldLiteral) {
    const addTag = new RegExp(
      `<${escapeRegExp(remTag[1] ?? '')}[^>]*>\\s*([^<>{}]+?)\\s*<\\/${escapeRegExp(remTag[1] ?? '')}>`,
    ).exec(addedLine);
    if (addTag?.[1] && isPlausibleStaticReplacement(addTag[1], oldLiteral)) {
      return addTag[1].trim();
    }
  }

  return null;
}

function buildCompactRedactedExcerpt(hunk: DiffHunk, centerIndex: number): string {
  const start = Math.max(0, centerIndex - 3);
  const end = Math.min(hunk.lines.length, centerIndex + 4);
  const body = hunk.lines
    .slice(start, end)
    .map((l) => `${l.kind === 'add' ? '+' : l.kind === 'remove' ? '-' : ' '}${l.text}`)
    .join('\n');
  const raw = `${hunk.header}\n${body}`;
  return redactText(raw).value;
}

function parseJsonKeyValue(lineText: string): { key: string; value: string } | null {
  const m = /^\s*"([^"]+)"\s*:\s*"((?:\\.|[^"\\])*)"\s*,?\s*$/.exec(lineText);
  if (!m?.[1] || m[2] === undefined) return null;
  try {
    return { key: m[1], value: JSON.parse(`"${m[2]}"`) as string };
  } catch {
    return { key: m[1], value: m[2] };
  }
}

function findEnclosingJsonParentKey(hunk: DiffHunk, lineIdx: number): string | null {
  for (let i = lineIdx - 1; i >= 0; i -= 1) {
    const text = hunk.lines[i]?.text ?? '';
    const openMatch = /^\s*"([^"]+)"\s*:\s*\{\s*$/.exec(text);
    if (openMatch?.[1]) {
      return openMatch[1];
    }
    if (/^\s*\}/.test(text)) {
      return null;
    }
  }
  const headerMatch = /"([^"]+)"\s*:\s*\{/.exec(hunk.headerContext);
  return headerMatch?.[1] ?? null;
}

function parseYamlKeyValue(
  lineText: string,
): { indent: number; key: string; value: string } | null {
  const m = /^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(?:(["'])([^"']*)\3|([^#\r\n]+?))\s*(?:#.*)?$/.exec(
    lineText,
  );
  if (!m?.[2]) return null;
  const val = (m[4] ?? m[5] ?? '').trim();
  if (val.length === 0) return null;
  return {
    indent: m[1]?.length ?? 0,
    key: m[2],
    value: val,
  };
}

function findEnclosingYamlParentKey(
  hunk: DiffHunk,
  lineIdx: number,
  childIndent: number,
): string | null {
  if (childIndent === 0) return null;
  for (let i = lineIdx - 1; i >= 0; i -= 1) {
    const text = hunk.lines[i]?.text ?? '';
    const parentMatch = /^(\s*)([A-Za-z0-9_.-]+)\s*:\s*$/.exec(text);
    if (parentMatch?.[2] && (parentMatch[1]?.length ?? 0) < childIndent) {
      return parentMatch[2];
    }
  }
  const headerParent = /^([A-Za-z0-9_.-]+)\s*:\s*$/.exec(hunk.headerContext);
  return headerParent?.[1] ?? null;
}

async function resolveGitDiffSource(options: CorrelateGitDiffOptions): Promise<{
  rawDiff: string | null;
  diffSource: DiffSourceKind;
  confidence: 'high' | 'low';
  isShallowClone: boolean;
  reason: string;
}> {
  if (options.rawDiff !== undefined) {
    const empty = options.rawDiff.trim().length === 0;
    return {
      rawDiff: options.rawDiff,
      diffSource: empty ? 'none' : 'injected',
      confidence: empty ? 'low' : 'high',
      isShallowClone: false,
      reason: empty ? 'No git diff available (empty diff).' : 'Using provided diff content.',
    };
  }

  const cwd = options.cwd ?? process.cwd();
  const git = options.gitRunner ?? defaultGitRunner;
  const env = options.env ?? process.env;

  if (options.baseRef && !isSafeGitRefName(options.baseRef)) {
    return {
      rawDiff: null,
      diffSource: 'none',
      confidence: 'low',
      isShallowClone: false,
      reason: `Refusing unsafe --base-ref "${options.baseRef}" (must be a plain git ref, not a flag).`,
    };
  }

  const shallowCheck = await git(['rev-parse', '--is-shallow-repository'], {
    cwd,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  const isShallowClone = shallowCheck.exitCode === 0 && shallowCheck.stdout.trim() === 'true';

  // 1. Explicit --base-ref
  if (options.baseRef) {
    const tripleDot = await git(
      ['diff', '--unified=3', '--end-of-options', `${options.baseRef}...HEAD`],
      {
        cwd,
        timeoutMs: GIT_TIMEOUT_MS,
      },
    );
    if (tripleDot.exitCode === 0 && tripleDot.stdout.trim().length > 0) {
      return {
        rawDiff: tripleDot.stdout,
        diffSource: 'base-ref',
        confidence: 'high',
        isShallowClone,
        reason: `Diff against ${options.baseRef}...HEAD`,
      };
    }
    const direct = await git(['diff', '--unified=3', '--end-of-options', options.baseRef], {
      cwd,
      timeoutMs: GIT_TIMEOUT_MS,
    });
    if (direct.exitCode === 0 && direct.stdout.trim().length > 0) {
      return {
        rawDiff: direct.stdout,
        diffSource: 'base-ref',
        confidence: 'high',
        isShallowClone,
        reason: `Diff against ${options.baseRef}`,
      };
    }
    return {
      rawDiff: null,
      diffSource: 'none',
      confidence: 'low',
      isShallowClone,
      reason: isShallowClone
        ? `Shallow git clone cannot resolve --base-ref "${options.baseRef}" (use fetch-depth: 0).`
        : `Could not compute git diff against --base-ref "${options.baseRef}".`,
    };
  }

  // 2. CI PR base merge-base
  const ciBase = env.GITHUB_BASE_REF || env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME;
  if (ciBase && isSafeGitRefName(ciBase)) {
    for (const ref of [`origin/${ciBase}`, ciBase]) {
      const mb = await git(['merge-base', 'HEAD', ref], { cwd, timeoutMs: GIT_TIMEOUT_MS });
      if (mb.exitCode === 0 && mb.stdout.trim().length > 0) {
        const baseSha = mb.stdout.trim();
        const diffRes = await git(['diff', '--unified=3', `${baseSha}...HEAD`], {
          cwd,
          timeoutMs: GIT_TIMEOUT_MS,
        });
        if (diffRes.exitCode === 0 && diffRes.stdout.trim().length > 0) {
          return {
            rawDiff: diffRes.stdout,
            diffSource: 'ci-merge-base',
            confidence: 'high',
            isShallowClone,
            reason: `Diff against CI merge-base ${ref}`,
          };
        }
      }
    }
    if (isShallowClone) {
      return {
        rawDiff: null,
        diffSource: 'none',
        confidence: 'low',
        isShallowClone: true,
        reason: `Shallow git clone cannot compute merge-base with "${ciBase}" (use fetch-depth: 0).`,
      };
    }
  }

  // 3. Local uncommitted changes (staged + unstaged against HEAD)
  const workingTree = await git(['diff', '--unified=3', 'HEAD'], {
    cwd,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (workingTree.exitCode === 0 && workingTree.stdout.trim().length > 0) {
    return {
      rawDiff: workingTree.stdout,
      diffSource: 'working-tree',
      confidence: 'high',
      isShallowClone,
      reason: 'Diff from local uncommitted working-tree changes against HEAD.',
    };
  }

  // 4. Fallback HEAD~1..HEAD (explicitly marked lower confidence)
  const parentDiff = await git(['diff', '--unified=3', 'HEAD~1..HEAD'], {
    cwd,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (parentDiff.exitCode === 0 && parentDiff.stdout.trim().length > 0) {
    return {
      rawDiff: parentDiff.stdout,
      diffSource: 'head-parent',
      confidence: 'low',
      isShallowClone,
      reason:
        'Fallback diff against HEAD~1..HEAD (lower confidence; pass --base-ref for exact PR scope).',
    };
  }

  return {
    rawDiff: null,
    diffSource: 'none',
    confidence: 'low',
    isShallowClone,
    reason: isShallowClone
      ? 'Shallow git clone lacks base commit history (use fetch-depth: 0 in CI).'
      : 'No git diff available (clean working tree or not a git repository).',
  };
}

async function verifyI18nKeyUsedInUi(
  key: string,
  parsedFiles: readonly ParsedDiffFile[],
  options: CorrelateGitDiffOptions,
): Promise<{ confirmed: boolean; checked: boolean }> {
  if (options.uiKeyChecker) {
    return { confirmed: Boolean(await options.uiKeyChecker(key)), checked: true };
  }

  // Fast check: did any UI file in this diff already reference the locale key?
  const leafKey = key.includes('.') ? (key.split('.').pop() ?? key) : key;
  for (const file of parsedFiles) {
    if (classifyDiffFileKind(file.path) !== 'ui') continue;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.text.includes(key) || (leafKey.length >= 4 && line.text.includes(leafKey))) {
          return { confirmed: true, checked: true };
        }
      }
    }
  }

  // Live repo check via `git grep -F` (never shell-interpolated)
  if (options.cwd) {
    const git = options.gitRunner ?? defaultGitRunner;
    const grepRes = await git(
      [
        'grep',
        '-F',
        '-l',
        key,
        '--',
        '*.tsx',
        '*.jsx',
        '*.ts',
        '*.js',
        '*.vue',
        '*.svelte',
        '*.astro',
        '*.html',
      ],
      { cwd: options.cwd, timeoutMs: GIT_TIMEOUT_MS },
    );
    if (grepRes.exitCode === 0) {
      const matchedUiFiles = grepRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((f) => f.length > 0 && classifyDiffFileKind(f) === 'ui');
      return { confirmed: matchedUiFiles.length > 0, checked: true };
    }
    return { confirmed: false, checked: true };
  }

  return { confirmed: false, checked: false };
}

/**
 * Stage 2c — Correlates a failing locator's literal string against `git diff`
 * across UI source files and JSON/YAML locale files.
 */
export async function correlateGitDiff(
  options: CorrelateGitDiffOptions,
): Promise<DiffCorrelationResult> {
  const oldLiteral = options.oldLiteral.trim();
  if (oldLiteral.length === 0) {
    return {
      outcome: 'UNAVAILABLE',
      diffSource: 'none',
      confidence: 'low',
      isShallowClone: false,
      reason: 'No static target literal available for diff correlation.',
      candidates: [],
      evidenceIds: [],
      excerpts: [],
    };
  }

  const diffInfo = await resolveGitDiffSource(options);
  if (diffInfo.rawDiff === null || diffInfo.rawDiff.trim().length === 0) {
    return {
      outcome: 'UNAVAILABLE',
      diffSource: diffInfo.diffSource,
      confidence: diffInfo.confidence,
      isShallowClone: diffInfo.isShallowClone,
      reason: diffInfo.reason,
      candidates: [],
      evidenceIds: [],
      excerpts: [],
    };
  }

  const parsedFiles = parseUnifiedDiff(diffInfo.rawDiff);

  const exactCandidates: DiffCandidate[] = [];
  const i18nCandidates: DiffCandidate[] = [];
  const gatedEvidence: Array<{ evidenceId: string; excerpt: string }> = [];
  const deletedEvidence: Array<{ evidenceId: string; excerpt: string }> = [];

  for (const file of parsedFiles) {
    const kind = classifyDiffFileKind(file.path);
    if (kind === 'ignore') continue;

    if (kind === 'ui') {
      for (const hunk of file.hunks) {
        const removedMatches: Array<{
          idx: number;
          line: DiffHunkLine;
          range: { start: number; end: number };
        }> = [];
        const addedLines: DiffHunkLine[] = [];

        for (let i = 0; i < hunk.lines.length; i += 1) {
          const l = hunk.lines[i];
          if (!l) continue;
          if (l.kind === 'add') {
            addedLines.push(l);
          } else if (l.kind === 'remove') {
            const match = findBoundedLiteralMatch(l.text, oldLiteral);
            if (match) {
              removedMatches.push({ idx: i, line: l, range: match });
            }
          }
        }

        if (removedMatches.length === 0) continue;

        for (const rem of removedMatches) {
          // 1. Check if oldLiteral was re-added inside a conditional/feature gate
          const readdedLine = addedLines.find(
            (add) => findBoundedLiteralMatch(add.text, oldLiteral) !== null,
          );
          if (readdedLine) {
            const addedHasGate =
              CONDITIONAL_GATE_RE.test(readdedLine.text) ||
              addedLines.some((a) => CONDITIONAL_GATE_RE.test(a.text));
            if (addedHasGate) {
              const lineNo = readdedLine.newLine ?? rem.line.oldLine ?? hunk.newStart;
              gatedEvidence.push({
                evidenceId: `diff:${file.path}:${lineNo}`,
                excerpt: buildCompactRedactedExcerpt(hunk, rem.idx),
              });
            }
            continue;
          }

          // 2. Check for structurally matching replacement literal in added lines
          let matchedNew: { newLiteral: string; newLine: number } | null = null;
          for (const add of addedLines) {
            const extracted = extractReplacementFromLinePair(
              rem.line.text,
              add.text,
              oldLiteral,
              rem.range,
            );
            if (extracted !== null) {
              matchedNew = {
                newLiteral: extracted,
                newLine: add.newLine ?? hunk.newStart,
              };
              break;
            }
          }

          if (matchedNew) {
            exactCandidates.push({
              file: file.path,
              line: matchedNew.newLine,
              oldLiteral,
              newLiteral: matchedNew.newLiteral,
              evidenceId: `diff:${file.path}:${matchedNew.newLine}`,
              excerpt: buildCompactRedactedExcerpt(hunk, rem.idx),
            });
          } else {
            const lineNo = rem.line.oldLine ?? hunk.oldStart;
            deletedEvidence.push({
              evidenceId: `diff:${file.path}:${lineNo}`,
              excerpt: buildCompactRedactedExcerpt(hunk, rem.idx),
            });
          }
        }
      }
      continue;
    }

    // Locale file (JSON / YAML)
    const ext = getExtension(file.path);
    for (const hunk of file.hunks) {
      if (ext === '.json') {
        const addedByKey = new Map<string, { value: string; newLine: number }>();
        for (let i = 0; i < hunk.lines.length; i += 1) {
          const l = hunk.lines[i];
          if (l?.kind !== 'add') continue;
          const kv = parseJsonKeyValue(l.text);
          if (!kv) continue;
          const resolvedKey = NESTED_I18N_VALUE_KEYS.has(kv.key)
            ? (findEnclosingJsonParentKey(hunk, i) ?? kv.key)
            : kv.key;
          addedByKey.set(resolvedKey, { value: kv.value, newLine: l.newLine ?? hunk.newStart });
        }

        for (let i = 0; i < hunk.lines.length; i += 1) {
          const l = hunk.lines[i];
          if (l?.kind !== 'remove') continue;
          const kv = parseJsonKeyValue(l.text);
          if (kv?.value !== oldLiteral) continue;
          const resolvedKey = NESTED_I18N_VALUE_KEYS.has(kv.key)
            ? (findEnclosingJsonParentKey(hunk, i) ?? kv.key)
            : kv.key;
          const added = addedByKey.get(resolvedKey);
          if (added && isPlausibleStaticReplacement(added.value, oldLiteral)) {
            const keyCheck = await verifyI18nKeyUsedInUi(resolvedKey, parsedFiles, options);
            if (keyCheck.checked && !keyCheck.confirmed) {
              continue;
            }
            i18nCandidates.push({
              file: file.path,
              line: added.newLine,
              oldLiteral,
              newLiteral: added.value,
              evidenceId: `diff:${file.path}:${added.newLine}`,
              excerpt: buildCompactRedactedExcerpt(hunk, i),
              localeKey: resolvedKey,
              uiKeyConfirmed: keyCheck.confirmed,
            });
          }
        }
      } else {
        // YAML locale (.yaml / .yml)
        const addedByKey = new Map<string, { value: string; newLine: number }>();
        for (let i = 0; i < hunk.lines.length; i += 1) {
          const l = hunk.lines[i];
          if (l?.kind !== 'add') continue;
          const kv = parseYamlKeyValue(l.text);
          if (!kv) continue;
          const parent = findEnclosingYamlParentKey(hunk, i, kv.indent);
          const resolvedKey = parent ? `${parent}.${kv.key}` : kv.key;
          addedByKey.set(resolvedKey, { value: kv.value, newLine: l.newLine ?? hunk.newStart });
        }

        for (let i = 0; i < hunk.lines.length; i += 1) {
          const l = hunk.lines[i];
          if (l?.kind !== 'remove') continue;
          const kv = parseYamlKeyValue(l.text);
          if (kv?.value !== oldLiteral) continue;
          const parent = findEnclosingYamlParentKey(hunk, i, kv.indent);
          const resolvedKey = parent ? `${parent}.${kv.key}` : kv.key;
          const added = addedByKey.get(resolvedKey);
          if (added && isPlausibleStaticReplacement(added.value, oldLiteral)) {
            const keyCheck = await verifyI18nKeyUsedInUi(resolvedKey, parsedFiles, options);
            if (keyCheck.checked && !keyCheck.confirmed) {
              continue;
            }
            i18nCandidates.push({
              file: file.path,
              line: added.newLine,
              oldLiteral,
              newLiteral: added.value,
              evidenceId: `diff:${file.path}:${added.newLine}`,
              excerpt: buildCompactRedactedExcerpt(hunk, i),
              localeKey: resolvedKey,
              uiKeyConfirmed: keyCheck.confirmed,
            });
          }
        }
      }
    }
  }

  // Deduplicate identical candidates across hunks
  const dedupeCandidates = (list: DiffCandidate[]): DiffCandidate[] => {
    const seen = new Set<string>();
    return list.filter((c) => {
      const k = `${c.file}:${c.line}:${c.newLiteral}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const uniqueExact = dedupeCandidates(exactCandidates);
  const uniqueI18n = dedupeCandidates(i18nCandidates);

  if (uniqueExact.length > 0) {
    return {
      outcome: 'EXACT_RENAME',
      diffSource: diffInfo.diffSource,
      confidence: diffInfo.confidence,
      isShallowClone: diffInfo.isShallowClone,
      reason: `Matched UI literal rename "${oldLiteral}" -> ${uniqueExact.map((c) => `"${c.newLiteral}"`).join(', ')}.`,
      candidates: uniqueExact,
      evidenceIds: uniqueExact.map((c) => c.evidenceId),
      excerpts: uniqueExact.map((c) => c.excerpt),
    };
  }

  if (uniqueI18n.length > 0) {
    return {
      outcome: 'I18N_RENAME',
      diffSource: diffInfo.diffSource,
      confidence: diffInfo.confidence,
      isShallowClone: diffInfo.isShallowClone,
      reason: `Matched locale rename "${oldLiteral}" -> ${uniqueI18n.map((c) => `"${c.newLiteral}" (${c.localeKey ?? 'key'})`).join(', ')}.`,
      candidates: uniqueI18n,
      evidenceIds: uniqueI18n.map((c) => c.evidenceId),
      excerpts: uniqueI18n.map((c) => c.excerpt),
    };
  }

  if (gatedEvidence.length > 0) {
    return {
      outcome: 'CONDITIONAL_GATED',
      diffSource: diffInfo.diffSource,
      confidence: diffInfo.confidence,
      isShallowClone: diffInfo.isShallowClone,
      reason: `Target "${oldLiteral}" was wrapped in a conditional/feature gate in the diff.`,
      candidates: [],
      evidenceIds: gatedEvidence.map((g) => g.evidenceId),
      excerpts: gatedEvidence.map((g) => g.excerpt),
    };
  }

  if (deletedEvidence.length > 0) {
    return {
      outcome: 'DELETED_ONLY',
      diffSource: diffInfo.diffSource,
      confidence: diffInfo.confidence,
      isShallowClone: diffInfo.isShallowClone,
      reason: `Target "${oldLiteral}" was removed from UI source without a matching replacement literal.`,
      candidates: [],
      evidenceIds: deletedEvidence.map((d) => d.evidenceId),
      excerpts: deletedEvidence.map((d) => d.excerpt),
    };
  }

  return {
    outcome: 'UNRELATED',
    diffSource: diffInfo.diffSource,
    confidence: diffInfo.confidence,
    isShallowClone: diffInfo.isShallowClone,
    reason: `Diff did not modify literal "${oldLiteral}" in UI or locale files.`,
    candidates: [],
    evidenceIds: [],
    excerpts: [],
  };
}
