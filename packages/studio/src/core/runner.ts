import { execFile as execFileCb, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ensureUrlWorkspaceStorageStateConfig, resolveActiveAuthStatePath } from './auth-store.js';
import { DEFAULT_AUTH_PROFILE, loadConfig, type PackageManager } from './config.js';
import { detectProject } from './detect.js';
import { resolveFlowOrSpec } from './flows.js';
import {
  createRunId,
  emptyVerdictCounts,
  type HealgateClusterSummary,
  type HealgateTriageSummary,
  type HealgateVerdictSummary,
  type RunRecord,
  type RunTestCounts,
  saveRun,
  type TriageVerdict,
} from './runs.js';

const execFileAsync = promisify(execFileCb);
const require = createRequire(import.meta.url);

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI_RE = new RegExp(
  `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}\\[[0-?]*[ -/]*[@-~]`,
  'g',
);
const MAX_OUTPUT_TAIL_BYTES = 32 * 1024;

export interface RunnerEvent {
  type: 'start' | 'stdout' | 'stderr' | 'triage-start' | 'triage-done' | 'done';
  timestamp: string;
  chunk?: string;
  run?: RunRecord;
}

export interface SpawnExecutionInput {
  file: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  abortSignal?: AbortSignal;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
}

export type SpawnExecutor = (input: SpawnExecutionInput) => Promise<{ exitCode: number }>;

export type TriageExecutor = (input: {
  projectDir: string;
  baseRef?: string;
}) => Promise<HealgateTriageSummary>;

export interface RunTestsOptions {
  projectDir: string;
  target?: string;
  targets?: string[];
  headed?: boolean;
  grep?: string;
  baseRef?: string;
  useAuth?: boolean;
  authProfile?: string;
  abortSignal?: AbortSignal;
  triageOnFailure?: boolean;
  onEvent?: (event: RunnerEvent) => void;
  spawnExecutor?: SpawnExecutor;
  triageExecutor?: TriageExecutor;
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function parsePlaywrightCounts(rawOutput: string): RunTestCounts {
  const clean = stripAnsi(rawOutput);
  let passed = 0;
  let failed = 0;
  let flaky = 0;
  let skipped = 0;

  // Match the final Playwright summary counts (e.g. "2 passed (1.5s)", "1 failed", "1 flaky", "1 skipped")
  const matchLast = (label: string): number => {
    const re = new RegExp(`\\b(\\d+)\\s+${label}\\b`, 'g');
    let value = 0;
    for (const m of clean.matchAll(re)) {
      if (m[1]) value = Number.parseInt(m[1], 10);
    }
    return value;
  };

  passed = matchLast('passed');
  failed = matchLast('failed');
  flaky = matchLast('flaky');
  skipped = matchLast('skipped');

  return {
    total: passed + failed + flaky + skipped,
    passed,
    failed,
    flaky,
    skipped,
  };
}

/**
 * Walks up from projectDir (max 6 levels) to find the nearest
 * `node_modules/@playwright/test/cli.js` so URL workspaces under
 * `~/.healgate/workspaces/<slug>/` resolve the shared runtime installed
 * once in `~/.healgate/workspaces/node_modules/`.
 */
export function findPlaywrightCliUpward(projectDir: string): string | null {
  let dir = path.resolve(projectDir);
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, 'node_modules', '@playwright', 'test', 'cli.js');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

export function buildPlaywrightRunCommand(
  projectDir: string,
  pm: PackageManager,
  options: { specFile?: string | null; specFiles?: string[]; headed?: boolean; grep?: string },
): { file: string; args: string[]; display: string } {
  const pwArgs = ['test'];
  const specs =
    options.specFiles && options.specFiles.length > 0
      ? options.specFiles
      : options.specFile
        ? [options.specFile]
        : [];
  if (specs.length > 0) pwArgs.push(...specs);
  if (options.headed) pwArgs.push('--headed');
  if (options.grep) pwArgs.push('--grep', options.grep);

  // Prefer executing Playwright's local JS entrypoint directly under Node.js (never Bun).
  const localCli = findPlaywrightCliUpward(projectDir);
  if (localCli) {
    return {
      file: process.execPath,
      args: [localCli, ...pwArgs],
      display: `playwright ${pwArgs.join(' ')}`,
    };
  }

  switch (pm) {
    case 'pnpm':
      return {
        file: 'pnpm',
        args: ['exec', 'playwright', ...pwArgs],
        display: `pnpm exec playwright ${pwArgs.join(' ')}`,
      };
    case 'yarn':
      return {
        file: 'yarn',
        args: ['playwright', ...pwArgs],
        display: `yarn playwright ${pwArgs.join(' ')}`,
      };
    case 'bun':
    case 'npm':
      return {
        file: 'npx',
        args: ['playwright', ...pwArgs],
        display: `npx playwright ${pwArgs.join(' ')}`,
      };
  }
}

export function resolveHealgateCliPath(): string {
  // Prefer workspace sibling packages/cli/dist/index.js when running inside the monorepo
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  for (const rel of ['../../../cli/dist/index.js', '../../cli/dist/index.js']) {
    const candidate = path.resolve(currentDir, rel);
    if (fs.existsSync(candidate)) return candidate;
  }

  const pkgJsonPath = require.resolve('healgate/package.json');
  const pkgDir = path.dirname(pkgJsonPath);
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
    bin?: string | Record<string, string>;
  };
  const relBin = typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin?.healgate ?? 'dist/index.js');
  return path.resolve(pkgDir, relBin);
}

