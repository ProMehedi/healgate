import { CheckCircle2, Code2, Play, Plus, Sparkles, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyRewriteApi,
  deleteFlowApi,
  fetchFlowDetail,
  previewRewriteApi,
  type RewritePreviewResponse,
  streamCreateFlow,
} from '../api';
import type { FlowItem, PublicSettings } from '../types';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';

interface FlowsViewProps {
  flows: FlowItem[];
  initialSelectedSlug?: string | null;
  settings: PublicSettings | null;
  isRunning: boolean;
  onRunFlow: (slug: string) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onOpenSettings: () => void;
  newFlowModalOpen: boolean;
  onSetNewFlowModalOpen: (open: boolean) => void;
}

export function FlowsView({
  flows,
  initialSelectedSlug,
  settings,
  isRunning,
  onRunFlow,
  onRefresh,
  onNotify,
  onOpenSettings,
  newFlowModalOpen,
  onSetNewFlowModalOpen,
}: FlowsViewProps) {
  const [selectedSlug, setSelectedSlug] = useState<string | null>(
    initialSelectedSlug ?? flows[0]?.slug ?? null,
  );

  useEffect(() => {
    if (initialSelectedSlug) {
      setSelectedSlug(initialSelectedSlug);
    }
  }, [initialSelectedSlug]);
  const [specCode, setSpecCode] = useState<string | null>(null);
  const [loadingCode, setLoadingCode] = useState(false);
  const [newPrompt, setNewPrompt] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createLog, setCreateLog] = useState<Array<{ id: number; text: string }>>([]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [rewritePreview, setRewritePreview] = useState<RewritePreviewResponse['preview'] | null>(
    null,
  );
  const [rewriteLoading, setRewriteLoading] = useState(false);
  const [rewriteApplying, setRewriteApplying] = useState(false);
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const selectedFlow = flows.find((f) => f.slug === selectedSlug) ?? flows[0] ?? null;
  const activeSlug = selectedFlow?.slug ?? null;

  useEffect(() => {
    if (!activeSlug) {
      setSpecCode(null);
      return;
    }
    let cancelled = false;
    setLoadingCode(true);
    fetchFlowDetail(activeSlug)
      .then((res) => {
        if (!cancelled) setSpecCode(res.specCode);
      })
      .catch(() => {
        if (!cancelled) setSpecCode(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCode(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  const activeProviderConfigured = Boolean(
    settings?.providers.find((p) => p.provider === settings.defaultProvider)?.configured,
  );

  const handleCreateFlow = async () => {
    if (!newPrompt.trim() || creating) return;
    setCreating(true);
    setCreateError(null);
    let nextId = 1;
    setCreateLog([{ id: 0, text: 'Starting BYOK AI browser exploration...' }]);

    await streamCreateFlow(
      {
        prompt: newPrompt.trim(),
        ...(newName.trim() ? { name: newName.trim() } : {}),
      },
      {
        onStatus: (msg) => {
          const id = nextId;
          nextId += 1;
          setCreateLog((prev) => [...prev, { id, text: msg }]);
        },
        onComplete: (result) => {
          setCreating(false);
          setNewPrompt('');
          setNewName('');
          onSetNewFlowModalOpen(false);
          setSelectedSlug(result.flow.slug);
          onNotify(
            result.verified
              ? `Created & verified "${result.flow.specFile}" (${result.stepsCount} steps). Runs forever at $0!`
              : `Compiled "${result.flow.specFile}" (${result.stepsCount} steps). Inspect run output for verification details.`,
          );
          onRefresh();
        },
        onError: (message) => {
          setCreating(false);
          setCreateError(message);
        },
      },
    );
  };

  const handlePreviewRewrite = async () => {
    if (!selectedFlow || !editPrompt.trim() || rewriteLoading) return;
    setRewriteLoading(true);
    setRewriteError(null);
    setRewritePreview(null);
    try {
      const res = await previewRewriteApi(selectedFlow.slug, editPrompt.trim());
      setRewritePreview(res.preview);
    } catch (err: unknown) {
      setRewriteError(
        err instanceof Error ? err.message : 'Failed to generate AI rewrite preview.',
      );
    } finally {
      setRewriteLoading(false);
    }
  };

  const handleApplyRewrite = async () => {
    if (!selectedFlow || !rewritePreview || rewriteApplying) return;
    setRewriteApplying(true);
    setRewriteError(null);
    try {
      const res = await applyRewriteApi(selectedFlow.slug, {
        beforeContent: rewritePreview.beforeContent,
        afterContent: rewritePreview.afterContent,
        instruction: editPrompt.trim(),
      });
      onNotify(res.result.message);
      if (res.result.applied) {
        setSpecCode(rewritePreview.afterContent);
        setEditModalOpen(false);
        setRewritePreview(null);
        setEditPrompt('');
        onRefresh();
      } else {
        setRewriteError(res.result.message);
        onRefresh();
      }
    } catch (err: unknown) {
      setRewriteError(err instanceof Error ? err.message : 'Failed to apply AI rewrite.');
    } finally {
      setRewriteApplying(false);
    }
  };

  const handleDelete = async (deleteSpec: boolean) => {
    if (!selectedFlow) return;
    try {
      await deleteFlowApi(selectedFlow.slug, deleteSpec);
      setDeleteConfirmOpen(false);
      setSelectedSlug(null);
      onNotify(`Removed flow "${selectedFlow.slug}".`);
      onRefresh();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete flow.');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left column: Flow List */}
      <aside className="space-y-3 lg:col-span-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">Test Flows ({flows.length})</h2>
          <button
            type="button"
            onClick={() => onSetNewFlowModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-violet-400"
          >
            <Plus className="h-3.5 w-3.5" />
            New Flow (AI)
          </button>
        </div>

        {flows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-400">
            No test flows found yet. Create one in plain English with AI, or add any Playwright{' '}
            <code>*.spec.ts</code> file to your test directory.
          </div>
        ) : (
          <div className="space-y-2">
            {flows.map((flow) => {
              const active = selectedFlow?.slug === flow.slug;
              return (
                <button
                  key={flow.slug}
                  type="button"
                  onClick={() => setSelectedSlug(flow.slug)}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-emerald-500/50 bg-zinc-900 shadow-sm'
                      : 'border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-zinc-100">{flow.name}</span>
                    {flow.lastRunStatus === 'passed' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : flow.lastRunStatus ? (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-600" />
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span className="truncate font-mono">{flow.specFile}</span>
                    <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300">
                      {flow.createdBy === 'ai' ? 'AI compiled' : 'manual'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right column: Selected Flow Details + Compiled Playwright Code */}
      <section className="lg:col-span-8">
        {!selectedFlow ? (
          <div className="flex h-64 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/40 text-sm text-zinc-400">
            Select a flow to inspect its compiled Playwright spec.
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 p-5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-zinc-100">{selectedFlow.name}</h2>
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                    $0 / run
                  </span>
                </div>
                <p className="mt-1 font-mono text-xs text-zinc-400">{selectedFlow.specFile}</p>
                {selectedFlow.prompt ? (
                  <p className="mt-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
                    <span className="font-semibold text-zinc-400">Prompt: </span>
                    {selectedFlow.prompt}
                  </p>
                ) : null}
                {selectedFlow.aiUsage ? (
                  <p className="mt-2 text-[11px] text-zinc-500">
                    Compiled once with {selectedFlow.aiUsage.provider}/{selectedFlow.aiUsage.model}{' '}
                    ({selectedFlow.aiUsage.totalTokens.toLocaleString()} tokens). Future runs cost 0
                    tokens.
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => onRunFlow(selectedFlow.slug)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Run Flow ($0)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditPrompt('');
                    setRewritePreview(null);
                    setRewriteError(null);
                    setEditModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                  Edit with AI
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  aria-label="Delete flow"
                  className="rounded-xl border border-zinc-800 p-2 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="bg-zinc-950">
              <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-2.5 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Code2 className="h-3.5 w-3.5" />
                  Compiled Standard Playwright Spec
                </span>
                <span>{selectedFlow.existsOnDisk ? 'On disk' : 'Missing on disk'}</span>
              </div>
              <pre className="max-h-[480px] overflow-auto p-5 font-mono text-xs leading-relaxed text-zinc-200">
                {loadingCode
                  ? 'Loading spec code...'
                  : (specCode ?? '// Spec file could not be read.')}
              </pre>
            </div>
          </div>
        )}
      </section>

      {/* New Flow (AI) Modal */}
      <ModalDialog
        open={newFlowModalOpen}
        title="Create Test Flow in Plain English (BYOK AI)"
        description="AI explores your running app once, compiles a standard tests/*.spec.ts file, and verifies it. All future runs execute at $0 token cost."
        onClose={() => onSetNewFlowModalOpen(false)}
      >
        <div className="space-y-4">
          {!activeProviderConfigured ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              No BYOK API key is configured for{' '}
              <strong>{settings?.defaultProvider ?? 'openai'}</strong> yet.{' '}
              <button
                type="button"
                onClick={() => {
                  onSetNewFlowModalOpen(false);
                  onOpenSettings();
                }}
                className="underline hover:text-white"
              >
                Configure a key in Settings
              </button>{' '}
              first.
            </div>
          ) : null}

          <div>
            <label htmlFor="new-flow-name" className="block text-xs font-medium text-zinc-300">
              Flow name <span className="text-zinc-500">(optional)</span>
            </label>
            <input
              id="new-flow-name"
              type="text"
              disabled={creating}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. User Sign In"
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label htmlFor="new-flow-prompt" className="block text-xs font-medium text-zinc-300">
              Describe what you want to test
            </label>
            <textarea
              id="new-flow-prompt"
              // biome-ignore lint/a11y/noAutofocus: Native modal dialog initial focus on primary field
              autoFocus
              rows={4}
              disabled={creating}
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
              placeholder='Example: "Open the homepage, click Get Started, fill in email and password, and verify the dashboard welcome heading appears."'
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          {createLog.length > 0 ? (
            <div className="max-h-40 overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
              {createLog.map((entry) => (
                <div key={entry.id}>• {entry.text}</div>
              ))}
            </div>
          ) : null}

          {createError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {createError}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3 pt-2">
            <span className="text-[11px] text-zinc-400">
              Provider: {settings?.defaultProvider ?? 'openai'} (
              {settings?.defaultModel ?? 'gpt-4o'})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => onSetNewFlowModalOpen(false)}
                className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newPrompt.trim() || creating}
                onClick={handleCreateFlow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-violet-400 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {creating ? 'Exploring & Compiling...' : 'Explore & Compile Test'}
              </button>
            </div>
          </div>
        </div>
      </ModalDialog>

      {/* Edit with AI Modal */}
      <ModalDialog
        open={editModalOpen}
        title={`Edit "${selectedFlow?.name ?? ''}" with AI`}
        description="Explicitly request changes to this Playwright spec. Preview the unified diff and verify live with Playwright ($0) with atomic rollback on failure."
        onClose={() => {
          if (!rewriteLoading && !rewriteApplying) setEditModalOpen(false);
        }}
      >
        <div className="space-y-4">
          <textarea
            // biome-ignore lint/a11y/noAutofocus: Native modal dialog initial focus on primary field
            autoFocus
            rows={3}
            disabled={rewriteLoading || rewriteApplying}
            value={editPrompt}
            onChange={(e) => {
              setEditPrompt(e.target.value);
              if (rewritePreview) setRewritePreview(null);
            }}
            placeholder='Example: "Also assert that the cart badge shows 1 item after clicking Add to Cart."'
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
          />

          {rewritePreview ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-zinc-300">{rewritePreview.specFile}</span>
                <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono text-[11px] text-violet-300">
                  {rewritePreview.aiUsage.totalTokens.toLocaleString()} tokens (
                  {rewritePreview.aiUsage.provider}/{rewritePreview.aiUsage.model})
                </span>
              </div>
              {rewritePreview.unifiedDiff ? (
                <DiffBlock diff={rewritePreview.unifiedDiff} />
              ) : (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
                  No changes proposed by AI.
                </div>
              )}
            </div>
          ) : null}

          {rewriteError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {rewriteError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={rewriteLoading || rewriteApplying}
              onClick={() => setEditModalOpen(false)}
              className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
            >
              Cancel
            </button>
            {!rewritePreview ? (
              <button
                type="button"
                disabled={!editPrompt.trim() || rewriteLoading}
                onClick={handlePreviewRewrite}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-violet-400 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {rewriteLoading ? 'Generating Diff Preview...' : 'Preview AI Rewrite'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!rewritePreview.unifiedDiff || rewriteApplying}
                onClick={handleApplyRewrite}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {rewriteApplying ? 'Applying & Verifying...' : 'Apply & Verify ($0 Playwright)'}
              </button>
            )}
          </div>
        </div>
      </ModalDialog>

      {/* Delete Flow Confirmation Dialog */}
      <ModalDialog
        open={deleteConfirmOpen}
        title={`Remove "${selectedFlow?.name ?? ''}"?`}
        description="You can remove only the .healgate metadata or also delete the Playwright spec file from disk."
        onClose={() => setDeleteConfirmOpen(false)}
      >
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            // biome-ignore lint/a11y/noAutofocus: Safe default action in destructive confirmation dialog
            autoFocus
            onClick={() => setDeleteConfirmOpen(false)}
            className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleDelete(false)}
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
          >
            Remove Metadata Only
          </button>
          <button
            type="button"
            onClick={() => handleDelete(true)}
            className="rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-rose-400"
          >
            Delete Flow & Spec File
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
