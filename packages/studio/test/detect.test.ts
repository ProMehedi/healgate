import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectProject, extractPortFromScript } from '../src/core/detect.js';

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

describe('detectProject', () => {
  it('detects Next.js + pnpm + custom port and uses localhost baseURL', () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'my-next-app',
        packageManager: 'pnpm@10.0.0',
        scripts: { dev: 'next dev -p 3005' },
        dependencies: { next: '16.0.0', react: '19.0.0' },
        devDependencies: { typescript: '5.9.0' },
      }),
    });

    const detected = detectProject(dir);
    expect(detected.name).toBe('my-next-app');
    expect(detected.framework).toBe('next');
    expect(detected.packageManager).toBe('pnpm');
    expect(detected.usesTypeScript).toBe(true);
    expect(detected.port).toBe(3005);
    expect(detected.baseURL).toBe('http://localhost:3005');
    expect(detected.devCommand).toBe('pnpm run dev');
    expect(detected.hasPlaywrightTest).toBe(false);
    expect(detected.hasHealgateReporter).toBe(false);
  });

  it('detects Vite + npm + --port flag and existing playwright config', () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'vite-spa',
        scripts: { dev: 'vite --port=4173' },
        devDependencies: {
          vite: '^6.0.0',
          '@playwright/test': '^1.57.0',
          '@healgate/reporter': '^0.1.3',
        },
      }),
      'package-lock.json': '{}',
      'playwright.config.ts': 'export default {};',
      'e2e/smoke.spec.ts': '',
    });

    const detected = detectProject(dir);
    expect(detected.framework).toBe('vite');
    expect(detected.packageManager).toBe('npm');
    expect(detected.port).toBe(4173);
    expect(detected.baseURL).toBe('http://localhost:4173');
    expect(detected.devCommand).toBe('npm run dev');
    expect(detected.testDir).toBe('e2e');
    expect(detected.existingPlaywrightConfig).toBe('playwright.config.ts');
    expect(detected.hasPlaywrightTest).toBe(true);
    expect(detected.hasHealgateReporter).toBe(true);
  });

  it('detects SvelteKit with yarn and Astro with bun', () => {
    const svelteDir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'svelte-app',
        scripts: { dev: 'vite dev' },
        devDependencies: { '@sveltejs/kit': '^2.0.0', vite: '^6.0.0' },
      }),
      'yarn.lock': '',
    });
    const svelte = detectProject(svelteDir);
    expect(svelte.framework).toBe('sveltekit');
    expect(svelte.packageManager).toBe('yarn');
    expect(svelte.devCommand).toBe('yarn dev');
    expect(svelte.port).toBe(5173);

    const astroDir = makeTempProject({
      'package.json': JSON.stringify({
        name: 'astro-site',
        scripts: { dev: 'astro dev' },
        dependencies: { astro: '^5.0.0' },
      }),
      'bun.lock': '',
    });
    const astro = detectProject(astroDir);
    expect(astro.framework).toBe('astro');
    expect(astro.packageManager).toBe('bun');
    expect(astro.devCommand).toBe('bun run dev');
    expect(astro.port).toBe(4321);
  });

  it('falls back cleanly when no package.json exists', () => {
    const dir = makeTempProject({});
    const detected = detectProject(dir);
    expect(detected.hasPackageJson).toBe(false);
    expect(detected.framework).toBe('generic');
    expect(detected.packageManager).toBe('npm');
    expect(detected.devCommand).toBeNull();
    expect(detected.baseURL).toBe('http://localhost:3000');
  });

  it('extracts ports from common CLI script conventions', () => {
    expect(extractPortFromScript('next dev -p 4000')).toBe(4000);
    expect(extractPortFromScript('vite --port 5175')).toBe(5175);
    expect(extractPortFromScript('vite --port=8080')).toBe(8080);
    expect(extractPortFromScript('PORT=3333 node server.js')).toBe(3333);
    expect(extractPortFromScript('next dev')).toBeNull();
  });
});
