import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Code2,
  Compass,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type CreateFlowStreamEvent, streamCreateFlow, updateFlowStepsApi } from '../api';
import { cn } from '../lib/utils';
import type { ResolvedTheme } from '../theme';
import type { FlowItem, ProjectOverview, PublicSettings, RecordedStep, RunRecord } from '../types';
import { CodeBlock } from './CodeBlock';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Textarea } from './ui/textarea';
import { VisualFlowEditor } from './VisualFlowEditor';

interface FlowBuilderViewProps {
  project: ProjectOverview;
  flows: FlowItem[];
  settings: PublicSettings | null;
  theme: ResolvedTheme;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenAuthSettings: () => void;
  onCreated: (flowSlug: string) => void;
  onInspectRun: (runId: string) => void;
  onRunFlow: (slug: string, options?: { headed?: boolean; useAuth?: boolean }) => void;
  onRefresh: () => void;
}

type BuilderPhase = 'idle' | 'exploring' | 'verifying' | 'passed' | 'failed' | 'error';
type BuilderTab = 'visual' | 'code';

function deriveDefaultStartPath(baseURL: string): string {
  if (!baseURL) return '/';
  try {
    const parsed = new URL(baseURL);
    const pathname = parsed.pathname || '/';
    return `${pathname}${parsed.search}${parsed.hash}` || '/';
  } catch {
    return '/';
  }
}

function normalizeFlowNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function slugifyFlowName(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return cleaned || 'flow';
}

