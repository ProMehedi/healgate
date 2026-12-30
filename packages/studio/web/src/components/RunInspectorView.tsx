import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { applyDriftFixApi, type DriftPreviewResponse, previewDriftFixApi } from '../api';
import type { ResolvedTheme } from '../theme';
import type { HealgateCluster, ProjectKind, RunRecord, TriageVerdict } from '../types';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';
import { Switch } from './ui/switch';

interface RunInspectorViewProps {
  runs: RunRecord[];
  selectedRunId: string | null;
  theme: ResolvedTheme;
  activeProjectKind?: ProjectKind | null;
  onSelectRun: (runId: string) => void;
  isRunning: boolean;
  liveStatus: string;
  liveLogs: string;
  onRerun: (flowTarget?: string | string[], options?: { headed?: boolean }) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

function formatRunTarget(run: RunRecord, fallback: string): string {
  if (run.flowSlug) return run.flowSlug;
  if (run.flowSlugs && run.flowSlugs.length > 1) {
    const preview = run.flowSlugs.slice(0, 2).join(', ');
    const suffix = run.flowSlugs.length > 2 ? ', …' : '';
    return `${run.flowSlugs.length} flows (${preview}${suffix})`;
  }
  if (run.specFilters && run.specFilters.length > 1) {
    return `${run.specFilters.length} specs`;
  }
  return run.specFilter ?? fallback;
}

function verdictTokens(verdict: TriageVerdict): {
  bg: string;
  border: string;
  color: string;
  gateText: string;
} {
  if (verdict === 'UI_DRIFT') {
    return {
      bg: 'var(--hg-drift-soft)',
      border: 'var(--hg-drift-border)',
      color: 'var(--hg-drift)',
      gateText: 'Pre-Heal Gate: SAFE TO HEAL',
    };
  }
  if (verdict === 'FLAKE') {
    return {
      bg: 'var(--hg-pass-soft)',
      border: 'var(--hg-pass-border)',
      color: 'var(--hg-pass)',
      gateText: 'Pre-Heal Gate: FLAKE (No edit needed)',
    };
  }
  if (verdict === 'APP_ERROR') {
    return {
      bg: 'var(--hg-fail-soft)',
      border: 'var(--hg-fail-border)',
      color: 'var(--hg-fail)',
      gateText: 'Pre-Heal Gate: BLOCKED (Real app bug)',
    };
  }
  return {
    bg: 'var(--hg-warn-soft)',
    border: 'var(--hg-warn-border)',
    color: 'var(--hg-warn)',
    gateText: 'Pre-Heal Gate: BLOCKED (Manual review)',
  };
}

function LogOutput({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  let idx = 0;
  return (
    <pre
      className="max-h-96 overflow-auto p-4 font-mono text-[0.75rem] leading-[1.6]"
      style={{ background: 'var(--hg-code-surface)', color: 'var(--hg-text)' }}
    >
      {lines.map((line) => {
        idx += 1;
        const key = `lg-${idx}-${line.slice(0, 12)}`;
        let color = 'var(--hg-text-2)';
        if (/^\s*(?:Error:|TimeoutError:|\d+\s+failed\b|✗|×)/.test(line)) {
          color = 'var(--hg-fail)';
        } else if (/\bpassed\b|✓/.test(line)) {
          color = 'var(--hg-pass)';
        } else if (/^\s*\[WebServer\]\s*⚠|^\s*⚠|Warning:/i.test(line)) {
          color = 'var(--hg-warn)';
        } else if (/^\s*\[WebServer\]/.test(line)) {
          color = 'var(--hg-muted)';
        } else if (/^\s*>\s*\d+\s*\|/.test(line)) {
          color = 'var(--hg-fail)';
        } else if (/^\s*\[\d+\/\d+\]/.test(line)) {
          color = 'var(--hg-accent-text)';
        }
        return (
          <div key={key} className="whitespace-pre-wrap break-words" style={{ color }}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function ClusterCard({
  cluster,
  theme,
  onPreviewDrift,
}: {
  cluster: HealgateCluster;
  theme: ResolvedTheme;
  onPreviewDrift: (rootCauseKey: string) => void;
}) {
  const token = verdictTokens(cluster.verdict);
  return (
    <div
      className="rounded-xl border p-4"
      style={{ background: token.bg, borderColor: token.border }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-bold"
            style={{
              background: 'var(--hg-surface)',
              borderColor: token.border,
              color: token.color,
            }}
          >
            {cluster.verdict === 'UI_DRIFT' ? (
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            {cluster.verdict}
          </span>
          <span className="text-xs font-semibold" style={{ color: 'var(--hg-text)' }}>
            {token.gateText}
          </span>
        </div>

        {cluster.verdict === 'UI_DRIFT' ? (
          <button
            type="button"
            onClick={() => onPreviewDrift(cluster.rootCauseKey)}
            className="hg-btn-primary"
            style={{ background: 'var(--hg-drift)' }}
          >
            <Wrench aria-hidden="true" className="h-3.5 w-3.5" />
            Apply 1-line drift fix ($0)
          </button>
        ) : cluster.verdict === 'APP_ERROR' ? (
          <span
            className="rounded-md border px-2.5 py-1 text-[11px] font-semibold"
            style={{
              background: 'var(--hg-surface)',
              borderColor: 'var(--hg-fail-border)',
              color: 'var(--hg-fail)',
            }}
          >
            AI rewrite blocked — fix app first
          </span>
        ) : null}
      </div>

      <p className="mt-2.5 text-sm" style={{ color: 'var(--hg-text)' }}>
        {cluster.summary}
      </p>

      {cluster.evidenceDetails.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {cluster.evidenceDetails.map((ev) => (
            <li
              key={`${ev.id}-${ev.summary}`}
              className="rounded-lg border px-3 py-2 font-mono text-xs"
              style={{
                background: 'var(--hg-surface)',
                borderColor: 'var(--hg-border)',
                color: 'var(--hg-text)',
              }}
            >
              <span className="font-semibold" style={{ color: 'var(--hg-text-2)' }}>
                {ev.id}:{' '}
              </span>
              {ev.summary}
              {ev.count > 1 ? (
                <span
                  className="ml-1.5 rounded px-1.5 py-0.5 text-[10px]"
                  style={{ background: 'var(--hg-surface-2)', color: 'var(--hg-text-2)' }}
                >
                  ×{ev.count}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {cluster.diffExcerpts.length > 0 ? (
        <div className="mt-3 space-y-2">
          <div
            className="text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--hg-text-2)' }}
          >
            Git diff evidence
          </div>
          {cluster.diffExcerpts.slice(0, 2).map((excerpt) => (
            <DiffBlock key={excerpt.slice(0, 40)} diff={excerpt} theme={theme} />
          ))}
        </div>
      ) : null}

      {cluster.hypotheses.length > 0 ? (
        <div className="mt-3 space-y-1">
          {cluster.hypotheses.map((h) => (
            <p key={h} className="text-xs" style={{ color: 'var(--hg-text-2)' }}>
              • {h}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RunInspectorView({
  runs,
  selectedRunId,
  theme,
  activeProjectKind,
  onSelectRun,
  isRunning,
  liveStatus,
  liveLogs,
  onRerun,
  onRefresh,
  onNotify,
}: RunInspectorViewProps) {
  const selected = runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null;
  const [copiedLog, setCopiedLog] = useState(false);
  const [watchBrowser, setWatchBrowser] = useState(false);
  const liveLogRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (liveLogRef.current && isRunning && liveLogs.length > 0) {
      liveLogRef.current.scrollTop = liveLogRef.current.scrollHeight;
    }
  }, [liveLogs, isRunning]);
  const [driftModalOpen, setDriftModalOpen] = useState(false);
  const [driftRootCauseKey, setDriftRootCauseKey] = useState<string | undefined>(undefined);
  const [driftPreview, setDriftPreview] = useState<DriftPreviewResponse['preview'] | null>(null);
  const [driftError, setDriftError] = useState<string | null>(null);
  const [driftLoading, setDriftLoading] = useState(false);
  const [driftApplying, setDriftApplying] = useState(false);

  const handleOpenDriftPreview = async (rootCauseKey: string) => {
    if (!selected) return;
    setDriftModalOpen(true);
    setDriftRootCauseKey(rootCauseKey);
    setDriftPreview(null);
    setDriftError(null);
    setDriftLoading(true);
    try {
      const res = await previewDriftFixApi(selected.runId, rootCauseKey);
      setDriftPreview(res.preview);
    } catch (err: unknown) {
      setDriftError(err instanceof Error ? err.message : 'Failed to preview drift fix.');
    } finally {
      setDriftLoading(false);
    }
  };

  const handleApplyDrift = async () => {
    if (!selected || driftApplying) return;
    setDriftApplying(true);
    setDriftError(null);
    try {
      const res = await applyDriftFixApi(selected.runId, driftRootCauseKey);
      onNotify(res.result.message);
      if (res.result.applied) {
        setDriftModalOpen(false);
        onRefresh();
      } else {
        setDriftError(res.result.message);
        onRefresh();
      }
    } catch (err: unknown) {
      setDriftError(err instanceof Error ? err.message : 'Failed to apply drift fix.');
    } finally {
      setDriftApplying(false);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h1
          id="main-heading"
          tabIndex={-1}
          className="text-[1.5rem] font-bold tracking-tight"
          style={{ color: 'var(--hg-text)' }}
        >
          Runs & triage
        </h1>
        <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
          Inspect $0 Playwright execution logs and deterministic healgate Pre-Heal Gate evidence.
        </p>
      </header>

      {selected?.status !== 'passed' &&
      selected?.triage?.available &&
      selected.triage.counts.UNKNOWN > 0 &&
      selected.triage.counts.UI_DRIFT === 0 &&
      selected.triage.counts.APP_ERROR === 0 &&
      selected.triage.counts.VALUE_MISMATCH === 0 &&
      activeProjectKind === 'url' ? (
        <p
          className="rounded-lg border px-3 py-2 text-[0.72rem]"
          style={{ color: 'var(--hg-text-2)', borderColor: 'var(--hg-border)' }}
        >
          Git-diff UI_DRIFT healing is available for local repository projects — APP_ERROR
          protection is active for this website.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Run History Sidebar */}
        <aside className="space-y-2 lg:col-span-4">
          <div
            className="text-[0.75rem] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--hg-muted)' }}
          >
            History ({runs.length})
          </div>
          {runs.length === 0 ? (
            <div
              className="rounded-xl border border-dashed p-6 text-center text-xs"
              style={{ borderColor: 'var(--hg-border-strong)', color: 'var(--hg-text-2)' }}
            >
              No runs yet. Trigger a zero-token Playwright run to populate history.
            </div>
          ) : (
            <div className="space-y-2">
              {runs.map((run) => {
                const active = selected?.runId === run.runId;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => onSelectRun(run.runId)}
                    className="hg-card w-full p-3.5 text-left transition"
                    style={
                      active
                        ? {
                            borderColor: 'var(--hg-accent)',
                            background: 'var(--hg-accent-soft)',
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="flex items-center gap-2 truncate text-[0.875rem] font-semibold"
                        style={{ color: 'var(--hg-text)' }}
                      >
                        {run.status === 'passed' ? (
                          <CheckCircle2
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--hg-pass)' }}
                          />
                        ) : (
                          <XCircle
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--hg-fail)' }}
                          />
                        )}
                        <span className="truncate">{formatRunTarget(run, 'Full Suite')}</span>
                      </span>
                      <span
                        className="shrink-0 font-mono text-[0.6875rem]"
                        style={{ color: 'var(--hg-muted)' }}
                      >
                        {(run.durationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <div
                      className="mt-1.5 flex items-center justify-between text-[0.6875rem]"
                      style={{ color: 'var(--hg-text-2)' }}
                    >
                      <span>
                        {run.testCounts.passed} pass · {run.testCounts.failed} fail
                      </span>
                      <span className="font-mono font-semibold" style={{ color: 'var(--hg-pass)' }}>
                        $0 tokens
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Failure & Triage Inspector */}
        <section className="lg:col-span-8">
          {!selected ? (
            <div
              className="hg-card flex h-64 items-center justify-center text-sm"
              style={{ color: 'var(--hg-text-2)' }}
            >
              Select a run to inspect Playwright logs and healgate triage evidence.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="hg-card flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
                      style={
                        selected.status === 'passed'
                          ? { background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }
                          : { background: 'var(--hg-fail-soft)', color: 'var(--hg-fail)' }
                      }
                    >
                      {selected.status}
                    </span>
                    <h2 className="text-base font-bold" style={{ color: 'var(--hg-text)' }}>
                      {formatRunTarget(selected, 'Full test suite')}
                    </h2>
                  </div>
                  <p className="mt-1 font-mono text-xs" style={{ color: 'var(--hg-text-2)' }}>
                    {selected.runId} · {selected.testCounts.passed} passed,{' '}
                    {selected.testCounts.failed} failed · {selected.durationMs}ms ·{' '}
                    <span style={{ color: 'var(--hg-pass)' }}>0 tokens ($0.00)</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <label
                    htmlFor="runs-watch-browser"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.75rem] font-medium"
                    style={{
                      borderColor: 'var(--hg-border)',
                      background: 'var(--hg-surface-2)',
                      color: 'var(--hg-text-2)',
                    }}
                  >
                    <Switch
                      id="runs-watch-browser"
                      checked={watchBrowser}
                      disabled={isRunning}
                      onCheckedChange={(checked) => setWatchBrowser(checked)}
                      aria-label="Watch browser while re-running"
                    />
                    <span>Watch browser</span>
                  </label>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      onRerun(
                        selected.flowSlugs && selected.flowSlugs.length > 0
                          ? selected.flowSlugs
                          : (selected.flowSlug ?? selected.specFilters ?? undefined),
                        { headed: watchBrowser },
                      )
                    }
                    className="hg-btn-primary"
                  >
                    {isRunning ? (
                      <>
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                        Re-running...
                      </>
                    ) : (
                      <>
                        <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                        Re-run ($0)
                      </>
                    )}
                  </button>
                </div>
              </div>

              {isRunning ? (
                <div
                  className="overflow-hidden rounded-xl border"
                  style={{
                    borderColor: 'var(--hg-border-strong)',
                    background: 'var(--hg-code-bg)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-[0.75rem] text-slate-200">
                      <Loader2
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-400"
                      />
                      <span className="truncate">{liveStatus || 'Running Playwright...'}</span>
                    </div>
                    <span className="font-mono text-[0.6875rem] text-emerald-400">0 tokens</span>
                  </div>
                  <pre
                    ref={liveLogRef}
                    className="max-h-56 overflow-auto px-4 py-3 font-mono text-[0.73rem] leading-relaxed text-slate-300 [overscroll-behavior:contain]"
                  >
                    {liveLogs || 'Launching Playwright browser...'}
                  </pre>
                </div>
              ) : null}

              {selected.triage ? (
                <div className="space-y-3">
                  <h3
                    className="text-xs font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--hg-muted)' }}
                  >
                    healgate Pre-Heal Gate triage
                  </h3>
                  {!selected.triage.available ? (
                    <div
                      className="flex items-start gap-2.5 rounded-xl border p-4 text-xs"
                      style={{
                        background: 'var(--hg-warn-soft)',
                        borderColor: 'var(--hg-warn-border)',
                        color: 'var(--hg-text)',
                      }}
                    >
                      <AlertTriangle
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--hg-warn)' }}
                      />
                      <div>
                        <div className="font-semibold">Triage unavailable for this run</div>
                        <p className="mt-1" style={{ color: 'var(--hg-text-2)' }}>
                          {selected.triage.error}
                        </p>
                      </div>
                    </div>
                  ) : selected.triage.clusters.length === 0 ? (
                    <div className="hg-card p-4 text-xs" style={{ color: 'var(--hg-text-2)' }}>
                      No failure clusters were reported by healgate.
                    </div>
                  ) : (
                    selected.triage.clusters.map((cluster) => (
                      <ClusterCard
                        key={cluster.clusterId}
                        cluster={cluster}
                        theme={theme}
                        onPreviewDrift={handleOpenDriftPreview}
                      />
                    ))
                  )}
                </div>
              ) : null}

              <div
                className="overflow-hidden rounded-xl border"
                style={{
                  borderColor: 'var(--hg-border-strong)',
                  background: 'var(--hg-code-surface)',
                }}
              >
                <div
                  className="flex items-center justify-between border-b px-4 py-2.5 text-xs"
                  style={{
                    background: 'var(--hg-surface-2)',
                    borderColor: 'var(--hg-border)',
                    color: 'var(--hg-text-2)',
                  }}
                >
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Terminal aria-hidden="true" className="h-3.5 w-3.5" />
                    {selected.command}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono">exit {selected.exitCode}</span>
                    {selected.outputTail ? (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(selected.outputTail);
                            setCopiedLog(true);
                            window.setTimeout(() => setCopiedLog(false), 1800);
                          } catch {
                            // Ignore clipboard failure
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[0.6875rem] transition"
                        style={{
                          background: 'var(--hg-surface)',
                          borderColor: 'var(--hg-border-strong)',
                          color: copiedLog ? 'var(--hg-pass)' : 'var(--hg-text-2)',
                        }}
                      >
                        {copiedLog ? (
                          <>
                            <Check aria-hidden="true" className="h-3 w-3" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy aria-hidden="true" className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
                <LogOutput text={selected.outputTail || '(no console output captured)'} />
              </div>
            </div>
          )}
        </section>
      </div>

      {/* $0 1-Click UI_DRIFT Diff Preview & Atomic Apply Modal */}
      <ModalDialog
        open={driftModalOpen}
        title="Apply diff-proven UI_DRIFT fix ($0 tokens)"
        description="Deterministic 1-line locator update backed by git diff + ARIA snapshot evidence. Runs live Playwright verification with automatic byte-exact rollback on failure."
        onClose={() => {
          if (!driftApplying) setDriftModalOpen(false);
        }}
      >
        <div className="space-y-4">
          {driftLoading ? (
            <div className="py-6 text-center text-xs" style={{ color: 'var(--hg-text-2)' }}>
              Computing 1-line locator diff...
            </div>
          ) : null}

          {driftPreview ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono" style={{ color: 'var(--hg-text)' }}>
                  {driftPreview.specFile}:{driftPreview.line}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{ background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }}
                >
                  0 tokens ($0.00)
                </span>
              </div>
              <DiffBlock diff={driftPreview.unifiedDiff} theme={theme} language="typescript" />
            </div>
          ) : null}

          {driftError ? (
            <div
              className="rounded-xl border p-3 text-xs"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              {driftError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={driftApplying}
              onClick={() => setDriftModalOpen(false)}
              className="hg-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!driftPreview || driftApplying}
              onClick={handleApplyDrift}
              className="hg-btn-primary"
              style={{ background: 'var(--hg-drift)' }}
            >
              <Wrench aria-hidden="true" className="h-3.5 w-3.5" />
              {driftApplying ? 'Applying & verifying...' : 'Apply & verify with Playwright ($0)'}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
