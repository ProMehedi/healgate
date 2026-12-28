import fs from 'node:fs';
import path from 'node:path';
import {
  type AiProviderId,
  DEFAULT_MODELS,
  HEALGATE_DIR,
  HEALGATE_ENV_FILE,
  isAiProviderId,
  loadConfig,
  saveConfig,
} from './config.js';
import {
  getGlobalEnvLocalPath,
  loadProjectRegistry,
  setGlobalPreferences,
  syncRegistryProjectFromConfig,
  validateRemoteUrl,
} from './projects.js';

export { getGlobalEnvLocalPath };

export const PROVIDER_ENV_VARS: Record<AiProviderId, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

const PROVIDER_FALLBACK_ENV_VARS: Partial<Record<AiProviderId, string[]>> = {
  google: ['GOOGLE_GENERATIVE_AI_API_KEY'],
};

export const ALL_PROVIDERS: AiProviderId[] = ['openai', 'anthropic', 'google', 'deepseek'];

export type ApiKeySource = 'env-local' | 'global-env' | 'process-env' | 'none';

export interface ProviderKeyStatus {
  provider: AiProviderId;
  envVar: string;
  configured: boolean;
  source: ApiKeySource;
  masked: string | null;
}

export interface PublicSettings {
  defaultProvider: AiProviderId;
  defaultModel: string;
  defaultModels: Record<AiProviderId, string>;
  providers: ProviderKeyStatus[];
}

export type SettingsScope = 'global' | 'project';

