import fs from 'node:fs';
import path from 'node:path';
import type { FrameworkId, PackageManager } from './config.js';

export interface PackageJsonLike {
  name?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface DetectedProject {
  projectDir: string;
  name: string;
  hasPackageJson: boolean;
  framework: FrameworkId;
  frameworkLabel: string;
  packageManager: PackageManager;
  usesTypeScript: boolean;
  devScriptName: string | null;
  devCommand: string | null;
  port: number;
  baseURL: string;
  testDir: string;
  existingPlaywrightConfig: string | null;
  hasPlaywrightTest: boolean;
  hasHealgateReporter: boolean;
}

const FRAMEWORK_META: Record<FrameworkId, { label: string; defaultPort: number }> = {
  next: { label: 'Next.js', defaultPort: 3000 },
  vite: { label: 'Vite', defaultPort: 5173 },
  sveltekit: { label: 'SvelteKit', defaultPort: 5173 },
  nuxt: { label: 'Nuxt', defaultPort: 3000 },
  astro: { label: 'Astro', defaultPort: 4321 },
  remix: { label: 'Remix / React Router', defaultPort: 5173 },
  cra: { label: 'Create React App', defaultPort: 3000 },
  generic: { label: 'Generic Web App', defaultPort: 3000 },
};

const PLAYWRIGHT_CONFIG_CANDIDATES = [
  'playwright.config.ts',
  'playwright.config.mts',
  'playwright.config.cts',
  'playwright.config.js',
  'playwright.config.mjs',
  'playwright.config.cjs',
];

function readPackageJson(projectDir: string): PackageJsonLike | null {
  const pkgPath = path.join(projectDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as PackageJsonLike) : null;
  } catch {
    return null;
  }
}

function hasAnyFile(projectDir: string, names: string[]): boolean {
  return names.some((name) => fs.existsSync(path.join(projectDir, name)));
}

function getAllDeps(pkg: PackageJsonLike | null): Set<string> {
  const deps = new Set<string>();
  if (!pkg) return deps;
  for (const key of Object.keys(pkg.dependencies ?? {})) deps.add(key);
  for (const key of Object.keys(pkg.devDependencies ?? {})) deps.add(key);
  return deps;
}

export function detectPackageManager(
  projectDir: string,
  pkg: PackageJsonLike | null,
): PackageManager {
  const pmField = pkg?.packageManager?.toLowerCase() ?? '';
  if (pmField.startsWith('pnpm@')) return 'pnpm';
  if (pmField.startsWith('yarn@')) return 'yarn';
  if (pmField.startsWith('bun@')) return 'bun';
  if (pmField.startsWith('npm@')) return 'npm';

  if (fs.existsSync(path.join(projectDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(projectDir, 'yarn.lock'))) return 'yarn';
  if (
    fs.existsSync(path.join(projectDir, 'bun.lock')) ||
    fs.existsSync(path.join(projectDir, 'bun.lockb'))
  ) {
    return 'bun';
  }
  if (fs.existsSync(path.join(projectDir, 'package-lock.json'))) return 'npm';

  return 'npm';
}

export function detectFramework(projectDir: string, deps: Set<string>): FrameworkId {
  if (
    deps.has('next') ||
    hasAnyFile(projectDir, [
      'next.config.ts',
      'next.config.mjs',
      'next.config.js',
      'next.config.cjs',
    ])
  ) {
    return 'next';
  }
  if (deps.has('@sveltejs/kit')) return 'sveltekit';
  if (deps.has('nuxt') || hasAnyFile(projectDir, ['nuxt.config.ts', 'nuxt.config.js'])) {
    return 'nuxt';
  }
  if (deps.has('astro') || hasAnyFile(projectDir, ['astro.config.mjs', 'astro.config.ts'])) {
    return 'astro';
  }
  if (deps.has('@remix-run/dev') || deps.has('@react-router/dev')) return 'remix';
  if (
    deps.has('vite') ||
    hasAnyFile(projectDir, [
      'vite.config.ts',
      'vite.config.mts',
      'vite.config.js',
      'vite.config.mjs',
    ])
  ) {
    return 'vite';
  }
  if (deps.has('react-scripts')) return 'cra';
  return 'generic';
}

export function extractPortFromScript(script: string | undefined): number | null {
  if (!script) return null;

  const patterns = [
    /(?:^|\s)--port(?:=|\s+)(\d{2,5})\b/,
    /(?:^|\s)-p(?:=|\s+)(\d{2,5})\b/,
    /(?:^|\s)PORT=(\d{2,5})\b/,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(script);
    if (match?.[1]) {
      const port = Number.parseInt(match[1], 10);
      if (port > 0 && port <= 65535) return port;
    }
  }
  return null;
}

export function formatRunScriptCommand(pm: PackageManager, scriptName: string): string {
  switch (pm) {
    case 'pnpm':
      return `pnpm run ${scriptName}`;
    case 'yarn':
      return `yarn ${scriptName}`;
    case 'bun':
      return `bun run ${scriptName}`;
    case 'npm':
      return `npm run ${scriptName}`;
  }
}

function detectDevScript(
  scripts: Record<string, string> | undefined,
): { name: string; command: string } | null {
  if (!scripts) return null;
  for (const candidate of ['dev', 'start', 'serve', 'preview']) {
    const value = scripts[candidate];
    if (typeof value === 'string' && value.trim().length > 0) {
      return { name: candidate, command: value };
    }
  }
  return null;
}

function detectTestDir(projectDir: string): string {
  if (fs.existsSync(path.join(projectDir, 'tests'))) return 'tests';
  if (fs.existsSync(path.join(projectDir, 'e2e'))) return 'e2e';
  return 'tests';
}

export function detectProject(projectDir: string): DetectedProject {
  const resolvedDir = path.resolve(projectDir);
  const pkg = readPackageJson(resolvedDir);
  const deps = getAllDeps(pkg);
  const packageManager = detectPackageManager(resolvedDir, pkg);
  const framework = detectFramework(resolvedDir, deps);
  const meta = FRAMEWORK_META[framework];

  const devScript = detectDevScript(pkg?.scripts);
  const devScriptName = devScript?.name ?? null;
  const devCommand = devScriptName ? formatRunScriptCommand(packageManager, devScriptName) : null;
  const port = extractPortFromScript(devScript?.command) ?? meta.defaultPort;

  // Use localhost (never 127.0.0.1) so Next.js 16+ HMR WebSockets do not trigger
  // cross-origin /_next/hmr warnings during local browser runs.
  const baseURL = `http://localhost:${port}`;

  const usesTypeScript =
    deps.has('typescript') || fs.existsSync(path.join(resolvedDir, 'tsconfig.json'));

  const existingPlaywrightConfig =
    PLAYWRIGHT_CONFIG_CANDIDATES.find((file) => fs.existsSync(path.join(resolvedDir, file))) ??
    null;

  return {
    projectDir: resolvedDir,
    name: pkg?.name ?? path.basename(resolvedDir),
    hasPackageJson: pkg !== null,
    framework,
    frameworkLabel: meta.label,
    packageManager,
    usesTypeScript,
    devScriptName,
    devCommand,
    port,
    baseURL,
    testDir: detectTestDir(resolvedDir),
    existingPlaywrightConfig,
    hasPlaywrightTest: deps.has('@playwright/test'),
    hasHealgateReporter: deps.has('@healgate/reporter'),
  };
}
