import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { FlowItem, ProjectOverview, RunRecord, TriageVerdict } from '../types';
import { TestActivityChart, VerdictBreakdownCard } from './ActivityCharts';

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
  onAutoSetup: () => void;
  onSelectRun: (runId: string) => void;
  onViewAllRuns: () => void;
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

function verdictPillStyle(verdict: TriageVerdict): {
  bg: string;
  color: string;
  border: string;
  label: string;
} {
  if (verdict === 'UI_DRIFT') {
    return {
      bg: 'var(--hg-drift-soft)',
      color: 'var(--hg-drift)',
      border: 'var(--hg-drift-border)',
      label: 'UI_DRIFT',
    };
  }
  if (verdict === 'APP_ERROR') {
    return {
      bg: 'var(--hg-fail-soft)',
      color: 'var(--hg-fail)',
      border: 'var(--hg-fail-border)',
      label: 'APP_ERROR',
    };
  }
  if (verdict === 'FLAKE') {
    return {
      bg: 'var(--hg-pass-soft)',
      color: 'var(--hg-pass)',
      border: 'var(--hg-pass-border)',
      label: 'FLAKE',
    };
  }
  return {
    bg: 'var(--hg-warn-soft)',
    color: 'var(--hg-warn)',
    border: 'var(--hg-warn-border)',
    label: verdict,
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
  onAutoSetup,
  onSelectRun,
  onViewAllRuns,
  onOpenNewFlow,
}: OverviewViewProps) {
  const logRef = useRef<HTMLPreElement>(null);
  const { stats, detected, config, initialized, activeProject } = project;
  const isUrlWorkspace = activeProject?.kind === 'url';
  const passRate =
    stats.totalRuns > 0 ? Math.round((stats.passedRuns / stats.totalRuns) * 100) : null;

  const avgDurationMs =
    runs.length > 0
      ? Math.round(runs.reduce((sum, r) => sum + r.durationMs, 0) / runs.length)
      : null;

  const aiFlows = flows.filter((f) => f.createdBy === 'ai').length;
  const manualFlows = flows.length - aiFlows;
  const aiShare = flows.length > 0 ? Math.round((aiFlows / flows.length) * 100) : 0;
  const manualShare = flows.length > 0 ? 100 - aiShare : 0;

  const latestRun = runs[0] ?? null;
  const latestVerdict = getPrimaryVerdict(latestRun);
  const primaryCluster = latestRun?.triage?.available
    ? (latestRun.triage.clusters[0] ?? null)
    : null;

  useEffect(() => {
    if (logRef.current && isRunning && liveLogs.length > 0) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [liveLogs, isRunning]);

  if (!detected) {
    return (
      <div className="space-y-5">
        <h1
          id="main-heading"
          className="text-[1.5rem] font-bold tracking-tight"
          style={{ color: 'var(--hg-text)' }}
        >
          Dashboard
        </h1>
        <p className="text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
          Add a website or repository to get started.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1
            id="main-heading"
            tabIndex={-1}
            className="text-[1.5rem] font-bold tracking-tight [text-wrap:balance]"
            style={{ color: 'var(--hg-text)' }}
          >
            Dashboard
          </h1>
          <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
            {project.activeProject?.name ?? detected.name} ·{' '}
            {isUrlWorkspace ? 'Website' : detected.frameworkLabel} ·{' '}
            <span className="font-mono text-[0.75rem]">
              {config?.baseURL ?? project.activeProject?.baseURL ?? detected.baseURL}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh workspace status"
            className="hg-btn-secondary !px-2.5"
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onOpenNewFlow} className="hg-btn-secondary">
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            New flow (AI)
          </button>
          <button type="button" disabled={isRunning} onClick={onRunAll} className="hg-btn-primary">
            <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
            {isRunning ? 'Running...' : 'Run suite ($0)'}
          </button>
        </div>
      </header>

      {/* Uninitialized Project Banner (URL workspaces are auto-initialized) */}
      {!initialized && !isUrlWorkspace ? (
        <div
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border px-4 py-3.5"
          style={{
            background: 'var(--hg-warn-soft)',
            borderColor: 'var(--hg-warn-border)',
          }}
        >
          <div className="text-[0.8125rem]">
            <p className="font-semibold" style={{ color: 'var(--hg-warn)' }}>
              Workspace not initialized ({detected.frameworkLabel} · {detected.packageManager})
            </p>
            <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
              Configure <code>playwright.config</code>, <code>@healgate/reporter</code>, and{' '}
              <code>.healgate/config.json</code> once.
            </p>
          </div>
          <button
            type="button"
            disabled={isInitializing}
            onClick={onAutoSetup}
            className="hg-btn-primary"
          >
            {isInitializing ? 'Configuring...' : 'Auto-setup project'}
          </button>
        </div>
      ) : null}

      {/* 4 KPI Cards Row */}
      <section aria-label="Key metrics" className="hg-kpi-grid">
        {/* Card 1: Pass Rate */}
        <div className="hg-card hg-card-interactive flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] font-medium" style={{ color: 'var(--hg-text-2)' }}>
              Pass rate
            </span>
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }}
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <div
              className="font-mono text-[1.75rem] font-bold leading-none tabular-nums"
              style={{ color: 'var(--hg-text)' }}
            >
              {passRate === null ? '—' : `${passRate}%`}
            </div>
            <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
              {stats.passedRuns} passed · {stats.failedRuns} failed
            </p>
          </div>
        </div>

        {/* Card 2: Total Runs */}
        <div className="hg-card hg-card-interactive flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] font-medium" style={{ color: 'var(--hg-text-2)' }}>
              Test runs
            </span>
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' }}
            >
              <Activity aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3">
            <div
              className="font-mono text-[1.75rem] font-bold leading-none tabular-nums"
              style={{ color: 'var(--hg-text)' }}
            >
              {stats.totalRuns}
            </div>
            <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
              {avgDurationMs !== null
                ? `Avg ${formatDuration(avgDurationMs)} per run`
                : 'No runs recorded yet'}
            </p>
          </div>
        </div>

        {/* Card 3: Pre-Heal Gate (uniquely healgate) */}
        <div className="hg-card hg-card-interactive flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] font-medium" style={{ color: 'var(--hg-text-2)' }}>
              Pre-Heal Gate
            </span>
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={
                latestVerdict === 'UI_DRIFT'
                  ? { background: 'var(--hg-drift-soft)', color: 'var(--hg-drift)' }
                  : latestRun && latestRun.status !== 'passed'
                    ? { background: 'var(--hg-fail-soft)', color: 'var(--hg-fail)' }
                    : { background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }
              }
            >
              {latestRun && latestRun.status !== 'passed' && latestVerdict !== 'UI_DRIFT' ? (
                <ShieldAlert aria-hidden="true" className="h-4 w-4" />
              ) : (
                <ShieldCheck aria-hidden="true" className="h-4 w-4" />
              )}
            </span>
          </div>
          <div className="mt-3">
            {latestRun === null ? (
              <>
                <div
                  className="text-[1.25rem] font-bold leading-none"
                  style={{ color: 'var(--hg-text)' }}
                >
                  Ready
                </div>
                <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  Awaiting first suite run
                </p>
              </>
            ) : latestRun.status === 'passed' ? (
              <>
                <div
                  className="text-[1.25rem] font-bold leading-none"
                  style={{ color: 'var(--hg-pass)' }}
                >
                  All clean
                </div>
                <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  Checked {formatRelativeTime(latestRun.finishedAt)}
                </p>
              </>
            ) : latestVerdict === 'UI_DRIFT' ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectRun(latestRun.runId)}
                  className="text-left text-[1.25rem] font-bold leading-none hover:underline"
                  style={{ color: 'var(--hg-drift)' }}
                >
                  Safe to heal
                </button>
                <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  Diff-proven UI drift · $0 fix
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onSelectRun(latestRun.runId)}
                  className="text-left text-[1.25rem] font-bold leading-none hover:underline"
                  style={{ color: 'var(--hg-fail)' }}
                >
                  Blocked
                </button>
                <p className="mt-2 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  {latestVerdict ?? 'FAILED'} · fix app first
                </p>
              </>
            )}
          </div>
        </div>

        {/* Card 4: Breakdown & Token Savings (mini horizontal bars) */}
        <div className="hg-card hg-card-interactive flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] font-medium" style={{ color: 'var(--hg-text-2)' }}>
              Flows & cost
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[0.6875rem] font-semibold"
              style={{ background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }}
            >
              <Coins aria-hidden="true" className="h-3 w-3" />
              $0 / run
            </span>
          </div>

          <div className="mt-3 space-y-2">
            <div>
              <div className="flex items-center justify-between text-[0.6875rem]">
                <span style={{ color: 'var(--hg-text-2)' }}>AI-compiled</span>
                <span
                  className="font-mono font-semibold tabular-nums"
                  style={{ color: 'var(--hg-text)' }}
                >
                  {aiFlows}
                </span>
              </div>
              <div
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
                style={{ background: 'var(--hg-surface-2)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${aiShare}%`, background: 'var(--hg-accent)' }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[0.6875rem]">
                <span style={{ color: 'var(--hg-text-2)' }}>Manual specs</span>
                <span
                  className="font-mono font-semibold tabular-nums"
                  style={{ color: 'var(--hg-text)' }}
                >
                  {manualFlows}
                </span>
              </div>
              <div
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
                style={{ background: 'var(--hg-surface-2)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${manualShare}%`, background: 'var(--hg-pass)' }}
                />
              </div>
            </div>
          </div>

          <p className="mt-2 font-mono text-[0.6875rem]" style={{ color: 'var(--hg-muted)' }}>
            {stats.totalAiCreationTokens.toLocaleString()} one-time AI tokens
          </p>
        </div>
      </section>

      {/* Live Execution Console */}
      {isRunning || liveLogs ? (
        <section
          aria-label="Live Playwright output"
          className="overflow-hidden rounded-xl border"
          style={{ borderColor: 'var(--hg-border-strong)', background: 'var(--hg-code-bg)' }}
        >
          <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2 font-mono text-[0.75rem] text-slate-200">
              <Terminal aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span className="truncate">{liveStatus || 'Playwright output'}</span>
              {isRunning ? (
                <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono text-[0.6875rem] text-emerald-400">0 tokens</span>
              {!isRunning ? (
                <button
                  type="button"
                  onClick={onClearLogs}
                  aria-label="Clear console output"
                  className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>
          <pre
            ref={logRef}
            className="max-h-64 overflow-auto p-4 font-mono text-[0.75rem] leading-relaxed text-slate-300 [overscroll-behavior:contain]"
          >
            {liveLogs || 'Starting Playwright...'}
          </pre>
        </section>
      ) : null}

      {/* Contextual Action Banner when latest run failed */}
      {latestRun && latestRun.status !== 'passed' && primaryCluster ? (
        <section
          aria-labelledby="gate-alert-heading"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border px-5 py-3.5"
          style={
            primaryCluster.verdict === 'UI_DRIFT'
              ? { background: 'var(--hg-drift-soft)', borderColor: 'var(--hg-drift-border)' }
              : { background: 'var(--hg-fail-soft)', borderColor: 'var(--hg-fail-border)' }
          }
        >
          <div className="min-w-0 max-w-[68ch] space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                style={{
                  background: 'var(--hg-surface)',
                  borderColor: verdictPillStyle(primaryCluster.verdict).border,
                  color: verdictPillStyle(primaryCluster.verdict).color,
                }}
              >
                {primaryCluster.verdict}
              </span>
              <h2
                id="gate-alert-heading"
                className="text-[0.875rem] font-semibold"
                style={{ color: 'var(--hg-text)' }}
              >
                {primaryCluster.verdict === 'UI_DRIFT'
                  ? 'Diff-proven rename detected — ready for $0 1-click fix'
                  : 'Real application failure — Pre-Heal Gate blocked AI rewrite'}
              </h2>
            </div>
            <p className="text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
              {primaryCluster.summary}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectRun(latestRun.runId)}
            className="hg-btn-primary shrink-0"
            style={
              primaryCluster.verdict === 'UI_DRIFT'
                ? { background: 'var(--hg-drift)' }
                : { background: 'var(--hg-fail)' }
            }
          >
            {primaryCluster.verdict === 'UI_DRIFT' ? 'Review & apply fix' : 'Inspect evidence'}
            <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </section>
      ) : null}

      {/* Two-Column Analytics Row */}
      <div className="hg-analytics-grid">
        <TestActivityChart runs={runs} />
        <VerdictBreakdownCard runs={runs} onInspectFailures={onViewAllRuns} />
      </div>

      {/* Full-Width Recent Test Runs Table */}
      <section className="hg-card overflow-hidden">
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--hg-border)' }}
        >
          <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
            Recent test runs
          </h2>
          <button
            type="button"
            onClick={onViewAllRuns}
            className="inline-flex items-center gap-1 text-[0.75rem] font-semibold transition hover:underline"
            style={{ color: 'var(--hg-accent-text)' }}
          >
            View all
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </div>

        {runs.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-[0.875rem] font-medium" style={{ color: 'var(--hg-text)' }}>
              No test runs yet
            </p>
            <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
              Execute your Playwright suite at $0 tokens to see run history and triage verdicts.
            </p>
            <button
              type="button"
              disabled={isRunning}
              onClick={onRunAll}
              className="hg-btn-primary mt-4"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
              Run suite now
            </button>
          </div>
        ) : (
          <div className="hg-table-wrap">
            <table className="hg-table">
              <caption className="visually-hidden">Recent Playwright test runs</caption>
              <thead>
                <tr>
                  <th scope="col" className="px-5 py-2.5">
                    Target
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Pre-Heal Gate
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Started
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Duration
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Passed / Failed
                  </th>
                  <th scope="col" className="px-5 py-2.5 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 8).map((run) => {
                  const verdict = getPrimaryVerdict(run);
                  const pill = verdict ? verdictPillStyle(verdict) : null;
                  return (
                    <tr key={run.runId}>
                      <th scope="row" className="px-5 py-3 text-[0.8125rem] font-semibold">
                        <span style={{ color: 'var(--hg-text)' }}>
                          {run.flowSlug ??
                            (run.flowSlugs && run.flowSlugs.length > 1
                              ? `${run.flowSlugs.length} flows (${run.flowSlugs.slice(0, 2).join(', ')}${run.flowSlugs.length > 2 ? ', …' : ''})`
                              : run.specFilters && run.specFilters.length > 1
                                ? `${run.specFilters.length} specs`
                                : (run.specFilter ?? 'Full test suite'))}
                        </span>
                      </th>
                      <td className="px-4 py-3">
                        <span
                          className="inline-flex rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold"
                          style={
                            run.status === 'passed'
                              ? { background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }
                              : { background: 'var(--hg-fail-soft)', color: 'var(--hg-fail)' }
                          }
                        >
                          {run.status === 'passed' ? 'Passed' : 'Failed'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {pill ? (
                          <span
                            className="inline-flex rounded-md border px-2 py-0.5 font-mono text-[0.6875rem] font-semibold"
                            style={{
                              background: pill.bg,
                              color: pill.color,
                              borderColor: pill.border,
                            }}
                          >
                            {pill.label}
                          </span>
                        ) : (
                          <span className="text-[0.75rem]" style={{ color: 'var(--hg-muted)' }}>
                            Clean
                          </span>
                        )}
                      </td>
                      <td
                        className="px-4 py-3 text-[0.75rem] tabular-nums"
                        style={{ color: 'var(--hg-text-2)' }}
                      >
                        {formatRelativeTime(run.finishedAt)}
                      </td>
                      <td
                        className="px-4 py-3 font-mono text-[0.75rem] tabular-nums"
                        style={{ color: 'var(--hg-text-2)' }}
                      >
                        {formatDuration(run.durationMs)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[0.75rem] tabular-nums">
                        <span className="font-semibold" style={{ color: 'var(--hg-pass)' }}>
                          {run.testCounts.passed}
                        </span>
                        <span style={{ color: 'var(--hg-muted)' }}> / </span>
                        <span className="font-semibold" style={{ color: 'var(--hg-fail)' }}>
                          {run.testCounts.failed}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectRun(run.runId)}
                          className="inline-flex items-center gap-1 text-[0.75rem] font-semibold hover:underline"
                          style={{ color: 'var(--hg-accent-text)' }}
                        >
                          View
                          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
