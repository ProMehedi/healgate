import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Code2,
  Compass,
  Eye,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { type CreateFlowStreamEvent, streamCreateFlow, updateFlowStepsApi } from '../api';
import type { ResolvedTheme } from '../theme';
import type { ProjectOverview, PublicSettings, RecordedStep, RunRecord } from '../types';
import { CodeBlock } from './CodeBlock';
import { VisualFlowEditor } from './VisualFlowEditor';

interface FlowBuilderViewProps {
  project: ProjectOverview;
  settings: PublicSettings | null;
  theme: ResolvedTheme;
  onBack: () => void;
  onOpenSettings: () => void;
  onCreated: (flowSlug: string) => void;
  onInspectRun: (runId: string) => void;
  onRunFlow: (slug: string) => void;
  onRefresh: () => void;
}

type BuilderPhase = 'idle' | 'exploring' | 'verifying' | 'passed' | 'failed' | 'error';

export function FlowBuilderView({
  project,
  settings,
  theme,
  onBack,
  onOpenSettings,
  onCreated,
  onInspectRun,
  onRunFlow,
  onRefresh,
}: FlowBuilderViewProps) {
  const [name, setName] = useState('');
  const [startPath, setStartPath] = useState('/');
  const [prompt, setPrompt] = useState('');
  const [headed, setHeaded] = useState(false);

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
  const [builderTab, setBuilderTab] = useState<'visual' | 'code'>('visual');
  const stepsRef = useRef<RecordedStep[]>([]);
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

  const handleStart = async () => {
    if (!prompt.trim() || isBusy) return;
    resetBuilder();
    setPhase('exploring');

    await streamCreateFlow(
      {
        prompt: prompt.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        startPath: startPath.trim() || '/',
        headed,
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
    );
  };

  const baseURL = project.config?.baseURL ?? project.detected.baseURL;
  const specFilenamePreview =
    result?.specFile ??
    `${project.config?.testDir ?? project.detected.testDir}/${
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
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[0.75rem] font-medium transition hover:underline"
            style={{ color: 'var(--hg-text-2)' }}
          >
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to flows
          </button>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="text-[1.5rem] font-bold tracking-tight"
            style={{ color: 'var(--hg-text)' }}
          >
            Flow builder
          </h1>
          <p className="text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
            AI explores <span className="font-mono text-xs">{baseURL}</span> via ARIA snapshots and
            compiles verified Playwright steps live.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="hg-btn-secondary !text-[0.75rem]"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ background: providerConfigured ? 'var(--hg-pass)' : 'var(--hg-warn)' }}
            />
            <span className="font-mono">
              {activeProvider}/{activeModel}
            </span>
          </button>
        </div>
      </header>

      {!providerConfigured ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[0.8125rem]"
          style={{
            background: 'var(--hg-warn-soft)',
            borderColor: 'var(--hg-warn-border)',
            color: 'var(--hg-text)',
          }}
        >
          <span>
            No API key configured for <strong>{activeProvider}</strong> yet. Add a BYOK key to run
            the live browser explorer.
          </span>
          <button type="button" onClick={onOpenSettings} className="hg-btn-primary">
            Open Settings
          </button>
        </div>
      ) : null}

      {/* Full-Page 2-Pane Live Builder */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pane: Composer + Slim Status + Warnings */}
        <section className="space-y-4 lg:col-span-5">
          <div className="hg-card space-y-4 p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="builder-flow-name"
                  className="block text-[0.75rem] font-medium"
                  style={{ color: 'var(--hg-text-2)' }}
                >
                  Flow name <span style={{ color: 'var(--hg-muted)' }}>(optional)</span>
                </label>
                <input
                  id="builder-flow-name"
                  type="text"
                  disabled={isBusy}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Primary CTA check"
                  className="hg-input mt-1 !py-1.5 !text-[0.8125rem]"
                />
              </div>

              <div>
                <label
                  htmlFor="builder-start-path"
                  className="block text-[0.75rem] font-medium"
                  style={{ color: 'var(--hg-text-2)' }}
                >
                  Starting route
                </label>
                <input
                  id="builder-start-path"
                  type="text"
                  disabled={isBusy}
                  value={startPath}
                  onChange={(e) => setStartPath(e.target.value)}
                  placeholder="/"
                  className="hg-input mt-1 !py-1.5 font-mono !text-[0.8125rem]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="builder-prompt"
                  className="block text-[0.75rem] font-medium"
                  style={{ color: 'var(--hg-text-2)' }}
                >
                  Describe what to test
                </label>
                <span className="font-mono text-[0.6875rem]" style={{ color: 'var(--hg-muted)' }}>
                  ⌘↵ to run
                </span>
              </div>
              <textarea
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
                className="hg-input mt-1.5 resize-y !text-[0.875rem] leading-relaxed"
              />
            </div>

            <div
              className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5"
              style={{ borderColor: 'var(--hg-border)' }}
            >
              <label
                className="inline-flex cursor-pointer items-center gap-2 text-[0.75rem] font-medium"
                style={{ color: 'var(--hg-text-2)' }}
              >
                <input
                  type="checkbox"
                  checked={headed}
                  disabled={isBusy}
                  onChange={(e) => setHeaded(e.target.checked)}
                  className="h-3.5 w-3.5 rounded"
                />
                <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                Watch live browser
              </label>

              <div className="flex items-center gap-2">
                {phase !== 'idle' && !isBusy ? (
                  <button type="button" onClick={resetBuilder} className="hg-btn-secondary">
                    <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                    Reset
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!prompt.trim() || isBusy || !providerConfigured}
                  onClick={handleStart}
                  className="hg-btn-primary"
                >
                  {isBusy ? (
                    <>
                      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      {phase === 'verifying' ? 'Verifying ($0)...' : 'Exploring app...'}
                    </>
                  ) : (
                    <>
                      <Compass aria-hidden="true" className="h-3.5 w-3.5" />
                      Explore & compile
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Slim system status bar (server/app state, never mixed into test steps) */}
          {statusMessage || isBusy ? (
            <div
              className="hg-card flex items-center gap-2.5 px-4 py-3 text-[0.75rem]"
              style={{ color: 'var(--hg-text-2)' }}
            >
              {isBusy ? (
                <Loader2
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 animate-spin"
                  style={{ color: 'var(--hg-accent-text)' }}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background:
                      phase === 'failed' || phase === 'error' ? 'var(--hg-fail)' : 'var(--hg-pass)',
                  }}
                />
              )}
              <span className="min-w-0 flex-1 break-words">
                {statusMessage ?? 'Preparing live browser session...'}
              </span>
            </div>
          ) : null}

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
              <div
                className="flex items-center gap-1.5 text-[0.75rem] font-semibold"
                style={{ color: 'var(--hg-warn)' }}
              >
                <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {failedAttempts.length} skipped attempt{failedAttempts.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="space-y-1">
                {failedAttempts.map((attempt) => (
                  <li
                    key={attempt.id}
                    className="text-[0.72rem] leading-relaxed"
                    style={{ color: 'var(--hg-text-2)' }}
                  >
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
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
              style={{
                background: 'var(--hg-surface)',
                borderColor: 'var(--hg-border)',
              }}
            >
              <div
                className="inline-flex items-center gap-0.5 rounded-lg border p-0.5"
                style={{ borderColor: 'var(--hg-border)', background: 'var(--hg-surface-2)' }}
              >
                <button
                  type="button"
                  onClick={() => setBuilderTab('visual')}
                  aria-pressed={builderTab === 'visual'}
                  className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[0.75rem] font-semibold transition"
                  style={{
                    background: builderTab === 'visual' ? 'var(--hg-surface)' : 'transparent',
                    color: builderTab === 'visual' ? 'var(--hg-text)' : 'var(--hg-text-2)',
                  }}
                >
                  <span>Visual Flow</span>
                  {liveSteps.length > 0 ? (
                    <span
                      className="rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] leading-none tabular-nums"
                      style={{
                        background: 'var(--hg-surface-2)',
                        color: 'var(--hg-text-2)',
                      }}
                    >
                      {liveSteps.length}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => setBuilderTab('code')}
                  aria-pressed={builderTab === 'code'}
                  className="rounded-md px-2.5 py-1 text-[0.75rem] font-semibold transition"
                  style={{
                    background: builderTab === 'code' ? 'var(--hg-surface)' : 'transparent',
                    color: builderTab === 'code' ? 'var(--hg-text)' : 'var(--hg-text-2)',
                  }}
                >
                  Code
                </button>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-mono text-[0.72rem]">
                  <Code2
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--hg-text-2)' }}
                  />
                  <span className="truncate font-semibold" style={{ color: 'var(--hg-text)' }}>
                    {specFilenamePreview}
                  </span>
                </div>

                {result ? (
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                    style={{
                      background: result.verified ? 'var(--hg-pass-soft)' : 'var(--hg-fail-soft)',
                      color: result.verified ? 'var(--hg-pass)' : 'var(--hg-fail)',
                    }}
                  >
                    {result.verified
                      ? `Verified · ${result.totalTokens.toLocaleString()} tokens`
                      : `Verify failed · ${result.totalTokens.toLocaleString()} tokens`}
                  </span>
                ) : isBusy ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                    style={{ background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' }}
                  >
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                    {phase === 'verifying' ? 'Verifying ($0)' : 'Live'}
                  </span>
                ) : null}
              </div>
            </div>

            {builderTab === 'visual' ? (
              showPipeline ? (
                <div className="p-5" style={{ background: 'var(--hg-surface-2)' }}>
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
                <div
                  className="flex min-h-[22rem] flex-col items-center justify-center p-8 text-center"
                  style={{ background: 'var(--hg-surface-2)' }}
                >
                  <Layers
                    aria-hidden="true"
                    className="h-6 w-6 opacity-40"
                    style={{ color: 'var(--hg-accent-text)' }}
                  />
                  <p
                    className="mt-3 text-[0.875rem] font-medium"
                    style={{ color: 'var(--hg-text)' }}
                  >
                    Your flow pipeline will assemble here live
                  </p>
                  <p className="mt-1 max-w-sm text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                    Only actions that actually succeed against your live app are added — zero
                    invented routes, zero <code>waitForTimeout</code>, zero LLM tokens on future
                    runs.
                  </p>
                </div>
              )
            ) : liveCode ? (
              <CodeBlock
                code={liveCode}
                language="typescript"
                theme={theme}
                maxHeightClass="max-h-[540px]"
              />
            ) : (
              <div
                className="flex min-h-[22rem] flex-col items-center justify-center p-8 text-center font-mono text-[0.78rem]"
                style={{ background: 'var(--hg-code-surface)', color: 'var(--hg-text-2)' }}
              >
                {'// Compiled Playwright spec will stream here as steps are verified.'}
              </div>
            )}

            {result ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3"
                style={{
                  background: 'var(--hg-surface)',
                  borderColor: 'var(--hg-border)',
                }}
              >
                <span className="text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  {result.stepsCount} {result.stepsCount === 1 ? 'step' : 'steps'} · compiled once
                  with {result.provider}/{result.model}
                  {stepsDirty ? (
                    <span className="ml-2 font-medium" style={{ color: 'var(--hg-warn)' }}>
                      · Unsaved edits
                    </span>
                  ) : null}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {result.verificationRun && !result.verified ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (result.verificationRun) onInspectRun(result.verificationRun.runId);
                      }}
                      className="hg-btn-secondary"
                      style={{ color: 'var(--hg-fail)' }}
                    >
                      Inspect failure
                      <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onCreated(result.slug)}
                    className="hg-btn-secondary"
                  >
                    Open in Flows
                  </button>
                  <button
                    type="button"
                    disabled={savingSteps}
                    onClick={() => onRunFlow(result.slug)}
                    className="hg-btn-primary"
                  >
                    <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                    Run at $0
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
