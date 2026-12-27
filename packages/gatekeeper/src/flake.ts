import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FailureBundle } from '@healgate/core';

export const MAX_REPRO_TIMEOUT_MS = 120_000;

export type FlakeOutcome =
  'FLAKE' | 'DETERMINISTIC' | 'INFRA_ERROR' | 'SKIPPED_REPRO' | 'REPRO_UNAVAILABLE';

export interface ReproInvocation {
  nodePath: string;
  playwrightCliPath: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  env: Record<string, string | undefined>;
}

export interface ReproRunResult {
  exitCode: number | null;
  timedOut: boolean;
  errorMessage?: string;
}

export type ReproRunner = (invocation: ReproInvocation) => Promise<ReproRunResult>;

export interface FlakeCheckOptions {
  /** Skip isolated re-run when retriesConfigured === 0 (`--no-repro`). */
  noRepro?: boolean;
  /** Working directory for Playwright CLI invocation (defaults to `bundle.rootDir`). */
  cwd?: string;
  /** Re-run timeout in ms (clamped to <= 120,000 ms). */
  timeoutMs?: number;
  /** Injectable runner for testing; defaults to Node `execFile` (never a shell, never Bun). */
  runner?: ReproRunner;
}

export interface FlakeCheckResult {
  outcome: FlakeOutcome;
  reason: string;
  evidenceIds: string[];
  reproRan: boolean;
}

const INFRA_ERROR_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(?:Target crashed|Renderer process crashed|Browser crashed)\b/i,
    label: 'Browser/renderer process crashed',
  },
  {
    pattern: /\b(?:ECONNREFUSED|net::ERR_CONNECTION_REFUSED)\b/i,
    label: 'Connection refused to application server',
  },
  {
    pattern: /\b(?:net::ERR_NAME_NOT_RESOLVED|ENOTFOUND)\b/i,
    label: 'Application hostname could not be resolved',
  },
  {
    pattern: /\b(?:Executable doesn't exist|browserType\.launch)\b/i,
    label: 'Playwright browser executable failed to launch',
  },
];

function detectInfraCrash(bundle: FailureBundle): { label: string; evidenceId: string } | null {
  for (let i = 0; i < bundle.attempts.length; i += 1) {
    const attempt = bundle.attempts[i];
    if (!attempt) continue;
    for (let j = 0; j < attempt.errors.length; j += 1) {
      const msg = attempt.errors[j]?.message ?? '';
      for (const { pattern, label } of INFRA_ERROR_PATTERNS) {
        if (pattern.test(msg)) {
          return { label, evidenceId: `attempts[${i}].errors[${j}]` };
        }
      }
    }
  }

  if (bundle.failingStep?.errorMessage) {
    for (const { pattern, label } of INFRA_ERROR_PATTERNS) {
      if (pattern.test(bundle.failingStep.errorMessage)) {
        return { label, evidenceId: 'failingStep' };
      }
    }
  }

  for (let i = 0; i < bundle.signals.networkEvents.length; i += 1) {
    const net = bundle.signals.networkEvents[i];
    if (!net?.failureText || net.resourceType !== 'document') continue;
    if (/ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED/i.test(net.failureText)) {
      return {
        label: `Document navigation failed (${net.failureText})`,
        evidenceId: `network[${i}]`,
      };
    }
  }

  return null;
}

