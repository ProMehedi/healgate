import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Code2,
  Loader2,
  Play,
  Plus,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  applyRewriteApi,
  deleteFlowApi,
  fetchFlowDetail,
  previewRewriteApi,
  type RewritePreviewResponse,
  updateFlowCodeApi,
  updateFlowStepsApi,
} from '../api';
import { cn } from '../lib/utils';
import type { ResolvedTheme } from '../theme';
import type { FlowItem, PublicSettings, RecordedStep, RunRecord } from '../types';
import { CodeBlock } from './CodeBlock';
import { DiffBlock } from './DiffBlock';
import { ModalDialog } from './ModalDialog';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Textarea } from './ui/textarea';
import { VisualFlowEditor } from './VisualFlowEditor';

interface FlowsViewProps {
  flows: FlowItem[];
  initialSelectedSlug?: string | null;
  settings: PublicSettings | null;
  theme: ResolvedTheme;
  isRunning: boolean;
  runningFlowSlug: string | null;
  liveStatus: string;
  liveLogs: string;
  lastLiveRun: RunRecord | null;
  onClearLogs: () => void;
  onRunFlow: (slug: string, options?: { headed?: boolean }) => void;
  onRunFlows: (slugs?: string[], options?: { headed?: boolean }) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onOpenNewFlow: () => void;
  onInspectRun: (runId: string) => void;
}

type SpecTab = 'visual' | 'code';

