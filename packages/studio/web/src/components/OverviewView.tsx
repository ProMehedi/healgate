import {
  CheckCircle2,
  Coins,
  FileCode2,
  Play,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wand2,
  XCircle,
} from 'lucide-react';
import type { ProjectOverview, RunRecord } from '../types';

interface OverviewViewProps {
  project: ProjectOverview;
  runs: RunRecord[];
  isRunning: boolean;
  isInitializing: boolean;
  liveStatus: string;
  liveLogs: string;
  onRunAll: () => void;
  onAutoSetup: () => void;
  onSelectRun: (runId: string) => void;
  onOpenNewFlow: () => void;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function OverviewView({
  project,
  runs,
  isRunning,
  isInitializing,
  liveStatus,
  liveLogs,
  onRunAll,
  onAutoSetup,
  onSelectRun,
  onOpenNewFlow,
}: OverviewViewProps) {
  const { stats, detected, initialized } = project;
  const passRate =
    stats.totalRuns > 0 ? Math.round((stats.passedRuns / stats.totalRuns) * 100) : null;

  return (
    <div className="space-y-6">
      {!initialized ? (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                <Wand2 className="h-4 w-4" />
                Project detected: {detected.frameworkLabel} ({detected.packageManager})
              </div>
              <p className="text-xs text-amber-100/80">
                Run auto-setup once to configure Playwright, <code>@healgate/reporter</code>, and{' '}
                <code>.healgate/config.json</code> for <code>{detected.baseURL}</code>.
              </p>
            </div>
            <button
              type="button"
              disabled={isInitializing}
              onClick={onAutoSetup}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
            >
              <Wand2 className="h-4 w-4" />
              {isInitializing ? 'Setting up...' : 'Auto-Setup Project'}
            </button>
          </div>
        </section>
      ) : null}

      {/* Top KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-300">
            <span>Tokens Used on Runs</span>
            <Coins className="h-4 w-4" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-emerald-200">$0</span>
            <span className="text-xs text-emerald-300/80">0 LLM tokens forever</span>
          </div>
          <p className="mt-1 text-[11px] text-emerald-200/70">
            AI creation tokens (one-time): {stats.totalAiCreationTokens.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
            <span>Pass Rate</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-zinc-100">
            {passRate === null ? '—' : `${passRate}%`}
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            {stats.passedRuns} passed · {stats.failedRuns} failed
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
            <span>Compiled Flows</span>
            <FileCode2 className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-zinc-100">
            {stats.flowCount}
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            Standard Playwright specs in <code>{project.config?.testDir ?? detected.testDir}/</code>
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
            <span>Target Stack</span>
            <Sparkles className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 truncate text-lg font-semibold text-zinc-100">
            {detected.frameworkLabel}
          </div>
          <p className="mt-1 truncate text-[11px] text-zinc-400">
            {project.config?.baseURL ?? detected.baseURL}
          </p>
        </div>
      </section>

      {/* Quick Action Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Zero-Token Execution</h2>
          <p className="text-xs text-zinc-400">
            Run compiled Playwright tests directly with automatic <code>healgate</code> Pre-Heal
            Gate triage on failures.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenNewFlow}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700"
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-400" />
            New Flow (AI)
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={onRunAll}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {isRunning ? 'Running...' : 'Run All Tests ($0)'}
          </button>
        </div>
      </section>

      {/* Live SSE Runner Terminal */}
      {isRunning || liveLogs ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              <span>Live Playwright Output</span>
              {isRunning ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  {liveStatus || 'Running...'}
                </span>
              ) : (
                <span className="text-[11px] text-zinc-400">{liveStatus}</span>
              )}
            </div>
            <span className="text-[11px] font-mono text-emerald-400">0 tokens</span>
          </div>
          <pre className="max-h-72 overflow-auto p-4 font-mono text-xs leading-relaxed text-zinc-300">
            {liveLogs || 'Waiting for Playwright output...'}
          </pre>
        </section>
      ) : null}

      {/* Recent Runs */}
      <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-zinc-100">Recent Runs</h2>
          <span className="text-xs text-zinc-400">Last {runs.length} runs</span>
        </div>

        {runs.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-zinc-400">
            No runs recorded yet. Click{' '}
            <strong className="text-zinc-200">Run All Tests ($0)</strong> to execute your Playwright
            suite.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {runs.slice(0, 8).map((run) => {
              const appErrors = run.triage?.available ? run.triage.counts.APP_ERROR : 0;
              const uiDrifts = run.triage?.available ? run.triage.counts.UI_DRIFT : 0;
              return (
                <button
                  key={run.runId}
                  type="button"
                  onClick={() => onSelectRun(run.runId)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-zinc-800/50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {run.status === 'passed' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-zinc-100">
                          {run.flowSlug ?? run.specFilter ?? 'Full Test Suite'}
                        </span>
                        {appErrors > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-rose-300">
                            <ShieldAlert className="h-3 w-3" />
                            APP_ERROR · BLOCKED
                          </span>
                        ) : null}
                        {uiDrifts > 0 ? (
                          <span className="inline-flex items-center rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-cyan-300">
                            UI_DRIFT · SAFE TO HEAL
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {run.testCounts.passed} passed · {run.testCounts.failed} failed ·{' '}
                        {formatDuration(run.durationMs)} · 0 tokens
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs text-zinc-500">
                    {formatTime(run.finishedAt)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
