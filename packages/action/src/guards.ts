import { execFile } from 'node:child_process';
import type { FailureBundle } from '@healgate/core';
import type { GitRunner } from '@healgate/gatekeeper';
import type { FetchLike } from './github.js';

export interface ShallowCloneCheckResult {
  isShallow: boolean;
  warning?: string;
}

export interface AppReachabilityResult {
  checked: boolean;
  reachable: boolean;
  url?: string;
  warning?: string;
}

const DEFAULT_PROBE_TIMEOUT_MS = 3_000;

const defaultGitRunner: GitRunner = (args, options) => {
  return new Promise((resolve) => {
    execFile(
      'git',
      [...args],
      { cwd: options.cwd, timeout: options.timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        const code =
          typeof (err as NodeJS.ErrnoException).code === 'number'
            ? Number((err as NodeJS.ErrnoException).code)
            : 1;
        resolve({ exitCode: code, stdout: stdout ?? '', stderr: stderr ?? err.message });
      },
    );
  });
};

/**
 * Checks whether the checked-out repository is a shallow clone (`fetch-depth: 1`),
 * emitting an actionable recommendation to set `fetch-depth: 0` on `actions/checkout`.
 */
export async function checkShallowClone(
  cwd: string,
  gitRunner?: GitRunner,
): Promise<ShallowCloneCheckResult> {
  const run = gitRunner ?? defaultGitRunner;
  try {
    const res = await run(['rev-parse', '--is-shallow-repository'], { cwd, timeoutMs: 10_000 });
    if (res.exitCode === 0 && res.stdout.trim() === 'true') {
      return {
        isShallow: true,
        warning:
          'Shallow git clone detected (fetch-depth < full history). Add `fetch-depth: 0` to `actions/checkout` so healgate can correlate PR diffs; clean locator timeouts will conservatively return UNKNOWN.',
      };
    }
    return { isShallow: false };
  } catch {
    return { isShallow: false };
  }
}

function normalizeHttpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * Resolves the best URL to probe for app reachability before Stage 1 isolated re-run.
 */
export function inferAppProbeUrl(
  bundles: readonly FailureBundle[],
  explicitAppUrl?: string,
): string | undefined {
  const explicit = normalizeHttpUrl(explicitAppUrl);
  if (explicit) return explicit;

  for (const bundle of bundles) {
    const domUrl = normalizeHttpUrl(bundle.signals.domContext?.url);
    if (domUrl) return domUrl;

    const docNet = bundle.signals.networkEvents.find((e) => e.resourceType === 'document');
    const docUrl = normalizeHttpUrl(docNet?.url);
    if (docUrl) return docUrl;
  }
  return undefined;
}

/**
 * Probes whether the app server is still reachable before Stage 1 spawns an
 * isolated Playwright re-run (`retriesConfigured === 0`). Any HTTP response
 * (even 4xx/5xx) proves the server is alive; only connection/timeout errors
 * indicate the server already stopped.
 */
export async function probeAppReachability(options: {
  bundles: readonly FailureBundle[];
  noRepro: boolean;
  explicitAppUrl?: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}): Promise<AppReachabilityResult> {
  const needsRepro =
    !options.noRepro &&
    options.bundles.some(
      (b) => b.retriesConfigured === 0 && b.attempts.length <= 1 && b.status !== 'flaky',
    );

  if (!needsRepro) {
    return { checked: false, reachable: true };
  }

  const probeUrl = inferAppProbeUrl(options.bundles, options.explicitAppUrl);
  if (!probeUrl) {
    return { checked: false, reachable: true };
  }

  const fetchFn: FetchLike = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(probeUrl, {
      method: 'HEAD',
      signal: controller.signal,
    });
    clearTimeout(timer);
    // Any HTTP status (including 404/405/500) confirms the server socket is still listening.
    if (typeof res.status === 'number' && res.status > 0) {
      return { checked: true, reachable: true, url: probeUrl };
    }
    return {
      checked: true,
      reachable: false,
      url: probeUrl,
      warning: `App server at ${probeUrl} did not return a valid HTTP response; skipping Stage 1 isolated re-run (--no-repro).`,
    };
  } catch (err) {
    clearTimeout(timer);
    const detail = err instanceof Error ? err.message : String(err);
    return {
      checked: true,
      reachable: false,
      url: probeUrl,
      warning: `App server at ${probeUrl} is unreachable (${detail}); skipping Stage 1 isolated re-run (--no-repro).`,
    };
  }
}
