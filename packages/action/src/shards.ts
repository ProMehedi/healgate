import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_STORE_DIR_NAME,
  type FailureBundle,
  parseFailureBundleJsonl,
  readRunBundles,
  SchemaValidationError,
} from '@healgate/core';

const MAX_WALK_ENTRIES = 10_000;
const MAX_MATCHED_FILES = 200;
const SKIP_DIRS = new Set(['node_modules', '.git']);

export interface LoadBundlesOptions {
  cwd: string;
  storeDir?: string;
  artifactGlob?: string;
}

export interface LoadBundlesResult {
  mode: 'single-store' | 'shard-glob';
  bundles: FailureBundle[];
  sourceFiles: string[];
  shardLabels: string[];
  duplicatesRemoved: number;
  warnings: string[];
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a POSIX glob (`**`, `*`, `?`) into a RegExp matching relative paths.
 */
export function globToRegExp(rawPattern: string): RegExp {
  const normalized = rawPattern.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  let out = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }
    out += escapeRegExpChar(ch ?? '');
    i += 1;
  }

  out += '$';
  return new RegExp(out);
}

function splitGlobPatterns(rawGlob: string): string[] {
  return rawGlob
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

function assertSafeGlobPattern(pattern: string): void {
  const normalized = pattern.replaceAll('\\', '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`artifact-glob must be relative to the workspace (got "${pattern}").`);
  }
  const segments = normalized.split('/');
  if (segments.includes('..')) {
    throw new Error(`artifact-glob must not contain path traversal ".." (got "${pattern}").`);
  }
}

/**
 * Expands one or more relative glob patterns safely within `cwd` without
 * following paths outside the workspace root.
 */
export function expandArtifactGlob(cwd: string, rawGlob: string): string[] {
  const patterns = splitGlobPatterns(rawGlob);
  for (const p of patterns) {
    assertSafeGlobPattern(p);
  }
  if (patterns.length === 0) return [];

  const regexes = patterns.map(globToRegExp);
  const rootReal = fs.realpathSync(cwd);
  const matched: string[] = [];
  let visited = 0;

  const walk = (dir: string, relPrefix: string): void => {
    if (visited >= MAX_WALK_ENTRIES || matched.length >= MAX_MATCHED_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (visited >= MAX_WALK_ENTRIES || matched.length >= MAX_MATCHED_FILES) return;
      visited += 1;

      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) {
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      const relPath = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;

      // Reject symlinks escaping cwd
      let realEntry: string;
      try {
        realEntry = fs.realpathSync(fullPath);
      } catch {
        continue;
      }
      if (realEntry !== rootReal && !realEntry.startsWith(`${rootReal}${path.sep}`)) {
        continue;
      }

      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        if (regexes.some((re) => re.test(relPath))) {
          matched.push(fullPath);
        }
      }
    }
  };

  walk(cwd, '');
  return matched;
}

function dedupeKeyForBundle(bundle: FailureBundle): string {
  const shardTag = bundle.shard ? `${bundle.shard.current}/${bundle.shard.total}` : 'single';
  return `${bundle.runId}::${shardTag}::${bundle.test.projectName}::${bundle.test.id}`;
}

/**
 * Loads `FailureBundle` records either from a single `.gatekeeper` store or by
 * merging multiple shard `.jsonl` bundles matched by `artifactGlob`.
 */
export function loadBundlesForAction(options: LoadBundlesOptions): LoadBundlesResult {
  const { cwd, artifactGlob } = options;
  const warnings: string[] = [];

  if (artifactGlob && artifactGlob.trim().length > 0) {
    const matchedFiles = expandArtifactGlob(cwd, artifactGlob);
    if (matchedFiles.length === 0) {
      warnings.push(
        `No shard bundle files matched artifact-glob "${artifactGlob}". (If using actions/upload-artifact@v4 for .gatekeeper/, make sure include-hidden-files: true is set.)`,
      );
      return {
        mode: 'shard-glob',
        bundles: [],
        sourceFiles: [],
        shardLabels: [],
        duplicatesRemoved: 0,
        warnings,
      };
    }

    const seen = new Set<string>();
    const bundles: FailureBundle[] = [];
    const shardSet = new Set<string>();
    const sourceFiles: string[] = [];
    let duplicatesRemoved = 0;

    for (const filePath of matchedFiles) {
      if (!filePath.endsWith('.jsonl')) {
        continue;
      }
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = parseFailureBundleJsonl(raw);
        sourceFiles.push(path.relative(cwd, filePath).replaceAll('\\', '/'));

        for (const bundle of parsed) {
          const key = dedupeKeyForBundle(bundle);
          if (seen.has(key)) {
            duplicatesRemoved += 1;
            continue;
          }
          seen.add(key);
          bundles.push(bundle);
          if (bundle.shard) {
            shardSet.add(`${bundle.shard.current}/${bundle.shard.total}`);
          }
        }
      } catch (err) {
        const rel = path.relative(cwd, filePath).replaceAll('\\', '/');
        const msg =
          err instanceof SchemaValidationError
            ? err.message
            : err instanceof Error
              ? err.message
              : String(err);
        warnings.push(`Skipped invalid shard bundle "${rel}": ${msg}`);
      }
    }

    const shardLabels = [...shardSet].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    return {
      mode: 'shard-glob',
      bundles,
      sourceFiles,
      shardLabels,
      duplicatesRemoved,
      warnings,
    };
  }

  const storeDir = path.resolve(cwd, options.storeDir || DEFAULT_STORE_DIR_NAME);
  const latestFile = path.join(storeDir, 'latest.json');
  if (!fs.existsSync(latestFile)) {
    warnings.push(
      `No triage bundles found at ${path.relative(cwd, latestFile) || '.gatekeeper/latest.json'}. Ensure @healgate/reporter is configured in playwright.config.`,
    );
    return {
      mode: 'single-store',
      bundles: [],
      sourceFiles: [],
      shardLabels: [],
      duplicatesRemoved: 0,
      warnings,
    };
  }

  const { pointer, bundles } = readRunBundles(storeDir);
  const shardLabels = pointer?.shard ? [`${pointer.shard.current}/${pointer.shard.total}`] : [];
  const runRel = pointer ? path.join(options.storeDir || DEFAULT_STORE_DIR_NAME, pointer.file) : '';

  return {
    mode: 'single-store',
    bundles,
    sourceFiles: runRel ? [runRel.replaceAll('\\', '/')] : [],
    shardLabels,
    duplicatesRemoved: 0,
    warnings,
  };
}