export function FlowsView({
  flows,
  initialSelectedSlug,
  settings,
  theme,
  isRunning,
  runningFlowSlug,
  liveStatus,
  liveLogs,
  lastLiveRun,
  onClearLogs,
  onRunFlow,
  onRunFlows,
  onRefresh,
  onNotify,
  onOpenNewFlow,
  onInspectRun,
}: FlowsViewProps) {
  const [selectedSlug, setSelectedSlug] = useState<string | null>(
    initialSelectedSlug ?? flows[0]?.slug ?? null,
  );
  const [checkedSlugs, setCheckedSlugs] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [watchBrowser, setWatchBrowser] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (initialSelectedSlug) {
      setSelectedSlug(initialSelectedSlug);
    }
  }, [initialSelectedSlug]);

  // Keep batch selection in sync when flows are added, removed, or projects switch.
  useEffect(() => {
    const valid = new Set(flows.map((f) => f.slug));
    setCheckedSlugs((prev) => {
      const next = prev.filter((slug) => valid.has(slug));
      return next.length === prev.length ? prev : next;
    });
  }, [flows]);

  const [specCode, setSpecCode] = useState<string | null>(null);
  const [loadingCode, setLoadingCode] = useState(false);

  const [specTab, setSpecTab] = useState<SpecTab>('code');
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

  const isRunningThisFlow =
    isRunning && (runningFlowSlug === null || runningFlowSlug === activeSlug);
  const isRunningBatch = isRunning && runningFlowSlug === null;
  const liveOutputMatchesSelected =
    activeSlug !== null &&
    (runningFlowSlug === activeSlug ||
      ((isRunning || lastLiveRun === null) && runningFlowSlug === null) ||
      lastLiveRun?.flowSlug === activeSlug ||
      lastLiveRun?.specFilter === null ||
      Boolean(lastLiveRun?.flowSlugs?.includes(activeSlug)) ||
      (selectedFlow !== null &&
        (lastLiveRun?.specFilter === selectedFlow.specFile ||
          Boolean(lastLiveRun?.specFilters?.includes(selectedFlow.specFile)))));
  const showLiveConsole =
    liveOutputMatchesSelected &&
    (isRunning || Boolean(liveLogs) || Boolean(liveStatus) || lastLiveRun !== null);

  const checkedSet = new Set(checkedSlugs);
  const filteredSelectedCount = filteredFlows.filter((f) => checkedSet.has(f.slug)).length;
  const allFilteredSelected =
    filteredFlows.length > 0 && filteredSelectedCount === filteredFlows.length;
  const someFilteredSelected =
    filteredSelectedCount > 0 && filteredSelectedCount < filteredFlows.length;

  const toggleCheckedSlug = (slug: string, nextChecked: boolean) => {
    setCheckedSlugs((prev) => {
      if (nextChecked) {
        return prev.includes(slug) ? prev : [...prev, slug];
      }
      return prev.filter((s) => s !== slug);
    });
  };

  const toggleSelectAllFiltered = (nextChecked: boolean) => {
    const filteredSlugs = filteredFlows.map((f) => f.slug);
    setCheckedSlugs((prev) => {
      if (nextChecked) {
        return Array.from(new Set([...prev, ...filteredSlugs]));
      }
      const remove = new Set(filteredSlugs);
      return prev.filter((s) => !remove.has(s));
    });
  };

  useEffect(() => {
    if (logRef.current && isRunning && liveLogs.length > 0) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [liveLogs, isRunning]);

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
            className="text-[1.5rem] font-bold tracking-tight text-foreground"
          >
            Test flows
          </h1>
          <p className="mt-0.5 text-[0.8125rem] text-foreground-2">
            Standard Playwright specs compiled once by AI or authored manually — all run at $0
            tokens.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {flows.length > 0 ? (
            <Button
              type="button"
              variant={checkedSlugs.length > 0 ? 'default' : 'outline'}
              disabled={isRunning}
              onClick={() =>
                onRunFlows(checkedSlugs.length > 0 ? checkedSlugs : undefined, {
                  headed: watchBrowser,
                })
              }
            >
              {isRunningBatch ? (
                <>
                  <Loader2 aria-hidden="true" className="animate-spin" />
                  Running...
                </>
              ) : checkedSlugs.length > 0 ? (
                <>
                  <Play aria-hidden="true" className="fill-current" />
                  Run selected ({checkedSlugs.length}) · $0
                </>
              ) : (
                <>
                  <Play aria-hidden="true" className="fill-current" />
                  Run all ({flows.length}) · $0
                </>
              )}
            </Button>
          ) : null}

          <Button
            type="button"
            variant={checkedSlugs.length > 0 ? 'outline' : 'default'}
            onClick={onOpenNewFlow}
          >
            <Plus aria-hidden="true" />
            New flow (AI)
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left column: Searchable Flows List */}
        <aside className="space-y-3 lg:col-span-4">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter flows..."
              aria-label="Filter test flows"
              className="h-8 pl-9 text-[0.8125rem]"
            />
          </div>

          {filteredFlows.length > 1 || checkedSlugs.length > 0 ? (
            <div className="flex items-center justify-between gap-2 px-1 text-[0.72rem] text-muted-foreground">
              <label
                htmlFor="flows-select-all"
                className="inline-flex cursor-pointer items-center gap-2 font-medium text-foreground-2"
              >
                <Checkbox
                  id="flows-select-all"
                  disabled={isRunning}
                  checked={
                    allFilteredSelected ? true : someFilteredSelected ? 'indeterminate' : false
                  }
                  onCheckedChange={(checked) => toggleSelectAllFiltered(checked === true)}
                />
                <span>
                  {checkedSlugs.length > 0
                    ? `${checkedSlugs.length} selected`
                    : `Select all (${filteredFlows.length})`}
                </span>
              </label>
              {checkedSlugs.length > 0 ? (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setCheckedSlugs([])}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[0.72rem] font-medium text-foreground-2 transition hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  Clear
                </button>
              ) : null}
            </div>
          ) : null}

          {filteredFlows.length === 0 ? (
            <div className="rounded-xl border border-dashed p-6 text-center text-[0.75rem] text-foreground-2">
              {flows.length === 0
                ? 'No test flows found yet. Open Flow Builder to create one in plain English.'
                : 'No flows match your search.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredFlows.map((flow) => {
                const active = selectedFlow?.slug === flow.slug;
                const isChecked = checkedSet.has(flow.slug);
                return (
                  <div
                    key={flow.slug}
                    className={cn(
                      'flex items-start gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs transition-all hover:border-border-strong',
                      active
                        ? 'border-ring bg-accent'
                        : isChecked
                          ? 'border-ring/50 bg-secondary'
                          : 'border-border',
                    )}
                  >
                    {flows.length > 1 ? (
                      <Checkbox
                        checked={isChecked}
                        disabled={isRunning}
                        onCheckedChange={(checked) =>
                          toggleCheckedSlug(flow.slug, checked === true)
                        }
                        aria-label={`Select ${flow.name} for batch run`}
                        className="mt-0.5 shrink-0"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setSelectedSlug(flow.slug)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'truncate text-[0.875rem] font-semibold',
                            active ? 'text-accent-foreground' : 'text-foreground',
                          )}
                        >
                          {flow.name}
                        </span>
                        {flow.lastRunStatus === 'passed' ? (
                          <CheckCircle2
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-success"
                          />
                        ) : flow.lastRunStatus ? (
                          <XCircle
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-destructive"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full bg-border-strong"
                          />
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[0.6875rem]">
                        <span className="truncate font-mono text-foreground-2">
                          {flow.specFile}
                        </span>
                        <Badge variant="secondary" className="shrink-0 px-1.5 py-0.5">
                          {flow.createdBy === 'ai' ? 'AI compiled' : 'Manual'}
                        </Badge>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right column: Selected Flow Details + Syntax-Highlighted Playwright Code */}
        <section className="lg:col-span-8">
          {!selectedFlow ? (
            <div className="hg-card flex h-64 items-center justify-center text-sm text-foreground-2">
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
                    <h2 className="text-base font-bold text-foreground">{selectedFlow.name}</h2>
                    <Badge variant="success" className="font-mono">
                      $0 / run
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-foreground-2">
                    {selectedFlow.specFile}
                  </p>
                  {selectedFlow.prompt ? (
                    <p className="mt-2.5 rounded-lg border border-border bg-secondary px-3 py-2 text-xs text-foreground">
                      <span className="font-semibold text-foreground-2">Prompt: </span>
                      {selectedFlow.prompt}
                    </p>
                  ) : null}
                  {selectedFlow.aiUsage ? (
                    <p className="mt-2 text-[0.6875rem] text-muted-foreground">
                      Last AI edit: {selectedFlow.aiUsage.provider}/{selectedFlow.aiUsage.model} (
                      {selectedFlow.aiUsage.totalTokens.toLocaleString()} tokens). Future runs cost
                      0 tokens.
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="flows-watch-browser"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-[0.75rem] font-medium text-foreground-2"
                  >
                    <Switch
                      id="flows-watch-browser"
                      checked={watchBrowser}
                      disabled={isRunning}
                      onCheckedChange={(checked) => setWatchBrowser(checked)}
                      aria-label="Watch browser while running flow"
                    />
                    <span>Watch browser</span>
                  </label>
                  <Button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onRunFlow(selectedFlow.slug, { headed: watchBrowser })}
                  >
                    {isRunningThisFlow ? (
                      <>
                        <Loader2 aria-hidden="true" className="animate-spin" />
                        Running...
                      </>
                    ) : (
                      <>
                        <Play aria-hidden="true" className="fill-current" />
                        Run ($0)
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditPrompt('');
                      setRewritePreview(null);
                      setRewriteError(null);
                      setEditModalOpen(true);
                    }}
                  >
                    <Sparkles aria-hidden="true" className="text-accent-foreground" />
                    Edit with AI
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setDeleteConfirmOpen(true)}
                    aria-label="Delete flow"
                    className="text-destructive hover:bg-destructive-soft"
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {showLiveConsole ? (
                <div
                  className="border-b"
                  style={{
                    borderColor: 'var(--hg-border)',
                    background: 'var(--hg-code-bg)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-[0.75rem] text-slate-200">
                      {isRunning ? (
                        <Loader2
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-400"
                        />
                      ) : lastLiveRun?.status === 'passed' ? (
                        <CheckCircle2
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                        />
                      ) : lastLiveRun ? (
                        <XCircle
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 text-rose-400"
                        />
                      ) : (
                        <Terminal
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 text-indigo-400"
                        />
                      )}
                      <span className="truncate">{liveStatus || 'Playwright output'}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="font-mono text-[0.6875rem] text-emerald-400">0 tokens</span>
                      {!isRunning && lastLiveRun ? (
                        <button
                          type="button"
                          onClick={() => onInspectRun(lastLiveRun.runId)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[0.7rem] font-medium text-slate-100 transition hover:bg-white/10"
                        >
                          Inspect run
                          <ArrowUpRight aria-hidden="true" className="h-3 w-3" />
                        </button>
                      ) : null}
                      {!isRunning ? (
                        <button
                          type="button"
                          onClick={onClearLogs}
                          aria-label="Dismiss run output"
                          className="cursor-pointer rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                        >
                          <X aria-hidden="true" className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <pre
                    ref={logRef}
                    className="max-h-56 overflow-auto px-4 py-3 font-mono text-[0.73rem] leading-relaxed text-slate-300 [overscroll-behavior:contain]"
                  >
                    {liveLogs ||
                      (isRunning
                        ? 'Launching Playwright browser...'
                        : '(no console output captured)')}
                  </pre>
                </div>
              ) : null}

              <Tabs
                value={specTab}
                onValueChange={(value) => {
                  setSaveError(null);
                  if (value === 'visual') setCodeEditing(false);
                  setSpecTab(value as SpecTab);
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-2.5 text-xs text-foreground-2">
                  <TabsList>
                    <TabsTrigger value="visual">
                      <span>Visual Flow</span>
                      {draftSteps.length > 0 ? (
                        <Badge
                          variant="muted"
                          className="rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] leading-none tabular-nums"
                        >
                          {draftSteps.length}
                        </Badge>
                      ) : null}
                    </TabsTrigger>
                    <TabsTrigger value="code">Code</TabsTrigger>
                  </TabsList>

                  <div className="flex items-center gap-3">
                    {specTab === 'code' && !codeEditing && specCode ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setCodeDraft(specCode);
                          setSaveError(null);
                          setCodeEditing(true);
                        }}
                      >
                        <Code2 aria-hidden="true" />
                        Edit code
                      </Button>
                    ) : null}
                    <span className="font-mono">
                      {selectedFlow.existsOnDisk ? 'On disk' : 'Missing on disk'}
                    </span>
                  </div>
                </div>

                <TabsContent value="visual" className="flex-1">
                  {baselineSteps.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 p-8 text-center bg-secondary">
                      <p className="max-w-md text-[0.8125rem] text-foreground-2">
                        This spec was authored or edited directly in TypeScript. Edit it directly in
                        the Code tab at $0 tokens, or generate a visual flow in Flow Builder.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSpecTab('code');
                          if (specCode) {
                            setCodeDraft(specCode);
                            setCodeEditing(true);
                          }
                        }}
                      >
                        <Code2 aria-hidden="true" />
                        Edit in Code tab
                      </Button>
                    </div>
                  ) : (
                    <div className="p-5 bg-secondary">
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
                  )}
                </TabsContent>

                <TabsContent value="code" className="flex-1">
                  {codeEditing ? (
                    <div className="space-y-3 p-4" style={{ background: 'var(--hg-code-surface)' }}>
                      <Textarea
                        value={codeDraft}
                        aria-invalid={Boolean(saveError)}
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
                        className="resize-y font-mono text-[0.78rem] leading-[1.65]"
                      />
                      {saveError ? (
                        <div
                          role="alert"
                          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive"
                        >
                          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                          <span className="break-words">{saveError}</span>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[0.6875rem] text-muted-foreground">
                          ⌘S to save · plain TypeScript ($0)
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={savingCode}
                            onClick={() => {
                              setCodeEditing(false);
                              setSaveError(null);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button type="button" disabled={savingCode} onClick={handleSaveCode}>
                            {savingCode ? 'Saving...' : 'Save code ($0)'}
                          </Button>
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
                </TabsContent>
              </Tabs>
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
            <span className="font-mono text-foreground-2">{selectedFlow?.specFile}</span>
            <Badge variant="muted" className="font-mono">
              {settings?.defaultProvider ?? 'openai'}/{settings?.defaultModel ?? 'gpt-4o'}
            </Badge>
          </div>

          <Textarea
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
          />

          {rewritePreview ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">Proposed unified diff</span>
                <Badge variant="accent" className="font-mono">
                  {rewritePreview.aiUsage.totalTokens.toLocaleString()} tokens (
                  {rewritePreview.aiUsage.provider}/{rewritePreview.aiUsage.model})
                </Badge>
              </div>
              {rewritePreview.unifiedDiff ? (
                <DiffBlock
                  diff={rewritePreview.unifiedDiff}
                  theme={theme}
                  language="typescript"
                  maxHeightClass="max-h-80"
                />
              ) : (
                <div className="rounded-xl border border-border bg-secondary p-3 text-xs text-foreground-2">
                  No changes proposed by AI.
                </div>
              )}
            </div>
          ) : null}

          {rewriteError ? (
            <div
              role="alert"
              className="space-y-2.5 rounded-xl border border-destructive/30 bg-destructive-soft p-3.5 text-xs text-destructive"
            >
              <p className="break-words leading-relaxed">{rewriteError.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                {rewriteError.runId ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    onClick={() => {
                      setEditModalOpen(false);
                      if (rewriteError.runId) onInspectRun(rewriteError.runId);
                    }}
                  >
                    Inspect failed run
                    <ArrowUpRight aria-hidden="true" />
                  </Button>
                ) : null}
                {rewriteError.canSaveDraft ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={rewriteApplying}
                    onClick={() => handleApplyRewrite({ skipVerify: true })}
                  >
                    Save draft anyway (skip verify)
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={rewriteLoading || rewriteApplying}
              onClick={() => setEditModalOpen(false)}
            >
              Cancel
            </Button>
            {!rewritePreview ? (
              <Button
                type="button"
                disabled={!editPrompt.trim() || rewriteLoading}
                onClick={handlePreviewRewrite}
              >
                <Sparkles aria-hidden="true" />
                {rewriteLoading ? 'Generating diff...' : 'Preview AI rewrite'}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={!rewritePreview.unifiedDiff || rewriteApplying}
                onClick={() => handleApplyRewrite()}
              >
                <Sparkles aria-hidden="true" />
                {rewriteApplying ? 'Applying & verifying...' : 'Apply & verify ($0 Playwright)'}
              </Button>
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
          <Button
            type="button"
            variant="outline"
            autoFocus
            onClick={() => setDeleteConfirmOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            className="text-warning"
            onClick={() => handleDelete(false)}
          >
            Remove metadata only
          </Button>
          <Button type="button" variant="destructive" onClick={() => handleDelete(true)}>
            Delete flow & spec
          </Button>
        </div>
      </ModalDialog>
    </div>
  );
}
