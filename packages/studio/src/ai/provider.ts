import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { type AiProviderId, DEFAULT_MODELS, loadConfig } from '../core/config.js';
import { PROVIDER_ENV_VARS, resolveProviderApiKey } from '../core/env-store.js';

export interface ResolvedModel {
  provider: AiProviderId;
  modelId: string;
  model: LanguageModel;
}

export function createByokLanguageModel(
  projectDir: string,
  overrides?: { provider?: AiProviderId; model?: string },
  env: NodeJS.ProcessEnv = process.env,
): ResolvedModel {
  const config = loadConfig(projectDir);
  const provider: AiProviderId = overrides?.provider ?? config?.defaultProvider ?? 'openai';
  const modelId =
    overrides?.model?.trim() ||
    (overrides?.provider && overrides.provider !== config?.defaultProvider
      ? DEFAULT_MODELS[provider]
      : config?.defaultModel) ||
    DEFAULT_MODELS[provider];

  const { key } = resolveProviderApiKey(projectDir, provider, env);
  if (!key) {
    const envVar = PROVIDER_ENV_VARS[provider];
    throw new Error(
      `No BYOK API key configured for "${provider}". Set ${envVar} in .healgate/.env.local (or Settings -> BYOK API Keys in healgate studio).`,
    );
  }

  switch (provider) {
    case 'openai': {
      const openai = createOpenAI({ apiKey: key });
      return { provider, modelId, model: openai(modelId) };
    }
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey: key });
      return { provider, modelId, model: anthropic(modelId) };
    }
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey: key });
      return { provider, modelId, model: google(modelId) };
    }
    case 'deepseek': {
      // DeepSeek is OpenAI-compatible but supports /chat/completions only (not /responses).
      const deepseek = createOpenAI({
        apiKey: key,
        baseURL: 'https://api.deepseek.com',
        name: 'deepseek',
      });
      return { provider, modelId, model: deepseek.chat(modelId) };
    }
  }
}
