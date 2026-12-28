import { Check, FolderGit2, Globe, KeyRound, Lock, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteProjectApi, saveSettingsApi, updateProjectApi } from '../api';
import { cn } from '../lib/utils';
import type { ResolvedTheme, ThemePreference } from '../theme';
import type { AiProviderId, PublicSettings, RegisteredProject, SettingsScope } from '../types';
import { ModalDialog } from './ModalDialog';
import { Badge, type BadgeVariant } from './ui/badge';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

interface SettingsViewProps {
  settings: PublicSettings;
  activeProject: RegisteredProject | null;
  canRemoveProject: boolean;
  initialDevCommand: string | null;
  themePreference: ThemePreference;
  systemTheme: ResolvedTheme;
  onChangeTheme: (pref: ThemePreference) => void;
  onUpdated: (next: PublicSettings) => void;
  onNotify: (msg: string) => void;
  onProjectChanged: () => Promise<void> | void;
}

const PROVIDER_META: Record<
  AiProviderId,
  { label: string; placeholder: string; suggestedModels: string[] }
> = {
  openai: {
    label: 'OpenAI',
    placeholder: 'sk-...',
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  },
  anthropic: {
    label: 'Anthropic Claude',
    placeholder: 'sk-ant-...',
    suggestedModels: ['claude-sonnet-4-5', 'claude-3-5-haiku-latest'],
  },
  google: {
    label: 'Google Gemini',
    placeholder: 'AIza...',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  deepseek: {
    label: 'DeepSeek',
    placeholder: 'sk-...',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
};

const SOURCE_BADGES: Record<string, { label: string; variant: BadgeVariant }> = {
  'global-env': { label: 'Global (~/.healgate)', variant: 'accent' },
  'env-local': { label: 'Project (.healgate)', variant: 'success' },
  'process-env': { label: 'Env var', variant: 'warning' },
};

export function SettingsView({
  settings,
  activeProject,
  canRemoveProject,
  initialDevCommand,
  themePreference,
  systemTheme,
  onChangeTheme,
  onUpdated,
  onNotify,
  onProjectChanged,
}: SettingsViewProps) {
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

  const handleSave = async () => {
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
        keyScope === 'global'
          ? 'Settings saved to ~/.healgate (shared across all projects).'
          : 'Settings saved locally to .healgate/.env.local.',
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

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    detail: string;
    icon: typeof Monitor;
  }> = [
    {
      value: 'system',
      label: 'System',
      detail: `Currently ${systemTheme}`,
      icon: Monitor,
    },
    { value: 'light', label: 'Light', detail: 'Bright workspace', icon: Sun },
    { value: 'dark', label: 'Dark', detail: 'Low-glare dark slate', icon: Moon },
  ];

  const targetDirty =
    activeProject !== null &&
    ((projectName.trim() !== '' && projectName.trim() !== activeProject.name) ||
      (baseURL.trim() !== '' && baseURL.trim() !== activeProject.baseURL) ||
      (activeProject.kind === 'repo' &&
        (devCommand.trim() || null) !== (initialDevCommand ?? null)));

  return (
    <div className="max-w-3xl space-y-5">
      <header>
        <h1
          id="main-heading"
          tabIndex={-1}
          className="text-[1.5rem] font-bold tracking-tight text-foreground"
        >
          Settings
        </h1>
        <p className="mt-0.5 text-[0.8125rem] text-foreground-2">
          Active project target, appearance, and BYOK AI provider keys.
        </p>
      </header>

      {/* Active Project */}
      {activeProject ? (
        <section className="hg-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {activeProject.kind === 'url' ? (
                <Globe aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground-2" />
              ) : (
                <FolderGit2 aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground-2" />
              )}
              <h2 className="text-[0.9375rem] font-semibold text-foreground">Active project</h2>
              <Badge
                variant={activeProject.kind === 'url' ? 'accent' : 'success'}
                className="font-mono text-[0.625rem]"
              >
                {activeProject.kind === 'url' ? 'Website' : 'Local repo'}
              </Badge>
            </div>
            <Button
              type="button"
              variant="destructiveGhost"
              size="sm"
              disabled={!canRemoveProject}
              title={
                canRemoveProject
                  ? 'Remove project from switcher'
                  : 'Add another project before removing this one'
              }
              onClick={() => setRemoveDialogOpen(true)}
            >
              <Trash2 aria-hidden="true" />
              Remove project
            </Button>
          </div>
          <p className="truncate font-mono text-[0.6875rem] text-muted-foreground">
            {activeProject.projectDir}
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="active-project-name"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Display name
              </label>
              <Input
                id="active-project-name"
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="My App"
                className="mt-1.5"
              />
            </div>

            <div>
              <label
                htmlFor="active-base-url"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Target URL (baseURL)
              </label>
              <Input
                id="active-base-url"
                type="url"
                value={baseURL}
                onChange={(e) => setBaseURL(e.target.value)}
                placeholder="https://staging.example.com"
                className="mt-1.5 font-mono"
              />
            </div>

            {activeProject.kind === 'repo' ? (
              <div className="sm:col-span-2">
                <label
                  htmlFor="active-dev-command"
                  className="block text-[0.75rem] font-medium text-foreground-2"
                >
                  Dev server command{' '}
                  <span className="text-muted-foreground">(optional for live URLs)</span>
                </label>
                <Input
                  id="active-dev-command"
                  type="text"
                  value={devCommand}
                  onChange={(e) => setDevCommand(e.target.value)}
                  placeholder="npm run dev"
                  className="mt-1.5 font-mono"
                />
              </div>
            ) : null}
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={savingTarget || !targetDirty}
              onClick={() => void handleSaveTarget()}
            >
              {savingTarget ? 'Saving...' : 'Save project'}
            </Button>
          </div>
        </section>
      ) : null}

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

      {/* Appearance (3-state System / Light / Dark) */}
      <section className="hg-card space-y-3 p-5">
        <div>
          <h2 className="text-[0.9375rem] font-semibold text-foreground">Appearance</h2>
          <p className="mt-0.5 text-[0.75rem] text-foreground-2">
            Choose how healgate Studio renders locally. Stored in your browser.
          </p>
        </div>

        <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                  'flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-left transition outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  selected
                    ? 'border-ring bg-accent text-foreground'
                    : 'border-border bg-secondary text-foreground hover:border-border-strong',
                )}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                    selected ? 'bg-primary text-primary-foreground' : 'bg-card text-foreground-2',
                  )}
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[0.8125rem] font-semibold">{opt.label}</span>
                  <span className="block text-[0.6875rem] text-foreground-2">{opt.detail}</span>
                </span>
              </button>
            );
          })}
        </fieldset>
      </section>

      {/* Local Security Callout */}
      <div
        className="flex items-start gap-3 rounded-xl border p-4 text-[0.75rem] text-foreground"
        style={{
          background: 'var(--hg-pass-soft)',
          borderColor: 'var(--hg-pass-border)',
        }}
      >
        <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
        <div>
          <div className="font-semibold">Bring Your Own Key — Zero tokens on test runs</div>
          <p className="mt-0.5 text-foreground-2">
            API keys are written to git-ignored <code>.env.local</code> files (global{' '}
            <code>~/.healgate</code> shared across projects, or per-project <code>.healgate/</code>)
            with <code>0600</code> permissions and never echoed raw to the browser.
          </p>
        </div>
      </div>

      {/* Default Provider & Model */}
      <section className="hg-card space-y-4 p-5">
        <h2 className="text-[0.9375rem] font-semibold text-foreground">
          Default AI Provider & Model
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default-provider"
              className="block text-[0.75rem] font-medium text-foreground-2"
            >
              Provider
            </label>
            <Select
              value={provider}
              onValueChange={(val) => {
                const nextProvider = val as AiProviderId;
                setProvider(nextProvider);
                setModel(settings.defaultModels[nextProvider]);
              }}
            >
              <SelectTrigger id="default-provider" className="mt-1.5" aria-label="Default provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="anthropic">Anthropic Claude</SelectItem>
                <SelectItem value="google">Google Gemini</SelectItem>
                <SelectItem value="deepseek">DeepSeek</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label
              htmlFor="default-model"
              className="block text-[0.75rem] font-medium text-foreground-2"
            >
              Model ID
            </label>
            <Input
              id="default-model"
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="mt-1.5 font-mono"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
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
        </div>
      </section>

      {/* Provider API Keys */}
      <section className="hg-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound aria-hidden="true" className="h-4 w-4 text-foreground-2" />
            <h2 className="text-[0.9375rem] font-semibold text-foreground">BYOK API Keys</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[0.72rem] text-foreground-2">Save keys to</span>
            <Select value={keyScope} onValueChange={(v) => setKeyScope(v as SettingsScope)}>
              <SelectTrigger
                size="sm"
                className="w-56 text-[0.75rem]"
                aria-label="API key save scope"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="global">Global (~/.healgate) — all projects</SelectItem>
                <SelectItem value="project">This project only (.healgate)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-3">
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
              <div key={item.provider} className="rounded-xl border border-border bg-secondary p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[0.875rem] font-semibold text-foreground">
                      {meta.label}
                    </span>
                    <span className="ml-2 font-mono text-[0.6875rem] text-muted-foreground">
                      {item.envVar}
                    </span>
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
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                </div>

                <Input
                  type="password"
                  autoComplete="off"
                  value={keyInputs[item.provider]}
                  onChange={(e) =>
                    setKeyInputs((prev) => ({ ...prev, [item.provider]: e.target.value }))
                  }
                  placeholder={
                    item.configured
                      ? `Enter a new ${meta.label} key to replace (${item.masked})`
                      : meta.placeholder
                  }
                  className="mt-3 font-mono text-[0.78rem]"
                />
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-1">
          <Button type="button" disabled={saving} onClick={handleSave}>
            <Check aria-hidden="true" />
            {saving ? 'Saving...' : 'Save settings'}
          </Button>
        </div>
      </section>
    </div>
  );
}
