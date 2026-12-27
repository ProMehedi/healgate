import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertFailureBundle,
  type FailureBundle,
  readLatestRunPointer,
  readRunBundles,
} from '../packages/core/src/index.js';
import { triageBundle, type Verdict } from '../packages/gatekeeper/src/index.js';

const REPO_ROOT = process.env.HEALGATE_REPO_ROOT
  ? path.resolve(process.env.HEALGATE_REPO_ROOT)
  : process.cwd();
const DEV_SET_DIR = path.join(REPO_ROOT, 'evals', 'dev-set');
const PLAYWRIGHT_CLI = path.join(
  REPO_ROOT,
  'packages',
  'reporter',
  'node_modules',
  '@playwright',
  'test',
  'cli.js',
);

const SECRET_CANARIES = [
  'CANARY_JWT.aaa.bbb',
  'CANARY_SECRET_SESSION',
  'CANARY_API_TOKEN_999',
] as const;

interface ScenarioManifest {
  id: string;
  expectedVerdict: Verdict;
  expectedEvidencePrefix: string;
  uiKeys?: string[];
  notes: string;
}

interface ServerInfo {
  uiOrigin: string;
  apiOrigin: string;
  thirdPartyOrigin: string;
  stop: () => void;
}

function startDevApp(ports: { ui: number; api: number; thirdParty: number }): Promise<ServerInfo> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(DEV_SET_DIR, 'app.mjs')], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        DEV_UI_PORT: String(ports.ui),
        DEV_API_PORT: String(ports.api),
        DEV_THIRD_PARTY_PORT: String(ports.thirdParty),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGTERM');
        reject(new Error(`Dev-set app did not start within 10s. stderr=${stderrBuf}`));
      }
    }, 10_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const nl = stdoutBuf.indexOf('\n');
      if (nl !== -1 && !settled) {
        const line = stdoutBuf.slice(0, nl).trim();
        try {
          const parsed = JSON.parse(line) as {
            ready?: boolean;
            uiOrigin: string;
            apiOrigin: string;
            thirdPartyOrigin: string;
          };
          if (parsed.ready) {
            settled = true;
            clearTimeout(timer);
            resolve({
              uiOrigin: parsed.uiOrigin,
              apiOrigin: parsed.apiOrigin,
              thirdPartyOrigin: parsed.thirdPartyOrigin,
              stop: () => {
                child.kill('SIGTERM');
              },
            });
          }
        } catch {
          // Wait for JSON ready line.
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Dev-set app exited early (code=${code}): ${stderrBuf}`));
      }
    });
  });
}

function runPlaywright(
  configPath: string,
  env: Record<string, string | undefined>,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [PLAYWRIGHT_CLI, 'test', '-c', configPath],
      {
        cwd: DEV_SET_DIR,
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
        env,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
        resolve({
          exitCode: typeof code === 'number' ? code : 1,
          stdout: stdout ?? '',
          stderr: stderr || err.message,
        });
      },
    );
  });
}

function loadManifests(): ScenarioManifest[] {
  const dirs = fs
    .readdirSync(DEV_SET_DIR, { withFileTypes: true })
    .filter(
      (d) => d.isDirectory() && fs.existsSync(path.join(DEV_SET_DIR, d.name, 'manifest.json')),
    )
    .map((d) => d.name)
    .sort();

  return dirs.map(
    (dir) =>
      JSON.parse(
        fs.readFileSync(path.join(DEV_SET_DIR, dir, 'manifest.json'), 'utf8'),
      ) as ScenarioManifest,
  );
}

function findBundleForScenario(
  bundles: readonly FailureBundle[],
  scenarioId: string,
): FailureBundle | undefined {
  return bundles.find(
    (b) =>
      b.test.file.includes(`${scenarioId}/`) ||
      b.test.absoluteFile.includes(`/${scenarioId}/`) ||
      b.test.title === scenarioId,
  );
}

async function main(): Promise<void> {
  if (!fs.existsSync(PLAYWRIGHT_CLI)) {
    throw new Error(`Playwright CLI not found at ${PLAYWRIGHT_CLI}. Run pnpm install first.`);
  }
  const reporterMjs = path.join(REPO_ROOT, 'packages', 'reporter', 'dist', 'index.mjs');
  const reporterCjs = path.join(REPO_ROOT, 'packages', 'reporter', 'dist', 'index.cjs');
  if (!fs.existsSync(reporterMjs) || !fs.existsSync(reporterCjs)) {
    throw new Error('Built @healgate/reporter dist files missing. Run pnpm build first.');
  }

  const manifests = loadManifests();
  console.log(
    `\n[healgate dev-set] REGRESSION SUITE (NOT A BENCHMARK) — ${manifests.length} scenarios\n`,
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-dev-set-'));
  const esmStoreDir = path.join(tmpRoot, 'esm-gatekeeper');
  const cjsStoreDir = path.join(tmpRoot, 'cjs-gatekeeper');
  const testResultsDir = path.join(DEV_SET_DIR, 'test-results');

  const app = await startDevApp({ ui: 4410, api: 4411, thirdParty: 4412 });

  try {
    const baseEnv: Record<string, string | undefined> = {
      ...process.env,
      DEV_UI_ORIGIN: app.uiOrigin,
      DEV_API_ORIGIN: app.apiOrigin,
      DEV_THIRD_PARTY_ORIGIN: app.thirdPartyOrigin,
      NODE_PATH: path.join(REPO_ROOT, 'packages', 'reporter', 'node_modules'),
    };

    // 1. Run full 20-scenario suite through ESM playwright.config.mjs
    console.log('1) Running Playwright dev-set via ESM config (playwright.config.mjs)...');
    const esmRun = await runPlaywright(path.join(DEV_SET_DIR, 'playwright.config.mjs'), {
      ...baseEnv,
      DEV_GATEKEEPER_DIR: esmStoreDir,
    });

    // 19 specs intentionally fail and 1 flakes-then-passes -> Playwright MUST exit 1 (reporter never alters exit code)
    if (esmRun.exitCode !== 1) {
      throw new Error(
        `Expected Playwright exit code 1 (failing suite), got ${esmRun.exitCode}.\nstdout:\n${esmRun.stdout}\nstderr:\n${esmRun.stderr}`,
      );
    }

    // Verify latest.json is plain file (no symlink) and zero canary secrets leaked on disk
    const latestPath = path.join(esmStoreDir, 'latest.json');
    if (!fs.existsSync(latestPath)) {
      throw new Error(
        `Playwright exited ${esmRun.exitCode} without producing ${latestPath}.\nstdout:\n${esmRun.stdout}\nstderr:\n${esmRun.stderr}`,
      );
    }
    if (fs.lstatSync(latestPath).isSymbolicLink()) {
      throw new Error('latest.json must be a plain file, not a symlink.');
    }
    const pointer = readLatestRunPointer(esmStoreDir);
    const rawJsonl = fs.readFileSync(path.join(esmStoreDir, pointer.file), 'utf8');
    for (const canary of SECRET_CANARIES) {
      if (rawJsonl.includes(canary)) {
        throw new Error(`SECURITY FAILURE: canary secret "${canary}" leaked into ${pointer.file}!`);
      }
    }

    const { bundles } = readRunBundles(esmStoreDir);
    for (const b of bundles) {
      assertFailureBundle(b);
    }
    console.log(
      `   Captured ${bundles.length} validated redacted bundles (0 canary leaks on disk).\n`,
    );

    // 2. Evaluate all 20 scenarios through Stage 1–3 deterministic triage
    let passed = 0;
    const failures: string[] = [];

    for (const manifest of manifests) {
      const bundle = findBundleForScenario(bundles, manifest.id);
      if (!bundle) {
        failures.push(`${manifest.id}: missing FailureBundle in JSONL output`);
        console.log(`   FAIL  ${manifest.id} -> missing bundle`);
        continue;
      }

      const rawDiff = fs.readFileSync(path.join(DEV_SET_DIR, manifest.id, 'diff.patch'), 'utf8');
      const report = await triageBundle(bundle, {
        cwd: DEV_SET_DIR,
        noRepro: true,
        rawDiff,
        ...(manifest.uiKeys ? { uiKeyChecker: (k) => manifest.uiKeys?.includes(k) ?? false } : {}),
      });

      const verdictOk = report.verdict === manifest.expectedVerdict;
      const evidenceOk = report.evidenceIds.some((id) =>
        id.startsWith(manifest.expectedEvidencePrefix),
      );

      if (verdictOk && evidenceOk) {
        passed += 1;
        console.log(
          `   PASS  ${manifest.id.padEnd(36)} ${report.verdict.padEnd(15)} [${report.evidenceIds.slice(0, 2).join(', ')}]`,
        );
      } else {
        const detail = `${manifest.id}: expected ${manifest.expectedVerdict} (evidence ${manifest.expectedEvidencePrefix}*), got ${report.verdict} (evidence=[${report.evidenceIds.join(', ')}]) — ${report.summary}`;
        failures.push(detail);
        console.log(`   FAIL  ${detail}`);
      }
    }

    // 3. CJS reporter integration smoke check (playwright.config.cjs)
    console.log('\n2) Running CJS reporter smoke check (playwright.config.cjs)...');
    const cjsRun = await runPlaywright(path.join(DEV_SET_DIR, 'playwright.config.cjs'), {
      ...baseEnv,
      DEV_GATEKEEPER_DIR: cjsStoreDir,
    });
    if (cjsRun.exitCode !== 1) {
      throw new Error(`Expected CJS Playwright smoke exit code 1, got ${cjsRun.exitCode}`);
    }
    const cjsBundles = readRunBundles(cjsStoreDir).bundles;
    if (cjsBundles.length !== 1 || !cjsBundles[0]) {
      throw new Error(`Expected 1 CJS bundle, got ${cjsBundles.length}`);
    }
    const cjsDiff = fs.readFileSync(
      path.join(DEV_SET_DIR, '09-ui-drift-button-tsx', 'diff.patch'),
      'utf8',
    );
    const cjsVerdict = await triageBundle(cjsBundles[0], {
      cwd: DEV_SET_DIR,
      noRepro: true,
      rawDiff: cjsDiff,
    });
    if (cjsVerdict.verdict !== 'UI_DRIFT') {
      failures.push(`CJS smoke: expected UI_DRIFT, got ${cjsVerdict.verdict}`);
    } else {
      console.log(
        `   PASS  CJS reporter smoke -> ${cjsVerdict.verdict} [${cjsVerdict.evidenceIds.join(', ')}]`,
      );
    }

    console.log(
      `\n[healgate dev-set] Result: ${passed}/${manifests.length} scenarios passed + CJS smoke (REGRESSION ONLY — DO NOT QUOTE AS BENCHMARK).`,
    );

    if (failures.length > 0) {
      console.error('\nFailures:');
      for (const f of failures) console.error(`  - ${f}`);
      process.exitCode = 1;
    }
  } finally {
    app.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(testResultsDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[healgate dev-set] Fatal error:', err);
  process.exit(1);
});