function normalizeTriageReport(raw: unknown): HealgateTriageSummary {
  if (!raw || typeof raw !== 'object') {
    return {
      available: false,
      error: 'healgate triage returned invalid JSON.',
      counts: emptyVerdictCounts(),
      clusters: [],
      verdicts: [],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawCounts = (obj.counts ?? {}) as Record<string, unknown>;
  const counts: Record<TriageVerdict, number> = {
    APP_ERROR: typeof rawCounts.APP_ERROR === 'number' ? rawCounts.APP_ERROR : 0,
    UI_DRIFT: typeof rawCounts.UI_DRIFT === 'number' ? rawCounts.UI_DRIFT : 0,
    VALUE_MISMATCH: typeof rawCounts.VALUE_MISMATCH === 'number' ? rawCounts.VALUE_MISMATCH : 0,
    FLAKE: typeof rawCounts.FLAKE === 'number' ? rawCounts.FLAKE : 0,
    UNKNOWN: typeof rawCounts.UNKNOWN === 'number' ? rawCounts.UNKNOWN : 0,
  };

  const clusters: HealgateClusterSummary[] = Array.isArray(obj.clusters)
    ? (obj.clusters as HealgateClusterSummary[])
    : [];
  const verdicts: HealgateVerdictSummary[] = Array.isArray(obj.verdicts)
    ? (obj.verdicts as HealgateVerdictSummary[])
    : [];

  return {
    available: true,
    counts,
    clusters,
    verdicts,
  };
}

export const defaultTriageExecutor: TriageExecutor = async ({ projectDir, baseRef }) => {
  const latestBundle = path.join(projectDir, '.gatekeeper', 'latest.json');
  if (!fs.existsSync(latestBundle)) {
    return {
      available: false,
      error:
        'No .gatekeeper/latest.json found. Ensure ["@healgate/reporter"] is configured in playwright.config.*.',
      counts: emptyVerdictCounts(),
      clusters: [],
      verdicts: [],
    };
  }

  const healgateCli = resolveHealgateCliPath();
  const args = [healgateCli, 'triage', '--cwd', projectDir, '--json', '--no-repro'];
  if (baseRef) args.push('--base-ref', baseRef);

  try {
    const res = await execFileAsync(process.execPath, args, {
      cwd: projectDir,
      maxBuffer: 10 * 1024 * 1024,
    });
    return normalizeTriageReport(JSON.parse(String(res.stdout ?? '')));
  } catch (err: unknown) {
    // healgate triage exits 1 when actionable verdicts (APP_ERROR, UI_DRIFT, etc.) exist —
    // stdout still holds the valid JSON TriageReport!
    const execErr = err as { code?: number; stdout?: string | Buffer; stderr?: string | Buffer };
    const stdoutText = String(execErr.stdout ?? '').trim();
    if ((execErr.code === 1 || execErr.code === 0) && stdoutText.startsWith('{')) {
      try {
        return normalizeTriageReport(JSON.parse(stdoutText));
      } catch {
        // Fall through to error return
      }
    }
    const stderrText = String(execErr.stderr ?? '').trim();
    return {
      available: false,
      error: stderrText || (err instanceof Error ? err.message : String(err)),
      counts: emptyVerdictCounts(),
      clusters: [],
      verdicts: [],
    };
  }
};

const defaultSpawnExecutor: SpawnExecutor = async ({
  file,
  args,
  cwd,
  env,
  abortSignal,
  onStdout,
  onStderr,
}) => {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(new Error('Test run was cancelled.'));
      return;
    }
    const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...(env ?? {}), FORCE_COLOR: '0' };
    for (const [key, value] of Object.entries(mergedEnv)) {
      if (value === undefined) {
        delete mergedEnv[key];
      }
    }
    const child = spawn(file, args, {
      cwd,
      shell: false,
      env: mergedEnv,
    });

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // already exited
      }
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    const cleanupAbort = () => {
      abortSignal?.removeEventListener('abort', onAbort);
    };

    child.stdout?.on('data', (buf: Buffer) => {
      onStdout(buf.toString('utf8'));
    });
    child.stderr?.on('data', (buf: Buffer) => {
      onStderr(buf.toString('utf8'));
    });
    child.on('error', (err) => {
      cleanupAbort();
      reject(err);
    });
    child.on('close', (code) => {
      cleanupAbort();
      if (abortSignal?.aborted) {
        reject(new Error('Test run was cancelled.'));
        return;
      }
      resolve({ exitCode: code ?? 1 });
    });
  });
};

