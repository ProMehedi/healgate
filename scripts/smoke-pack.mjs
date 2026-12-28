#!/usr/bin/env node
/**
 * Cross-platform `npm pack` tarball inspection & cold-run consumer smoke test.
 *
 * Verifies:
 *   1. Both publishable packages (`@healgate/reporter` and `healgate`) pack cleanly.
 *   2. Tarballs contain MIT LICENSE, README.md, package.json, dist/, and ONLY expected
 *      assets (no docs/plan, no evals, no test fixtures, no native artifacts).
 *   3. Cold-run `healgate demo` from extracted tarball in an empty temp dir finishes
 *      within the cold-start budget (<= 5000 ms), leaks zero canaries, and creates zero files.
 *   4. `@healgate/reporter` loads from the packed tarball via BOTH ESM and CJS, records
 *      a real golden `trace.zip` failure into `.gatekeeper/`, and packed `healgate triage`
 *      diagnoses `APP_ERROR` with zero canary leakage.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';

const DEMO_BUDGET_MS = 5_000;
const VERSION_BUDGET_MS = 2_000;
const COLD_RUNS = 3;

const REPO_ROOT = process.cwd();
const REPORTER_DIR = path.join(REPO_ROOT, 'packages', 'reporter');
const CLI_DIR = path.join(REPO_ROOT, 'packages', 'cli');
const STUDIO_DIR = path.join(REPO_ROOT, 'packages', 'studio');
const GOLDEN_GQL_ZIP = path.join(
  REPO_ROOT,
  'packages',
  'core',
  'test',
  'fixtures',
  'golden',
  'pw1.66-v10-graphql-200-errors.zip',
);

const FORBIDDEN_PATH_PATTERNS = [
  /docs\/plan\//i,
  /(?:^|\/)evals\//i,
  /(?:^|\/)test\//i,
  /(?:^|\/)src\//i,
  /(?:^|\/)\.env(?:\.|$)/i,
  /binding\.gyp$/i,
  /\.node$/i,
  /\.tgz$/i,
];

function fail(msg) {
  console.error(`[smoke:pack] FAIL: ${msg}`);
  process.exit(1);
}

/**
 * Minimal pure-Node POSIX ustar tarball reader (zero external `tar` dependency;
 * works identically on Linux, macOS, and Windows).
 */
function readTgzEntries(tgzPath) {
  const gzBytes = fs.readFileSync(tgzPath);
  const tarBytes = zlib.gunzipSync(gzBytes);
  const entries = new Map();
  let offset = 0;

  while (offset + 512 <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + 512);
    // Two zero blocks signal end of archive
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const rawSize = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const typeFlag = String.fromCharCode(header[156] ?? 0);
    const size = rawSize.length > 0 ? Number.parseInt(rawSize, 8) : 0;

    offset += 512;
    const data = tarBytes.subarray(offset, offset + size);
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '') {
      entries.set(fullName, Buffer.from(data));
    }
  }

  return entries;
}

