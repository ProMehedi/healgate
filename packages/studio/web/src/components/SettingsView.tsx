import { Check, KeyRound, Lock, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { saveSettingsApi } from '../api';
import type { AiProviderId, PublicSettings } from '../types';

interface SettingsViewProps {
  settings: PublicSettings;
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
};

export function SettingsView({ settings, onUpdated, onNotify }: SettingsViewProps) {
  const [provider, setProvider] = useState<AiProviderId>(settings.defaultProvider);
  const [model, setModel] = useState(settings.defaultModel);
  const [keyInputs, setKeyInputs] = useState<Record<AiProviderId, string>>({
    openai: '',
    anthropic: '',
    google: '',
  });
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const apiKeys: Partial<Record<AiProviderId, string>> = {};
      for (const id of ['openai', 'anthropic', 'google'] as const) {
        if (keyInputs[id].trim()) apiKeys[id] = keyInputs[id].trim();
      }
      const next = await saveSettingsApi({
        defaultProvider: provider,
        defaultModel: model.trim() || settings.defaultModels[provider],
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {}),
      });
      setKeyInputs({ openai: '', anthropic: '', google: '' });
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

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <div className="font-semibold">Bring Your Own Key — Local & Zero-Token on Runs</div>
          <p className="mt-1 text-emerald-100/80">
            API keys are written exclusively to git-ignored <code>.healgate/.env.local</code> (
            <code>0600</code> permissions) and are never sent back to the browser. They are invoked{' '}
            <strong>only</strong> when you explicitly click <em>New Flow (AI)</em> or{' '}
            <em>Edit with AI</em> — never during test runs.
          </p>
        </div>
      </div>

      {/* Default Provider & Model */}
      <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
        <h2 className="text-sm font-semibold text-zinc-100">Default AI Provider & Model</h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="default-provider" className="block text-xs font-medium text-zinc-400">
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
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="google">Google Gemini</option>
            </select>
          </div>

          <div>
            <label htmlFor="default-model" className="block text-xs font-medium text-zinc-400">
              Model ID
            </label>
            <input
              id="default-model"
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PROVIDER_META[provider].suggestedModels.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setModel(preset)}
                  className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300 transition hover:bg-zinc-700"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Provider API Keys */}
      <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-zinc-400" />
          <h2 className="text-sm font-semibold text-zinc-100">BYOK API Keys</h2>
        </div>

        <div className="space-y-4">
          {settings.providers.map((item) => {
            const meta = PROVIDER_META[item.provider];
            return (
              <div
                key={item.provider}
                className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-medium text-zinc-100">{meta.label}</span>
                    <span className="ml-2 font-mono text-[11px] text-zinc-500">{item.envVar}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.configured ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                        <Check className="h-3 w-3" />
                        {item.masked} ({item.source})
                      </span>
                    ) : (
                      <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                        Not configured
                      </span>
                    )}
                    {item.source === 'env-local' ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleClearKey(item.provider)}
                        aria-label={`Clear ${meta.label} key`}
                        className="rounded-lg p-1 text-zinc-400 transition hover:bg-rose-500/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
                  className="mt-3 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </section>
    </div>
  );
}
