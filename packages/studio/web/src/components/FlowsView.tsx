import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Code2,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyRewriteApi,
  deleteFlowApi,
  fetchFlowDetail,
  previewRewriteApi,
  type RewritePreviewResponse,
  updateFlowCodeApi,
  updateFlowStepsApi,
} from '../api';
import type { ResolvedTheme } from '../theme';
import type { FlowItem, PublicSettings, RecordedStep } from '../types';
import { CodeBlock } from './CodeBlock';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';
import { VisualFlowEditor } from './VisualFlowEditor';

interface FlowsViewProps {
  flows: FlowItem[];
  initialSelectedSlug?: string | null;
  settings: PublicSettings | null;
  theme: ResolvedTheme;
  isRunning: boolean;
  onRunFlow: (slug: string) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onOpenNewFlow: () => void;
  onInspectRun: (runId: string) => void;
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
  onOpenNewFlow,
  onInspectRun,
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

  const [specTab, setSpecTab] = useState<'visual' | 'code'>('code');
  const [baselineSteps, setBaselineSteps] = useState<RecordedStep[]>([]);
  const [draftSteps, setDraftSteps] = useState<RecordedStep[]>([]);
  const [stepsDirty, setStepsDirty] = useState(false);
  const [savingSteps, setSavingSteps] = useState(false);
  const [codeEditing, setCodeEditing] = useState(false);
  const [codeDraft, setCodeDraft] = useState('');
  const [savingCode, setSavingCode] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [rewritePreview, setRewritePreview] = useState<RewritePreviewResponse['preview'] | null>(
    null,
  );
  const [rewriteLoading, setRewriteLoading] = useState(false);
  const [rewriteApplying, setRewriteApplying] = useState(false);
  const [rewriteError, setRewriteError] = useState<{
    message: string;
    runId?: string;
    canSaveDraft?: boolean;
  } | null>(null);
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
      setBaselineSteps([]);
      setDraftSteps([]);
      setStepsDirty(false);
      setCodeEditing(false);
      setSaveError(null);
      setSpecTab('code');
      return;
    }
    let cancelled = false;
    setLoadingCode(true);
    setSaveError(null);
    fetchFlowDetail(activeSlug)
      .then((res) => {
        if (cancelled) return;
        setSpecCode(res.specCode);
        const steps = res.flow.steps ?? [];
        setBaselineSteps(steps);
        setDraftSteps(steps);
        setStepsDirty(false);
        setCodeEditing(false);
        setSpecTab(steps.length > 0 ? 'visual' : 'code');
      })
      .catch(() => {
        if (cancelled) return;
        setSpecCode(null);
        setBaselineSteps([]);
        setDraftSteps([]);
        setStepsDirty(false);
        setSpecTab('code');
      })
      .finally(() => {
        if (!cancelled) setLoadingCode(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  const handleSaveSteps = async () => {
    if (!selectedFlow || savingSteps) return;
    setSavingSteps(true);
    setSaveError(null);
    try {
      const res = await updateFlowStepsApi(selectedFlow.slug, { steps: draftSteps });
      const persisted = res.flow.steps ?? draftSteps;
      setSpecCode(res.specCode);
      setBaselineSteps(persisted);
      setDraftSteps(persisted);
      setStepsDirty(false);
      onNotify('Saved & recompiled at $0 tokens.');
      onRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save steps.';
      setSaveError(msg);
      onNotify(msg);
    } finally {
      setSavingSteps(false);
    }
  };

  const handleResetSteps = () => {
    setDraftSteps(baselineSteps);
    setStepsDirty(false);
    setSaveError(null);
  };

  const handleSaveCode = async () => {
    if (!selectedFlow || savingCode) return;
    setSavingCode(true);
    setSaveError(null);
    try {
      const res = await updateFlowCodeApi(selectedFlow.slug, codeDraft);
      setSpecCode(res.specCode);
      setCodeEditing(false);
      setBaselineSteps([]);
      setDraftSteps([]);
      setStepsDirty(false);
      setSpecTab('code');
      onNotify('Saved code at $0 tokens.');
      onRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save code.';
      setSaveError(msg);
      onNotify(msg);
    } finally {
      setSavingCode(false);
    }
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
      setRewriteError({
        message: err instanceof Error ? err.message : 'Failed to generate AI rewrite preview.',
      });
    } finally {
      setRewriteLoading(false);
    }
  };

  const handleApplyRewrite = async (options?: { skipVerify?: boolean }) => {
    if (!selectedFlow || !rewritePreview || rewriteApplying) return;
    setRewriteApplying(true);
    setRewriteError(null);
    try {
      const res = await applyRewriteApi(selectedFlow.slug, {
        beforeContent: rewritePreview.beforeContent,
        afterContent: rewritePreview.afterContent,
        instruction: editPrompt.trim(),
        verify: !options?.skipVerify,
      });
      onNotify(res.result.message);
      if (res.result.applied) {
        setSpecCode(rewritePreview.afterContent);
        // Raw code changed outside the step compiler — visual steps are stale.
        setBaselineSteps([]);
        setDraftSteps([]);
        setStepsDirty(false);
        setCodeEditing(false);
        setSpecTab('code');
        setEditModalOpen(false);
        setRewritePreview(null);
        setEditPrompt('');
        onRefresh();
      } else {
        setRewriteError({
          message: res.result.failureSummary
            ? `Verification failed: ${res.result.failureSummary}. Rolled back ${res.result.specFile} byte-for-byte.`
            : res.result.message,
          runId: res.result.verificationRun?.runId,
          canSaveDraft: true,
        });
        onRefresh();
      }
    } catch (err: unknown) {
      setRewriteError({
        message: err instanceof Error ? err.message : 'Failed to apply AI rewrite.',
      });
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

        <button type="button" onClick={onOpenNewFlow} className="hg-btn-primary">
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
                ? 'No test flows found yet. Open Flow Builder to create one in plain English.'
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

        {/* Right column: Selected Flow Details + Syntax-Highlighted Playwright Code */}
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
                      Last AI edit: {selectedFlow.aiUsage.provider}/{selectedFlow.aiUsage.model} (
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

              <div>
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 text-xs"
                  style={{
                    background: 'var(--hg-surface)',
                    borderColor: 'var(--hg-border)',
                    color: 'var(--hg-text-2)',
                  }}
                >
                  <div
                    className="inline-flex items-center gap-0.5 rounded-lg border p-0.5"
                    style={{ borderColor: 'var(--hg-border)', background: 'var(--hg-surface-2)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCodeEditing(false);
                        setSaveError(null);
                        setSpecTab('visual');
                      }}
                      aria-pressed={specTab === 'visual'}
                      className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition"
                      style={{
                        background: specTab === 'visual' ? 'var(--hg-surface)' : 'transparent',
                        color: specTab === 'visual' ? 'var(--hg-text)' : 'var(--hg-text-2)',
                      }}
                    >
                      <span>Visual Flow</span>
                      {draftSteps.length > 0 ? (
                        <span
                          className="rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] leading-none tabular-nums"
                          style={{
                            background: 'var(--hg-surface-2)',
                            color: 'var(--hg-text-2)',
                          }}
                        >
                          {draftSteps.length}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSaveError(null);
                        setSpecTab('code');
                      }}
                      aria-pressed={specTab === 'code'}
                      className="rounded-md px-2.5 py-1 font-semibold transition"
                      style={{
                        background: specTab === 'code' ? 'var(--hg-surface)' : 'transparent',
                        color: specTab === 'code' ? 'var(--hg-text)' : 'var(--hg-text-2)',
                      }}
                    >
                      Code
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    {specTab === 'code' && !codeEditing && specCode ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCodeDraft(specCode);
                          setSaveError(null);
                          setCodeEditing(true);
                        }}
                        className="hg-btn-secondary !min-h-0 !px-2.5 !py-1 !text-[0.6875rem]"
                      >
                        <Code2 aria-hidden="true" className="h-3 w-3" />
                        Edit code
                      </button>
                    ) : null}
                    <span className="font-mono">
                      {selectedFlow.existsOnDisk ? 'On disk' : 'Missing on disk'}
                    </span>
                  </div>
                </div>

                {specTab === 'visual' ? (
                  baselineSteps.length === 0 ? (
                    <div
                      className="flex flex-col items-center justify-center gap-3 p-8 text-center"
                      style={{ background: 'var(--hg-surface-2)' }}
                    >
                      <p
                        className="max-w-md text-[0.8125rem]"
                        style={{ color: 'var(--hg-text-2)' }}
                      >
                        This spec was authored or edited directly in TypeScript. Edit it directly in
                        the Code tab at $0 tokens, or generate a visual flow in Flow Builder.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSpecTab('code');
                          if (specCode) {
                            setCodeDraft(specCode);
                            setCodeEditing(true);
                          }
                        }}
                        className="hg-btn-secondary !text-[0.75rem]"
                      >
                        <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
                        Edit in Code tab
                      </button>
                    </div>
                  ) : (
                    <div className="p-5" style={{ background: 'var(--hg-surface-2)' }}>
                      <VisualFlowEditor
                        key={selectedFlow.slug}
                        steps={draftSteps}
                        dirty={stepsDirty}
                        saving={savingSteps}
                        error={saveError}
                        onChange={(next) => {
                          setDraftSteps(next);
                          setStepsDirty(true);
                          setSaveError(null);
                        }}
                        onSave={handleSaveSteps}
                        onReset={handleResetSteps}
                      />
                    </div>
                  )
                ) : codeEditing ? (
                  <div className="space-y-3 p-4" style={{ background: 'var(--hg-code-surface)' }}>
                    <textarea
                      value={codeDraft}
                      onChange={(e) => {
                        setCodeDraft(e.target.value);
                        setSaveError(null);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                          e.preventDefault();
                          handleSaveCode();
                        }
                      }}
                      rows={18}
                      spellCheck={false}
                      aria-label="Playwright spec code"
                      className="w-full resize-y rounded-lg border p-3 font-mono text-[0.78rem] leading-[1.65]"
                      style={{
                        background: 'var(--hg-surface)',
                        borderColor: saveError ? 'var(--hg-fail)' : 'var(--hg-border-strong)',
                        color: 'var(--hg-text)',
                      }}
                    />
                    {saveError ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                        style={{
                          background: 'var(--hg-fail-soft)',
                          borderColor: 'var(--hg-fail-border)',
                          color: 'var(--hg-fail)',
                        }}
                      >
                        <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                        <span className="break-words">{saveError}</span>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="font-mono text-[0.6875rem]"
                        style={{ color: 'var(--hg-muted)' }}
                      >
                        ⌘S to save · plain TypeScript ($0)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingCode}
                          onClick={() => {
                            setCodeEditing(false);
                            setSaveError(null);
                          }}
                          className="hg-btn-secondary"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingCode}
                          onClick={handleSaveCode}
                          className="hg-btn-primary"
                        >
                          {savingCode ? 'Saving...' : 'Save code ($0)'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : loadingCode ? (
                  <div
                    className="p-5 font-mono text-xs"
                    style={{ background: 'var(--hg-code-surface)', color: 'var(--hg-text-2)' }}
                  >
                    Loading spec code...
                  </div>
                ) : specCode ? (
                  <CodeBlock code={specCode} language="typescript" theme={theme} />
                ) : (
                  <div
                    className="p-5 font-mono text-xs"
                    style={{ background: 'var(--hg-code-surface)', color: 'var(--hg-text-2)' }}
                  >
                    {'// Spec file could not be read.'}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Edit with AI Modal (wider, rich failure details + Save draft escape hatch) */}
      <ModalDialog
        open={editModalOpen}
        maxWidthClass="max-w-3xl"
        title={`Edit "${selectedFlow?.name ?? ''}" with AI`}
        description="Note: text rewrite doesn't open the browser — to explore live routes and verify real locators, use Flow Builder. Failed verifications roll back automatically."
        onClose={() => {
          if (!rewriteLoading && !rewriteApplying) setEditModalOpen(false);
        }}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono" style={{ color: 'var(--hg-text-2)' }}>
              {selectedFlow?.specFile}
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem]"
              style={{ background: 'var(--hg-surface-2)', color: 'var(--hg-text-2)' }}
            >
              {settings?.defaultProvider ?? 'openai'}/{settings?.defaultModel ?? 'gpt-4o'}
            </span>
          </div>

          <textarea
            // biome-ignore lint/a11y/noAutofocus: Native modal dialog initial focus on primary field
            autoFocus
            rows={3}
            disabled={rewriteLoading || rewriteApplying}
            value={editPrompt}
            onChange={(e) => {
              setEditPrompt(e.target.value);
              if (rewritePreview) setRewritePreview(null);
              if (rewriteError) setRewriteError(null);
            }}
            placeholder='Example: "Also assert that the main heading is visible and click Get Started."'
            className="hg-input"
          />

          {rewritePreview ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: 'var(--hg-text)' }}>
                  Proposed unified diff
                </span>
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                  style={{ background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' }}
                >
                  {rewritePreview.aiUsage.totalTokens.toLocaleString()} tokens (
                  {rewritePreview.aiUsage.provider}/{rewritePreview.aiUsage.model})
                </span>
              </div>
              {rewritePreview.unifiedDiff ? (
                <DiffBlock
                  diff={rewritePreview.unifiedDiff}
                  theme={theme}
                  language="typescript"
                  maxHeightClass="max-h-80"
                />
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
              role="alert"
              className="space-y-2.5 rounded-xl border p-3.5 text-xs"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              <p className="break-words leading-relaxed">{rewriteError.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                {rewriteError.runId ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditModalOpen(false);
                      if (rewriteError.runId) onInspectRun(rewriteError.runId);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-semibold transition hover:opacity-85"
                    style={{
                      background: 'var(--hg-surface)',
                      borderColor: 'var(--hg-fail-border)',
                      color: 'var(--hg-fail)',
                    }}
                  >
                    Inspect failed run
                    <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                ) : null}
                {rewriteError.canSaveDraft ? (
                  <button
                    type="button"
                    disabled={rewriteApplying}
                    onClick={() => handleApplyRewrite({ skipVerify: true })}
                    className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-medium transition hover:opacity-85"
                    style={{
                      background: 'var(--hg-surface)',
                      borderColor: 'var(--hg-border-strong)',
                      color: 'var(--hg-text)',
                    }}
                  >
                    Save draft anyway (skip verify)
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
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
                onClick={() => handleApplyRewrite()}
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
