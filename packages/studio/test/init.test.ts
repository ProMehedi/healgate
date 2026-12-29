import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import {
  buildBrowserInstallCommand,
  buildInstallCommand,
  type ExecCommandInput,
  initProject,
} from '../src/core/init.js';

const tempDirs: string[] = [];

function makeTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('initProject', () => {
  it('scaffolds .healgate/config.json, playwright.config.ts, tests/, and .gitignore for Next.js TS', async () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'demo-next',
        packageManager: 'pnpm@10.0.0',
        scripts: { dev: 'next dev' },
        dependencies: { next: '16.0.0' },
        devDependencies: { typescript: '5.9.0' },
      }),
      '.gitignore': 'node_modules/\n.next/\n',
    });

    const result = await initProject({ projectDir: dir, skipInstall: true });
    expect(result.playwrightConfigStatus).toBe('created');
    expect(path.basename(result.playwrightConfigPath)).toBe('playwright.config.ts');
    expect(result.gitignoreUpdated).toBe(true);
    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.healgate', 'flows'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.healgate', 'runs'))).toBe(true);

    const saved = loadConfig(dir);
    expect(saved).not.toBeNull();
    expect(saved?.framework).toBe('next');
    expect(saved?.baseURL).toBe('http://localhost:3000');
    expect(saved?.devCommand).toBe('pnpm run dev');

    const pwConfig = fs.readFileSync(result.playwrightConfigPath, 'utf8');
    expect(pwConfig).toContain("reporter: [['list'], ['@healgate/reporter']]");
    expect(pwConfig).toContain("trace: 'retain-on-failure'");
    expect(pwConfig).toContain('process.env.HEALGATE_STORAGE_STATE');
    expect(pwConfig).toContain('storageState: process.env.HEALGATE_STORAGE_STATE');
    expect(pwConfig).toContain(
      'baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000"',
    );
    expect(pwConfig).toContain('command: "pnpm run dev"');

    const gitignore = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.healgate/.env.local');
    expect(gitignore).toContain('.healgate/auth/');
    expect(gitignore).toContain('.healgate/runs/');
    expect(gitignore).toContain('.gatekeeper/');
    // Config and flows remain committable so teams share test definitions
    expect(gitignore).not.toContain('.healgate/config.json');
    expect(gitignore).not.toContain('.healgate/flows');

    // Second run is idempotent on .gitignore
    const second = await initProject({ projectDir: dir, skipInstall: true });
    expect(second.gitignoreUpdated).toBe(false);
    expect(second.gitignoreAddedEntries).toEqual([]);
  });

  it('generates playwright.config.mjs for plain JS projects without TypeScript', async () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'plain-js-app',
        scripts: { dev: 'vite' },
        devDependencies: { vite: '^6.0.0' },
      }),
    });

    const result = await initProject({ projectDir: dir, skipInstall: true });
    expect(path.basename(result.playwrightConfigPath)).toBe('playwright.config.mjs');
    expect(result.playwrightConfigStatus).toBe('created');
  });

  it('preserves existing playwright.config.ts by default and warns when reporter/trace missing', async () => {
    const original =
      "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './tests' });\n";
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'existing-pw',
        devDependencies: {
          '@playwright/test': '^1.57.0',
          '@healgate/reporter': '^0.1.3',
          typescript: '^5.9.0',
        },
      }),
      'playwright.config.ts': original,
    });

    const preserved = await initProject({ projectDir: dir, skipInstall: true });
    expect(preserved.playwrightConfigStatus).toBe('preserved');
    expect(fs.readFileSync(preserved.playwrightConfigPath, 'utf8')).toBe(original);
    expect(preserved.warnings.some((w) => w.includes('@healgate/reporter'))).toBe(true);
    expect(preserved.warnings.some((w) => w.includes('retain-on-failure'))).toBe(true);

    const forced = await initProject({ projectDir: dir, skipInstall: true, force: true });
    expect(forced.playwrightConfigStatus).toBe('overwritten');
    expect(fs.readFileSync(forced.playwrightConfigPath, 'utf8')).toContain('@healgate/reporter');
  });

  it('installs missing packages and Chromium browser using Node (never Bun for Playwright)', async () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'bun-app',
        scripts: { dev: 'vite' },
        devDependencies: { vite: '^6.0.0' },
      }),
      'bun.lock': '',
    });

    const commands: ExecCommandInput[] = [];
    const result = await initProject({
      projectDir: dir,
      exec: async (input) => {
        commands.push(input);
        return { stdout: '', stderr: '' };
      },
    });

    expect(result.installedPackages).toEqual(['@playwright/test', '@healgate/reporter']);
    expect(result.browsersInstalled).toBe(true);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toEqual({
      file: 'bun',
      args: ['add', '-d', '@playwright/test', '@healgate/reporter'],
      cwd: dir,
    });
    // Playwright browser install must never invoke bun directly
    expect(commands[1]?.file).toBe('npx');
    expect(commands[1]?.args).toEqual(['playwright', 'install', 'chromium']);
  });

  it('rejects invalid --url overrides', async () => {
    const dir = makeTempProject({ 'package.json': JSON.stringify({ name: 'bad-url' }) });
    await expect(
      initProject({ projectDir: dir, baseURL: 'ftp://localhost:3000', skipInstall: true }),
    ).rejects.toThrow(/Protocol must be http: or https:/);
  });

  it('builds correct install & browser commands per package manager', () => {
    expect(buildInstallCommand('pnpm', ['@playwright/test'])).toEqual({
      file: 'pnpm',
      args: ['add', '-D', '@playwright/test'],
    });
    expect(buildInstallCommand('npm', ['@playwright/test'])).toEqual({
      file: 'npm',
      args: ['install', '-D', '@playwright/test'],
    });
    expect(buildInstallCommand('yarn', ['@playwright/test'])).toEqual({
      file: 'yarn',
      args: ['add', '-D', '@playwright/test'],
    });
    expect(buildBrowserInstallCommand('/nonexistent-dir', 'pnpm')).toEqual({
      file: 'pnpm',
      args: ['exec', 'playwright', 'install', 'chromium'],
    });
  });
});
