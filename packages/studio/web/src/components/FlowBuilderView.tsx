import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Code2,
  Eye,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { type CreateFlowStreamEvent, streamCreateFlow } from '../api';
import type { ResolvedTheme } from '../theme';
import type { ProjectOverview, PublicSettings, RunRecord } from '../types';
import { CodeBlock } from './CodeBlock';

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

interface TimelineEntry {
  id: number;
  kind: 'status' | 'step-ok' | 'step-fail' | 'compiled' | 'verifying' | 'done';
  label: string;
  tag?: string;
}

const STARTER_PROMPTS = [
  'Verify the homepage loads cleanly and the primary heading is visible',
  'Check that the main action button is visible and clickable',
  'Navigate through the primary links and assert each page renders without errors',
];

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
  const nextEntryId = useRef(1);
  const [name, setName] = useState('');
  const [startPath, setStartPath] = useState('/');
  const [prompt, setPrompt] = useState('');
  const [headed, setHeaded] = useState(false);

  const [phase, setPhase] = useState<BuilderPhase>('idle');
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [liveCode, setLiveCode] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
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

  const appendEntry = (entry: Omit<TimelineEntry, 'id'>) => {
    const id = nextEntryId.current;
    nextEntryId.current += 1;
    setTimeline((prev) => [...prev, { ...entry, id }]);
  };

  const resetBuilder = () => {
    setPhase('idle');
    setTimeline([]);
    setLiveCode('');
    setErrorMessage(null);
    setResult(null);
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
            appendEntry({ kind: 'status', label: event.message });
          } else if (event.type === 'step' && event.message) {
            appendEntry({
              kind: event.ok === false ? 'step-fail' : 'step-ok',
              label: event.message,
              tag: event.step?.kind,
            });
            if (event.partialCode) {
              setLiveCode(event.partialCode);
            }
          } else if (event.type === 'compiled' && event.message) {
            appendEntry({ kind: 'compiled', label: event.message });
            if (event.specCode) {
              setLiveCode(event.specCode);
            }
          } else if (event.type === 'verifying' && event.message) {
            setPhase('verifying');
            appendEntry({ kind: 'verifying', label: event.message });
          } else if (event.type === 'done' && event.result) {
            const r = event.result;
            setLiveCode(r.specCode);
            setResult({
              slug: r.flow.slug,
              specFile: r.flow.specFile,
              stepsCount: r.stepsCount,
              verified: r.verified,
              totalTokens: r.flow.aiUsage?.totalTokens ?? 0,
              provider: r.flow.aiUsage?.provider ?? activeProvider,
              model: r.flow.aiUsage?.model ?? activeModel,
              verificationRun: r.verificationRun,
              summary: r.summary,
            });
            setPhase(r.verified ? 'passed' : 'failed');
            appendEntry({
              kind: 'done',
              label: r.verified
                ? `Verified with plain Playwright ($0) — ${r.flow.specFile} is ready.`
                : `Saved ${r.flow.specFile} (live verification failed — review run details).`,
            });
            onRefresh();
          }
        },
        onError: (msg) => {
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
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-[1.5rem] font-bold tracking-tight"
              style={{ color: 'var(--hg-text)' }}
            >
              Flow builder
            </h1>
            <span
              className="rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
              style={{ background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' }}
            >
              Live browser · $0 runs after
            </span>
          </div>
          <p className="text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
            AI explores your running app at <span className="font-mono text-xs">{baseURL}</span> via
            ARIA snapshots and compiles verified Playwright code live.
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
        {/* Left Pane: Composer + Live Step Timeline */}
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
              <label
                htmlFor="builder-prompt"
                className="block text-[0.75rem] font-medium"
                style={{ color: 'var(--hg-text-2)' }}
              >
                Describe what to test
              </label>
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
              <div className="mt-2 flex flex-wrap gap-1.5">
                {STARTER_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={isBusy}
                    onClick={() => setPrompt(sample)}
                    className="rounded-md border px-2 py-1 text-left text-[0.6875rem] transition hover:opacity-90 disabled:opacity-50"
                    style={{
                      background: 'var(--hg-surface-2)',
                      borderColor: 'var(--hg-border)',
                      color: 'var(--hg-text-2)',
                    }}
                  >
                    + {sample}
                  </button>
                ))}
              </div>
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
                      <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                      Explore & compile
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Live Execution Step Timeline */}
          <div className="hg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[0.875rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
                Live execution timeline
              </h2>
              <span
                className="font-mono text-[0.6875rem] tabular-nums"
                style={{ color: 'var(--hg-muted)' }}
              >
                {timeline.length} {timeline.length === 1 ? 'event' : 'events'}
              </span>
            </div>

            {timeline.length === 0 && !errorMessage ? (
              <p className="mt-3 text-[0.75rem]" style={{ color: 'var(--hg-muted)' }}>
                Steps appear here in real time as Chromium inspects your live app and verifies each
                locator.
              </p>
            ) : (
              <ol className="mt-4 space-y-2.5">
                {timeline.map((entry) => (
                  <li key={entry.id} className="flex items-start gap-2.5 text-[0.78rem]">
                    {entry.kind === 'step-ok' || entry.kind === 'done' ? (
                      <CheckCircle2
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--hg-pass)' }}
                      />
                    ) : entry.kind === 'step-fail' ? (
                      <XCircle
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--hg-fail)' }}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                        style={{
                          background:
                            entry.kind === 'compiled' || entry.kind === 'verifying'
                              ? 'var(--hg-accent)'
                              : 'var(--hg-muted)',
                        }}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <span
                        className="break-words"
                        style={{
                          color: entry.kind === 'step-fail' ? 'var(--hg-fail)' : 'var(--hg-text)',
                        }}
                      >
                        {entry.label}
                      </span>
                      {entry.tag ? (
                        <span
                          className="ml-2 rounded px-1.5 py-0.5 font-mono text-[0.625rem]"
                          style={{
                            background: 'var(--hg-surface-2)',
                            color: 'var(--hg-muted)',
                          }}
                        >
                          {entry.tag}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
                {isBusy ? (
                  <li
                    className="flex items-center gap-2.5 text-[0.75rem]"
                    style={{ color: 'var(--hg-accent-text)' }}
                  >
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {phase === 'verifying'
                        ? 'Running generated spec with plain Playwright ($0)...'
                        : 'Reading live ARIA snapshot & deciding next step...'}
                    </span>
                  </li>
                ) : null}
              </ol>
            )}

            {errorMessage ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs"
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
          </div>
        </section>

        {/* Right Pane: Live Syntax-Highlighted Playwright Spec */}
        <section className="lg:col-span-7">
          <div className="hg-card overflow-hidden">
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
              style={{
                background: 'var(--hg-surface-2)',
                borderColor: 'var(--hg-border)',
              }}
            >
              <div className="flex min-w-0 items-center gap-2 font-mono text-[0.75rem]">
                <Code2
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--hg-text-2)' }}
                />
                <span className="truncate font-semibold" style={{ color: 'var(--hg-text)' }}>
                  {specFilenamePreview}
                </span>
              </div>

              <div className="flex items-center gap-2">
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
                    Compiling live
                  </span>
                ) : (
                  <span className="font-mono text-[0.6875rem]" style={{ color: 'var(--hg-muted)' }}>
                    Standard Playwright TS
                  </span>
                )}
              </div>
            </div>

            {liveCode ? (
              <CodeBlock
                code={liveCode}
                language="typescript"
                theme={theme}
                maxHeightClass="max-h-[540px]"
              />
            ) : (
              <div
                className="flex min-h-[22rem] flex-col items-center justify-center p-8 text-center"
                style={{ background: 'var(--hg-code-surface)' }}
              >
                <Sparkles
                  aria-hidden="true"
                  className="h-6 w-6 opacity-40"
                  style={{ color: 'var(--hg-accent-text)' }}
                />
                <p className="mt-3 text-[0.875rem] font-medium" style={{ color: 'var(--hg-text)' }}>
                  Your compiled Playwright test will stream here live
                </p>
                <p className="mt-1 max-w-sm text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  Only actions that actually succeed against your live app are added — zero invented
                  routes, zero <code>waitForTimeout</code>, zero LLM tokens on future runs.
                </p>
              </div>
            )}

            {result ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3"
                style={{
                  background: 'var(--hg-surface-2)',
                  borderColor: 'var(--hg-border)',
                }}
              >
                <span className="text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
                  {result.stepsCount} verified steps · compiled once with {result.provider}/
                  {result.model}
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
