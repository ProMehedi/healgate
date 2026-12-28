import {
  Activity,
  FileCode2,
  LayoutDashboard,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react';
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

export function App() {
  const [tab, setTab] = useState<TabId>('overview');
  const [project, setProject] = useState<ProjectOverview | null>(null);
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveLogs, setLiveLogs] = useState('');
  const [newFlowModalOpen, setNewFlowModalOpen] = useState(false);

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
          ? `Running flow "${flowSlug}" at $0 tokens...`
          : 'Running all specs at $0 tokens...',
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
                ? `Passed in ${(run.durationMs / 1000).toFixed(1)}s (0 tokens)`
                : `Failed in ${(run.durationMs / 1000).toFixed(1)}s — inspect healgate triage`,
            );
            setSelectedRunId(run.runId);
            if (run.status !== 'passed') {
              setTab('runs');
            }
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
      notify('Project initialized with Playwright + @healgate/reporter.');
      await refreshAll();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Auto-setup failed.');
    } finally {
      setIsInitializing(false);
    }
  }, [notify, refreshAll]);

  const navItems: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'flows', label: 'Flows', icon: FileCode2 },
    { id: 'runs', label: 'Runs & Triage', icon: Activity },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-zinc-100">healgate</span>
                <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                  $0 RUNS
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {project?.detected.name ?? 'Local QA Studio'}
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={refreshAll}
              aria-label="Refresh project state"
              className="rounded-xl border border-zinc-800 p-2 text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => handleRun()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {isRunning ? 'Running...' : 'Run All'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {loading ? (
          <div className="py-20 text-center text-sm text-zinc-400">Loading healgate Studio...</div>
        ) : error || !project ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">
            {error ?? 'Could not load project.'}
          </div>
        ) : (
          <>
            {tab === 'overview' ? (
              <OverviewView
                project={project}
                runs={runs}
                isRunning={isRunning}
                isInitializing={isInitializing}
                liveStatus={liveStatus}
                liveLogs={liveLogs}
                onRunAll={() => handleRun()}
                onAutoSetup={handleAutoSetup}
                onSelectRun={(runId) => {
                  setSelectedRunId(runId);
                  setTab('runs');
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
      </main>

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 max-w-md rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-xs text-zinc-100 shadow-2xl"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
