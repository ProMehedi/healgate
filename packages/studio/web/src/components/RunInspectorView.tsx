import {
  AlertTriangle,
  CheckCircle2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { applyDriftFixApi, type DriftPreviewResponse, previewDriftFixApi } from '../api';
import type { HealgateCluster, RunRecord, TriageVerdict } from '../types';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';

interface RunInspectorViewProps {
  runs: RunRecord[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  isRunning: boolean;
  onRerun: (flowSlug?: string) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

function verdictStyle(verdict: TriageVerdict): {
  badge: string;
  border: string;
  gateText: string;
} {
  if (verdict === 'UI_DRIFT') {
    return {
      badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
      border: 'border-cyan-500/30 bg-cyan-500/5',
      gateText: 'Pre-Heal Gate: SAFE TO HEAL',
    };
  }
  if (verdict === 'FLAKE') {
    return {
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      border: 'border-emerald-500/30 bg-emerald-500/5',
      gateText: 'Pre-Heal Gate: FLAKE (No Edit Needed)',
    };
  }
  if (verdict === 'APP_ERROR') {
    return {
      badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      border: 'border-rose-500/30 bg-rose-500/5',
      gateText: 'Pre-Heal Gate: BLOCKED (Real App Bug)',
    };
  }
  return {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    border: 'border-amber-500/30 bg-amber-500/5',
    gateText: 'Pre-Heal Gate: BLOCKED (Manual Review)',
  };
}

function DiffExcerpt({ excerpt }: { excerpt: string }) {
  return (
    <pre className="mt-2 overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed">
      {excerpt.split('\n').map((line, i) => {
        const key = `${i}-${line.slice(0, 16)}`;
        let cls = 'text-zinc-400';
        if (line.startsWith('+') && !line.startsWith('+++'))
          cls = 'text-emerald-300 bg-emerald-500/10';
        else if (line.startsWith('-') && !line.startsWith('---'))
          cls = 'text-rose-300 bg-rose-500/10';
        else if (line.startsWith('@@')) cls = 'text-sky-300';
        return (
          <div key={key} className={`px-1 ${cls}`}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function ClusterCard({
  cluster,
  onPreviewDrift,
}: {
  cluster: HealgateCluster;
  onPreviewDrift: (rootCauseKey: string) => void;
}) {
  const style = verdictStyle(cluster.verdict);
  return (
    <div className={`rounded-2xl border p-4 ${style.border}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${style.badge}`}
          >
            {cluster.verdict === 'UI_DRIFT' ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {cluster.verdict}
          </span>
          <span className="text-xs font-medium text-zinc-200">{style.gateText}</span>
        </div>

        {cluster.verdict === 'UI_DRIFT' ? (
          <button
            type="button"
            onClick={() => onPreviewDrift(cluster.rootCauseKey)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-300"
          >
            <Wrench className="h-3.5 w-3.5" />
            Apply 1-Line Drift Fix ($0)
          </button>
        ) : cluster.verdict === 'APP_ERROR' ? (
          <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-200">
            AI Rewrite Blocked — Fix App First
          </span>
        ) : null}
      </div>

      <p className="mt-2.5 text-sm text-zinc-100">{cluster.summary}</p>

      {cluster.evidenceDetails.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {cluster.evidenceDetails.map((ev) => (
            <li
              key={`${ev.id}-${ev.summary}`}
              className="rounded-lg bg-zinc-950/70 px-3 py-2 font-mono text-xs text-zinc-300"
            >
              <span className="font-semibold text-zinc-400">{ev.id}: </span>
              {ev.summary}
              {ev.count > 1 ? (
                <span className="ml-1.5 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                  ×{ev.count}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {cluster.diffExcerpts.length > 0 ? (
        <div className="mt-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            Git Diff Evidence
          </div>
          {cluster.diffExcerpts.slice(0, 2).map((excerpt) => (
            <DiffExcerpt key={excerpt.slice(0, 40)} excerpt={excerpt} />
          ))}
        </div>
      ) : null}

      {cluster.hypotheses.length > 0 ? (
        <div className="mt-3 space-y-1">
          {cluster.hypotheses.map((h) => (
            <p key={h} className="text-xs text-zinc-400">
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
  onSelectRun,
  isRunning,
  onRerun,
  onRefresh,
  onNotify,
}: RunInspectorViewProps) {
  const selected = runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null;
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
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Run History Sidebar */}
      <aside className="space-y-2 lg:col-span-4">
        <h2 className="text-sm font-semibold text-zinc-100">Run History ({runs.length})</h2>
        {runs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-400">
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
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-emerald-500/50 bg-zinc-900'
                      : 'border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 truncate text-sm font-medium text-zinc-100">
                      {run.status === 'passed' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      )}
                      <span className="truncate">
                        {run.flowSlug ?? run.specFilter ?? 'Full Suite'}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                      {(run.durationMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
                    <span>
                      {run.testCounts.passed} pass · {run.testCounts.failed} fail
                    </span>
                    <span className="text-emerald-400/90">0 tokens</span>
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
          <div className="flex h-64 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/40 text-sm text-zinc-400">
            Select a run to inspect Playwright logs and healgate triage evidence.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
              <div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold uppercase ${
                      selected.status === 'passed'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {selected.status}
                  </span>
                  <h2 className="text-base font-semibold text-zinc-100">
                    {selected.flowSlug ?? selected.specFilter ?? 'Full Test Suite'}
                  </h2>
                </div>
                <p className="mt-1 font-mono text-xs text-zinc-400">
                  {selected.runId} · {selected.testCounts.passed} passed,{' '}
                  {selected.testCounts.failed} failed · {selected.durationMs}ms ·{' '}
                  <span className="text-emerald-400">0 tokens ($0.00)</span>
                </p>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => onRerun(selected.flowSlug ?? undefined)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Re-run ($0)
              </button>
            </div>

            {/* healgate Pre-Heal Gate Section */}
            {selected.triage ? (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  healgate Pre-Heal Gate Triage
                </h3>
                {!selected.triage.available ? (
                  <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-semibold">Triage unavailable for this run</div>
                      <p className="mt-1 text-amber-100/80">{selected.triage.error}</p>
                    </div>
                  </div>
                ) : selected.triage.clusters.length === 0 ? (
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
                    No failure clusters were reported by healgate.
                  </div>
                ) : (
                  selected.triage.clusters.map((cluster) => (
                    <ClusterCard
                      key={cluster.clusterId}
                      cluster={cluster}
                      onPreviewDrift={handleOpenDriftPreview}
                    />
                  ))
                )}
              </div>
            ) : null}

            {/* Raw Playwright Output */}
            <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
              <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Terminal className="h-3.5 w-3.5" />
                  {selected.command}
                </span>
                <span>exit {selected.exitCode}</span>
              </div>
              <pre className="max-h-96 overflow-auto p-4 font-mono text-xs leading-relaxed text-zinc-300">
                {selected.outputTail || '(no console output captured)'}
              </pre>
            </div>
          </div>
        )}
      </section>

      {/* $0 1-Click UI_DRIFT Diff Preview & Atomic Apply Modal */}
      <ModalDialog
        open={driftModalOpen}
        title="Apply Diff-Proven UI_DRIFT Fix ($0 Tokens)"
        description="Deterministic 1-line locator update backed by git diff + ARIA snapshot evidence. Runs live Playwright verification with automatic byte-exact rollback on failure."
        onClose={() => {
          if (!driftApplying) setDriftModalOpen(false);
        }}
      >
        <div className="space-y-4">
          {driftLoading ? (
            <div className="py-6 text-center text-xs text-zinc-400">
              Computing 1-line locator diff...
            </div>
          ) : null}

          {driftPreview ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-zinc-300">
                  {driftPreview.specFile}:{driftPreview.line}
                </span>
                <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  0 tokens ($0.00)
                </span>
              </div>
              <DiffBlock diff={driftPreview.unifiedDiff} />
            </div>
          ) : null}

          {driftError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {driftError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={driftApplying}
              onClick={() => setDriftModalOpen(false)}
              className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!driftPreview || driftApplying}
              onClick={handleApplyDrift}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-cyan-300 disabled:opacity-40"
            >
              <Wrench className="h-3.5 w-3.5" />
              {driftApplying ? 'Applying & Verifying...' : 'Apply & Verify with Playwright ($0)'}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
