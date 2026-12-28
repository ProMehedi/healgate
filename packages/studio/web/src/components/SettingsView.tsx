import { Check, KeyRound, Lock, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { saveSettingsApi } from '../api';
import type { ResolvedTheme, ThemePreference } from '../theme';
import type { AiProviderId, PublicSettings } from '../types';

interface SettingsViewProps {
  settings: PublicSettings;
  themePreference: ThemePreference;
  systemTheme: ResolvedTheme;
  onChangeTheme: (pref: ThemePreference) => void;
  onUpdated: (next: PublicSettings) => void;
  onNotify: (msg: string) => void;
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

export function SettingsView({
  settings,
  themePreference,
  systemTheme,
  onChangeTheme,
  onUpdated,
  onNotify,
}: SettingsViewProps) {
  const [provider, setProvider] = useState<AiProviderId>(settings.defaultProvider);
  const [model, setModel] = useState(settings.defaultModel);
  const [keyInputs, setKeyInputs] = useState<Record<AiProviderId, string>>({
    openai: '',
    anthropic: '',
    google: '',
    deepseek: '',
  });
  const [saving, setSaving] = useState(false);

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
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {}),
      });
      setKeyInputs({ openai: '', anthropic: '', google: '', deepseek: '' });
      onUpdated(next);
      onNotify('Settings saved locally to .healgate/.env.local.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (target: AiProviderId) => {
    setSaving(true);
    try {
      const next = await saveSettingsApi({ apiKeys: { [target]: null } });
      onUpdated(next);
      onNotify(`Cleared local ${PROVIDER_META[target].label} key.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear key.');
    } finally {
      setSaving(false);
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

  return (
    <div className="max-w-3xl space-y-5">
      <header>
        <h1
          id="main-heading"
          tabIndex={-1}
          className="text-[1.5rem] font-bold tracking-tight"
          style={{ color: 'var(--hg-text)' }}
        >
          Settings
        </h1>
        <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--hg-text-2)' }}>
          Appearance preferences and local-only BYOK AI provider keys.
        </p>
      </header>

      {/* Appearance (3-state System / Light / Dark) */}
      <section className="hg-card space-y-3 p-5">
        <div>
          <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
            Appearance
          </h2>
          <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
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
                className="flex items-center gap-3 rounded-xl border p-3.5 text-left transition"
                style={
                  selected
                    ? {
                        background: 'var(--hg-accent-soft)',
                        borderColor: 'var(--hg-accent)',
                        color: 'var(--hg-text)',
                      }
                    : {
                        background: 'var(--hg-surface-2)',
                        borderColor: 'var(--hg-border)',
                        color: 'var(--hg-text)',
                      }
                }
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                  style={
                    selected
                      ? { background: 'var(--hg-accent)', color: '#ffffff' }
                      : { background: 'var(--hg-surface)', color: 'var(--hg-text-2)' }
                  }
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[0.8125rem] font-semibold">{opt.label}</span>
                  <span className="block text-[0.6875rem]" style={{ color: 'var(--hg-text-2)' }}>
                    {opt.detail}
                  </span>
                </span>
              </button>
            );
          })}
        </fieldset>
      </section>

      {/* Local Security Callout */}
      <div
        className="flex items-start gap-3 rounded-xl border p-4 text-[0.75rem]"
        style={{
          background: 'var(--hg-pass-soft)',
          borderColor: 'var(--hg-pass-border)',
          color: 'var(--hg-text)',
        }}
      >
        <Lock
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: 'var(--hg-pass)' }}
        />
        <div>
          <div className="font-semibold">Bring Your Own Key — Zero tokens on test runs</div>
          <p className="mt-0.5" style={{ color: 'var(--hg-text-2)' }}>
            API keys are written strictly to git-ignored <code>.healgate/.env.local</code> (
            <code>0600</code> permissions) and never echoed raw to the browser.
          </p>
        </div>
      </div>

      {/* Default Provider & Model */}
      <section className="hg-card space-y-4 p-5">
        <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
          Default AI Provider & Model
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default-provider"
              className="block text-[0.75rem] font-medium"
              style={{ color: 'var(--hg-text-2)' }}
            >
              Provider
            </label>
            <select
              id="default-provider"
              value={provider}
              onChange={(e) => {
                const nextProvider = e.target.value as AiProviderId;
                setProvider(nextProvider);
                setModel(settings.defaultModels[nextProvider]);
              }}
              className="hg-input mt-1.5"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="google">Google Gemini</option>
              <option value="deepseek">DeepSeek</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="default-model"
              className="block text-[0.75rem] font-medium"
              style={{ color: 'var(--hg-text-2)' }}
            >
              Model ID
            </label>
            <input
              id="default-model"
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="hg-input mt-1.5 font-mono"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PROVIDER_META[provider].suggestedModels.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setModel(preset)}
                  className="rounded-md border px-2 py-0.5 font-mono text-[0.6875rem] transition"
                  style={{
                    background: 'var(--hg-surface-2)',
                    borderColor: 'var(--hg-border)',
                    color: 'var(--hg-text-2)',
                  }}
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
        <div className="flex items-center gap-2">
          <KeyRound aria-hidden="true" className="h-4 w-4" style={{ color: 'var(--hg-text-2)' }} />
          <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
            BYOK API Keys
          </h2>
        </div>

        <div className="space-y-3">
          {settings.providers.map((item) => {
            const meta = PROVIDER_META[item.provider];
            return (
              <div
                key={item.provider}
                className="rounded-xl border p-4"
                style={{
                  background: 'var(--hg-surface-2)',
                  borderColor: 'var(--hg-border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span
                      className="text-[0.875rem] font-semibold"
                      style={{ color: 'var(--hg-text)' }}
                    >
                      {meta.label}
                    </span>
                    <span
                      className="ml-2 font-mono text-[0.6875rem]"
                      style={{ color: 'var(--hg-muted)' }}
                    >
                      {item.envVar}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.configured ? (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                        style={{ background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }}
                      >
                        <Check aria-hidden="true" className="h-3 w-3" />
                        {item.masked} ({item.source})
                      </span>
                    ) : (
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[0.6875rem]"
                        style={{ background: 'var(--hg-surface)', color: 'var(--hg-muted)' }}
                      >
                        Not configured
                      </span>
                    )}
                    {item.source === 'env-local' ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleClearKey(item.provider)}
                        aria-label={`Clear ${meta.label} key`}
                        className="rounded-lg p-1.5 transition hover:opacity-80"
                        style={{ color: 'var(--hg-fail)' }}
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <input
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
                  className="hg-input mt-3 font-mono text-[0.75rem]"
                />
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-1">
          <button type="button" disabled={saving} onClick={handleSave} className="hg-btn-primary">
            <Check aria-hidden="true" className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save settings'}
          </button>
        </div>
      </section>
    </div>
  );
}
