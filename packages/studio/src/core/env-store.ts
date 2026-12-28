import fs from 'node:fs';
import path from 'node:path';
import {
  type AiProviderId,
  DEFAULT_MODELS,
  HEALGATE_DIR,
  HEALGATE_ENV_FILE,
  loadConfig,
  saveConfig,
} from './config.js';

export const PROVIDER_ENV_VARS: Record<AiProviderId, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GEMINI_API_KEY',
};

const PROVIDER_FALLBACK_ENV_VARS: Partial<Record<AiProviderId, string[]>> = {
  google: ['GOOGLE_GENERATIVE_AI_API_KEY'],
};

export const ALL_PROVIDERS: AiProviderId[] = ['openai', 'anthropic', 'google'];

export interface ProviderKeyStatus {
  provider: AiProviderId;
  envVar: string;
  configured: boolean;
  source: 'env-local' | 'process-env' | 'none';
  masked: string | null;
}

export interface PublicSettings {
  defaultProvider: AiProviderId;
  defaultModel: string;
  defaultModels: Record<AiProviderId, string>;
  providers: ProviderKeyStatus[];
}

export interface UpdateSettingsInput {
  defaultProvider?: AiProviderId;
  defaultModel?: string;
  apiKeys?: Partial<Record<AiProviderId, string | null>>;
}

export function getEnvLocalPath(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR, HEALGATE_ENV_FILE);
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}...${trimmed.slice(-4)}`;
}

export function parseEnvFile(content: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    entries.set(key, value);
  }
  return entries;
}

function serializeEnvValue(value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new Error('API keys must not contain newline characters.');
  }
  if (/^[A-Za-z0-9._:/+-]+$/.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}

export function readEnvLocal(projectDir: string): Map<string, string> {
  const filePath = getEnvLocalPath(projectDir);
  if (!fs.existsSync(filePath)) return new Map();
  return parseEnvFile(fs.readFileSync(filePath, 'utf8'));
}

export function writeEnvLocal(projectDir: string, entries: Map<string, string>): string {
  const dir = path.join(projectDir, HEALGATE_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = getEnvLocalPath(projectDir);

  const lines = [
    '# Local BYOK API keys for healgate (git-ignored — never commit this file)',
    ...Array.from(entries.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${serializeEnvValue(v)}`),
    '',
  ];

  fs.writeFileSync(filePath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // chmod is a best-effort hardening step on POSIX filesystems
  }
  return filePath;
}

export function resolveProviderApiKey(
  projectDir: string,
  provider: AiProviderId,
  env: NodeJS.ProcessEnv = process.env,
): { key: string | null; source: 'env-local' | 'process-env' | 'none' } {
  const envVar = PROVIDER_ENV_VARS[provider];
  const localMap = readEnvLocal(projectDir);

  const localVal = localMap.get(envVar)?.trim();
  if (localVal) {
    return { key: localVal, source: 'env-local' };
  }

  const processVal = env[envVar]?.trim();
  if (processVal) {
    return { key: processVal, source: 'process-env' };
  }

  for (const fallbackVar of PROVIDER_FALLBACK_ENV_VARS[provider] ?? []) {
    const localFallback = localMap.get(fallbackVar)?.trim();
    if (localFallback) return { key: localFallback, source: 'env-local' };
    const envFallback = env[fallbackVar]?.trim();
    if (envFallback) return { key: envFallback, source: 'process-env' };
  }

  return { key: null, source: 'none' };
}

export function getPublicSettings(
  projectDir: string,
  env: NodeJS.ProcessEnv = process.env,
): PublicSettings {
  const config = loadConfig(projectDir);
  const defaultProvider: AiProviderId = config?.defaultProvider ?? 'openai';
  const defaultModel = config?.defaultModel ?? DEFAULT_MODELS[defaultProvider];

  const providers: ProviderKeyStatus[] = ALL_PROVIDERS.map((provider) => {
    const resolved = resolveProviderApiKey(projectDir, provider, env);
    return {
      provider,
      envVar: PROVIDER_ENV_VARS[provider],
      configured: resolved.key !== null,
      source: resolved.source,
      masked: resolved.key ? maskSecret(resolved.key) : null,
    };
  });

  return {
    defaultProvider,
    defaultModel,
    defaultModels: { ...DEFAULT_MODELS },
    providers,
  };
}

function isValidProvider(value: unknown): value is AiProviderId {
  return value === 'openai' || value === 'anthropic' || value === 'google';
}

export function updateSettings(
  projectDir: string,
  input: UpdateSettingsInput,
  env: NodeJS.ProcessEnv = process.env,
): PublicSettings {
  if (input.defaultProvider !== undefined && !isValidProvider(input.defaultProvider)) {
    throw new Error(`Unsupported provider "${String(input.defaultProvider)}".`);
  }

  if (input.apiKeys) {
    const entries = readEnvLocal(projectDir);
    let dirty = false;

    for (const [providerKey, rawValue] of Object.entries(input.apiKeys)) {
      if (!isValidProvider(providerKey)) {
        throw new Error(`Unsupported provider "${providerKey}".`);
      }
      const envVar = PROVIDER_ENV_VARS[providerKey];
      if (rawValue === null || rawValue === '') {
        if (entries.delete(envVar)) dirty = true;
      } else if (typeof rawValue === 'string') {
        const trimmed = rawValue.trim();
        if (trimmed.length === 0) {
          if (entries.delete(envVar)) dirty = true;
        } else {
          if (/[\r\n]/.test(trimmed)) {
            throw new Error(`Invalid API key for ${providerKey}: newlines are not allowed.`);
          }
          entries.set(envVar, trimmed);
          dirty = true;
        }
      }
    }

    if (dirty) {
      writeEnvLocal(projectDir, entries);
    }
  }

  if (input.defaultProvider !== undefined || input.defaultModel !== undefined) {
    const config = loadConfig(projectDir);
    if (config) {
      const nextProvider = input.defaultProvider ?? config.defaultProvider;
      const nextModel =
        input.defaultModel !== undefined && input.defaultModel.trim().length > 0
          ? input.defaultModel.trim()
          : input.defaultProvider && input.defaultProvider !== config.defaultProvider
            ? DEFAULT_MODELS[nextProvider]
            : config.defaultModel;
      saveConfig(projectDir, {
        ...config,
        defaultProvider: nextProvider,
        defaultModel: nextModel,
      });
    }
  }

  return getPublicSettings(projectDir, env);
}
