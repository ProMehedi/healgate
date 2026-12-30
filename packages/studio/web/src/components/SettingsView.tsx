import {
  Check,
  FolderGit2,
  Globe,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { deleteProjectApi, saveSettingsApi, updateProjectApi } from '../api';
import { cn } from '../lib/utils';
import type { ResolvedTheme, ThemePreference } from '../theme';
import type {
  AiProviderId,
  AuthSessionStatus,
  PublicSettings,
  RegisteredProject,
  SettingsScope,
} from '../types';
import { AuthSessionCard } from './AuthSessionCard';
import { ModalDialog } from './ModalDialog';
import { Badge, type BadgeVariant } from './ui/badge';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

export type SettingsSectionId = 'ai' | 'auth' | 'project' | 'appearance';

interface SettingsViewProps {
  settings: PublicSettings;
  activeProject: RegisteredProject | null;
  authSession: AuthSessionStatus | null;
  isRunning: boolean;
  section: SettingsSectionId;
  onSectionChange: (next: SettingsSectionId) => void;
  canRemoveProject: boolean;
  initialDevCommand: string | null;
  themePreference: ThemePreference;
  systemTheme: ResolvedTheme;
  onChangeTheme: (pref: ThemePreference) => void;
  onUpdated: (next: PublicSettings) => void;
  onNotify: (msg: string) => void;
  onProjectChanged: () => Promise<void> | void;
  onAuthChanged: () => Promise<void> | void;
}

const PROVIDER_META: Record<
  AiProviderId,
  { label: string; shortLabel: string; placeholder: string; suggestedModels: string[] }
> = {
  openai: {
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    placeholder: 'sk-...',
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  },
  anthropic: {
    label: 'Anthropic Claude',
    shortLabel: 'Anthropic',
    placeholder: 'sk-ant-...',
    suggestedModels: ['claude-sonnet-4-5', 'claude-3-5-haiku-latest'],
  },
  google: {
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    placeholder: 'AIza...',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  deepseek: {
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    placeholder: 'sk-...',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
};

const SOURCE_BADGES: Record<string, { label: string; variant: BadgeVariant }> = {
  'global-env': { label: 'Global (~/.healgate)', variant: 'accent' },
  'env-local': { label: 'Project (.healgate)', variant: 'success' },
  'process-env': { label: 'Env var', variant: 'warning' },
};

function SettingRow({
  label,
  htmlFor,
  description,
  children,
  alignTop = false,
}: {
  label: string;
  htmlFor?: string;
  description?: string;
  children: React.ReactNode;
  alignTop?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 py-3.5 sm:flex-row sm:justify-between sm:gap-6',
        alignTop ? 'sm:items-start' : 'sm:items-center',
      )}
    >
      <div className="min-w-0 sm:max-w-sm">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-[0.8125rem] font-medium text-foreground">
            {label}
          </label>
        ) : (
          <div className="text-[0.8125rem] font-medium text-foreground">{label}</div>
        )}
        {description ? (
          <p className="mt-0.5 text-[0.72rem] leading-snug text-foreground-2">{description}</p>
        ) : null}
      </div>
      <div className="w-full shrink-0 sm:w-auto sm:min-w-[17rem]">{children}</div>
    </div>
  );
}