function resolvePlaywrightCli(cwd: string): string | null {
  const candidates = [
    path.join(cwd, 'node_modules', '@playwright', 'test', 'cli.js'),
    path.join(cwd, 'node_modules', 'playwright', 'cli.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function defaultExecFileRunner(invocation: ReproInvocation): Promise<ReproRunResult> {
  return new Promise((resolve) => {
    execFile(
      invocation.nodePath,
      [invocation.playwrightCliPath, ...invocation.args],
      {
        cwd: invocation.cwd,
        timeout: invocation.timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: invocation.env,
      },
      (err) => {
        if (!err) {
          resolve({ exitCode: 0, timedOut: false });
          return;
        }
        const execErr = err as NodeJS.ErrnoException & {
          killed?: boolean;
          signal?: string | null;
          code?: number | string;
        };
        const timedOut = Boolean(execErr.killed && execErr.signal === 'SIGTERM');
        const exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
        resolve({
          exitCode,
          timedOut,
          errorMessage: err.message,
        });
      },
    );
  });
}

/**
 * Stage 1 — Deterministic flake & environment crash check (zero AI).
 *
 * 1. Environment/infra crash (`Target crashed`, `ECONNREFUSED`) → `INFRA_ERROR` (never healed).
 * 2. Retry recovered during original Playwright run → `FLAKE` (zero extra runs).
 * 3. `retriesConfigured > 0` and all attempts failed → `DETERMINISTIC`.
 * 4. `retriesConfigured === 0` → optional single isolated Node `execFile` re-run with `--retries=0`.
 */
export async function checkFlakeStage(
  bundle: FailureBundle,
  options: FlakeCheckOptions = {},
): Promise<FlakeCheckResult> {
  const infra = detectInfraCrash(bundle);
  if (infra) {
    return {
      outcome: 'INFRA_ERROR',
      reason: infra.label,
      evidenceIds: [infra.evidenceId],
      reproRan: false,
    };
  }

  const failedIndices: number[] = [];
  const passedIndices: number[] = [];
  for (let i = 0; i < bundle.attempts.length; i += 1) {
    const attempt = bundle.attempts[i];
    if (!attempt) continue;
    if (attempt.status === 'passed') {
      passedIndices.push(i);
    } else if (
      attempt.status === 'failed' ||
      attempt.status === 'timedOut' ||
      attempt.status === 'interrupted'
    ) {
      failedIndices.push(i);
    }
  }

  if (bundle.status === 'flaky' || (failedIndices.length > 0 && passedIndices.length > 0)) {
    const ids = [
      ...(failedIndices[0] !== undefined ? [`attempts[${failedIndices[0]}]`] : []),
      ...(passedIndices[0] !== undefined ? [`attempts[${passedIndices[0]}]`] : []),
    ];
    return {
      outcome: 'FLAKE',
      reason: 'Passed on retry during the original Playwright run.',
      evidenceIds: ids.length > 0 ? ids : ['status:flaky'],
      reproRan: false,
    };
  }

  if (bundle.retriesConfigured > 0 || bundle.attempts.length > 1) {
    return {
      outcome: 'DETERMINISTIC',
      reason: `All ${bundle.attempts.length} attempt(s) failed with retriesConfigured=${bundle.retriesConfigured}.`,
      evidenceIds: failedIndices.map((i) => `attempts[${i}]`),
      reproRan: false,
    };
  }

  if (options.noRepro) {
    return {
      outcome: 'SKIPPED_REPRO',
      reason: 'Isolated re-run skipped (--no-repro).',
      evidenceIds: [],
      reproRan: false,
    };
  }

  const cwd = options.cwd ?? bundle.rootDir;
  const playwrightCliPath = options.runner ? 'playwright/cli.js' : resolvePlaywrightCli(cwd);
  if (!playwrightCliPath) {
    return {
      outcome: 'REPRO_UNAVAILABLE',
      reason: 'Local Playwright CLI not found in node_modules; skipped isolated re-run.',
      evidenceIds: [],
      reproRan: false,
    };
  }

  const timeoutMs = Math.min(
    Math.max(1_000, options.timeoutMs ?? MAX_REPRO_TIMEOUT_MS),
    MAX_REPRO_TIMEOUT_MS,
  );
  const target = `${bundle.test.file}:${bundle.test.line}`;
  const args = [
    'test',
    target,
    ...(bundle.test.projectName ? ['--project', bundle.test.projectName] : []),
    '--retries=0',
    '--reporter=line',
  ];

  const runner = options.runner ?? defaultExecFileRunner;
  try {
    const res = await runner({
      nodePath: process.execPath,
      playwrightCliPath,
      args,
      cwd,
      timeoutMs,
      env: {
        ...process.env,
        HEALGATE_REPRO: '1',
      },
    });

    if (res.timedOut) {
      return {
        outcome: 'REPRO_UNAVAILABLE',
        reason: `Isolated re-run exceeded ${timeoutMs}ms timeout cap.`,
        evidenceIds: ['repro:timeout'],
        reproRan: true,
      };
    }
    if (res.exitCode === 0) {
      return {
        outcome: 'FLAKE',
        reason: `Passed on isolated re-run (${target}, --retries=0).`,
        evidenceIds: ['repro:passed'],
        reproRan: true,
      };
    }
    return {
      outcome: 'DETERMINISTIC',
      reason: `Reproduced failure on isolated re-run (${target}, exitCode=${res.exitCode ?? 1}).`,
      evidenceIds: ['repro:failed'],
      reproRan: true,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      outcome: 'REPRO_UNAVAILABLE',
      reason: `Isolated re-run could not execute (${detail}).`,
      evidenceIds: [],
      reproRan: false,
    };
  }
}
