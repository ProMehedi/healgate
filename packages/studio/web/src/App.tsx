import { Activity, FileCode2, LayoutGrid, Settings } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchFlows,
  fetchProject,
  fetchRuns,
  fetchSettings,
  initProjectApi,
  streamTestRun,
} from './api';
import { FlowsView } from './components/FlowsView';
import { OverviewView } from './components/OverviewView';
import { RunInspectorView } from './components/RunInspectorView';
import { SettingsView } from './components/SettingsView';
import type { FlowItem, ProjectOverview, PublicSettings, RunRecord } from './types';

type TabId = 'overview' | 'flows' | 'runs' | 'settings';

const TAB_TITLES: Record<TabId, string> = {
  overview: 'Overview',
  flows: 'Flows',
  runs: 'Runs & Triage',
  settings: 'Settings',
};

export function App() {
  const [tab, setTab] = useState<TabId>('overview');
  const [project, setProject] = useState<ProjectOverview | null>(null);
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedFlowSlug, setSelectedFlowSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveLogs, setLiveLogs] = useState('');
  const [newFlowModalOpen, setNewFlowModalOpen] = useState(false);

  useEffect(() => {
    const projectName = project?.detected.name;
    document.title = projectName
      ? `${TAB_TITLES[tab]} · ${projectName} · healgate Studio`
      : `${TAB_TITLES[tab]} · healgate Studio`;
  }, [tab, project?.detected.name]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshAll = useCallback(async () => {
    try {
      const [proj, flw, rns, stg] = await Promise.all([
        fetchProject(),
        fetchFlows(),
        fetchRuns(30),
        fetchSettings(),
      ]);
      setProject(proj);
      setFlows(flw);
      setRuns(rns);
      setSettings(stg);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to connect to healgate local API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleRun = useCallback(
    async (flowSlug?: string) => {
      if (isRunning) return;
      setIsRunning(true);
      setLiveLogs('');
      setLiveStatus(
        flowSlug
          ? `Running "${flowSlug}" via plain Playwright ($0 tokens)...`
          : 'Running suite via plain Playwright ($0 tokens)...',
      );

      await streamTestRun(
        { ...(flowSlug ? { flow: flowSlug } : {}) },
        {
          onStatus: (status) => setLiveStatus(status),
          onChunk: (chunk) => setLiveLogs((prev) => `${prev}${chunk}`),
          onComplete: (run) => {
            setIsRunning(false);
            setLiveStatus(
              run.status === 'passed'
                ? `Passed in ${(run.durationMs / 1000).toFixed(1)}s · 0 tokens`
                : `Failed in ${(run.durationMs / 1000).toFixed(1)}s · triaged by healgate`,
            );
            setSelectedRunId(run.runId);
            refreshAll();
          },
          onError: (message) => {
            setIsRunning(false);
            setLiveStatus(`Error: ${message}`);
            notify(message);
            refreshAll();
          },
        },
      );
    },
    [isRunning, notify, refreshAll],
  );

  const handleAutoSetup = useCallback(async () => {
    setIsInitializing(true);
    try {
      await initProjectApi();
      notify('Project configured with Playwright and @healgate/reporter.');
      await refreshAll();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Auto-setup failed.');
    } finally {
      setIsInitializing(false);
    }
  }, [notify, refreshAll]);

  const latestRun = runs[0] ?? null;
  const hasLatestFailure = latestRun !== null && latestRun.status !== 'passed';
  const hasConfiguredByok = Boolean(settings?.providers.some((p) => p.configured));

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: typeof LayoutGrid;
    badge?: string;
    alertDot?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    {
      id: 'flows',
      label: 'Flows',
      icon: FileCode2,
      badge: flows.length > 0 ? String(flows.length) : undefined,
    },
    {
      id: 'runs',
      label: 'Runs & Triage',
      icon: Activity,
      badge: runs.length > 0 ? String(runs.length) : undefined,
      alertDot: hasLatestFailure,
    },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="studio-shell">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      {/* Left Workbench Rail */}
      <aside className="studio-rail">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/[0.06] font-mono text-[0.6875rem] font-bold tracking-tighter text-zinc-100"
            >
              hg
            </span>
            <div className="min-w-0">
              <div className="truncate text-[0.8125rem] font-semibold tracking-tight text-zinc-100">
                healgate
              </div>
              <div className="truncate font-mono text-[0.6875rem] text-zinc-500">
                {project?.detected.name ?? 'studio'}
              </div>
            </div>
          </div>
          {isRunning ? (
            <span
              title="Test run active"
              className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400"
            />
          ) : null}
        </div>

        <nav aria-label="Primary" className="flex flex-1 flex-row gap-1 p-2.5 md:flex-col">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`flex min-h-[2.125rem] flex-1 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] font-medium transition md:flex-none ${
                  active
                    ? 'bg-white/[0.09] text-zinc-100'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 ${active ? 'text-zinc-100' : 'text-zinc-500'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="hidden items-center gap-1.5 md:flex">
                  {item.alertDot ? (
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                  ) : null}
                  {item.badge ? (
                    <span className="font-mono text-[0.6875rem] tabular-nums text-zinc-500">
                      {item.badge}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Quiet Environment Footer */}
        {project ? (
          <div className="hidden border-t border-white/[0.08] px-4 py-3.5 md:block">
            <dl className="space-y-2 text-[0.75rem]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Target</dt>
                <dd className="truncate font-mono text-zinc-300">
                  {(project.config?.baseURL ?? project.detected.baseURL).replace(
                    /^https?:\/\//,
                    '',
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Stack</dt>
                <dd className="truncate text-zinc-300">
                  {project.detected.frameworkLabel} · {project.detected.packageManager}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">BYOK AI</dt>
                <dd className="flex items-center gap-1.5 text-zinc-300">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      hasConfiguredByok ? 'bg-emerald-400' : 'bg-zinc-600'
                    }`}
                  />
                  <span>{hasConfiguredByok ? settings?.defaultProvider : 'Not set'}</span>
                </dd>
              </div>
            </dl>
            <div className="mt-3 border-t border-white/[0.06] pt-2.5 font-mono text-[0.6875rem] text-zinc-500">
              127.0.0.1 · $0 tokens / run
            </div>
          </div>
        ) : null}
      </aside>

      {/* Main Content Area */}
      <main className="studio-main px-5 py-6 sm:px-8 sm:py-7">
        <div className="mx-auto max-w-[72rem]">
          {loading ? (
            <div className="py-24 text-center text-sm text-zinc-500">
              Connecting to local healgate Studio...
            </div>
          ) : error || !project ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200"
            >
              {error ?? 'Could not load project.'}
            </div>
          ) : (
            <>
              {tab === 'overview' ? (
                <OverviewView
                  project={project}
                  flows={flows}
                  runs={runs}
                  isRunning={isRunning}
                  isInitializing={isInitializing}
                  liveStatus={liveStatus}
                  liveLogs={liveLogs}
                  onClearLogs={() => {
                    setLiveLogs('');
                    setLiveStatus('');
                  }}
                  onRefresh={refreshAll}
                  onRunAll={() => handleRun()}
                  onRunFlow={(slug) => handleRun(slug)}
                  onAutoSetup={handleAutoSetup}
                  onSelectRun={(runId) => {
                    setSelectedRunId(runId);
                    setTab('runs');
                  }}
                  onSelectFlow={(slug) => {
                    setSelectedFlowSlug(slug);
                    setTab('flows');
                  }}
                  onOpenNewFlow={() => {
                    setTab('flows');
                    setNewFlowModalOpen(true);
                  }}
                />
              ) : null}

              {tab === 'flows' ? (
                <FlowsView
                  flows={flows}
                  initialSelectedSlug={selectedFlowSlug}
                  settings={settings}
                  isRunning={isRunning}
                  onRunFlow={(slug) => handleRun(slug)}
                  onRefresh={refreshAll}
                  onNotify={notify}
                  onOpenSettings={() => setTab('settings')}
                  newFlowModalOpen={newFlowModalOpen}
                  onSetNewFlowModalOpen={setNewFlowModalOpen}
                />
              ) : null}

              {tab === 'runs' ? (
                <RunInspectorView
                  runs={runs}
                  selectedRunId={selectedRunId}
                  onSelectRun={setSelectedRunId}
                  isRunning={isRunning}
                  onRerun={(slug) => handleRun(slug)}
                  onRefresh={refreshAll}
                  onNotify={notify}
                />
              ) : null}

              {tab === 'settings' && settings ? (
                <SettingsView
                  settings={settings}
                  onUpdated={(next) => setSettings(next)}
                  onNotify={notify}
                />
              ) : null}
            </>
          )}
        </div>
      </main>

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 max-w-md rounded-lg border border-white/15 bg-[#17171c] px-4 py-2.5 text-[0.8125rem] text-zinc-100 shadow-2xl"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