export function SettingsView({
  settings,
  activeProject,
  authSession,
  isRunning,
  section: requestedSection,
  onSectionChange,
  canRemoveProject,
  initialDevCommand,
  themePreference,
  systemTheme,
  onChangeTheme,
  onUpdated,
  onNotify,
  onProjectChanged,
  onAuthChanged,
}: SettingsViewProps) {
  const section: SettingsSectionId =
    !activeProject && (requestedSection === 'auth' || requestedSection === 'project')
      ? 'ai'
      : requestedSection;
  const [activeKeyTab, setActiveKeyTab] = useState<AiProviderId>(settings.defaultProvider);

  const [provider, setProvider] = useState<AiProviderId>(settings.defaultProvider);
  const [model, setModel] = useState(settings.defaultModel);
  const [keyInputs, setKeyInputs] = useState<Record<AiProviderId, string>>({
    openai: '',
    anthropic: '',
    google: '',
    deepseek: '',
  });
  const [keyScope, setKeyScope] = useState<SettingsScope>('global');
  const [saving, setSaving] = useState(false);

  const [projectName, setProjectName] = useState(activeProject?.name ?? '');
  const [baseURL, setBaseURL] = useState(activeProject?.baseURL ?? '');
  const [devCommand, setDevCommand] = useState(initialDevCommand ?? '');
  const [savingTarget, setSavingTarget] = useState(false);
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [deleteWorkspaceFiles, setDeleteWorkspaceFiles] = useState(false);
  const [removing, setRemoving] = useState(false);

  const hasPendingKey = Object.values(keyInputs).some((v) => v.trim().length > 0);
  const aiDirty =
    hasPendingKey ||
    provider !== settings.defaultProvider ||
    (model.trim() || settings.defaultModels[provider]) !== settings.defaultModel;

  const targetDirty =
    activeProject !== null &&
    ((projectName.trim() !== '' && projectName.trim() !== activeProject.name) ||
      (baseURL.trim() !== '' && baseURL.trim() !== activeProject.baseURL) ||
      (activeProject.kind === 'repo' &&
        (devCommand.trim() || null) !== (initialDevCommand ?? null)));

  const handleSaveAi = async () => {
    setSaving(true);
    try {
      const apiKeys: Partial<Record<AiProviderId, string>> = {};
      for (const id of ['openai', 'anthropic', 'google', 'deepseek'] as const) {
        if (keyInputs[id].trim()) apiKeys[id] = keyInputs[id].trim();
      }
      const next = await saveSettingsApi({
        defaultProvider: provider,
        defaultModel: model.trim() || settings.defaultModels[provider],
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys, scope: keyScope } : {}),
      });
      setKeyInputs({ openai: '', anthropic: '', google: '', deepseek: '' });
      onUpdated(next);
      onNotify(
        Object.keys(apiKeys).length > 0
          ? keyScope === 'global'
            ? 'AI settings & key saved to ~/.healgate (shared across projects).'
            : 'AI settings & key saved to .healgate/.env.local.'
          : 'Default AI provider & model updated.',
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (target: AiProviderId, scope: SettingsScope) => {
    setSaving(true);
    try {
      const next = await saveSettingsApi({ apiKeys: { [target]: null }, scope });
      onUpdated(next);
      onNotify(
        scope === 'global'
          ? `Cleared global ${PROVIDER_META[target].label} key.`
          : `Cleared project ${PROVIDER_META[target].label} key.`,
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear key.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTarget = async () => {
    if (!activeProject) return;
    setSavingTarget(true);
    try {
      const patch: { name?: string; baseURL?: string } = {};
      if (projectName.trim() && projectName.trim() !== activeProject.name) {
        patch.name = projectName.trim();
      }
      if (baseURL.trim() && baseURL.trim() !== activeProject.baseURL) {
        patch.baseURL = baseURL.trim();
      }
      if (Object.keys(patch).length > 0) {
        await updateProjectApi(activeProject.id, patch);
      }
      if (activeProject.kind === 'repo') {
        const nextDev = devCommand.trim() || null;
        if (nextDev !== (initialDevCommand ?? null)) {
          const next = await saveSettingsApi({ devCommand: nextDev });
          onUpdated(next);
        }
      }
      await onProjectChanged();
      onNotify('Active project updated.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to update project.');
    } finally {
      setSavingTarget(false);
    }
  };

  const handleRemoveProject = async () => {
    if (!activeProject) return;
    setRemoving(true);
    try {
      const result = await deleteProjectApi(activeProject.id, deleteWorkspaceFiles);
      setRemoveDialogOpen(false);
      setDeleteWorkspaceFiles(false);
      onNotify(
        result.deletedFiles
          ? `Removed ${activeProject.name} and deleted its workspace files.`
          : `Removed ${activeProject.name} from the switcher.`,
      );
      await onProjectChanged();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove project.');
    } finally {
      setRemoving(false);
    }
  };

  const navGroups: Array<{
    heading: string;
    items: Array<{
      id: SettingsSectionId;
      label: string;
      icon: typeof KeyRound;
      dot?: 'success' | 'warning';
    }>;
  }> = [
    {
      heading: 'AI & Keys',
      items: [{ id: 'ai', label: 'AI Providers', icon: KeyRound }],
    },
    {
      heading: 'Workspace',
      items: [
        ...(activeProject
          ? [
              {
                id: 'auth' as const,
                label: 'Auth Session',
                icon: ShieldCheck,
                ...(authSession?.configured
                  ? { dot: (authSession.expired ? 'warning' : 'success') as 'warning' | 'success' }
                  : {}),
              },
              {
                id: 'project' as const,
                label: activeProject.kind === 'url' ? 'Website Target' : 'Project Target',
                icon: activeProject.kind === 'url' ? Globe : FolderGit2,
              },
            ]
          : []),
        { id: 'appearance', label: 'Appearance', icon: Palette },
      ],
    },
  ];

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    icon: typeof Monitor;
  }> = [
    { value: 'system', label: 'System', icon: Monitor },
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
  ];

  const sectionTitle =
    section === 'ai'
      ? {
          title: 'AI Providers',
          description:
            'Configure your default model and BYOK API keys — used once during creation, $0 on test runs.',
        }
      : section === 'auth'
        ? {
            title: 'Auth Session',
            description:
              'Sign in once in a real browser window to reuse cookies and localStorage across Flow Builder and $0 Playwright runs.',
          }
        : section === 'project'
          ? {
              title: activeProject?.kind === 'url' ? 'Website Target' : 'Project Target',
              description:
                'Rename, retarget, or remove the active project from the workspace switcher.',
            }
          : {
              title: 'Appearance',
              description: 'Choose how healgate Studio renders on this machine.',
            };

  const configuredCount = settings.providers.filter((p) => p.configured).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[12.5rem_minmax(0,1fr)] md:items-start">
        {/* Compact secondary settings navigation */}
        <aside aria-label="Settings sections" className="space-y-4 md:sticky md:top-6">
          <div>
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-[1.25rem] font-bold tracking-tight text-foreground md:text-[1rem]"
            >
              Settings
            </h1>
            <p className="mt-0.5 text-[0.72rem] text-muted-foreground">
              {configuredCount} of {settings.providers.length} keys set
            </p>
          </div>

          <div className="flex flex-wrap gap-1 md:flex-col md:gap-4">
            {navGroups.map((group) => (
              <div key={group.heading} className="contents md:block md:space-y-1">
                <div className="hidden px-2.5 text-[0.625rem] font-semibold tracking-wider text-muted-foreground uppercase md:block">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onSectionChange(item.id)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[0.8125rem] font-medium transition outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:flex md:w-full',
                        active
                          ? 'bg-accent text-accent-foreground'
                          : 'text-foreground-2 hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                      {item.dot ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'ml-auto h-1.5 w-1.5 shrink-0 rounded-full',
                            item.dot === 'warning' ? 'bg-warning' : 'bg-success',
                          )}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>

        {/* Right single unified content panel */}
        <section className="min-w-0 space-y-4">
          <header>
            <h2 className="text-[1.25rem] font-bold tracking-tight text-foreground">
              {sectionTitle.title}
            </h2>
            <p className="mt-0.5 text-[0.8125rem] text-foreground-2">{sectionTitle.description}</p>
          </header>

          {section === 'ai' ? (
            <div className="hg-card overflow-hidden">
              {/* Tabbed BYOK provider selector with status dots */}
              <div className="border-b border-border bg-secondary px-5 pt-4 pb-3.5">
                <Tabs
                  value={activeKeyTab}
                  onValueChange={(val) => setActiveKeyTab(val as AiProviderId)}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <TabsList className="h-9 bg-card">
                      {settings.providers.map((item) => {
                        const meta = PROVIDER_META[item.provider];
                        return (
                          <TabsTrigger
                            key={item.provider}
                            value={item.provider}
                            className="gap-2 px-3 text-[0.78rem] data-[state=active]:bg-accent data-[state=active]:text-accent-foreground"
                          >
                            <span>{meta.shortLabel}</span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                'h-1.5 w-1.5 rounded-full',
                                item.configured ? 'bg-success' : 'bg-border-strong',
                              )}
                            />
                            <span className="visually-hidden">
                              {item.configured ? ' (configured)' : ' (not configured)'}
                            </span>
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>

                    <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-[0.72rem]">
                      {(
                        [
                          { id: 'global', label: 'Global' },
                          { id: 'project', label: 'This project' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={keyScope === opt.id}
                          onClick={() => setKeyScope(opt.id)}
                          className={cn(
                            'cursor-pointer rounded-md px-2.5 py-1 font-medium transition',
                            keyScope === opt.id
                              ? 'bg-accent text-accent-foreground'
                              : 'text-foreground-2 hover:text-foreground',
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {settings.providers.map((item) => {
                    const meta = PROVIDER_META[item.provider];
                    const badge = SOURCE_BADGES[item.source];
                    const clearableScope: SettingsScope | null =
                      item.source === 'env-local'
                        ? 'project'
                        : item.source === 'global-env'
                          ? 'global'
                          : null;
                    return (
                      <TabsContent key={item.provider} value={item.provider} className="mt-3.5">
                        <div className="rounded-xl border border-border bg-card px-4 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[0.875rem] font-semibold text-foreground">
                                {meta.label}
                              </span>
                              <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[0.6875rem] text-muted-foreground">
                                {item.envVar}
                              </code>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {item.configured && badge ? (
                                <Badge variant={badge.variant} className="font-mono">
                                  <Check aria-hidden="true" />
                                  {item.masked} · {badge.label}
                                </Badge>
                              ) : (
                                <Badge variant="secondary">Not configured</Badge>
                              )}
                              {clearableScope ? (
                                <Button
                                  type="button"
                                  variant="destructiveGhost"
                                  size="icon-sm"
                                  disabled={saving}
                                  onClick={() => void handleClearKey(item.provider, clearableScope)}
                                  aria-label={`Clear ${meta.label} key`}
                                  title={`Clear ${meta.label} key`}
                                >
                                  <Trash2 aria-hidden="true" />
                                </Button>
                              ) : null}
                            </div>
                          </div>

                          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                            <Input
                              type="password"
                              autoComplete="off"
                              aria-label={`${meta.label} API key`}
                              value={keyInputs[item.provider]}
                              onChange={(e) =>
                                setKeyInputs((prev) => ({
                                  ...prev,
                                  [item.provider]: e.target.value,
                                }))
                              }
                              placeholder={
                                item.configured
                                  ? `Paste new key to replace (${item.masked})`
                                  : meta.placeholder
                              }
                              className="h-9 flex-1 font-mono text-[0.78rem]"
                            />
                            <Button
                              type="button"
                              size="sm"
                              disabled={saving || !keyInputs[item.provider].trim()}
                              onClick={() => void handleSaveAi()}
                              className="h-9 shrink-0 px-3.5"
                            >
                              <Check aria-hidden="true" />
                              Save key
                            </Button>
                          </div>
                        </div>
                      </TabsContent>
                    );
                  })}
                </Tabs>
              </div>

              {/* Default model rows separated by crisp hairlines */}
              <div className="divide-y divide-border px-5">
                <SettingRow
                  label="Default provider"
                  htmlFor="default-provider"
                  description="Used by Flow Builder and Edit with AI."
                >
                  <Select
                    value={provider}
                    onValueChange={(val) => {
                      const nextProvider = val as AiProviderId;
                      setProvider(nextProvider);
                      setModel(settings.defaultModels[nextProvider]);
                      setActiveKeyTab(nextProvider);
                    }}
                  >
                    <SelectTrigger
                      id="default-provider"
                      size="sm"
                      className="w-full sm:w-[17rem]"
                      aria-label="Default provider"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="openai">OpenAI</SelectItem>
                      <SelectItem value="anthropic">Anthropic Claude</SelectItem>
                      <SelectItem value="google">Google Gemini</SelectItem>
                      <SelectItem value="deepseek">DeepSeek</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingRow>

                <SettingRow
                  label="Default model"
                  htmlFor="default-model"
                  description="Pick a preset or enter any compatible model ID."
                  alignTop
                >
                  <div className="space-y-2 sm:w-[17rem]">
                    <Input
                      id="default-model"
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      className="h-8 font-mono text-[0.78rem]"
                    />
                    <div className="flex flex-wrap gap-1">
                      {PROVIDER_META[provider].suggestedModels.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setModel(preset)}
                          className={cn(
                            'cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[0.6875rem] transition',
                            model === preset
                              ? 'border-ring bg-accent text-accent-foreground'
                              : 'border-border bg-secondary text-foreground-2 hover:border-border-strong',
                          )}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                </SettingRow>
              </div>

              {/* Compact footer bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-secondary px-5 py-3">
                <span className="inline-flex items-center gap-1.5 text-[0.72rem] text-foreground-2">
                  <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />
                  <span>
                    Stored locally in{' '}
                    <code>
                      {keyScope === 'global' ? '~/.healgate/.env.local' : '.healgate/.env.local'}
                    </code>{' '}
                    (<code>0600</code>) · never exposed raw.
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || !aiDirty}
                  onClick={() => void handleSaveAi()}
                >
                  <Check aria-hidden="true" />
                  {saving ? 'Saving...' : 'Save changes'}
                </Button>
              </div>
            </div>
          ) : null}

          {section === 'auth' && activeProject ? (
            <AuthSessionCard
              baseURL={activeProject.baseURL}
              initialSession={authSession}
              isRunning={isRunning}
              onAuthChanged={onAuthChanged}
              onNotify={onNotify}
            />
          ) : null}

          {section === 'project' && activeProject ? (
            <div className="hg-card overflow-hidden">
              <div className="divide-y divide-border px-5">
                <SettingRow
                  label="Display name"
                  htmlFor="active-project-name"
                  description="Shown in the sidebar switcher and dashboard."
                >
                  <Input
                    id="active-project-name"
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="My App"
                    className="h-8 text-[0.8125rem] sm:w-[17rem]"
                  />
                </SettingRow>

                <SettingRow
                  label="Target URL"
                  htmlFor="active-base-url"
                  description="Base URL used for Flow Builder and Playwright runs."
                >
                  <Input
                    id="active-base-url"
                    type="url"
                    value={baseURL}
                    onChange={(e) => setBaseURL(e.target.value)}
                    placeholder="https://staging.example.com"
                    className="h-8 font-mono text-[0.78rem] sm:w-[17rem]"
                  />
                </SettingRow>

                {activeProject.kind === 'repo' ? (
                  <SettingRow
                    label="Dev server command"
                    htmlFor="active-dev-command"
                    description="Auto-started if the target URL is not already running."
                  >
                    <Input
                      id="active-dev-command"
                      type="text"
                      value={devCommand}
                      onChange={(e) => setDevCommand(e.target.value)}
                      placeholder="npm run dev"
                      className="h-8 font-mono text-[0.78rem] sm:w-[17rem]"
                    />
                  </SettingRow>
                ) : null}

                <SettingRow
                  label="Workspace path"
                  description={
                    activeProject.kind === 'url'
                      ? 'Managed workspace sharing the local Playwright runtime.'
                      : 'Local git repository — UI_DRIFT diff healing enabled.'
                  }
                >
                  <div className="flex items-center gap-2 sm:max-w-[20rem]">
                    <Badge
                      variant={activeProject.kind === 'url' ? 'accent' : 'success'}
                      className="shrink-0 font-mono text-[0.625rem]"
                    >
                      {activeProject.kind === 'url' ? 'Website' : 'Repo'}
                    </Badge>
                    <code
                      title={activeProject.projectDir}
                      className="truncate font-mono text-[0.72rem] text-muted-foreground"
                    >
                      {activeProject.projectDir}
                    </code>
                  </div>
                </SettingRow>

                <SettingRow
                  label="Remove project"
                  description={
                    activeProject.kind === 'url'
                      ? 'Remove from switcher, with optional workspace file cleanup.'
                      : 'Remove from switcher only — your git repo is never modified.'
                  }
                >
                  <div className="flex sm:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!canRemoveProject}
                      title={
                        canRemoveProject
                          ? 'Remove project from switcher'
                          : 'Add another project before removing this one'
                      }
                      onClick={() => setRemoveDialogOpen(true)}
                      className="text-destructive hover:bg-destructive-soft"
                    >
                      <Trash2 aria-hidden="true" />
                      Remove project
                    </Button>
                  </div>
                </SettingRow>
              </div>

              <div className="flex items-center justify-end border-t border-border bg-secondary px-5 py-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={savingTarget || !targetDirty}
                  onClick={() => void handleSaveTarget()}
                >
                  <Check aria-hidden="true" />
                  {savingTarget ? 'Saving...' : 'Save changes'}
                </Button>
              </div>
            </div>
          ) : null}

          {section === 'appearance' ? (
            <div className="hg-card overflow-hidden">
              <div className="divide-y divide-border px-5">
                <SettingRow
                  label="Color theme"
                  description={`Saved in your browser. System currently resolves to ${systemTheme}.`}
                >
                  <fieldset className="inline-flex w-full rounded-lg border border-border bg-secondary p-0.5 sm:w-auto">
                    <legend className="visually-hidden">Theme preference</legend>
                    {themeOptions.map((opt) => {
                      const Icon = opt.icon;
                      const selected = themePreference === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => onChangeTheme(opt.value)}
                          className={cn(
                            'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[0.78rem] font-medium transition outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:flex-none',
                            selected
                              ? 'bg-card text-foreground shadow-xs'
                              : 'text-foreground-2 hover:text-foreground',
                          )}
                        >
                          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </fieldset>
                </SettingRow>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {/* Remove project confirmation */}
      <ModalDialog
        open={removeDialogOpen}
        title={`Remove "${activeProject?.name ?? ''}"?`}
        description="It will disappear from the project switcher. Flows and runs stay on disk unless you delete workspace files."
        onClose={() => {
          if (!removing) setRemoveDialogOpen(false);
        }}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          {activeProject?.kind === 'url' ? (
            <label
              htmlFor="delete-workspace-files"
              className="flex cursor-pointer items-start gap-2.5 text-[0.8125rem] text-foreground"
            >
              <Checkbox
                id="delete-workspace-files"
                checked={deleteWorkspaceFiles}
                onCheckedChange={(checked) => setDeleteWorkspaceFiles(checked === true)}
                className="mt-0.5"
              />
              <span>
                Also delete the managed workspace files in <code>~/.healgate/workspaces</code>
              </span>
            </label>
          ) : (
            <p className="text-[0.75rem] text-foreground-2">
              Your git repository is never touched — only the switcher entry is removed.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={removing}
              onClick={() => setRemoveDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={removing}
              onClick={() => void handleRemoveProject()}
            >
              {removing ? 'Removing...' : 'Remove project'}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
