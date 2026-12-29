import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_STORE_DIR_NAME,
  type RedactOptions,
  readRunBundles,
  redactFailureBundle,
  SCHEMA_VERSION,
  SchemaValidationError,
} from '@healgate/core';
import { type TriageReport, triageRun, VERDICTS } from '@healgate/gatekeeper';
import { loadGatekeeperConfig } from './config.js';
import { formatDemoJson, formatDemoReport, runOfflineDemo } from './demo.js';
import { formatTriageJson, formatTriageReport, shouldUseColor } from './format.js';
import { dispatchStudioCommand, isStudioCommand } from './studio-dispatch.js';

export const CLI_VERSION = '0.3.1' as const;

export interface CliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  isTTY: boolean;
  env: Readonly<Record<string, string | undefined>>;
}

export function getVersionLine(): string {
  return `healgate ${CLI_VERSION} (schema v${SCHEMA_VERSION}, verdicts: ${VERDICTS.join('|')})`;
}

export function getHelpText(): string {
  return [
    `healgate ${CLI_VERSION} — zero-token Playwright QA Studio & Pre-Heal Gate`,
    '',
    'Usage:',
    '  healgate init [options]              Auto-detect framework & configure Playwright + reporter',
    '  healgate studio [options]            Launch local QA Studio web dashboard (localhost:4100)',
    '  healgate create "<prompt>" [options] Explore live app once with BYOK AI & compile .spec.ts',
    '  healgate run [flow-or-spec]          Run Playwright tests at $0 tokens with healgate triage',
    '  healgate auth <login|status|clear>   Capture & reuse a local Playwright login session',
    '  healgate rewrite <flow> "<prompt>"   Explicitly edit a spec with BYOK AI (diff + verify)',
    '  healgate triage [options]            Deterministic Pre-Heal Gate triage from trace.zip + git diff',
    '  healgate demo [options]              Offline 3-scene golden trace demo (0 API calls)',
    '',
    'Options (demo):',
    '  --json               Output machine-readable JSON demo report',
    '  --explain            Print stage-by-stage decision tree for each demo scene',
    '',
    'Options (triage):',
    '  --run-id <id>        Read .gatekeeper/runs/<id>.jsonl instead of latest.json',
    '  --input <file>       Read an explicit FailureBundle JSONL file',
    '  --store-dir <dir>    Override .gatekeeper directory path',
    '  --cwd <dir>          Working directory for git diff, specs, and config',
    '  --base-ref <ref>     Base git ref for diff correlation (e.g. origin/main)',
    '  --no-repro           Skip Stage 1 isolated re-run when retriesConfigured === 0',
    '  --json               Output machine-readable JSON TriageReport',
    '  --explain            Print stage-by-stage decision tree with evidence IDs',
    '  --verbose            Show all tests per cluster and diff excerpts',
    '  --config <path>      Explicit path to gatekeeper.config.{json,ts,mjs,js}',
    '  -h, --help           Show help',
    '  -v, --version        Show version',
    '',
    'Exit codes:',
    '  0  No failures or only FLAKE findings',
    '  1  One or more APP_ERROR, VALUE_MISMATCH, UI_DRIFT, or UNKNOWN findings',
    '  2  Usage, config, missing input, or runtime error',
    '',
  ].join('\n');
}

function getExitCodeForReport(report: TriageReport): number {
  const actionable =
    report.counts.APP_ERROR +
    report.counts.VALUE_MISMATCH +
    report.counts.UI_DRIFT +
    report.counts.UNKNOWN;
  return actionable > 0 ? 1 : 0;
}

