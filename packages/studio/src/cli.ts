import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  type AuthSessionStatus,
  assertValidProfile,
  clearAuthSession,
  getAuthSessionStatus,
} from './core/auth-store.js';
import { type AiProviderId, DEFAULT_AUTH_PROFILE, isAiProviderId } from './core/config.js';
import { type InitResult, initProject } from './core/init.js';
import { createUrlWorkspaceProject, loadProjectRegistry } from './core/projects.js';
import { runTests } from './core/runner.js';
import type { RunRecord, TriageVerdict } from './core/runs.js';
import { startStudioServer } from './server/server.js';

export const STUDIO_VERSION = '0.3.1' as const;

export interface CliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
}

export function getVersionLine(): string {
  return `healgate ${STUDIO_VERSION}`;
}

export function getHelpText(): string {
  return [
    `healgate ${STUDIO_VERSION} — local-first AI QA Studio (zero-token Playwright runs)`,
    '',
    'Usage:',
    '  healgate [command] [options]',
    '',
    'Commands:',
    '  init                 Auto-detect framework and configure Playwright + @healgate/reporter',
    '  run [flow-or-spec]   Run compiled Playwright tests at $0 token cost with healgate triage',
    '  create "<prompt>"    Explore app with BYOK AI and compile a verified Playwright test',
    '  rewrite <flow> "..." Explicitly edit a spec with BYOK AI (diff preview + verify)',
    '  auth <subcommand>    Capture, inspect, or clear a local Playwright login session',
    '  studio               Launch the local QA Studio web dashboard (http://localhost:4100)',
    '',
    'Options:',
    '  -h, --help           Show help',
    '  -v, --version        Show version',
    '',
  ].join('\n');
}