export function FlowBuilderView({
  project,
  flows,
  settings,
  theme,
  onBack,
  onOpenSettings,
  onOpenAuthSettings,
  onCreated,
  onInspectRun,
  onRunFlow,
  onRefresh,
}: FlowBuilderViewProps) {
  const baseURL = project.config?.baseURL ?? project.detected?.baseURL ?? '';
  const defaultStartPath = deriveDefaultStartPath(baseURL);
  const authConfigured = Boolean(project.auth?.configured);
  const authExpired = Boolean(project.auth?.configured && project.auth.expired);

  const [name, setName] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [startPath, setStartPath] = useState(defaultStartPath);
  const [prompt, setPrompt] = useState('');
  const [headed, setHeaded] = useState(false);
  const [useAuth, setUseAuth] = useState(true);

  useEffect(() => {
    setStartPath(defaultStartPath);
  }, [defaultStartPath]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const [phase, setPhase] = useState<BuilderPhase>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<RecordedStep[]>([]);
  const [savedSteps, setSavedSteps] = useState<RecordedStep[]>([]);
  const [stepsDirty, setStepsDirty] = useState(false);
  const [savingSteps, setSavingSteps] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState<Array<{ id: number; message: string }>>([]);
  const failIdRef = useRef(0);
  const [liveCode, setLiveCode] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [builderTab, setBuilderTab] = useState<BuilderTab>('visual');
  const stepsRef = useRef<RecordedStep[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{
    slug: string;
    specFile: string;
    stepsCount: number;
    verified: boolean;
    totalTokens: number;
    provider: string;
    model: string;
    verificationRun: RunRecord | null;
    summary: string;
  } | null>(null);

  const trimmedName = name.trim();
  const duplicateFlow = trimmedName
    ? (flows.find(
        (f) =>
          normalizeFlowNameKey(f.name) === normalizeFlowNameKey(trimmedName) ||
          f.slug === slugifyFlowName(trimmedName),
      ) ?? null)
    : null;
  const isJustCreatedName = result !== null && duplicateFlow?.slug === result.slug;
  const showDuplicateError = Boolean(duplicateFlow && !isJustCreatedName);

  const activeProvider = settings?.defaultProvider ?? 'openai';
  const activeModel = settings?.defaultModel ?? 'gpt-4o';
  const providerConfigured = Boolean(
    settings?.providers.find((p) => p.provider === activeProvider)?.configured,
  );
  const isBusy = phase === 'exploring' || phase === 'verifying';

  const resetBuilder = () => {
    setPhase('idle');
    setStatusMessage(null);
    stepsRef.current = [];
    setLiveSteps([]);
    setSavedSteps([]);
    setStepsDirty(false);
    setSaveError(null);
    setFailedAttempts([]);
    setLiveCode('');
    setErrorMessage(null);
    setBuilderTab('visual');
    setResult(null);
  };

  const handleSaveBuilderSteps = async () => {
    if (!result || savingSteps) return;
    setSavingSteps(true);
    setSaveError(null);
    try {
      const res = await updateFlowStepsApi(result.slug, { steps: liveSteps });
      const persisted = res.flow.steps ?? liveSteps;
      stepsRef.current = persisted;
      setLiveSteps(persisted);
      setSavedSteps(persisted);
      setStepsDirty(false);
      setLiveCode(res.specCode);
      setResult((prev) => (prev ? { ...prev, stepsCount: persisted.length } : prev));
      setStatusMessage('Saved & recompiled at $0 tokens.');
      onRefresh();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save steps.');
    } finally {
      setSavingSteps(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('idle');
    setStatusMessage('Stopped flow build — no further AI tokens will be spent.');
    onRefresh();
  };

  const handleStart = async () => {
    if (!prompt.trim() || isBusy) return;
    if (duplicateFlow) {
      nameInputRef.current?.focus();
      return;
    }
    resetBuilder();
    setPhase('exploring');
    const controller = new AbortController();
    abortRef.current = controller;

    await streamCreateFlow(
      {
        prompt: prompt.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        startPath: startPath.trim() || defaultStartPath,
        headed,
        useAuth: authConfigured ? useAuth : false,
        verify: true,
      },
      {
        onEvent: (event: CreateFlowStreamEvent) => {
          if (event.type === 'status' && event.message) {
            setStatusMessage(event.message);
          } else if (event.type === 'step' && event.message) {
            if (event.ok === false) {
              failIdRef.current += 1;
              setFailedAttempts((prev) => [
                ...prev,
                { id: failIdRef.current, message: event.message ?? 'Step failed.' },
              ]);
            } else if (event.step) {
              stepsRef.current = [...stepsRef.current, event.step];
              setLiveSteps(stepsRef.current);
            } else {
              setStatusMessage(event.message);
            }
            if (event.partialCode) {
              setLiveCode(event.partialCode);
            }
          } else if (event.type === 'compiled' && event.message) {
            setStatusMessage(event.message);
            if (event.specCode) {
              setLiveCode(event.specCode);
            }
          } else if (event.type === 'verifying' && event.message) {
            setPhase('verifying');
            setStatusMessage(event.message);
          } else if (event.type === 'done' && event.result) {
            const r = event.result;
            const finalSteps = r.flow.steps ?? stepsRef.current;
            stepsRef.current = finalSteps;
            setLiveSteps(finalSteps);
            setSavedSteps(finalSteps);
            setStepsDirty(false);
            setSaveError(null);
            setLiveCode(r.specCode);
            setResult({
              slug: r.flow.slug,
              specFile: r.flow.specFile,
              stepsCount: finalSteps.length,
              verified: r.verified,
              totalTokens: r.flow.aiUsage?.totalTokens ?? 0,
              provider: r.flow.aiUsage?.provider ?? activeProvider,
              model: r.flow.aiUsage?.model ?? activeModel,
              verificationRun: r.verificationRun,
              summary: r.summary,
            });
            setPhase(r.verified ? 'passed' : 'failed');
            setStatusMessage(
              r.verified
                ? `Verified with plain Playwright ($0) — ${r.flow.specFile} is ready.`
                : `Saved ${r.flow.specFile} (live verification failed — review run details).`,
            );
            onRefresh();
          }
        },
        onError: (msg) => {
          setStatusMessage(null);
          setErrorMessage(msg);
          setPhase('error');
        },
      },
      controller.signal,
    );
    if (abortRef.current === controller) {
      abortRef.current = null;
    }
  };

  const specFilenamePreview =
    result?.specFile ??
    `${project.config?.testDir ?? project.detected?.testDir ?? 'tests'}/${
      (name.trim() || 'new-flow')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'new-flow'
    }.spec.ts`;

  const showPipeline = liveSteps.length > 0 || isBusy || result !== null;
  const liveActivity =
    phase === 'verifying'
      ? 'Verifying generated spec with plain Playwright ($0)...'
      : phase === 'exploring'
        ? liveSteps.length === 0
          ? (statusMessage ?? 'Launching Chromium & loading starting route...')
          : 'Reading live ARIA snapshot for next step...'
        : null;

  return (
    <div className="space-y-5">
      {/* Studio Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="-ml-2 rounded-full text-foreground-2"
          >
            <ArrowLeft aria-hidden="true" />
            Back to flows
          </Button>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="text-[1.5rem] font-bold tracking-tight text-foreground"
          >
            Flow builder
          </h1>
          <p className="text-[0.8125rem] text-foreground-2">
            AI explores <span className="font-mono text-xs">{baseURL}</span> via ARIA snapshots and
            compiles verified Playwright steps live.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-2 rounded-full',
                providerConfigured ? 'bg-success' : 'bg-warning',
              )}
            />
            <span className="font-mono">
              {activeProvider}/{activeModel}
            </span>
          </Button>
        </div>
      </header>

      {!providerConfigured ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[0.8125rem] text-foreground"
          style={{
            background: 'var(--hg-warn-soft)',
            borderColor: 'var(--hg-warn-border)',
          }}
        >
          <span>
            No API key configured for <strong>{activeProvider}</strong> yet. Add a BYOK key to run
            the live browser explorer.
          </span>
          <Button type="button" size="sm" onClick={onOpenSettings}>
            Open Settings
          </Button>
        </div>
      ) : null}

      {/* Full-Page 2-Pane Live Builder */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pane: Composer + Warnings (status strip lives inside the composer card) */}
        <section className="space-y-4 lg:col-span-5">
          <div className="hg-card space-y-4 overflow-hidden p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="builder-flow-name"
                  className="block text-[0.75rem] font-medium text-foreground-2"
                >
                  Flow name <span className="text-muted-foreground">(optional)</span>
                </label>
                <Input
                  ref={nameInputRef}
                  id="builder-flow-name"
                  type="text"
                  disabled={isBusy}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Primary CTA check"
                  aria-invalid={showDuplicateError}
                  aria-describedby={showDuplicateError ? 'builder-flow-name-error' : undefined}
                  className="mt-1 h-8 text-[0.8125rem]"
                />
                {showDuplicateError && duplicateFlow ? (
                  <p
                    id="builder-flow-name-error"
                    className="mt-1.5 flex items-start gap-1.5 text-[0.72rem] leading-snug text-destructive"
                  >
                    <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      A flow named <strong>{duplicateFlow.name}</strong> already exists. Choose a
                      different name.
                    </span>
                  </p>
                ) : isJustCreatedName && duplicateFlow ? (
                  <p className="mt-1.5 text-[0.72rem] leading-snug text-muted-foreground">
                    Saved as <strong>{duplicateFlow.name}</strong> — change the name to create
                    another flow.
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="builder-start-path"
                  className="block text-[0.75rem] font-medium text-foreground-2"
                >
                  Starting route
                </label>
                <Input
                  id="builder-start-path"
                  type="text"
                  disabled={isBusy}
                  value={startPath}
                  onChange={(e) => setStartPath(e.target.value)}
                  placeholder={defaultStartPath}
                  className="mt-1 h-8 font-mono text-[0.8125rem]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="builder-prompt"
                  className="block text-[0.75rem] font-medium text-foreground-2"
                >
                  Describe what to test
                </label>
                <span className="font-mono text-[0.6875rem] text-muted-foreground">⌘↵ to run</span>
              </div>
              <Textarea
                id="builder-prompt"
                rows={4}
                disabled={isBusy}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleStart();
                  }
                }}
                placeholder="Example: Open the homepage, verify the main heading is visible, click Get Started, and assert the next screen loads."
                className="mt-1.5 resize-y text-[0.875rem] leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <label
                  htmlFor="builder-headed"
                  className="inline-flex cursor-pointer items-center gap-2 text-[0.75rem] font-medium text-foreground-2"
                >
                  <Switch
                    id="builder-headed"
                    checked={headed}
                    disabled={isBusy}
                    onCheckedChange={(checked) => setHeaded(checked)}
                    aria-label="Watch live browser"
                  />
                  <span>Watch live browser</span>
                </label>

                {authConfigured ? (
                  <div className="inline-flex items-center gap-2">
                    <label
                      htmlFor="builder-use-auth"
                      className="inline-flex cursor-pointer items-center gap-2 text-[0.75rem] font-medium text-foreground-2"
                    >
                      <Switch
                        id="builder-use-auth"
                        checked={useAuth}
                        disabled={isBusy}
                        onCheckedChange={(checked) => setUseAuth(checked)}
                        aria-label="Use saved login session"
                      />
                      <span>Use saved session</span>
                    </label>
                    {authExpired ? (
                      <button
                        type="button"
                        onClick={onOpenAuthSettings}
                        className="cursor-pointer rounded px-1 py-0.5 text-[0.6875rem] font-medium text-warning underline-offset-2 hover:underline"
                      >
                        Expired
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={onOpenAuthSettings}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[0.75rem] font-medium text-foreground-2 transition hover:text-foreground disabled:opacity-55"
                  >
                    <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Need login? Save session</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isBusy ? (
                  <Button type="button" variant="outline" onClick={handleStop}>
                    <Square aria-hidden="true" className="fill-current" />
                    Stop
                  </Button>
                ) : phase !== 'idle' ? (
                  <Button type="button" variant="outline" onClick={resetBuilder}>
                    <RotateCcw aria-hidden="true" />
                    Reset
                  </Button>
                ) : null}
                <Button
                  type="button"
                  disabled={
                    !prompt.trim() || isBusy || !providerConfigured || Boolean(duplicateFlow)
                  }
                  onClick={handleStart}
                >
                  {isBusy ? (
                    <>
                      <Loader2 aria-hidden="true" className="animate-spin" />
                      {phase === 'verifying' ? 'Verifying ($0)...' : 'Exploring app...'}
                    </>
                  ) : (
                    <>
                      <Compass aria-hidden="true" />
                      Explore & compile
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Slim system status strip (server/app state, never mixed into test steps) */}
            {statusMessage || isBusy ? (
              <div className="-mx-5 -mb-5 flex items-center gap-2.5 border-t border-border bg-secondary px-5 py-3 text-[0.75rem] text-foreground-2">
                {isBusy ? (
                  <Loader2
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-foreground"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      phase === 'failed' || phase === 'error' ? 'bg-destructive' : 'bg-success',
                    )}
                  />
                )}
                <span className="min-w-0 flex-1 break-words">
                  {statusMessage ?? 'Preparing live browser session...'}
                </span>
              </div>
            ) : null}
          </div>

          {errorMessage ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border p-3.5 text-xs leading-relaxed"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-words">{errorMessage}</span>
            </div>
          ) : null}

          {/* Compact failed-attempt warnings (kept quiet beneath any terminal error) */}
          {failedAttempts.length > 0 ? (
            <div
              className="hg-card space-y-2 p-4"
              style={{
                background: 'var(--hg-warn-soft)',
                borderColor: 'var(--hg-warn-border)',
              }}
            >
              <div className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-warning">
                <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {failedAttempts.length} skipped attempt{failedAttempts.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="space-y-1">
                {failedAttempts.map((attempt) => (
                  <li key={attempt.id} className="text-[0.72rem] leading-relaxed text-foreground-2">
                    <span className="break-words">{attempt.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Right Pane: Visual Flow pipeline (centerpiece) | compiled spec code */}
        <section className="lg:col-span-7">
          <div className="hg-card overflow-hidden">
            <Tabs value={builderTab} onValueChange={(value) => setBuilderTab(value as BuilderTab)}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
                <TabsList>
                  <TabsTrigger value="visual">
                    <span>Visual Flow</span>
                    {liveSteps.length > 0 ? (
                      <Badge
                        variant="muted"
                        className="rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] leading-none tabular-nums"
                      >
                        {liveSteps.length}
                      </Badge>
                    ) : null}
                  </TabsTrigger>
                  <TabsTrigger value="code">Code</TabsTrigger>
                </TabsList>

                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-mono text-[0.72rem]">
                    <Code2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-foreground-2" />
                    <span className="truncate font-semibold text-foreground">
                      {specFilenamePreview}
                    </span>
                  </div>

                  {result ? (
                    <Badge
                      variant={result.verified ? 'success' : 'destructive'}
                      className="font-mono"
                    >
                      {result.verified
                        ? `Verified · ${result.totalTokens.toLocaleString()} tokens`
                        : `Verify failed · ${result.totalTokens.toLocaleString()} tokens`}
                    </Badge>
                  ) : isBusy ? (
                    <Badge variant="accent" className="font-mono">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                      {phase === 'verifying' ? 'Verifying ($0)' : 'Live'}
                    </Badge>
                  ) : null}
                </div>
              </div>

              <TabsContent value="visual" className="flex-1">
                {showPipeline ? (
                  <div className="p-5 bg-secondary">
                    <VisualFlowEditor
                      steps={liveSteps}
                      readOnly={isBusy || !result}
                      dirty={stepsDirty}
                      saving={savingSteps}
                      liveActivity={liveActivity}
                      error={saveError}
                      onChange={(next) => {
                        stepsRef.current = next;
                        setLiveSteps(next);
                        setStepsDirty(true);
                        setSaveError(null);
                      }}
                      onSave={handleSaveBuilderSteps}
                      onReset={() => {
                        stepsRef.current = savedSteps;
                        setLiveSteps(savedSteps);
                        setStepsDirty(false);
                        setSaveError(null);
                      }}
                    />
                  </div>
                ) : (
                  <div className="flex min-h-[22rem] flex-col items-center justify-center p-8 text-center bg-secondary">
                    <Layers
                      aria-hidden="true"
                      className="h-6 w-6 opacity-40 text-accent-foreground"
                    />
                    <p className="mt-3 text-[0.875rem] font-medium text-foreground">
                      Your flow pipeline will assemble here live
                    </p>
                    <p className="mt-1 max-w-sm text-[0.75rem] text-foreground-2">
                      Only actions that actually succeed against your live app are added — zero
                      invented routes, zero <code>waitForTimeout</code>, zero LLM tokens on future
                      runs.
                    </p>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="code" className="flex-1">
                {liveCode ? (
                  <CodeBlock
                    code={liveCode}
                    language="typescript"
                    theme={theme}
                    maxHeightClass="max-h-[540px]"
                  />
                ) : (
                  <div className="flex min-h-[22rem] flex-col items-center justify-center p-8 text-center bg-code-surface font-mono text-[0.78rem] text-foreground-2">
                    {'// Compiled Playwright spec will stream here as steps are verified.'}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            {result ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-4 py-3">
                <span className="text-[0.75rem] text-foreground-2">
                  {result.stepsCount} {result.stepsCount === 1 ? 'step' : 'steps'} · compiled once
                  with {result.provider}/{result.model}
                  {stepsDirty ? (
                    <span className="ml-2 font-medium text-warning">· Unsaved edits</span>
                  ) : null}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {result.verificationRun && !result.verified ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:bg-destructive-soft"
                      onClick={() => {
                        if (result.verificationRun) onInspectRun(result.verificationRun.runId);
                      }}
                    >
                      Inspect failure
                      <ArrowUpRight aria-hidden="true" />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onCreated(result.slug)}
                  >
                    Open in Flows
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingSteps}
                    onClick={() =>
                      onRunFlow(result.slug, {
                        headed,
                        useAuth: authConfigured ? useAuth : false,
                      })
                    }
                  >
                    <Play aria-hidden="true" className="fill-current" />
                    Run at $0
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
