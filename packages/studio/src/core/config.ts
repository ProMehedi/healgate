import fs from 'node:fs';
import path from 'node:path';

export type FrameworkId =
  'next' | 'vite' | 'sveltekit' | 'nuxt' | 'astro' | 'remix' | 'cra' | 'generic';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

export type AiProviderId = 'openai' | 'anthropic' | 'google' | 'deepseek';

export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
  deepseek: 'deepseek-chat',
};

export function isAiProviderId(value: unknown): value is AiProviderId {
  return value === 'openai' || value === 'anthropic' || value === 'google' || value === 'deepseek';
}

export const HEALGATE_DIR = '.healgate';
export const HEALGATE_CONFIG_FILE = 'config.json';
export const HEALGATE_FLOWS_DIR = 'flows';
export const HEALGATE_RUNS_DIR = 'runs';
export const HEALGATE_AUTH_DIR = 'auth';
export const DEFAULT_AUTH_PROFILE = 'default';
export const HEALGATE_ENV_FILE = '.env.local';

export interface HealGateStudioConfig {
  schemaVersion: 1;
  framework: FrameworkId;
  packageManager: PackageManager;
  baseURL: string;
  devCommand: string | null;
  testDir: string;
  playwrightConfig: string;
  defaultProvider: AiProviderId;
  defaultModel: string;
}

export function getStudioDir(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR);
}

export function getConfigPath(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR, HEALGATE_CONFIG_FILE);
}

export function saveConfig(projectDir: string, config: HealGateStudioConfig): string {
  const dir = getStudioDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const configPath = getConfigPath(projectDir);
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return configPath;
}

export function loadConfig(projectDir: string): HealGateStudioConfig | null {
  const configPath = getConfigPath(projectDir);
  if (!fs.existsSync(configPath)) return null;
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid healgate config at ${configPath}`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error(
      `Unsupported healgate config schemaVersion "${String(obj.schemaVersion)}" at ${configPath}`,
    );
  }
  if (
    typeof obj.framework !== 'string' ||
    typeof obj.packageManager !== 'string' ||
    typeof obj.baseURL !== 'string' ||
    typeof obj.testDir !== 'string' ||
    typeof obj.playwrightConfig !== 'string'
  ) {
    throw new Error(`Malformed healgate config at ${configPath}`);
  }
  return obj as unknown as HealGateStudioConfig;
}
