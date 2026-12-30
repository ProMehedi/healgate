import {
  Activity,
  ChevronRight,
  FileCode2,
  LayoutGrid,
  Moon,
  Plus,
  Settings,
  Sun,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchFlows,
  fetchProject,
  fetchProjects,
  fetchRuns,
  fetchSettings,
  initProjectApi,
  streamTestRun,
} from './api';
import { AddProjectModal } from './components/AddProjectModal';
import { OverviewView } from './components/OverviewView';
import { ProjectSwitcher } from './components/ProjectSwitcher';
import type { SettingsSectionId } from './components/SettingsView';
import { Button } from './components/ui/button';

const FlowBuilderView = lazy(() =>
  import('./components/FlowBuilderView').then((m) => ({ default: m.FlowBuilderView })),
);
const FlowsView = lazy(() =>
  import('./components/FlowsView').then((m) => ({ default: m.FlowsView })),
);
const RunInspectorView = lazy(() =>
  import('./components/RunInspectorView').then((m) => ({ default: m.RunInspectorView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
);

import { useTheme } from './theme';
import type {
  FlowItem,
  ProjectOverview,
  ProjectsListResponse,
  PublicSettings,
  RegisteredProjectSummary,
  RunRecord,
} from './types';

type TabId = 'overview' | 'flows' | 'builder' | 'runs' | 'settings';

const TAB_TITLES: Record<TabId, string> = {
  overview: 'Dashboard',
  flows: 'Flows',
  builder: 'Flow Builder',
  runs: 'Runs & Triage',
  settings: 'Settings',
};

function HealgateMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 28 28" className="h-7 w-7 shrink-0" fill="none">
      <rect width="28" height="28" rx="8" fill="#4f46e5" />
      <path
        d="M8.5 8.5V19.5M19.5 8.5V19.5"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M11 14.2L13.1 16.3L17.2 11.9"
        stroke="#a5f3fc"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function App() {
  const { preference, systemTheme, resolvedTheme, setPreference, toggleTheme } = useTheme();
  const [tab, setTab] = useState<TabId>('overview');
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('ai');
  const [project, setProject] = useState<ProjectOverview | null>(null);
  const [projects, setProjects] = useState<ProjectsListResponse | null>(null);
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedFlowSlug, setSelectedFlowSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [runningFlowSlug, setRunningFlowSlug] = useState<string | null>(null);
  const [lastLiveRun, setLastLiveRun] = useState<RunRecord | null>(null);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveLogs, setLiveLogs] = useState('');

  const activeProject: RegisteredProjectSummary | null =
    projects?.projects.find((p) => p.id === projects.activeProjectId) ?? null;
  const isWelcomeMode = project?.welcome === true || (project !== null && !project.detected);

  useEffect(() => {
    const projectName = activeProject?.name ?? project?.detected?.name;
    document.title = projectName
      ? `${TAB_TITLES[tab]} · ${projectName} · healgate Studio`
      : `${TAB_TITLES[tab]} · healgate Studio`;
  }, [tab, activeProject?.name, project?.detected?.name]);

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
      const [proj, prjList, flw, rns, stg] = await Promise.all([
        fetchProject(),
        fetchProjects(),
        fetchFlows(),
        fetchRuns(30),
        fetchSettings(),
      ]);
      setProject(proj);
      setProjects(prjList);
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

  // Open the Add Project modal once when Studio starts with no project at all.
  const autoOpenedWelcomeRef = useRef(false);
  useEffect(() => {
    if (!loading && !error && isWelcomeMode && !autoOpenedWelcomeRef.current) {
      autoOpenedWelcomeRef.current = true;
      setAddModalOpen(true);
    }
  }, [loading, error, isWelcomeMode]);

  const handleProjectSwitched = useCallback(async () => {
    setSelectedRunId(null);
    setSelectedFlowSlug(null);
    setRunningFlowSlug(null);
    setLastLiveRun(null);
    setLiveLogs('');
    setLiveStatus('');
    setTab((current) => (current === 'builder' ? 'overview' : current));
    await refreshAll();
  }, [refreshAll]);

  const clearLiveRun = useCallback(() => {
    setLiveLogs('');
    setLiveStatus('');
    setLastLiveRun(null);
    setRunningFlowSlug(null);
  }, []);

  const handleRun = useCallback(
    async (flowTarget?: string | string[], options?: { headed?: boolean; useAuth?: boolean }) => {
      if (isRunning) return;
      const list = Array.isArray(flowTarget)
        ? flowTarget.filter(Boolean)
        : flowTarget
          ? [flowTarget]
          : [];
      const singleSlug = list.length === 1 ? (list[0] ?? null) : null;
      const multiSlugs = list.length > 1 ? list : null;

      setIsRunning(true);
      setRunningFlowSlug(singleSlug);
      setLastLiveRun(null);
      setLiveLogs('');
      const modeLabel = options?.headed ? ' (live browser)' : '';
      setLiveStatus(
        singleSlug
          ? `Running "${singleSlug}" via plain Playwright${modeLabel} ($0 tokens)...`
          : multiSlugs
            ? `Running ${multiSlugs.length} selected flows via plain Playwright${modeLabel} ($0 tokens)...`
            : `Running all flows via plain Playwright${modeLabel} ($0 tokens)...`,
      );

      await streamTestRun(
        {
          ...(singleSlug ? { flow: singleSlug } : {}),
          ...(multiSlugs ? { flows: multiSlugs } : {}),
          ...(options?.headed ? { headed: true } : {}),
          ...(options?.useAuth !== undefined ? { useAuth: options.useAuth } : {}),
        },
        {
          onStatus: (status) => setLiveStatus(status),
          onChunk: (chunk) => setLiveLogs((prev) => `${prev}${chunk}`),
          onComplete: (run) => {
            setIsRunning(false);
            setLastLiveRun(run);
            const targetLabel =
              run.flowSlug ??
              singleSlug ??
              (run.flowSlugs && run.flowSlugs.length > 1
                ? `${run.flowSlugs.length} flows`
                : multiSlugs
                  ? `${multiSlugs.length} flows`
                  : 'Test suite');
            const secs = (run.durationMs / 1000).toFixed(1);
            const summary =
              run.status === 'passed'
                ? `Passed in ${secs}s · 0 tokens`
                : `Failed in ${secs}s · triaged by healgate`;
            setLiveStatus(summary);
            setSelectedRunId(run.runId);
            notify(
              run.status === 'passed'
                ? `${targetLabel} passed in ${secs}s · $0 tokens.`
                : `${targetLabel} failed in ${secs}s — open Runs & Triage to inspect.`,
            );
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

  const openSettingsSection = useCallback((section: SettingsSectionId) => {
    setSettingsSection(section);
    setTab('settings');
  }, []);

  const failedRunsCount = runs.filter((r) => r.status !== 'passed').length;
  const hasConfiguredByok = Boolean(settings?.providers.some((p) => p.configured));
  const authStatus = project?.auth ?? null;
  const authLabel = project?.captureActive
    ? 'Capturing...'
    : authStatus?.configured
      ? authStatus.expired
        ? 'Expired'
        : 'Saved'
      : 'Not set';
  const authDotColor = project?.captureActive
    ? 'var(--hg-accent)'
    : authStatus?.configured
      ? authStatus.expired
        ? 'var(--hg-warn)'
        : 'var(--hg-pass)'
      : 'var(--hg-rail-muted)';

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: typeof LayoutGrid;
    pill?: { value: number; alert?: boolean };
  }> = [
    { id: 'overview', label: 'Dashboard', icon: LayoutGrid },
    {
      id: 'flows',
      label: 'Flows',
      icon: FileCode2,
      ...(flows.length > 0 ? { pill: { value: flows.length } } : {}),
    },
    {
      id: 'runs',
      label: 'Runs & Triage',
      icon: Activity,
      ...(failedRunsCount > 0 ? { pill: { value: failedRunsCount, alert: true } } : {}),
    },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="hg-shell">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      {/* Theme-Adaptive Navigation Sidebar */}
      <aside className="hg-rail">
        <div
          className="flex flex-col gap-3 border-b px-4 py-4"
          style={{ borderColor: 'var(--hg-rail-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <HealgateMark />
              <div
                className="truncate text-[0.9rem] font-bold tracking-tight"
                style={{ color: 'var(--hg-rail-heading)' }}
              >
                healgate
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isRunning ? (
                <span
                  title="Test run active"
                  className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500"
                />
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={toggleTheme}
                aria-label={
                  resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
                }
                className="md:hidden"
              >
                {resolvedTheme === 'dark' ? (
                  <Sun aria-hidden="true" className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon aria-hidden="true" className="h-4 w-4 text-indigo-500" />
                )}
              </Button>
            </div>
          </div>
          <ProjectSwitcher
            activeProject={activeProject}
            projects={projects?.projects ?? []}
            activeProjectId={projects?.activeProjectId ?? null}
            isRunning={isRunning}
            onSwitch={() => handleProjectSwitched()}
            onRemoved={(removedWasActive, message) => {
              notify(message);
              return removedWasActive ? handleProjectSwitched() : refreshAll();
            }}
            onError={notify}
            onAddProject={() => setAddModalOpen(true)}
          />
        </div>

        <nav
          aria-label="Primary"
          className="flex flex-1 flex-row gap-1 overflow-x-auto p-3 md:flex-col md:overflow-visible md:space-y-0.5"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id || (item.id === 'flows' && tab === 'builder');
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className="hg-nav-item shrink-0 cursor-pointer md:w-full"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                    style={{
                      color: active ? 'var(--hg-rail-active-icon)' : 'var(--hg-rail-icon)',
                    }}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.pill ? (
                  <span
                    className="hidden rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] font-bold leading-none tabular-nums md:inline-flex"
                    style={
                      item.pill.alert
                        ? { background: '#e11d48', color: '#ffffff' }
                        : { background: 'var(--hg-rail-pill-bg)', color: 'var(--hg-rail-pill-fg)' }
                    }
                  >
                    {item.pill.value}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Bottom Workspace Meta + Theme Toggle */}
        <div
          className="hidden border-t p-3 md:block"
          style={{ borderColor: 'var(--hg-rail-border)' }}
        >
          {project ? (
            <div
              className="mb-3 rounded-lg border px-3 py-2.5 text-[0.72rem]"
              style={{
                background: 'var(--hg-rail-card-bg)',
                borderColor: 'var(--hg-rail-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--hg-rail-muted)' }}>BYOK AI</span>
                <span
                  className="inline-flex items-center gap-1.5 font-medium"
                  style={{ color: 'var(--hg-rail-heading)' }}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: hasConfiguredByok ? 'var(--hg-pass)' : 'var(--hg-rail-muted)',
                    }}
                  />
                  {hasConfiguredByok ? settings?.defaultProvider : 'Not set'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span style={{ color: 'var(--hg-rail-muted)' }}>Runs</span>
                <span className="font-mono font-semibold" style={{ color: 'var(--hg-pass)' }}>
                  $0.00 / run
                </span>
              </div>
              {!isWelcomeMode ? (
                <button
                  type="button"
                  onClick={() => openSettingsSection('auth')}
                  className="-mx-1.5 mt-1 flex min-h-6 w-[calc(100%+0.75rem)] cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left transition hover:bg-muted"
                >
                  <span style={{ color: 'var(--hg-rail-muted)' }}>Session</span>
                  <span
                    className="inline-flex items-center gap-1 font-medium"
                    style={{ color: 'var(--hg-rail-heading)' }}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full${project.captureActive ? ' animate-pulse' : ''}`}
                      style={{ background: authDotColor }}
                    />
                    <span>{authLabel}</span>
                    <ChevronRight
                      aria-hidden="true"
                      className="h-3 w-3 opacity-55"
                      style={{ color: 'var(--hg-rail-muted)' }}
                    />
                  </span>
                </button>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-[0.75rem] font-medium transition hover:opacity-90"
            style={{
              background: 'var(--hg-rail-card-bg)',
              color: 'var(--hg-rail-heading)',
              border: '1px solid var(--hg-rail-border)',
            }}
          >
            <span className="flex items-center gap-2">
              {resolvedTheme === 'dark' ? (
                <Sun aria-hidden="true" className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon aria-hidden="true" className="h-3.5 w-3.5 text-indigo-500" />
              )}
              <span>{resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </span>
            <span
              className="font-mono text-[0.625rem] uppercase"
              style={{ color: 'var(--hg-rail-muted)' }}
            >
              {preference === 'system' ? 'auto' : preference}
            </span>
          </button>

          <div
            className="mt-2 px-3 font-mono text-[0.625rem]"
            style={{ color: 'var(--hg-rail-muted)' }}
          >
            127.0.0.1 · Local only
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="hg-main px-5 py-6 sm:px-8 sm:py-7">
        <div className="mx-auto max-w-[74rem]">
          {loading ? (
            <div className="py-24 text-center text-sm" style={{ color: 'var(--hg-text-2)' }}>
              Connecting to local healgate Studio...
            </div>
          ) : error || !project ? (
            <div
              role="alert"
              className="rounded-xl border p-5 text-sm"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              {error ?? 'Could not load project.'}
            </div>
          ) : isWelcomeMode ? (
            <div className="mx-auto flex max-w-lg flex-col items-center gap-5 py-20 text-center">
              <HealgateMark />
              <div>
                <h1
                  id="main-heading"
                  tabIndex={-1}
                  className="text-[1.5rem] font-bold tracking-tight"
                  style={{ color: 'var(--hg-text)' }}
                >
                  Welcome to healgate Studio
                </h1>
                <p className="mt-2 text-[0.875rem]" style={{ color: 'var(--hg-text-2)' }}>
                  Add a website URL or a local repository to run Playwright flows at $0 token cost.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <Button type="button" onClick={() => setAddModalOpen(true)}>
                  <Plus aria-hidden="true" />
                  Add website or repo
                </Button>
                <Button type="button" variant="outline" onClick={refreshAll}>
                  Refresh
                </Button>
              </div>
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
                  onClearLogs={clearLiveRun}
                  onRefresh={refreshAll}
                  onRunAll={() => handleRun()}
                  onAutoSetup={handleAutoSetup}
                  onSelectRun={(runId) => {
                    setSelectedRunId(runId);
                    setTab('runs');
                  }}
                  onViewAllRuns={() => setTab('runs')}
                  onOpenNewFlow={() => setTab('builder')}
                />
              ) : null}

              <Suspense
                fallback={
                  <div className="py-16 text-center text-sm" style={{ color: 'var(--hg-text-2)' }}>
                    Loading view...
                  </div>
                }
              >
                {tab === 'builder' ? (
                  <FlowBuilderView
                    project={project}
                    flows={flows}
                    settings={settings}
                    theme={resolvedTheme}
                    onBack={() => setTab('flows')}
                    onOpenSettings={() => openSettingsSection('ai')}
                    onOpenAuthSettings={() => openSettingsSection('auth')}
                    onCreated={(slug) => {
                      setSelectedFlowSlug(slug);
                      setTab('flows');
                    }}
                    onInspectRun={(runId) => {
                      setSelectedRunId(runId);
                      setTab('runs');
                    }}
                    onRunFlow={(slug, opts) => {
                      setSelectedFlowSlug(slug);
                      setTab('flows');
                      void handleRun(slug, opts);
                    }}
                    onRefresh={refreshAll}
                  />
                ) : null}

                {tab === 'flows' ? (
                  <FlowsView
                    flows={flows}
                    initialSelectedSlug={selectedFlowSlug}
                    settings={settings}
                    theme={resolvedTheme}
                    isRunning={isRunning}
                    runningFlowSlug={runningFlowSlug}
                    liveStatus={liveStatus}
                    liveLogs={liveLogs}
                    lastLiveRun={lastLiveRun}
                    onClearLogs={clearLiveRun}
                    onRunFlow={(slug, opts) => void handleRun(slug, opts)}
                    onRunFlows={(slugs, opts) => void handleRun(slugs, opts)}
                    onRefresh={refreshAll}
                    onNotify={notify}
                    onOpenNewFlow={() => setTab('builder')}
                    onInspectRun={(runId) => {
                      setSelectedRunId(runId);
                      setTab('runs');
                    }}
                  />
                ) : null}

                {tab === 'runs' ? (
                  <RunInspectorView
                    runs={runs}
                    selectedRunId={selectedRunId}
                    theme={resolvedTheme}
                    activeProjectKind={activeProject?.kind ?? null}
                    onSelectRun={setSelectedRunId}
                    isRunning={isRunning}
                    liveStatus={liveStatus}
                    liveLogs={liveLogs}
                    onRerun={(slug, opts) => void handleRun(slug, opts)}
                    onRefresh={refreshAll}
                    onNotify={notify}
                  />
                ) : null}

                {tab === 'settings' && settings ? (
                  <SettingsView
                    key={activeProject?.id ?? 'none'}
                    settings={settings}
                    activeProject={activeProject}
                    authSession={project.auth ?? null}
                    isRunning={isRunning}
                    section={settingsSection}
                    onSectionChange={setSettingsSection}
                    canRemoveProject={(projects?.projects.length ?? 0) > 1}
                    initialDevCommand={
                      project.config?.devCommand ?? project.detected?.devCommand ?? null
                    }
                    themePreference={preference}
                    systemTheme={systemTheme}
                    onChangeTheme={setPreference}
                    onUpdated={(next) => setSettings(next)}
                    onNotify={notify}
                    onProjectChanged={handleProjectSwitched}
                    onAuthChanged={refreshAll}
                  />
                ) : null}
              </Suspense>
            </>
          )}
        </div>
      </main>

      <AddProjectModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onAdded={(message) => {
          notify(message);
          void handleProjectSwitched();
        }}
      />

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 max-w-md rounded-xl border px-4 py-3 text-[0.8125rem] shadow-xl"
          style={{
            background: 'var(--hg-surface)',
            borderColor: 'var(--hg-border-strong)',
            color: 'var(--hg-text)',
          }}
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
