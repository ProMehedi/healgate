#!/usr/bin/env node
/**
 * Compiles and executes `evals/runner.ts` across Node 20/22+ using the root
 * `tsup` devDependency (zero extra runtime/dev deps).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'tsup';

const repoRoot = process.cwd();
const tmpDir = path.join(repoRoot, 'packages', 'cli', 'dist', '.eval-runner-tmp');

fs.mkdirSync(tmpDir, { recursive: true });

try {
  await build({
    entry: { runner: path.join(repoRoot, 'evals', 'runner.ts') },
    outDir: tmpDir,
    format: ['esm'],
    target: 'node20',
    silent: true,
    clean: true,
    noExternal: ['@healgate/core', '@healgate/gatekeeper'],
    external: ['fflate', 'typescript'],
    outExtension: () => ({ js: '.mjs' }),
  });

  const result = spawnSync(process.execPath, [path.join(tmpDir, 'runner.mjs')], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: process.env,
  });

  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