export interface UpdateSettingsInput {
  defaultProvider?: AiProviderId;
  defaultModel?: string;
  apiKeys?: Partial<Record<AiProviderId, string | null>>;
  scope?: SettingsScope;
  baseURL?: string;
  devCommand?: string | null;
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

function serializeEnvFile(entries: Map<string, string>, header: string): string {
  return [
    header,
    ...Array.from(entries.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${serializeEnvValue(v)}`),
    '',
  ].join('\n');
}

function writeEnvFileSecurely(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // chmod is a best-effort hardening step on POSIX filesystems
  }
}

export function readEnvLocal(projectDir: string | null): Map<string, string> {
  if (!projectDir) return new Map();
  const filePath = getEnvLocalPath(projectDir);
  if (!fs.existsSync(filePath)) return new Map();
  return parseEnvFile(fs.readFileSync(filePath, 'utf8'));
}

export function writeEnvLocal(projectDir: string, entries: Map<string, string>): string {
  const filePath = getEnvLocalPath(projectDir);
  writeEnvFileSecurely(
    filePath,
    serializeEnvFile(
      entries,
      '# Local BYOK API keys for healgate (git-ignored — never commit this file)',
    ),
  );
  return filePath;
}

export function readGlobalEnvLocal(): Map<string, string> {
  const filePath = getGlobalEnvLocalPath();
  if (!fs.existsSync(filePath)) return new Map();
  return parseEnvFile(fs.readFileSync(filePath, 'utf8'));
}

export function writeGlobalEnvLocal(entries: Map<string, string>): string {
  const filePath = getGlobalEnvLocalPath();
  writeEnvFileSecurely(
    filePath,
    serializeEnvFile(
      entries,
      '# Global BYOK API keys for healgate (shared across all projects — never commit this file)',
    ),
  );
  return filePath;
}

function pickKey(
  projectMap: Map<string, string>,
  globalMap: Map<string, string>,
  env: NodeJS.ProcessEnv,
  envVar: string,
): { key: string; source: ApiKeySource } | null {
  const localVal = projectMap.get(envVar)?.trim();
  if (localVal) return { key: localVal, source: 'env-local' };
  const globalVal = globalMap.get(envVar)?.trim();
  if (globalVal) return { key: globalVal, source: 'global-env' };
  const processVal = env[envVar]?.trim();
  if (processVal) return { key: processVal, source: 'process-env' };
  return null;
}

export function resolveProviderApiKey(
  projectDir: string | null,
  provider: AiProviderId,
  env: NodeJS.ProcessEnv = process.env,
): { key: string | null; source: ApiKeySource } {
  const envVar = PROVIDER_ENV_VARS[provider];
  const localMap = readEnvLocal(projectDir);
  const globalMap = readGlobalEnvLocal();

  const primary = pickKey(localMap, globalMap, env, envVar);
  if (primary) return primary;

  for (const fallbackVar of PROVIDER_FALLBACK_ENV_VARS[provider] ?? []) {
    const fallback = pickKey(localMap, globalMap, env, fallbackVar);
    if (fallback) return fallback;
  }

  return { key: null, source: 'none' };
}

export function getPublicSettings(
  projectDir: string | null,
  env: NodeJS.ProcessEnv = process.env,
): PublicSettings {
  const config = projectDir ? loadConfig(projectDir) : null;
  const globalPrefs = config ? null : loadProjectRegistry().preferences;
  const defaultProvider: AiProviderId =
    config?.defaultProvider ??
    (globalPrefs?.defaultProvider && isAiProviderId(globalPrefs.defaultProvider)
      ? globalPrefs.defaultProvider
      : 'openai');
  const defaultModel =
    config?.defaultModel ?? (globalPrefs?.defaultModel?.trim() || DEFAULT_MODELS[defaultProvider]);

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

function applyApiKeyEntries(
  entries: Map<string, string>,
  apiKeys: Partial<Record<AiProviderId, string | null>>,
): boolean {
  let dirty = false;
  for (const [providerKey, rawValue] of Object.entries(apiKeys)) {
    if (!isAiProviderId(providerKey)) {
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
  return dirty;
}

export function updateSettings(
  projectDir: string | null,
  input: UpdateSettingsInput,
  env: NodeJS.ProcessEnv = process.env,
): PublicSettings {
  if (input.defaultProvider !== undefined && !isAiProviderId(input.defaultProvider)) {
    throw new Error(`Unsupported provider "${String(input.defaultProvider)}".`);
  }
  const scope: SettingsScope = input.scope ?? 'global';

  if (input.apiKeys) {
    if (scope === 'global') {
      const entries = readGlobalEnvLocal();
      if (applyApiKeyEntries(entries, input.apiKeys)) {
        writeGlobalEnvLocal(entries);
      }
    } else {
      if (!projectDir) {
        throw new Error('Cannot save project-scoped API keys without an active project.');
      }
      const entries = readEnvLocal(projectDir);
      if (applyApiKeyEntries(entries, input.apiKeys)) {
        writeEnvLocal(projectDir, entries);
      }
    }
  }

  if (input.baseURL !== undefined || input.devCommand !== undefined) {
    if (!projectDir) {
      throw new Error('Cannot update project settings without an active project.');
    }
    const config = loadConfig(projectDir);
    if (config) {
      const nextConfig = { ...config };
      if (input.baseURL !== undefined) {
        nextConfig.baseURL = validateRemoteUrl(input.baseURL);
      }
      if (input.devCommand !== undefined) {
        const devCommand = typeof input.devCommand === 'string' ? input.devCommand.trim() : null;
        nextConfig.devCommand = devCommand && devCommand.length > 0 ? devCommand : null;
      }
      saveConfig(projectDir, nextConfig);
      syncRegistryProjectFromConfig(projectDir);
    }
  }

  if (input.defaultProvider !== undefined || input.defaultModel !== undefined) {
    const config = projectDir ? loadConfig(projectDir) : null;
    if (projectDir && config) {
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
      setGlobalPreferences({
        defaultProvider: nextProvider,
        defaultModel: nextModel,
      });
    } else {
      setGlobalPreferences({
        ...(input.defaultProvider !== undefined ? { defaultProvider: input.defaultProvider } : {}),
        ...(input.defaultModel !== undefined && input.defaultModel.trim().length > 0
          ? { defaultModel: input.defaultModel.trim() }
          : {}),
      });
    }
  }

  return getPublicSettings(projectDir, env);
}