export function getInitHelpText(): string {
  return [
    'Usage: healgate init [options]',
    '',
    'Auto-detect your framework, configure Playwright + @healgate/reporter, and initialize .healgate/.',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --url <url>          Override detected baseURL (e.g. http://localhost:3000)',
    '  --dev-command <cmd>  Override detected dev server command (e.g. "pnpm run dev")',
    '  --test-dir <dir>     Test directory relative to project root (default: tests)',
    '  --force              Overwrite an existing playwright.config.* file',
    '  --skip-install       Skip installing npm devDependencies and Chromium browser',
    '  --install-browsers   Force installing Chromium even if @playwright/test is already installed',
    '  --json               Print structured JSON output',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

export function getRunHelpText(): string {
  return [
    'Usage: healgate run [flow-or-spec] [options]',
    '',
    'Execute compiled Playwright tests at $0 token cost (zero LLM calls).',
    'On failure, automatically runs healgate triage to classify APP_ERROR vs UI_DRIFT.',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --flow <slug>        Run a single flow by slug or spec path',
    '  --headed             Run Playwright in headed browser mode',
    '  --grep <pattern>     Filter tests matching title pattern',
    '  --base-ref <ref>     Git base ref forwarded to healgate triage',
    '  --no-auth            Run logged-out even if a saved session exists',
    '  --no-triage          Skip automatic healgate triage on failure',
    '  --json               Print structured JSON RunRecord output',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

export function getStudioHelpText(): string {
  return [
    'Usage: healgate studio [options]',
    '',
    'Start the local QA Studio API & web dashboard bound strictly to 127.0.0.1.',
    'Supports multiple projects (websites by URL + local repositories) with a sidebar switcher.',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --url <url>          Create/select a managed website workspace (e.g. https://example.com)',
    '  --port <number>      Local port to listen on (default: 4100)',
    '  --no-open            Do not automatically open the browser',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

export function getCreateHelpText(): string {
  return [
    'Usage: healgate create "<plain-english test description>" [options]',
    '',
    'Uses your BYOK AI key ONCE to explore the live app via ARIA snapshots,',
    'compiles a standard tests/<slug>.spec.ts file, and verifies it with plain Playwright ($0).',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --name <name>        Optional flow name / slug override',
    '  --provider <id>      Override BYOK provider (openai | anthropic | google | deepseek)',
    '  --model <id>         Override model ID',
    '  --headed             Watch the browser live during exploration & verification',
    '  --no-auth            Explore and verify logged-out even if a saved session exists',
    '  --no-verify          Skip live plain-Playwright verification after compiling',
    '  --json               Print structured JSON output',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

export function getRewriteHelpText(): string {
  return [
    'Usage: healgate rewrite <flow-slug> "<instruction>" [options]',
    '',
    'Explicitly rewrite a Playwright spec with BYOK AI. Previews unified diff by default;',
    'pass --apply to write, verify live with plain Playwright ($0), and auto-rollback on failure.',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --apply              Apply the previewed edit and verify with Playwright ($0)',
    '  --no-verify          Skip live Playwright verification when used with --apply',
    '  --provider <id>      Override BYOK provider (openai | anthropic | google | deepseek)',
    '  --model <id>         Override model ID',
    '  --json               Print structured JSON output',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

export function getAuthHelpText(): string {
  return [
    'Usage: healgate auth <login|status|clear> [options]',
    '',
    'Capture and manage a local Playwright login session (storageState) stored',
    'securely at .healgate/auth/<profile>.json (0600, git-ignored).',
    'Credentials stay in your browser and are never sent to any LLM.',
    '',
    'Subcommands:',
    '  login                Open headed Chromium, sign in once, and press Enter to save',
    '  status               Show saved session metadata (cookies, origins, expiry)',
    '  clear                Delete the saved session file from disk',
    '',
    'Options:',
    '  --dir <path>         Target project directory (default: current directory)',
    '  --path <route>       Starting route for login (e.g. /login)',
    '  --profile <name>     Auth profile name (default: default)',
    '  --json               Print structured JSON output',
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}

function formatAuthStatusSummary(status: AuthSessionStatus): string {
  if (!status.configured) {
    return [
      `Auth session (${status.profile}): not configured`,
      `  File:              ${status.relPath} (not saved yet)`,
      `  Playwright config: ${status.playwrightConfigWired ? 'wired (HEALGATE_STORAGE_STATE)' : 'not wired'}`,
      '',
      'Capture a session once with: healgate auth login --path /login',
      '',
    ].join('\n');
  }

  const stateLabel = status.expired ? 'EXPIRED (re-capture recommended)' : 'ACTIVE';
  const lines = [
    `Auth session (${status.profile}): ${stateLabel}`,
    `  File:              ${status.relPath} (0600, git-ignored)`,
    `  Cookies:           ${status.cookieCount}`,
    `  Storage origins:   ${status.originCount}${status.origins.length > 0 ? ` (${status.origins.join(', ')})` : ''}`,
    `  Saved at:          ${status.savedAt ?? 'unknown'}`,
    `  Expires at:        ${status.expiresAt ?? 'session cookies only'}`,
    `  Playwright config: ${status.playwrightConfigWired ? 'wired (HEALGATE_STORAGE_STATE)' : 'not wired'}`,
  ];

  if (!status.playwrightConfigWired) {
    lines.push(
      '',
      'Add this inside `use: { ... }` in your playwright.config.ts so $0 runs reuse your session:',
      '  ...(process.env.HEALGATE_STORAGE_STATE ? { storageState: process.env.HEALGATE_STORAGE_STATE } : {}),',
    );
  }
  lines.push('');
  return lines.join('\n');
}

function formatInitSummary(result: InitResult): string {
  const rel = (target: string) => path.relative(result.detected.projectDir, target) || target;
  const lines: string[] = [
    `healgate initialized for ${result.detected.name}`,
    '',
    `  Framework:         ${result.detected.frameworkLabel} (${result.config.framework})`,
    `  Package manager:   ${result.config.packageManager}`,
    `  Base URL:          ${result.config.baseURL}`,
    `  Dev command:       ${result.config.devCommand ?? '(none detected)'}`,
    `  Test directory:    ${result.config.testDir}`,
    `  Config file:       ${rel(result.configPath)}`,
    `  Playwright config: ${rel(result.playwrightConfigPath)} (${result.playwrightConfigStatus})`,
  ];

  if (result.gitignoreUpdated) {
    lines.push(`  .gitignore:        added ${result.gitignoreAddedEntries.join(', ')}`);
  }
  if (result.installedPackages.length > 0) {
    lines.push(`  Installed pkgs:    ${result.installedPackages.join(', ')}`);
  }
  if (result.browsersInstalled) {
    lines.push('  Browsers:          chromium installed');
  }

  if (result.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const warning of result.warnings) {
      lines.push(`  ! ${warning}`);
    }
  }

  lines.push(
    '',
    'Next steps:',
    '  • Run tests at $0 token cost:  healgate run',
    '  • Triage failures directly:    npx healgate triage',
    '',
  );

  return `${lines.join('\n')}\n`;
}

function gateLabelForVerdict(verdict: TriageVerdict): string {
  if (verdict === 'UI_DRIFT') return 'Pre-Heal Gate: SAFE TO HEAL';
  if (verdict === 'FLAKE') return 'Pre-Heal Gate: FLAKE';
  return 'Pre-Heal Gate: BLOCKED';
}

export function formatRunSummary(run: RunRecord): string {
  const statusTag = run.status.toUpperCase();
  const lines: string[] = [
    '',
    `healgate run · ${statusTag} (${run.durationMs}ms)`,
    `  Run ID:      ${run.runId}`,
    `  Target:      ${run.specFilter ?? 'all specs'}`,
    `  Tests:       ${run.testCounts.passed} passed, ${run.testCounts.failed} failed, ${run.testCounts.flaky} flaky, ${run.testCounts.skipped} skipped`,
    '  Tokens used: 0 ($0.00 — plain Playwright execution)',
  ];

  if (run.triage) {
    lines.push('', 'healgate Pre-Heal Gate Triage:');
    if (!run.triage.available) {
      lines.push(`  ! Triage unavailable: ${run.triage.error ?? 'unknown error'}`);
    } else if (run.triage.clusters.length === 0) {
      lines.push('  No failure clusters reported.');
    } else {
      for (const cluster of run.triage.clusters) {
        lines.push(`  [${cluster.verdict}] · ${gateLabelForVerdict(cluster.verdict)}`);
        lines.push(`    ${cluster.summary}`);
        if (cluster.evidenceDetails && cluster.evidenceDetails.length > 0) {
          for (const detail of cluster.evidenceDetails.slice(0, 4)) {
            const repeat = detail.count > 1 ? ` (×${detail.count})` : '';
            lines.push(`    • ${detail.id}: ${detail.summary}${repeat}`);
          }
        }
        if (
          cluster.diffExcerpts.length > 0 &&
          (cluster.verdict === 'UI_DRIFT' || cluster.verdict === 'VALUE_MISMATCH')
        ) {
          lines.push('    Diff excerpt:');
          for (const excerpt of cluster.diffExcerpts.slice(0, 1)) {
            for (const diffLine of excerpt.split('\n').slice(0, 8)) {
              lines.push(`      ${diffLine}`);
            }
          }
        }
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

async function handleInitCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        dir: { type: 'string' },
        url: { type: 'string' },
        'dev-command': { type: 'string' },
        'test-dir': { type: 'string' },
        force: { type: 'boolean', default: false },
        'skip-install': { type: 'boolean', default: false },
        'install-browsers': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate init: ${msg}\nRun "healgate init --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getInitHelpText());
    return 0;
  }

  try {
    const result = await initProject({
      projectDir: typeof values.dir === 'string' ? values.dir : process.cwd(),
      baseURL: typeof values.url === 'string' ? values.url : undefined,
      devCommand: typeof values['dev-command'] === 'string' ? values['dev-command'] : undefined,
      testDir: typeof values['test-dir'] === 'string' ? values['test-dir'] : undefined,
      force: Boolean(values.force),
      skipInstall: Boolean(values['skip-install']),
      installBrowsers: values['install-browsers'] ? true : undefined,
      onLog: (msg) => {
        if (!values.json) io.stdout(`${msg}\n`);
      },
    });

    if (values.json) {
      io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      io.stdout(formatInitSummary(result));
    }
    return 0;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate init: ${msg}\n`);
    return 1;
  }
}

async function handleRunCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        flow: { type: 'string' },
        headed: { type: 'boolean', default: false },
        grep: { type: 'string' },
        'base-ref': { type: 'string' },
        'no-auth': { type: 'boolean', default: false },
        'no-triage': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate run: ${msg}\nRun "healgate run --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getRunHelpText());
    return 0;
  }

  if (parsed.positionals.length > 1) {
    io.stderr('healgate run: expected at most one [flow-or-spec] argument.\n');
    return 2;
  }

  const target =
    typeof values.flow === 'string'
      ? values.flow
      : parsed.positionals[0] !== undefined
        ? parsed.positionals[0]
        : undefined;

  const asJson = Boolean(values.json);

  try {
    const run = await runTests({
      projectDir: typeof values.dir === 'string' ? values.dir : process.cwd(),
      target,
      headed: Boolean(values.headed),
      grep: typeof values.grep === 'string' ? values.grep : undefined,
      baseRef: typeof values['base-ref'] === 'string' ? values['base-ref'] : undefined,
      useAuth: !values['no-auth'],
      triageOnFailure: !values['no-triage'],
      onEvent: (event) => {
        if (asJson) return;
        if (event.type === 'stdout' && event.chunk) io.stdout(event.chunk);
        if (event.type === 'stderr' && event.chunk) io.stderr(event.chunk);
      },
    });

    if (asJson) {
      io.stdout(`${JSON.stringify(run, null, 2)}\n`);
    } else {
      io.stdout(formatRunSummary(run));
    }

    return run.status === 'passed' ? 0 : 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate run: ${msg}\n`);
    return 2;
  }
}

function openBrowserUrl(url: string): void {
  const platform = process.platform;
  if (platform === 'darwin') {
    execFile('open', [url], () => {});
  } else if (platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

export interface StudioTargetResolution {
  projectDir: string | null;
  displayProject: string;
  logs: string[];
  warnings: string[];
}

/**
 * Resolves which project the Studio dashboard should open:
 * - `--url <url>` creates (or reuses) a managed website workspace;
 * - a project dir (package.json or .healgate present) is used directly;
 * - running outside any project opens the last-used registry entry, or
 *   welcome mode (null) when no projects exist yet.
 */
export async function resolveStudioProjectTarget(options: {
  url?: string;
  dir?: string;
  skipInstall?: boolean;
}): Promise<StudioTargetResolution> {
  const logs: string[] = [];
  const warnings: string[] = [];

  if (options.url) {
    const result = await createUrlWorkspaceProject({
      url: options.url,
      skipInstall: options.skipInstall,
      reuseExisting: true,
    });
    for (const warning of result.warnings) warnings.push(warning);
    if (result.runtimeInstalled) {
      logs.push('Shared Playwright runtime ready in ~/.healgate/workspaces.');
    }
    return {
      projectDir: result.project.projectDir,
      displayProject: `${result.project.name} (${result.project.baseURL})`,
      logs,
      warnings,
    };
  }

  const requestedDir = path.resolve(options.dir ?? process.cwd());
  const hasPackageJson = fs.existsSync(path.join(requestedDir, 'package.json'));
  const hasHealgateDir = fs.existsSync(path.join(requestedDir, '.healgate'));

  if (hasPackageJson || hasHealgateDir) {
    return { projectDir: requestedDir, displayProject: requestedDir, logs, warnings };
  }

  const registry = loadProjectRegistry();
  const existingProjects = registry.projects.filter((p) => fs.existsSync(p.projectDir));
  const lastUsed =
    existingProjects.find((p) => p.id === registry.activeProjectId) ??
    [...existingProjects].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0] ??
    null;
  if (lastUsed) {
    logs.push(`No project in ${requestedDir} — opening last-used: ${lastUsed.name}`);
    return {
      projectDir: lastUsed.projectDir,
      displayProject: `${lastUsed.name} (last-used project)`,
      logs,
      warnings,
    };
  }

  logs.push('No projects yet — Studio will open the Add website or repo welcome screen.');
  return { projectDir: null, displayProject: 'welcome — no projects yet', logs, warnings };
}

async function handleStudioCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        dir: { type: 'string' },
        url: { type: 'string' },
        port: { type: 'string' },
        'no-open': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate studio: ${msg}\nRun "healgate studio --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getStudioHelpText());
    return 0;
  }

  let port = 4100;
  if (typeof values.port === 'string') {
    port = Number.parseInt(values.port, 10);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      io.stderr(`healgate studio: invalid --port "${values.port}". Expected 0-65535.\n`);
      return 2;
    }
  }

  let projectDir: string | null = null;
  try {
    const resolution = await resolveStudioProjectTarget({
      url: typeof values.url === 'string' ? values.url : undefined,
      dir: typeof values.dir === 'string' ? values.dir : undefined,
    });
    projectDir = resolution.projectDir;
    const displayProject = resolution.displayProject;
    for (const log of resolution.logs) {
      io.stdout(`${log}\n`);
    }
    for (const warning of resolution.warnings) {
      io.stderr(`  ! ${warning}\n`);
    }

    const running = await startStudioServer({
      projectDir,
      port,
      version: STUDIO_VERSION,
    });
    io.stdout(
      [
        `healgate Studio v${STUDIO_VERSION} running at ${running.url}`,
        `  Project: ${displayProject}`,
        '  Bound:   127.0.0.1 (local only)',
        '  Press Ctrl+C to stop.',
        '',
      ].join('\n'),
    );

    if (!values['no-open']) {
      openBrowserUrl(running.url);
    }

    await new Promise<void>((resolve) => {
      const shutdown = () => {
        process.off('SIGINT', shutdown);
        process.off('SIGTERM', shutdown);
        running.close().finally(resolve);
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    });
    return 0;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate studio: failed to start server — ${msg}\n`);
    return 1;
  }
}

async function handleCreateCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        name: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        headed: { type: 'boolean', default: false },
        'no-auth': { type: 'boolean', default: false },
        'no-verify': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate create: ${msg}\nRun "healgate create --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getCreateHelpText());
    return 0;
  }

  const prompt = parsed.positionals.join(' ').trim();
  if (!prompt) {
    io.stderr(
      'healgate create: missing plain-English test prompt.\nRun "healgate create --help" for usage.\n',
    );
    return 2;
  }

  let provider: AiProviderId | undefined;
  if (typeof values.provider === 'string') {
    if (!isAiProviderId(values.provider)) {
      io.stderr(
        `healgate create: invalid --provider "${values.provider}". Use openai, anthropic, google, or deepseek.\n`,
      );
      return 2;
    }
    provider = values.provider;
  }

  const asJson = Boolean(values.json);
  try {
    // Lazy-load AI module so `healgate run` never loads any LLM SDK code
    const { createFlowFromPrompt } = await import('./ai/create-flow.js');
    const result = await createFlowFromPrompt({
      projectDir: typeof values.dir === 'string' ? values.dir : process.cwd(),
      prompt,
      name: typeof values.name === 'string' ? values.name : undefined,
      provider,
      model: typeof values.model === 'string' ? values.model : undefined,
      headed: Boolean(values.headed),
      useAuth: !values['no-auth'],
      verify: !values['no-verify'],
      onEvent: (event) => {
        if (!asJson && event.message) {
          io.stdout(`[${event.type}] ${event.message}\n`);
        }
      },
    });

    if (asJson) {
      io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const tokens = result.flow.aiUsage?.totalTokens ?? 0;
      io.stdout(
        [
          '',
          `Created flow "${result.flow.slug}" -> ${result.flow.specFile}`,
          `  Verified steps:       ${result.stepsCount}`,
          `  One-time AI tokens:   ${tokens} (${result.flow.aiUsage?.provider ?? 'byok'}/${result.flow.aiUsage?.model ?? ''})`,
          `  Playwright verify:    ${result.verified ? 'PASSED ($0)' : values['no-verify'] ? 'SKIPPED' : 'FAILED'}`,
          `  Run forever at $0:    healgate run ${result.flow.slug}`,
          '',
        ].join('\n'),
      );
    }

    return result.verified || values['no-verify'] ? 0 : 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate create: ${msg}\n`);
    return 1;
  }
}

async function handleRewriteCommand(args: string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        apply: { type: 'boolean', default: false },
        'no-verify': { type: 'boolean', default: false },
        provider: { type: 'string' },
        model: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate rewrite: ${msg}\nRun "healgate rewrite --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getRewriteHelpText());
    return 0;
  }

  const [slug, ...instructionParts] = parsed.positionals;
  const instruction = instructionParts.join(' ').trim();
  if (!slug || !instruction) {
    io.stderr(
      'healgate rewrite: expected <flow-slug> and "<instruction>".\nRun "healgate rewrite --help" for usage.\n',
    );
    return 2;
  }

  let provider: AiProviderId | undefined;
  if (typeof values.provider === 'string') {
    if (!isAiProviderId(values.provider)) {
      io.stderr(
        `healgate rewrite: invalid --provider "${values.provider}". Use openai, anthropic, google, or deepseek.\n`,
      );
      return 2;
    }
    provider = values.provider;
  }

  const projectDir = typeof values.dir === 'string' ? values.dir : process.cwd();
  const asJson = Boolean(values.json);

  try {
    const { applySpecEditWithVerify, previewAiRewrite } = await import('./ai/rewrite.js');
    const preview = await previewAiRewrite({
      projectDir,
      slug,
      instruction,
      provider,
      model: typeof values.model === 'string' ? values.model : undefined,
    });

    if (!values.apply) {
      if (asJson) {
        io.stdout(`${JSON.stringify({ preview }, null, 2)}\n`);
      } else {
        io.stdout(
          [
            `AI Rewrite Preview for ${preview.specFile} (${preview.aiUsage.totalTokens} tokens):`,
            '',
            preview.unifiedDiff || '(no diff — spec unchanged)',
            'Pass --apply to write and verify live with plain Playwright ($0).',
            '',
          ].join('\n'),
        );
      }
      return 0;
    }

    const applied = await applySpecEditWithVerify({
      projectDir,
      slug,
      beforeContent: preview.beforeContent,
      afterContent: preview.afterContent,
      instruction,
      aiUsage: preview.aiUsage,
      verify: !values['no-verify'],
    });

    if (asJson) {
      io.stdout(`${JSON.stringify({ preview, result: applied }, null, 2)}\n`);
    } else {
      io.stdout(`${applied.message}\n`);
    }
    return applied.applied ? 0 : 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate rewrite: ${msg}\n`);
    return 1;
  }
}

async function handleAuthCommand(args: string[], io: CliIo): Promise<number> {
  if (args.length === 0 || args[0] === '-h' || args[0] === '--help' || args[0] === 'help') {
    io.stdout(getAuthHelpText());
    return 0;
  }

  const [subcmd, ...rest] = args;
  if (subcmd !== 'login' && subcmd !== 'status' && subcmd !== 'clear') {
    io.stderr(
      `healgate auth: unknown subcommand "${subcmd ?? ''}". Expected login, status, or clear.\nRun "healgate auth --help" for usage.\n`,
    );
    return 2;
  }

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: false,
      options: {
        dir: { type: 'string' },
        path: { type: 'string' },
        profile: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate auth ${subcmd}: ${msg}\nRun "healgate auth --help" for usage.\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    io.stdout(getAuthHelpText());
    return 0;
  }

  let profile: string;
  try {
    profile = assertValidProfile(
      typeof values.profile === 'string' ? values.profile : DEFAULT_AUTH_PROFILE,
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate auth ${subcmd}: ${msg}\n`);
    return 2;
  }

  const projectDir = path.resolve(typeof values.dir === 'string' ? values.dir : process.cwd());
  const asJson = Boolean(values.json);

  if (subcmd === 'status') {
    const status = getAuthSessionStatus(projectDir, profile);
    if (asJson) {
      io.stdout(`${JSON.stringify(status, null, 2)}\n`);
    } else {
      io.stdout(formatAuthStatusSummary(status));
    }
    return 0;
  }

  if (subcmd === 'clear') {
    const cleared = clearAuthSession(projectDir, profile);
    const status = getAuthSessionStatus(projectDir, profile);
    if (asJson) {
      io.stdout(`${JSON.stringify({ cleared, session: status }, null, 2)}\n`);
    } else if (cleared) {
      io.stdout(`Cleared saved auth session (${status.relPath}).\n`);
    } else {
      io.stdout(`No saved auth session found for profile "${profile}".\n`);
    }
    return 0;
  }

  // subcmd === 'login'
  try {
    const { startAuthCapture } = await import('./ai/auth-capture.js');
    return await runAuthLoginCapture(
      async (onClosed) =>
        startAuthCapture({
          projectDir,
          startPath: typeof values.path === 'string' ? values.path : undefined,
          profile,
          onStatus: (msg) => {
            if (!asJson) io.stdout(`${msg}\n`);
          },
          onClosed,
        }),
      { asJson, io },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`healgate auth login: ${msg}\n`);
    return 1;
  }
}

export interface AuthLoginCaptureSession {
  targetUrl: string;
  isOpen(): boolean;
  save(): Promise<AuthSessionStatus>;
  cancel(): Promise<void>;
}

export async function runAuthLoginCapture(
  startCapture: (onClosed: () => void) => Promise<AuthLoginCaptureSession>,
  opts: { asJson: boolean; io: CliIo; input?: Readable; output?: Writable },
): Promise<number> {
  let closedByUser = false;
  let saving = false;
  let rl: readline.Interface | null = null;
  const capture = await startCapture(() => {
    if (saving) return;
    closedByUser = true;
    rl?.close();
  });

  if (!opts.asJson) {
    opts.io.stdout(
      [
        '',
        `Chromium opened at ${capture.targetUrl}`,
        'Complete sign-in in the browser window (OAuth, 2FA, passkeys all work).',
        'Press Enter here when signed in to save your session (Ctrl+C to cancel).',
        '',
      ].join('\n'),
    );
  }

  const exitCode = await new Promise<number>((resolve) => {
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      rl?.close();
      resolve(code);
    };

    const onSignal = () => {
      if (!opts.asJson) opts.io.stdout('\nCancelling login capture...\n');
      void capture.cancel().finally(() => finish(130));
    };

    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    rl = readline.createInterface({
      input: opts.input ?? process.stdin,
      output: opts.output ?? process.stdout,
    });
    rl.on('line', () => {
      if (saving || settled) return;
      void (async () => {
        try {
          saving = true;
          const saved = await capture.save();
          saving = false;
          if (opts.asJson) {
            opts.io.stdout(`${JSON.stringify(saved, null, 2)}\n`);
          } else {
            opts.io.stdout(`\n${formatAuthStatusSummary(saved)}`);
          }
          finish(0);
        } catch (err: unknown) {
          saving = false;
          const msg = err instanceof Error ? err.message : String(err);
          opts.io.stderr(`healgate auth login: ${msg}\n`);
          if (!capture.isOpen()) {
            finish(1);
          } else if (!opts.asJson) {
            opts.io.stdout('Press Enter again once sign-in is complete (or Ctrl+C to cancel).\n');
          }
        }
      })();
    });

    rl.on('close', () => {
      if (settled) return;
      if (closedByUser || !capture.isOpen()) {
        opts.io.stderr('healgate auth login: browser window closed before saving session.\n');
        finish(1);
      } else {
        void capture.cancel().finally(() => finish(1));
      }
    });

    if (closedByUser) {
      rl.close();
    }
  });

  return exitCode;
}

export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const effectiveIo: CliIo = io ?? {
    stdout: (chunk) => {
      process.stdout.write(chunk);
    },
    stderr: (chunk) => {
      process.stderr.write(chunk);
    },
  };

  if (argv.length === 0) {
    effectiveIo.stdout(getHelpText());
    return 0;
  }

  const [cmd, ...rest] = argv;
  if (cmd === '-h' || cmd === '--help' || cmd === 'help') {
    effectiveIo.stdout(getHelpText());
    return 0;
  }
  if (cmd === '-v' || cmd === '--version' || cmd === 'version') {
    effectiveIo.stdout(`${getVersionLine()}\n`);
    return 0;
  }
  if (cmd === 'init') {
    return handleInitCommand(rest, effectiveIo);
  }
  if (cmd === 'run') {
    return handleRunCommand(rest, effectiveIo);
  }
  if (cmd === 'create') {
    return handleCreateCommand(rest, effectiveIo);
  }
  if (cmd === 'rewrite') {
    return handleRewriteCommand(rest, effectiveIo);
  }
  if (cmd === 'auth') {
    return handleAuthCommand(rest, effectiveIo);
  }
  if (cmd === 'studio') {
    return handleStudioCommand(rest, effectiveIo);
  }

  effectiveIo.stderr(
    `healgate: unknown or unimplemented command "${cmd ?? ''}". Run "healgate --help".\n`,
  );
  return 2;
}

export { runCli as runStudioCli };

function isDirectInvocation(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return argv1.endsWith('dist/cli.js') || argv1.endsWith('dist\\cli.js');
  }
}

if (isDirectInvocation()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`healgate: fatal error — ${msg}\n`);
      process.exitCode = 2;
    });
}
