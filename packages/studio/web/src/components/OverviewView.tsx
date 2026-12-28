import { ArrowUpRight, Play, Plus, RefreshCw, Terminal, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { FlowItem, ProjectOverview, RunRecord, TriageVerdict } from '../types';

interface OverviewViewProps {
  project: ProjectOverview;
  flows: FlowItem[];
  runs: RunRecord[];
  isRunning: boolean;
  isInitializing: boolean;
  liveStatus: string;
  liveLogs: string;
  onClearLogs: () => void;
  onRefresh: () => void;
  onRunAll: () => void;
  onRunFlow: (slug: string) => void;
  onAutoSetup: () => void;
  onSelectRun: (runId: string) => void;
  onSelectFlow: (slug: string) => void;
  onOpenNewFlow: () => void;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString();
}

function getPrimaryVerdict(run: RunRecord | null): TriageVerdict | null {
  if (!run || run.status === 'passed' || !run.triage?.available) return null;
  if (run.triage.counts.APP_ERROR > 0) return 'APP_ERROR';
  if (run.triage.counts.UI_DRIFT > 0) return 'UI_DRIFT';
  if (run.triage.counts.VALUE_MISMATCH > 0) return 'VALUE_MISMATCH';
  if (run.triage.counts.UNKNOWN > 0) return 'UNKNOWN';
  if (run.triage.counts.FLAKE > 0) return 'FLAKE';
  return null;
}

function verdictPillMeta(verdict: TriageVerdict): { label: string; className: string } {
  if (verdict === 'UI_DRIFT') {
    return {
      label: 'UI_DRIFT',
      className: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
    };
  }
  if (verdict === 'APP_ERROR') {
    return {
      label: 'APP_ERROR',
      className: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    };
  }
  if (verdict === 'FLAKE') {
    return {
      label: 'FLAKE',
      className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    };
  }
  return {
    label: verdict,
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  };
}

export function OverviewView({
  project,
  flows,
  runs,
  isRunning,
  isInitializing,
  liveStatus,
  liveLogs,
  onClearLogs,
  onRefresh,
  onRunAll,
  onRunFlow,
  onAutoSetup,
  onSelectRun,
  onSelectFlow,
  onOpenNewFlow,
}: OverviewViewProps) {
  const logRef = useRef<HTMLPreElement>(null);
  const { stats, detected, config, initialized } = project;
  const passRate =
    stats.totalRuns > 0 ? Math.round((stats.passedRuns / stats.totalRuns) * 100) : null;

  const aiFlowCount = flows.filter((f) => f.createdBy === 'ai').length;
  const manualFlowCount = flows.length - aiFlowCount;

  const latestRun = runs[0] ?? null;
  const latestVerdict = getPrimaryVerdict(latestRun);
  const primaryCluster = latestRun?.triage?.available
    ? (latestRun.triage.clusters[0] ?? null)
    : null;
  const sparkRuns = [...runs].slice(0, 14).reverse();

  useEffect(() => {
    if (logRef.current && isRunning && liveLogs.length > 0) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [liveLogs, isRunning]);

  return (
    <div className="space-y-6">
      {/* Page Header — Single Focused Action Hierarchy */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-[1.375rem] font-semibold tracking-tight text-zinc-100 [text-wrap:balance]"
            >
              {detected.name}
            </h1>
            <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[0.6875rem] text-zinc-400">
              {detected.frameworkLabel}
            </span>
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[0.75rem] text-zinc-500">
            <span>{config?.baseURL ?? detected.baseURL}</span>
            <span aria-hidden="true">·</span>
            <span>{config?.testDir ?? detected.testDir}/</span>
            <span aria-hidden="true">·</span>
            <span className="text-zinc-400">Playwright executes at $0 tokens</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh workspace status"
            className="inline-flex min-h-[2.125rem] min-w-[2.125rem] items-center justify-center rounded-md border border-white/10 bg-transparent text-zinc-400 transition hover:border-white/20 hover:bg-white/[0.04] hover:text-zinc-100"
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenNewFlow}
            className="inline-flex min-h-[2.125rem] items-center gap-1.5 rounded-md border border-white/12 bg-white/[0.03] px-3 py-1.5 text-[0.8125rem] font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/[0.07]"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5 text-zinc-400" />
            New flow
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={onRunAll}
            className="inline-flex min-h-[2.125rem] items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 py-1.5 text-[0.8125rem] font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
            {isRunning ? 'Running...' : 'Run suite'}
          </button>
        </div>
      </header>

      {/* Uninitialized Project Setup Notice */}
      {!initialized ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3">
          <div className="min-w-0 text-[0.8125rem]">
            <p className="font-medium text-amber-200">
              Workspace not initialized ({detected.frameworkLabel} · {detected.packageManager})
            </p>
            <p className="mt-0.5 text-[0.75rem] text-amber-200/70">
              Configure <code>playwright.config</code>, <code>@healgate/reporter</code>, and{' '}
              <code>.healgate/config.json</code> once.
            </p>
          </div>
          <button
            type="button"
            disabled={isInitializing}
            onClick={onAutoSetup}
            className="inline-flex min-h-[2rem] shrink-0 items-center rounded-md bg-amber-300 px-3 py-1.5 text-[0.75rem] font-semibold text-zinc-950 transition hover:bg-amber-200 disabled:opacity-50"
          >
            {isInitializing ? 'Configuring...' : 'Auto-setup'}
          </button>
        </div>
      ) : null}

      {/* Unified Hairline Telemetry Strip */}
      <section aria-label="Suite summary" className="telemetry-strip">
        <div className="telemetry-cell">
          <div className="text-[0.75rem] text-zinc-500">Pass rate</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-3">
            <span className="font-mono text-[1.375rem] font-semibold leading-none tabular-nums text-zinc-100">
              {passRate === null ? '—' : `${passRate}%`}
            </span>
            {sparkRuns.length > 0 ? (
              <div
                role="img"
                aria-label={`Recent ${sparkRuns.length} runs: ${stats.passedRuns} passed, ${stats.failedRuns} failed`}
                className="flex items-end gap-[3px]"
              >
                {sparkRuns.map((run) => (
                  <span
                    key={run.runId}
                    title={`${run.status} · ${formatDuration(run.durationMs)}`}
                    className={`inline-block w-[4px] rounded-[1px] ${
                      run.status === 'passed' ? 'h-4 bg-emerald-400/80' : 'h-4 bg-rose-400/85'
                    }`}
                  />
                ))}
              </div>
            ) : null}
          </div>
          <div className="mt-1.5 font-mono text-[0.6875rem] tabular-nums text-zinc-500">
            {stats.passedRuns} passed · {stats.failedRuns} failed
          </div>
        </div>

        <div className="telemetry-cell">
          <div className="text-[0.75rem] text-zinc-500">Test flows</div>
          <div className="mt-1.5 font-mono text-[1.375rem] font-semibold leading-none tabular-nums text-zinc-100">
            {flows.length}
          </div>
          <div className="mt-1.5 font-mono text-[0.6875rem] tabular-nums text-zinc-500">
            {aiFlowCount} AI-compiled · {manualFlowCount} manual
          </div>
        </div>

        <div className="telemetry-cell">
          <div className="text-[0.75rem] text-zinc-500">Pre-Heal Gate</div>
          <div className="mt-1.5 flex items-center gap-2">
            {latestRun === null ? (
              <span className="text-[0.9375rem] font-medium text-zinc-400">No runs yet</span>
            ) : latestRun.status === 'passed' ? (
              <span className="inline-flex items-center gap-1.5 text-[0.9375rem] font-medium text-emerald-300">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />
                Clean
              </span>
            ) : latestVerdict === 'UI_DRIFT' ? (
              <button
                type="button"
                onClick={() => onSelectRun(latestRun.runId)}
                className="inline-flex items-center gap-1.5 text-[0.9375rem] font-medium text-cyan-300 hover:underline"
              >
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-cyan-400" />
                Safe to heal
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectRun(latestRun.runId)}
                className="inline-flex items-center gap-1.5 text-[0.9375rem] font-medium text-rose-300 hover:underline"
              >
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-rose-400" />
                Blocked ({latestVerdict ?? 'FAILED'})
              </button>
            )}
          </div>
          <div className="mt-1.5 truncate font-mono text-[0.6875rem] text-zinc-500">
            {latestRun
              ? `Last run ${formatRelativeTime(latestRun.finishedAt)}`
              : 'Awaiting first run'}
          </div>
        </div>

        <div className="telemetry-cell">
          <div className="text-[0.75rem] text-zinc-500">Run token cost</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-[1.375rem] font-semibold leading-none tabular-nums text-emerald-300">
              $0.00
            </span>
            <span className="font-mono text-[0.6875rem] text-zinc-500">
              / {stats.totalRuns} {stats.totalRuns === 1 ? 'run' : 'runs'}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[0.6875rem] tabular-nums text-zinc-500">
            {stats.totalAiCreationTokens.toLocaleString()} one-time AI tokens
          </div>
        </div>
      </section>

      {/* Live Execution Console (shown while running or until cleared) */}
      {isRunning || liveLogs ? (
        <section
          aria-label="Live execution output"
          className="overflow-hidden rounded-lg border border-white/10 bg-[#0b0b0e]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#111115] px-4 py-2">
            <div className="flex min-w-0 items-center gap-2 font-mono text-[0.75rem]">
              <Terminal aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <span className="truncate text-zinc-200">{liveStatus || 'Playwright output'}</span>
              {isRunning ? (
                <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono text-[0.6875rem] text-emerald-400/90">0 tokens</span>
              {!isRunning ? (
                <button
                  type="button"
                  onClick={onClearLogs}
                  aria-label="Clear console output"
                  className="rounded p-1 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>
          <pre
            ref={logRef}
            className="max-h-64 overflow-auto p-4 font-mono text-[0.75rem] leading-relaxed text-zinc-300 [overscroll-behavior:contain]"
          >
            {liveLogs || 'Starting Playwright...'}
          </pre>
        </section>
      ) : null}

      {/* Contextual Pre-Heal Gate Spotlight — Only shown when latest run has an actionable failure */}
      {latestRun && latestRun.status !== 'passed' && primaryCluster ? (
        <section
          aria-labelledby="spotlight-heading"
          className={`rounded-lg border p-4 ${
            primaryCluster.verdict === 'UI_DRIFT'
              ? 'border-cyan-500/25 bg-cyan-500/[0.04]'
              : 'border-rose-500/25 bg-rose-500/[0.04]'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 max-w-[68ch] space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold ${
                    verdictPillMeta(primaryCluster.verdict).className
                  }`}
                >
                  {primaryCluster.verdict}
                </span>
                <h2 id="spotlight-heading" className="text-[0.875rem] font-semibold text-zinc-100">
                  {primaryCluster.verdict === 'UI_DRIFT'
                    ? 'Pre-Heal Gate: Safe to heal — diff & DOM confirmed'
                    : 'Pre-Heal Gate: Blocked — real application error detected'}
                </h2>
              </div>
              <p className="text-[0.8125rem] leading-relaxed text-zinc-300 [text-wrap:pretty]">
                {primaryCluster.summary}
              </p>
              {primaryCluster.evidenceDetails[0] ? (
                <p className="font-mono text-[0.75rem] text-zinc-400">
                  {primaryCluster.evidenceDetails[0].id}:{' '}
                  {primaryCluster.evidenceDetails[0].summary}
                </p>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => onSelectRun(latestRun.runId)}
              className={`inline-flex min-h-[2.125rem] shrink-0 items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[0.8125rem] font-semibold transition ${
                primaryCluster.verdict === 'UI_DRIFT'
                  ? 'bg-cyan-300 text-zinc-950 hover:bg-cyan-200'
                  : 'border border-rose-400/30 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
              }`}
            >
              {primaryCluster.verdict === 'UI_DRIFT' ? 'Review & apply $0 fix' : 'Inspect evidence'}
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      ) : null}

      {/* Main Two-Column Operational Split */}
      <div className="workbench-split">
        {/* Left: Test Flows Semantic Table */}
        <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#111115]">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
            <h2 className="text-[0.8125rem] font-semibold text-zinc-200">Test flows</h2>
            <span className="font-mono text-[0.6875rem] text-zinc-500">
              {config?.testDir ?? detected.testDir}/
            </span>
          </div>

          {flows.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-[0.8125rem] text-zinc-400">No Playwright specs found yet.</p>
              <button
                type="button"
                onClick={onOpenNewFlow}
                className="mt-3 inline-flex min-h-[2rem] items-center gap-1.5 rounded-md border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[0.75rem] font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                Describe your first test in plain English
              </button>
            </div>
          ) : (
            <div className="data-table-region">
              <table className="data-table">
                <caption id="flows-table-caption" className="visually-hidden">
                  Compiled Playwright test flows
                </caption>
                <thead>
                  <tr className="text-[0.6875rem] font-medium uppercase tracking-wider text-zinc-500">
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Flow
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Source
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {flows.map((flow) => (
                    <tr key={flow.slug} className="group transition hover:bg-white/[0.025]">
                      <th scope="row" className="px-4 py-2.5 font-normal">
                        <button
                          type="button"
                          onClick={() => onSelectFlow(flow.slug)}
                          className="block max-w-full text-left"
                        >
                          <div className="truncate text-[0.8125rem] font-medium text-zinc-100 group-hover:underline">
                            {flow.name}
                          </div>
                          <div className="truncate font-mono text-[0.6875rem] text-zinc-500">
                            {flow.specFile}
                          </div>
                        </button>
                      </th>
                      <td className="px-3 py-2.5 font-mono text-[0.6875rem] text-zinc-400">
                        {flow.createdBy === 'ai' ? 'AI' : 'Manual'}
                      </td>
                      <td className="px-3 py-2.5 text-[0.75rem]">
                        {flow.lastRunStatus === 'passed' ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-300">
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                            />
                            Pass
                          </span>
                        ) : flow.lastRunStatus ? (
                          <span className="inline-flex items-center gap-1.5 text-rose-300">
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full bg-rose-400"
                            />
                            Fail
                          </span>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={isRunning}
                          aria-label={`Run ${flow.name}`}
                          onClick={() => onRunFlow(flow.slug)}
                          className="inline-flex min-h-[1.75rem] items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-[0.75rem] font-medium text-zinc-300 transition hover:border-white/25 hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-40"
                        >
                          <Play aria-hidden="true" className="h-3 w-3 fill-current" />
                          Run
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right: Recent Runs Feed */}
        <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#111115]">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
            <h2 className="text-[0.8125rem] font-semibold text-zinc-200">Recent runs</h2>
            <span className="font-mono text-[0.6875rem] tabular-nums text-zinc-500">
              {runs.length} recorded
            </span>
          </div>

          {runs.length === 0 ? (
            <div className="px-4 py-10 text-center text-[0.8125rem] text-zinc-500">
              Run your suite to capture Playwright results and triage evidence.
            </div>
          ) : (
            <ol className="divide-y divide-white/[0.05]">
              {runs.slice(0, 8).map((run) => {
                const verdict = getPrimaryVerdict(run);
                const pill = verdict ? verdictPillMeta(verdict) : null;
                return (
                  <li key={run.runId}>
                    <button
                      type="button"
                      onClick={() => onSelectRun(run.runId)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            run.status === 'passed' ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[0.8125rem] font-medium text-zinc-100">
                              {run.flowSlug ?? run.specFilter ?? 'Full suite'}
                            </span>
                            {pill ? (
                              <span
                                className={`rounded border px-1.5 py-0.25 font-mono text-[0.625rem] font-semibold ${pill.className}`}
                              >
                                {pill.label}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 font-mono text-[0.6875rem] tabular-nums text-zinc-500">
                            {run.testCounts.passed} pass · {run.testCounts.failed} fail ·{' '}
                            {formatDuration(run.durationMs)}
                          </div>
                        </div>
                      </div>

                      <span className="shrink-0 font-mono text-[0.6875rem] tabular-nums text-zinc-500">
                        {formatRelativeTime(run.finishedAt)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
