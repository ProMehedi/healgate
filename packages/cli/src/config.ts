import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export interface GatekeeperConfig {
  appOrigins?: string[];
  ignoredOrigins?: string[];
  ignoredEndpoints?: Array<string | RegExp>;
  redactPatterns?: Array<string | RegExp>;
  redactKeys?: string[];
  retentionRuns?: number;
}

export interface LoadedConfigResult {
  config: GatekeeperConfig;
  configPath?: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const AUTO_CONFIG_FILENAMES = [
  'gatekeeper.config.json',
  'gatekeeper.config.ts',
  'gatekeeper.config.mts',
  'gatekeeper.config.mjs',
  'gatekeeper.config.js',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertStringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new ConfigError(`Invalid config field "${field}": expected an array of strings.`);
  }
  return value;
}

function assertPatternList(value: unknown, field: string): Array<string | RegExp> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' || v instanceof RegExp)) {
    throw new ConfigError(
      `Invalid config field "${field}": expected an array of strings or RegExp objects.`,
    );
  }
  return value;
}

function validateConfig(raw: unknown, filePath: string): GatekeeperConfig {
  if (!isRecord(raw)) {
    throw new ConfigError(`Invalid config in ${filePath}: default export must be an object.`);
  }

  const retentionRuns = raw.retentionRuns;
  if (
    retentionRuns !== undefined &&
    (typeof retentionRuns !== 'number' || !Number.isInteger(retentionRuns) || retentionRuns < 1)
  ) {
    throw new ConfigError(
      `Invalid config field "retentionRuns" in ${filePath}: expected a positive integer.`,
    );
  }

  const appOrigins = assertStringList(raw.appOrigins, 'appOrigins');
  const ignoredOrigins = assertStringList(raw.ignoredOrigins, 'ignoredOrigins');
  const ignoredEndpoints = assertPatternList(raw.ignoredEndpoints, 'ignoredEndpoints');
  const redactPatterns = assertPatternList(raw.redactPatterns, 'redactPatterns');
  const redactKeys = assertStringList(raw.redactKeys, 'redactKeys');

  return {
    ...(appOrigins !== undefined ? { appOrigins } : {}),
    ...(ignoredOrigins !== undefined ? { ignoredOrigins } : {}),
    ...(ignoredEndpoints !== undefined ? { ignoredEndpoints } : {}),
    ...(redactPatterns !== undefined ? { redactPatterns } : {}),
    ...(redactKeys !== undefined ? { redactKeys } : {}),
    ...(retentionRuns !== undefined ? { retentionRuns } : {}),
  };
}

async function importTsConfig(absPath: string): Promise<unknown> {
  const source = fs.readFileSync(absPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: absPath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
    const first = transpiled.diagnostics[0];
    const msg = first ? ts.flattenDiagnosticMessageText(first.messageText, '\n') : 'syntax error';
    throw new ConfigError(`Failed to compile ${absPath}: ${msg}`);
  }

  const encoded = Buffer.from(transpiled.outputText, 'utf8').toString('base64');
  const mod = (await import(`data:text/javascript;base64,${encoded}`)) as { default?: unknown };
  return mod.default ?? mod;
}

/**
 * Loads optional `gatekeeper.config.{json,ts,mts,mjs,js}` from `cwd`, or an
 * explicit `--config` path. Throws `ConfigError` if an explicit path is missing
 * or if the config file is malformed.
 */
export async function loadGatekeeperConfig(
  cwd: string,
  explicitPath?: string,
): Promise<LoadedConfigResult> {
  let targetPath: string | undefined;

  if (explicitPath !== undefined) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new ConfigError(`Config file not found: ${resolved}`);
    }
    targetPath = resolved;
  } else {
    for (const filename of AUTO_CONFIG_FILENAMES) {
      const candidate = path.join(cwd, filename);
      if (fs.existsSync(candidate)) {
        targetPath = candidate;
        break;
      }
    }
  }

  if (!targetPath) {
    return { config: {} };
  }

  const ext = path.extname(targetPath).toLowerCase();
  try {
    let raw: unknown;
    if (ext === '.json') {
      raw = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    } else if (ext === '.ts' || ext === '.mts') {
      raw = await importTsConfig(targetPath);
    } else if (ext === '.mjs' || ext === '.js' || ext === '.cjs') {
      const mod = (await import(pathToFileURL(targetPath).href)) as { default?: unknown };
      raw = mod.default ?? mod;
    } else {
      throw new ConfigError(
        `Unsupported config file extension "${ext}" (expected .json, .ts, .mts, .mjs, or .js).`,
      );
    }

    return {
      config: validateConfig(raw, targetPath),
      configPath: targetPath,
    };
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Failed to load config ${targetPath}: ${detail}`);
  }
}
