import { CheckCircle2, Code2, Play, Plus, Search, Sparkles, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyRewriteApi,
  deleteFlowApi,
  fetchFlowDetail,
  previewRewriteApi,
  type RewritePreviewResponse,
  streamCreateFlow,
} from '../api';
import type { ResolvedTheme } from '../theme';
import type { FlowItem, PublicSettings } from '../types';
import { CodeBlock } from './CodeBlock';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';

interface FlowsViewProps {
  flows: FlowItem[];
  initialSelectedSlug?: string | null;
  settings: PublicSettings | null;
  theme: ResolvedTheme;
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
  theme,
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
  const [query, setQuery] = useState('');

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

  const normalizedQuery = query.trim().toLowerCase();
  const filteredFlows = normalizedQuery
    ? flows.filter(
        (f) =>
          f.name.toLowerCase().includes(normalizedQuery) ||
          f.specFile.toLowerCase().includes(normalizedQuery) ||
          f.slug.toLowerCase().includes(normalizedQuery),
      )
    : flows;

  const selectedFlow =
    filteredFlows.find((f) => f.slug === selectedSlug) ??
    flows.find((f) => f.slug === selectedSlug) ??
    filteredFlows[0] ??
    null;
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
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="text-[1.5rem] font-bold tracking-tight"
            style={{ color: 'var(--hg-text)' }}
          >
            Test flows
          </h1>
          <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
            Standard Playwright specs compiled once by AI or authored manually — all run at $0
            tokens.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onSetNewFlowModalOpen(true)}
          className="hg-btn-primary"
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          New flow (AI)
        </button>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left column: Searchable Flows List */}
        <aside className="space-y-3 lg:col-span-4">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--hg-muted)' }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter flows..."
              aria-label="Filter test flows"
              className="hg-input !pl-9 !py-2 !text-[0.8125rem]"
            />
          </div>

          {filteredFlows.length === 0 ? (
            <div
              className="rounded-xl border border-dashed p-6 text-center text-[0.75rem]"
              style={{
                borderColor: 'var(--hg-border-strong)',
                color: 'var(--hg-text-2)',
              }}
            >
              {flows.length === 0
                ? 'No test flows found yet. Create one in plain English with AI, or add any *.spec.ts file.'
                : 'No flows match your search.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredFlows.map((flow) => {
                const active = selectedFlow?.slug === flow.slug;
                return (
                  <button
                    key={flow.slug}
                    type="button"
                    onClick={() => setSelectedSlug(flow.slug)}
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
                        className="truncate text-[0.875rem] font-semibold"
                        style={{ color: 'var(--hg-text)' }}
                      >
                        {flow.name}
                      </span>
                      {flow.lastRunStatus === 'passed' ? (
                        <CheckCircle2
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--hg-pass)' }}
                        />
                      ) : flow.lastRunStatus ? (
                        <XCircle
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--hg-fail)' }}
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: 'var(--hg-border-strong)' }}
                        />
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[0.6875rem]">
                      <span className="truncate font-mono" style={{ color: 'var(--hg-text-2)' }}>
                        {flow.specFile}
                      </span>
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 font-medium"
                        style={{
                          background: 'var(--hg-surface)',
                          color: 'var(--hg-text-2)',
                          border: '1px solid var(--hg-border)',
                        }}
                      >
                        {flow.createdBy === 'ai' ? 'AI compiled' : 'Manual'}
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
            <div
              className="hg-card flex h-64 items-center justify-center text-sm"
              style={{ color: 'var(--hg-text-2)' }}
            >
              Select a flow to inspect its compiled Playwright spec.
            </div>
          ) : (
            <div className="hg-card overflow-hidden">
              <div
                className="flex flex-wrap items-start justify-between gap-4 border-b p-5"
                style={{ borderColor: 'var(--hg-border)' }}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold" style={{ color: 'var(--hg-text)' }}>
                      {selectedFlow.name}
                    </h2>
                    <span
                      className="rounded-full px-2 py-0.5 font-mono text-[0.6875rem] font-semibold"
                      style={{ background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }}
                    >
                      $0 / run
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs" style={{ color: 'var(--hg-text-2)' }}>
                    {selectedFlow.specFile}
                  </p>
                  {selectedFlow.prompt ? (
                    <p
                      className="mt-2.5 rounded-lg border px-3 py-2 text-xs"
                      style={{
                        background: 'var(--hg-surface-2)',
                        borderColor: 'var(--hg-border)',
                        color: 'var(--hg-text)',
                      }}
                    >
                      <span className="font-semibold" style={{ color: 'var(--hg-text-2)' }}>
                        Prompt:{' '}
                      </span>
                      {selectedFlow.prompt}
                    </p>
                  ) : null}
                  {selectedFlow.aiUsage ? (
                    <p className="mt-2 text-[0.6875rem]" style={{ color: 'var(--hg-muted)' }}>
                      Compiled once with {selectedFlow.aiUsage.provider}/
                      {selectedFlow.aiUsage.model} (
                      {selectedFlow.aiUsage.totalTokens.toLocaleString()} tokens). Future runs cost
                      0 tokens.
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onRunFlow(selectedFlow.slug)}
                    className="hg-btn-primary"
                  >
                    <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                    Run ($0)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditPrompt('');
                      setRewritePreview(null);
                      setRewriteError(null);
                      setEditModalOpen(true);
                    }}
                    className="hg-btn-secondary"
                  >
                    <Sparkles
                      aria-hidden="true"
                      className="h-3.5 w-3.5"
                      style={{ color: 'var(--hg-accent-text)' }}
                    />
                    Edit with AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    aria-label="Delete flow"
                    className="hg-btn-secondary !px-2.5"
                    style={{ color: 'var(--hg-fail)' }}
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div style={{ background: 'var(--hg-code-surface)' }}>
                <div
                  className="flex items-center justify-between border-b px-5 py-2.5 text-xs"
                  style={{ borderColor: 'var(--hg-border)', color: 'var(--hg-text-2)' }}
                >
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
                    Standard Playwright Spec
                  </span>
                  <span>{selectedFlow.existsOnDisk ? 'On disk' : 'Missing on disk'}</span>
                </div>
                {loadingCode ? (
                  <div className="p-5 font-mono text-xs" style={{ color: 'var(--hg-text-2)' }}>
                    Loading spec code...
                  </div>
                ) : specCode ? (
                  <CodeBlock code={specCode} language="typescript" theme={theme} />
                ) : (
                  <div className="p-5 font-mono text-xs" style={{ color: 'var(--hg-text-2)' }}>
                    {'// Spec file could not be read.'}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* New Flow (AI) Modal */}
      <ModalDialog
        open={newFlowModalOpen}
        title="Create test flow in plain English (BYOK AI)"
        description="AI explores your running app once, compiles a standard tests/*.spec.ts file, and verifies it. All future runs execute at $0 token cost."
        onClose={() => onSetNewFlowModalOpen(false)}
      >
        <div className="space-y-4">
          {!activeProviderConfigured ? (
            <div
              className="rounded-xl border p-3.5 text-xs"
              style={{
                background: 'var(--hg-warn-soft)',
                borderColor: 'var(--hg-warn-border)',
                color: 'var(--hg-text)',
              }}
            >
              No BYOK API key is configured for{' '}
              <strong>{settings?.defaultProvider ?? 'openai'}</strong> yet.{' '}
              <button
                type="button"
                onClick={() => {
                  onSetNewFlowModalOpen(false);
                  onOpenSettings();
                }}
                className="font-semibold underline"
                style={{ color: 'var(--hg-accent-text)' }}
              >
                Configure a key in Settings
              </button>{' '}
              first.
            </div>
          ) : null}

          <div>
            <label
              htmlFor="new-flow-name"
              className="block text-xs font-medium"
              style={{ color: 'var(--hg-text-2)' }}
            >
              Flow name <span style={{ color: 'var(--hg-muted)' }}>(optional)</span>
            </label>
            <input
              id="new-flow-name"
              type="text"
              disabled={creating}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. User Sign In"
              className="hg-input mt-1.5"
            />
          </div>

          <div>
            <label
              htmlFor="new-flow-prompt"
              className="block text-xs font-medium"
              style={{ color: 'var(--hg-text-2)' }}
            >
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
              className="hg-input mt-1.5"
            />
          </div>

          {createLog.length > 0 ? (
            <div
              className="max-h-40 overflow-auto rounded-xl border p-3 font-mono text-[11px] leading-relaxed text-slate-200"
              style={{ background: 'var(--hg-code-bg)', borderColor: 'var(--hg-border-strong)' }}
            >
              {createLog.map((entry) => (
                <div key={entry.id}>• {entry.text}</div>
              ))}
            </div>
          ) : null}

          {createError ? (
            <div
              className="rounded-xl border p-3 text-xs"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              {createError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-[11px]" style={{ color: 'var(--hg-muted)' }}>
              Provider: {settings?.defaultProvider ?? 'openai'} (
              {settings?.defaultModel ?? 'gpt-4o'})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => onSetNewFlowModalOpen(false)}
                className="hg-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newPrompt.trim() || creating}
                onClick={handleCreateFlow}
                className="hg-btn-primary"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                {creating ? 'Exploring & compiling...' : 'Explore & compile test'}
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
            className="hg-input"
          />

          {rewritePreview ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono" style={{ color: 'var(--hg-text)' }}>
                  {rewritePreview.specFile}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{ background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' }}
                >
                  {rewritePreview.aiUsage.totalTokens.toLocaleString()} tokens (
                  {rewritePreview.aiUsage.provider}/{rewritePreview.aiUsage.model})
                </span>
              </div>
              {rewritePreview.unifiedDiff ? (
                <DiffBlock diff={rewritePreview.unifiedDiff} theme={theme} language="typescript" />
              ) : (
                <div
                  className="rounded-xl border p-3 text-xs"
                  style={{
                    background: 'var(--hg-surface-2)',
                    borderColor: 'var(--hg-border)',
                    color: 'var(--hg-text-2)',
                  }}
                >
                  No changes proposed by AI.
                </div>
              )}
            </div>
          ) : null}

          {rewriteError ? (
            <div
              className="rounded-xl border p-3 text-xs"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              {rewriteError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={rewriteLoading || rewriteApplying}
              onClick={() => setEditModalOpen(false)}
              className="hg-btn-secondary"
            >
              Cancel
            </button>
            {!rewritePreview ? (
              <button
                type="button"
                disabled={!editPrompt.trim() || rewriteLoading}
                onClick={handlePreviewRewrite}
                className="hg-btn-primary"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                {rewriteLoading ? 'Generating diff...' : 'Preview AI rewrite'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!rewritePreview.unifiedDiff || rewriteApplying}
                onClick={handleApplyRewrite}
                className="hg-btn-primary"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                {rewriteApplying ? 'Applying & verifying...' : 'Apply & verify ($0 Playwright)'}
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
            className="hg-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleDelete(false)}
            className="hg-btn-secondary"
            style={{ color: 'var(--hg-warn)', borderColor: 'var(--hg-warn-border)' }}
          >
            Remove metadata only
          </button>
          <button
            type="button"
            onClick={() => handleDelete(true)}
            className="hg-btn-primary"
            style={{ background: 'var(--hg-fail)' }}
          >
            Delete flow & spec
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
