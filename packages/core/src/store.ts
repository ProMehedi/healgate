import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type RedactOptions, redactFailureBundle } from './redact.js';
import {
  assertFailureBundle,
  assertLatestRunPointer,
  type FailureBundle,
  type LatestRunPointer,
  parseFailureBundleJsonl,
  SCHEMA_VERSION,
  SchemaValidationError,
  type ShardInfo,
  serializeFailureBundleJsonl,
} from './schema.js';

export const DEFAULT_STORE_DIR_NAME = '.gatekeeper';
export const DEFAULT_RETENTION_RUNS = 20;

const SAFE_RUN_ID_RE = /^[A-Za-z0-9._-]+$/;

export interface WriteRunOptions {
  storeDir: string;
  runId: string;
  timestamp: string;
  bundles: readonly FailureBundle[];
  shard?: ShardInfo;
  retentionRuns?: number;
  redactOptions?: RedactOptions;
}

export interface WriteRunResult {
  runFile: string;
  latestFile: string;
  pointer: LatestRunPointer;
  wasNewStoreDir: boolean;
  prunedCount: number;
}

export interface ReadRunOptions {
  runId?: string;
  filePath?: string;
}

export interface ReadRunResult {
  pointer?: LatestRunPointer;
  bundles: FailureBundle[];
}

function assertSafeRunId(runId: string): void {
  if (
    runId.length === 0 ||
    runId === '.' ||
    runId === '..' ||
    runId.includes('..') ||
    !SAFE_RUN_ID_RE.test(runId)
  ) {
    throw new SchemaValidationError(`unsafe runId "${runId}"`, 'runId');
  }
}

function writeFileAtomic(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const suffix = `${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = path.join(dir, `.${base}.tmp.${suffix}`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw err;
  }
}

function pruneOldRuns(runsDir: string, keepCount: number, protectedFilename: string): number {
  if (keepCount < 1) return 0;
  const files = fs
    .readdirSync(runsDir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .reverse();

  let pruned = 0;
  let kept = 0;
  for (const name of files) {
    if (name === protectedFilename) {
      kept += 1;
      continue;
    }
    if (kept < keepCount) {
      kept += 1;
      continue;
    }
    try {
      fs.unlinkSync(path.join(runsDir, name));
      pruned += 1;
    } catch {
      // Ignore deletion races.
    }
  }
  return pruned;
}

/**
 * Generates a lexicographically sortable, Windows-safe run identifier.
 */
export function generateRunId(now: Date = new Date()): string {
  const iso = now.toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const rand = crypto.randomBytes(4).toString('hex');
  return `${iso}-${rand}`;
}

/**
 * Redacts and validates `bundles`, writes `.gatekeeper/runs/<runId>.jsonl`
 * atomically, updates plain `.gatekeeper/latest.json` atomically (no symlinks),
 * and enforces rolling run retention.
 */
export function writeRunBundles(options: WriteRunOptions): WriteRunResult {
  assertSafeRunId(options.runId);
  const retentionRuns = options.retentionRuns ?? DEFAULT_RETENTION_RUNS;
  const wasNewStoreDir = !fs.existsSync(options.storeDir);
  const runsDir = path.join(options.storeDir, 'runs');

  fs.mkdirSync(runsDir, { recursive: true });

  const prepared = options.bundles.map((bundle) => {
    const redacted = redactFailureBundle(bundle, options.redactOptions);
    return assertFailureBundle(redacted);
  });

  const runFilename = `${options.runId}.jsonl`;
  const runFile = path.join(runsDir, runFilename);
  const latestFile = path.join(options.storeDir, 'latest.json');

  writeFileAtomic(runFile, serializeFailureBundleJsonl(prepared));

  const pointer: LatestRunPointer = {
    schemaVersion: SCHEMA_VERSION,
    runId: options.runId,
    timestamp: options.timestamp,
    file: `runs/${runFilename}`,
    bundleCount: prepared.length,
    ...(options.shard !== undefined ? { shard: options.shard } : {}),
  };
  assertLatestRunPointer(pointer);

  writeFileAtomic(latestFile, `${JSON.stringify(pointer, null, 2)}\n`);

  const prunedCount = pruneOldRuns(runsDir, retentionRuns, runFilename);

  return {
    runFile,
    latestFile,
    pointer,
    wasNewStoreDir,
    prunedCount,
  };
}

/**
 * Reads and validates `.gatekeeper/latest.json`.
 */
export function readLatestRunPointer(storeDir: string): LatestRunPointer {
  const latestFile = path.join(storeDir, 'latest.json');
  const raw = fs.readFileSync(latestFile, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new SchemaValidationError(`invalid latest.json: ${detail}`, 'latest.json');
  }
  return assertLatestRunPointer(parsed);
}

/**
 * Reads and validates `FailureBundle` records from `.gatekeeper/` via `latest.json`,
 * a specific `runId`, or an explicit JSONL `filePath`.
 */
export function readRunBundles(storeDir: string, options: ReadRunOptions = {}): ReadRunResult {
  if (options.filePath !== undefined) {
    const raw = fs.readFileSync(options.filePath, 'utf8');
    return { bundles: parseFailureBundleJsonl(raw) };
  }

  if (options.runId !== undefined) {
    assertSafeRunId(options.runId);
    const target = path.join(storeDir, 'runs', `${options.runId}.jsonl`);
    const raw = fs.readFileSync(target, 'utf8');
    return { bundles: parseFailureBundleJsonl(raw) };
  }

  const pointer = readLatestRunPointer(storeDir);
  const resolvedStore = path.resolve(storeDir);
  const resolvedTarget = path.resolve(resolvedStore, pointer.file);
  if (
    resolvedTarget !== resolvedStore &&
    !resolvedTarget.startsWith(`${resolvedStore}${path.sep}`)
  ) {
    throw new SchemaValidationError(
      'latest.json pointer resolves outside .gatekeeper directory',
      'file',
    );
  }

  const raw = fs.readFileSync(resolvedTarget, 'utf8');
  return {
    pointer,
    bundles: parseFailureBundleJsonl(raw),
  };
}

/**
 * Returns `true` only on the first creation of `.gatekeeper/` when the repo's
 * `.gitignore` does not already mention `.gatekeeper`. Never modifies `.gitignore`.
 */
export function shouldPrintGitignoreTip(rootDir: string, wasNewStoreDir: boolean): boolean {
  if (!wasNewStoreDir) return false;
  const gitignorePath = path.join(rootDir, '.gitignore');
  try {
    if (!fs.existsSync(gitignorePath)) return true;
    const content = fs.readFileSync(gitignorePath, 'utf8');
    return !/^\s*\/?\.gatekeeper(?:\/|\s|$)/m.test(content);
  } catch {
    return false;
  }
}
