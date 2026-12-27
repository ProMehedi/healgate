#!/usr/bin/env node
/**
 * Compiles and executes `evals/triage-eval.ts` across Node 20/22+ using root `tsup`.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'tsup';

const repoRoot = process.cwd();
const tmpDir = path.join(repoRoot, 'packages', 'cli', 'dist', '.triage-eval-tmp');
fs.mkdirSync(tmpDir, { recursive: true });

try {
  await build({
    entry: { eval: path.join(repoRoot, 'evals', 'triage-eval.ts') },
    outDir: tmpDir,
    format: ['esm'],
    target: 'node20',
    silent: true,
    clean: true,
    noExternal: ['@healgate/core', '@healgate/gatekeeper'],
    external: ['fflate', 'typescript'],
    outExtension: () => ({ js: '.mjs' }),
  });

  const passthroughArgs = process.argv.slice(2).filter((a) => a !== '--');
  const result = spawnSync(process.execPath, [path.join(tmpDir, 'eval.mjs'), ...passthroughArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: process.env,
  });

  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