function capTail(text: string): string {
  const clean = stripAnsi(text);
  if (clean.length <= MAX_OUTPUT_TAIL_BYTES) return clean;
  return clean.slice(clean.length - MAX_OUTPUT_TAIL_BYTES);
}

/**
 * Executes compiled Playwright tests at $0 token cost (zero LLM calls).
 * Automatically runs `healgate triage` on failure to attach Pre-Heal Gate verdicts.
 */
export async function runTests(options: RunTestsOptions): Promise<RunRecord> {
  const projectDir = path.resolve(options.projectDir);
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory does not exist: ${projectDir}`);
  }

  const config = loadConfig(projectDir);
  const detected = config ? null : detectProject(projectDir);
  const pm: PackageManager = config?.packageManager ?? detected?.packageManager ?? 'npm';
  const testDir = config?.testDir ?? detected?.testDir ?? 'tests';

  let flowSlug: string | null = null;
  let specFilter: string | null = null;
  let flowSlugs: string[] | undefined;
  let specFilters: string[] | undefined;

  const rawTargets =
    options.targets && options.targets.length > 0
      ? options.targets
      : options.target
        ? [options.target]
        : [];
  const uniqueTargets = Array.from(new Set(rawTargets.map((t) => t.trim()).filter(Boolean)));

  if (uniqueTargets.length === 1 && uniqueTargets[0]) {
    const resolved = resolveFlowOrSpec(projectDir, uniqueTargets[0], testDir);
    if (!resolved) {
      throw new Error(
        `Could not find flow or spec "${uniqueTargets[0]}" in ${projectDir} (testDir: ${testDir}).`,
      );
    }
    flowSlug = resolved.flowSlug;
    specFilter = resolved.specFile;
  } else if (uniqueTargets.length > 1) {
    const resolvedSpecs: string[] = [];
    const resolvedSlugs: string[] = [];
    const seenSpecs = new Set<string>();
    for (const item of uniqueTargets) {
      const resolved = resolveFlowOrSpec(projectDir, item, testDir);
      if (!resolved) {
        throw new Error(
          `Could not find flow or spec "${item}" in ${projectDir} (testDir: ${testDir}).`,
        );
      }
      if (!seenSpecs.has(resolved.specFile)) {
        seenSpecs.add(resolved.specFile);
        resolvedSpecs.push(resolved.specFile);
      }
      if (resolved.flowSlug && !resolvedSlugs.includes(resolved.flowSlug)) {
        resolvedSlugs.push(resolved.flowSlug);
      }
    }
    specFilters = resolvedSpecs;
    specFilter = resolvedSpecs.join(', ');
    if (resolvedSlugs.length > 0) {
      flowSlugs = resolvedSlugs;
    }
  }

  const cmd = buildPlaywrightRunCommand(projectDir, pm, {
    specFile: specFilters ? null : specFilter,
    specFiles: specFilters,
    headed: options.headed,
    grep: options.grep,
  });

  const emit = options.onEvent ?? (() => {});
  const runId = createRunId();
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();

  emit({ type: 'start', timestamp: startedAt });

  let combinedOutput = '';
  let exitCode = 1;
  let spawnError: string | null = null;

  const latestPointerPath = path.join(projectDir, '.gatekeeper', 'latest.json');
  const readPointerSnapshot = (): string | null => {
    try {
      return fs.readFileSync(latestPointerPath, 'utf8');
    } catch {
      return null;
    }
  };
  const latestPointerBefore = readPointerSnapshot();

  const execSpawn = options.spawnExecutor ?? defaultSpawnExecutor;
  // Forward the project's configured target URL so editing baseURL in Studio
  // Settings takes effect immediately without rewriting playwright.config files.
  const childEnv: NodeJS.ProcessEnv = config?.baseURL
    ? { PLAYWRIGHT_BASE_URL: config.baseURL }
    : {};
  if (options.useAuth === false) {
    childEnv.HEALGATE_STORAGE_STATE = undefined;
  } else {
    const authProfile = options.authProfile ?? DEFAULT_AUTH_PROFILE;
    const authStatePath = resolveActiveAuthStatePath(projectDir, authProfile);
    if (authStatePath) {
      ensureUrlWorkspaceStorageStateConfig(projectDir);
      childEnv.HEALGATE_STORAGE_STATE = authStatePath;
    }
  }
  try {
    const result = await execSpawn({
      file: cmd.file,
      args: cmd.args,
      cwd: projectDir,
      env: childEnv,
      abortSignal: options.abortSignal,
      onStdout: (chunk) => {
        combinedOutput += chunk;
        emit({ type: 'stdout', timestamp: new Date().toISOString(), chunk });
      },
      onStderr: (chunk) => {
        combinedOutput += chunk;
        emit({ type: 'stderr', timestamp: new Date().toISOString(), chunk });
      },
    });
    exitCode = result.exitCode;
  } catch (err: unknown) {
    spawnError = err instanceof Error ? err.message : String(err);
    combinedOutput += `\nFailed to spawn Playwright: ${spawnError}\n`;
    exitCode = 2;
  }

  let triage: HealgateTriageSummary | null = null;
  const latestPointerAfter = readPointerSnapshot();
  const pointerStale = latestPointerAfter !== null && latestPointerAfter === latestPointerBefore;
  const shouldTriage =
    options.triageOnFailure !== false &&
    exitCode !== 0 &&
    spawnError === null &&
    !options.abortSignal?.aborted &&
    !pointerStale;
  if (shouldTriage) {
    emit({ type: 'triage-start', timestamp: new Date().toISOString() });
    const execTriage = options.triageExecutor ?? defaultTriageExecutor;
    triage = await execTriage({ projectDir, baseRef: options.baseRef });
    emit({ type: 'triage-done', timestamp: new Date().toISOString() });
  }

  const finishedAt = new Date().toISOString();
  const durationMs = Math.max(0, Date.now() - startedMs);
  const testCounts = parsePlaywrightCounts(combinedOutput);

  const status: RunRecord['status'] =
    spawnError !== null ? 'error' : exitCode === 0 ? 'passed' : 'failed';

  const record: RunRecord = {
    schemaVersion: 1,
    runId,
    startedAt,
    finishedAt,
    durationMs,
    status,
    exitCode,
    tokensUsed: 0,
    flowSlug,
    ...(flowSlugs ? { flowSlugs } : {}),
    specFilter,
    ...(specFilters ? { specFilters } : {}),
    command: cmd.display,
    testCounts,
    outputTail: capTail(combinedOutput),
    triage,
  };

  saveRun(projectDir, record);
  emit({ type: 'done', timestamp: finishedAt, run: record });
  return record;
}