function extractEntries(entries, destDir) {
  for (const [entryName, data] of entries) {
    const stripped = entryName.replace(/^package\//, '');
    if (stripped.includes('..') || path.isAbsolute(stripped)) {
      fail(`Unsafe tarball entry path: ${entryName}`);
    }
    const target = path.join(destDir, stripped);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

function npmPack(pkgDir, packDest, cacheDir) {
  const isWin = process.platform === 'win32';
  const res = spawnSync(
    isWin ? 'npm.cmd' : 'npm',
    ['pack', '--pack-destination', packDest, '--silent'],
    {
      cwd: pkgDir,
      shell: isWin,
      encoding: 'utf8',
      env: {
        ...process.env,
        npm_config_cache: cacheDir,
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false',
        npm_config_audit: 'false',
      },
    },
  );
  if (res.status !== 0) {
    fail(`npm pack failed in ${pkgDir}:\n${res.stdout}\n${res.stderr}`);
  }
  const lines = res.stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const filename = lines[lines.length - 1];
  if (!filename?.endsWith('.tgz')) {
    fail(`Unexpected npm pack output in ${pkgDir}: ${res.stdout}`);
  }
  return path.join(packDest, filename);
}

function resolveInstalledPackageDir(pkgDir, depName) {
  const req = createRequire(path.join(pkgDir, 'package.json'));
  const pkgJsonPath = req.resolve(`${depName}/package.json`);
  return path.dirname(fs.realpathSync(pkgJsonPath));
}

function copyDirRecursive(src, dest) {
  fs.cpSync(src, dest, { recursive: true, dereference: true });
}

function inspectTarball(label, tgzPath, requiredFiles, expectedDeps) {
  const entries = readTgzEntries(tgzPath);
  const fileNames = [...entries.keys()].sort();
  const tgzSizeKb = (fs.statSync(tgzPath).size / 1024).toFixed(1);

  console.log(
    `[smoke:pack] ${label}: ${path.basename(tgzPath)} (${tgzSizeKb} KB, ${fileNames.length} files)`,
  );

  for (const reqFile of requiredFiles) {
    if (!entries.has(reqFile)) {
      fail(`${label} tarball missing required file: ${reqFile}`);
    }
  }

  for (const name of fileNames) {
    for (const bad of FORBIDDEN_PATH_PATTERNS) {
      if (bad.test(name)) {
        fail(`${label} tarball contains forbidden file: ${name}`);
      }
    }
  }

  const pkgJsonRaw = entries.get('package/package.json')?.toString('utf8');
  if (!pkgJsonRaw) fail(`${label} missing package/package.json`);
  const pkgJson = JSON.parse(pkgJsonRaw);

  if (pkgJson.license !== 'MIT') {
    fail(`${label} license must be MIT, got ${pkgJson.license}`);
  }

  const runtimeDeps = Object.keys(pkgJson.dependencies ?? {}).sort();
  if (JSON.stringify(runtimeDeps) !== JSON.stringify(expectedDeps)) {
    fail(
      `${label} dependencies mismatch: expected ${JSON.stringify(expectedDeps)}, got ${JSON.stringify(runtimeDeps)}`,
    );
  }

  for (const [dep, ver] of Object.entries(pkgJson.dependencies ?? {})) {
    if (String(ver).startsWith('workspace:')) {
      fail(`${label} runtime dependency "${dep}" contains unresolved workspace protocol: ${ver}`);
    }
  }

  return entries;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-smoke-pack-'));

try {
  const packDir = path.join(tmpRoot, 'tarballs');
  const cacheDir = path.join(tmpRoot, 'npm-cache');
  fs.mkdirSync(packDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  // 1. Pack & inspect publishable packages
  const reporterTgz = npmPack(REPORTER_DIR, packDir, cacheDir);
  const cliTgz = npmPack(CLI_DIR, packDir, cacheDir);
  const studioTgz = npmPack(STUDIO_DIR, packDir, cacheDir);

  const reporterEntries = inspectTarball(
    '@healgate/reporter',
    reporterTgz,
    [
      'package/package.json',
      'package/LICENSE',
      'package/README.md',
      'package/dist/index.mjs',
      'package/dist/index.cjs',
      'package/dist/index.d.ts',
      'package/dist/index.d.cts',
    ],
    ['fflate'],
  );

  const cliEntries = inspectTarball(
    'healgate',
    cliTgz,
    [
      'package/package.json',
      'package/LICENSE',
      'package/README.md',
      'package/dist/index.js',
      'package/assets/demo/pw1.66-v10-graphql-200-errors.zip',
      'package/assets/demo/pw1.66-v10-rsc-flight-error.zip',
      'package/assets/demo/pw1.66-v10-boundary-collapse.zip',
      'package/assets/demo/pw1.66-v10-renamed-button-clean.zip',
    ],
    ['fflate', 'typescript'],
  );

  const studioEntries = inspectTarball(
    '@healgate/studio',
    studioTgz,
    [
      'package/package.json',
      'package/LICENSE',
      'package/README.md',
      'package/dist/cli.js',
      'package/dist/web/index.html',
    ],
    ['@ai-sdk/anthropic', '@ai-sdk/google', '@ai-sdk/openai', 'ai', 'healgate', 'zod'],
  );
  if (
    ![...studioEntries.keys()].some(
      (k) => k.startsWith('package/dist/web/assets/') && k.endsWith('.js'),
    )
  ) {
    fail('@healgate/studio tarball missing bundled dist/web/assets/*.js');
  }

  // 2. Install extracted tarballs + exact runtime deps into a completely isolated temp dir
  const consumerDir = path.join(tmpRoot, 'clean-consumer');
  const nodeModulesDir = path.join(consumerDir, 'node_modules');
  const reporterInstallDir = path.join(nodeModulesDir, '@healgate', 'reporter');
  const cliInstallDir = path.join(nodeModulesDir, 'healgate');

  fs.mkdirSync(reporterInstallDir, { recursive: true });
  fs.mkdirSync(cliInstallDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify({ name: 'clean-consumer', private: true, type: 'module' }, null, 2),
  );

  extractEntries(reporterEntries, reporterInstallDir);
  extractEntries(cliEntries, cliInstallDir);
  copyDirRecursive(
    resolveInstalledPackageDir(CLI_DIR, 'fflate'),
    path.join(nodeModulesDir, 'fflate'),
  );
  copyDirRecursive(
    resolveInstalledPackageDir(CLI_DIR, 'typescript'),
    path.join(nodeModulesDir, 'typescript'),
  );

  const cliBin = path.join(cliInstallDir, 'dist', 'index.js');
  const emptyWorkdir = path.join(tmpRoot, 'empty-repo');
  fs.mkdirSync(emptyWorkdir, { recursive: true });

  // 3. Measure cold-start budget: `healgate --version`
  const verStart = performance.now();
  const verOut = execFileSync(process.execPath, [cliBin, '--version'], {
    cwd: emptyWorkdir,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  const verMs = Math.round(performance.now() - verStart);
  if (!verOut.includes('healgate')) fail(`Unexpected --version output: ${verOut}`);
  if (verMs > VERSION_BUDGET_MS) {
    fail(`healgate --version cold-start ${verMs}ms exceeded ${VERSION_BUDGET_MS}ms budget`);
  }

  // 4. Measure cold-start budget across 3 runs: `healgate demo` in clean empty dir
  const demoTimings = [];
  for (let i = 0; i < COLD_RUNS; i += 1) {
    const start = performance.now();
    const out = execFileSync(process.execPath, [cliBin, 'demo'], {
      cwd: emptyWorkdir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    const elapsed = Math.round(performance.now() - start);
    demoTimings.push(elapsed);

    if (!out.includes('[DEMO: replaying recorded golden traces')) {
      fail('Packed healgate demo missing mandatory honesty banner');
    }
    if (!out.includes('[APP_ERROR]') || !out.includes('[UI_DRIFT]')) {
      fail('Packed healgate demo missing expected verdicts');
    }
    if (out.includes('CANARY_JWT') || out.includes('CANARY_SECRET_SESSION')) {
      fail('Packed healgate demo leaked canary secret');
    }
  }

  const remainingFiles = fs.readdirSync(emptyWorkdir);
  if (remainingFiles.length > 0) {
    fail(
      `Packed healgate demo wrote unexpected files into empty cwd: ${remainingFiles.join(', ')}`,
    );
  }

  const sortedDemo = [...demoTimings].sort((a, b) => a - b);
  const medianDemoMs = sortedDemo[Math.floor(sortedDemo.length / 2)] ?? 0;
  const maxDemoMs = sortedDemo[sortedDemo.length - 1] ?? 0;
  if (maxDemoMs > DEMO_BUDGET_MS) {
    fail(`healgate demo cold-start ${maxDemoMs}ms exceeded ${DEMO_BUDGET_MS}ms budget`);
  }
  console.log(
    `[smoke:pack] Cold-start budgets PASS: --version=${verMs}ms (<= ${VERSION_BUDGET_MS}ms), demo median=${medianDemoMs}ms / max=${maxDemoMs}ms across ${COLD_RUNS} runs (<= ${DEMO_BUDGET_MS}ms)`,
  );

  // 5. Cold ESM + CJS reporter load and end-to-end packed `reporter -> triage` check
  const esmScript = path.join(consumerDir, 'check-esm.mjs');
  const cjsScript = path.join(consumerDir, 'check-cjs.cjs');
  const specFile = path.join(consumerDir, 'tests', 'checkout.spec.ts');
  fs.mkdirSync(path.dirname(specFile), { recursive: true });
  fs.writeFileSync(
    specFile,
    [
      "import { test } from '@playwright/test';",
      "test('graphql failure', async ({ page }) => {",
      "  await page.getByRole('button', { name: 'Submit' }).click();",
      '});',
    ].join('\n'),
  );

  fs.writeFileSync(
    cjsScript,
    [
      "const mod = require('@healgate/reporter');",
      'const Reporter = mod.default || mod.HealGateReporter;',
      "if (typeof Reporter !== 'function') process.exit(1);",
      "console.log('PACKED CJS REPORTER OK');",
    ].join('\n'),
  );
  execFileSync(process.execPath, [cjsScript], { cwd: consumerDir, stdio: 'inherit' });

  fs.writeFileSync(
    esmScript,
    `
import path from 'node:path';
import HealGateReporter from '@healgate/reporter';

const reporter = new HealGateReporter();
const rootDir = ${JSON.stringify(consumerDir)};
const specFile = ${JSON.stringify(specFile)};
const tracePath = ${JSON.stringify(GOLDEN_GQL_ZIP)};

reporter.onBegin({ rootDir, version: '1.66.1', projects: [{ name: 'chromium', retries: 1 }] }, { allTests: () => [] });
reporter.onTestEnd(
  {
    id: 'pack-test-1',
    title: 'graphql failure',
    titlePath: () => ['', 'chromium', 'tests/checkout.spec.ts', 'graphql failure'],
    location: { file: specFile, line: 2, column: 1 },
    retries: 1,
    parent: { project: () => ({ name: 'chromium' }) },
    outcome: () => 'unexpected',
  },
  {
    retry: 0,
    status: 'failed',
    duration: 1500,
    startTime: new Date(1000),
    errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Submit' })" }],
    steps: [
      {
        title: "locator.getByRole('button', { name: 'Submit' }).click()",
        startTime: new Date(1100),
        duration: 1500,
        error: { message: 'Timeout 1500ms exceeded.' },
        location: { file: specFile, line: 3, column: 55 },
        steps: [],
      },
    ],
    attachments: [{ name: 'trace', contentType: 'application/zip', path: tracePath }],
  },
);
await reporter.onEnd({ status: 'failed' });
console.log('PACKED ESM REPORTER WRITE OK');
`,
  );
  execFileSync(process.execPath, [esmScript], { cwd: consumerDir, stdio: 'inherit' });

  // Run packed `healgate triage --json` on the bundle written by the packed reporter
  const triageRes = spawnSync(
    process.execPath,
    [cliBin, 'triage', '--cwd', consumerDir, '--no-repro', '--json'],
    {
      cwd: consumerDir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    },
  );
  if (triageRes.status !== 1) {
    fail(
      `Expected packed healgate triage exit code 1 on APP_ERROR, got ${triageRes.status}:\n${triageRes.stderr}`,
    );
  }
  if (
    triageRes.stdout.includes('CANARY_JWT') ||
    triageRes.stdout.includes('CANARY_SECRET_SESSION')
  ) {
    fail('Packed reporter -> triage pipeline leaked canary secret');
  }
  const triageReport = JSON.parse(triageRes.stdout);
  if (triageReport.counts?.APP_ERROR !== 1) {
    fail(`Expected counts.APP_ERROR === 1, got ${JSON.stringify(triageReport.counts)}`);
  }
  console.log(
    '[smoke:pack] Packed reporter (ESM + CJS) -> packed healgate triage PASS (APP_ERROR, 0 canary leaks).',
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