async function runTriageCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        'run-id': { type: 'string' },
        input: { type: 'string' },
        'store-dir': { type: 'string' },
        cwd: { type: 'string' },
        'base-ref': { type: 'string' },
        'no-repro': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        explain: { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false },
        config: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate triage: ${msg}\nRun "healgate triage --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help === true) {
    io.stdout(getHelpText());
    return 0;
  }

  const cwd = typeof values.cwd === 'string' ? path.resolve(values.cwd) : process.cwd();
  const storeDir =
    typeof values['store-dir'] === 'string'
      ? path.resolve(cwd, values['store-dir'])
      : path.join(cwd, DEFAULT_STORE_DIR_NAME);

  const explicitConfig = typeof values.config === 'string' ? values.config : undefined;
  const runId = typeof values['run-id'] === 'string' ? values['run-id'] : undefined;
  const inputFile = typeof values.input === 'string' ? path.resolve(cwd, values.input) : undefined;
  const baseRef = typeof values['base-ref'] === 'string' ? values['base-ref'] : undefined;
  const noRepro = values['no-repro'] === true;
  const asJson = values.json === true;
  const explain = values.explain === true;
  const verbose = values.verbose === true;

  let config: Awaited<ReturnType<typeof loadGatekeeperConfig>>['config'];
  try {
    const loaded = await loadGatekeeperConfig(cwd, explicitConfig);
    config = loaded.config;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate triage: ${msg}\n`);
    return 2;
  }

  const redactOptions: RedactOptions = {
    ...(config.redactPatterns ? { redactPatterns: config.redactPatterns } : {}),
    ...(config.redactKeys ? { redactKeys: config.redactKeys } : {}),
  };

  let rawBundles: ReturnType<typeof readRunBundles>['bundles'];
  try {
    if (!inputFile && !runId && !fs.existsSync(path.join(storeDir, 'latest.json'))) {
      io.stderr(
        `healgate triage: no triage bundles found (${path.join(storeDir, 'latest.json')} does not exist). Run Playwright with @healgate/reporter first.\n`,
      );
      return 2;
    }
    rawBundles = readRunBundles(storeDir, {
      ...(runId !== undefined ? { runId } : {}),
      ...(inputFile !== undefined ? { filePath: inputFile } : {}),
    }).bundles;
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      io.stderr(`healgate triage: invalid bundle data — ${err.message}\n`);
      return 2;
    }
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate triage: could not read failure bundles — ${msg}\n`);
    return 2;
  }

  // Defense-in-depth re-redaction with user config before triaging or printing
  const bundles = rawBundles.map((b) => redactFailureBundle(b, redactOptions));

  const report = await triageRun(bundles, {
    cwd,
    baseRef,
    noRepro,
    appOrigins: config.appOrigins,
    ignoredOrigins: config.ignoredOrigins,
    ignoredEndpoints: config.ignoredEndpoints,
    env: io.env,
  });

  if (asJson) {
    io.stdout(formatTriageJson(report, redactOptions));
  } else {
    const color = shouldUseColor(io.isTTY, io.env);
    io.stdout(
      formatTriageReport(report, {
        color,
        explain,
        verbose,
        cwd,
        redactOptions,
      }),
    );
  }

  return getExitCodeForReport(report);
}

async function runDemoCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        json: { type: 'boolean', default: false },
        explain: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate demo: ${msg}\nRun "healgate demo --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help === true) {
    io.stdout(getHelpText());
    return 0;
  }

  try {
    const report = await runOfflineDemo();
    if (values.json === true) {
      io.stdout(formatDemoJson(report));
    } else {
      const color = shouldUseColor(io.isTTY, io.env);
      io.stdout(
        formatDemoReport(report, {
          color,
          explain: values.explain === true,
        }),
      );
    }
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate demo: ${msg}\n`);
    return 2;
  }
}

/**
 * Programmatic CLI entrypoint (returns numeric exit code `0 | 1 | 2`).
 */
export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const effectiveIo: CliIo = io ?? {
    stdout: (chunk) => {
      process.stdout.write(chunk);
    },
    stderr: (chunk) => {
      process.stderr.write(chunk);
    },
    isTTY: Boolean(process.stdout.isTTY),
    env: process.env,
  };

  if (argv.length === 0) {
    effectiveIo.stdout(`${getVersionLine()}\n`);
    return 0;
  }

  const [cmd, ...rest] = argv;
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    effectiveIo.stdout(getHelpText());
    return 0;
  }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    effectiveIo.stdout(`${getVersionLine()}\n`);
    return 0;
  }
  if (cmd === 'demo') {
    return runDemoCommand(rest, effectiveIo);
  }
  if (cmd === 'triage') {
    return runTriageCommand(rest, effectiveIo);
  }
  if (isStudioCommand(cmd)) {
    return dispatchStudioCommand(argv, {
      version: CLI_VERSION,
      io: effectiveIo,
    });
  }
  if (cmd === 'fix') {
    effectiveIo.stderr(
      'healgate: "fix" is not a CLI subcommand — run "healgate triage" to diagnose failures, "healgate studio" for 1-click $0 UI_DRIFT apply, or "healgate rewrite".\n',
    );
    return 2;
  }

  effectiveIo.stderr(
    `healgate: unknown command "${cmd ?? ''}". Run "healgate --help" for usage.\n`,
  );
  return 2;
}

export { ConfigError, type GatekeeperConfig, loadGatekeeperConfig } from './config.js';
export {
  DEMO_BANNER,
  type DemoCompanionFinding,
  type DemoReport,
  type DemoSceneResult,
  type DemoSuggestedChange,
  type FormatDemoOptions,
  formatDemoJson,
  formatDemoReport,
  type PreHealGateDecision,
  type RunDemoOptions,
  runOfflineDemo,
} from './demo.js';
export {
  type FormatOptions,
  formatTriageJson,
  formatTriageReport,
  shouldUseColor,
} from './format.js';

function isDirectCliInvocation(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return (
      argv1.endsWith('dist/index.js') ||
      argv1.endsWith('dist\\index.js') ||
      argv1.endsWith('healgate')
    );
  }
}

if (isDirectCliInvocation()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`healgate: fatal error — ${msg}\n`);
      process.exitCode = 2;
    });
}
