import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  extractTraceSignals,
  type FailureBundle,
  redactFailureBundle,
  redactText,
  SCHEMA_VERSION,
} from '@healgate/core';
import { triageBundle, type Verdict, type VerdictReport } from '@healgate/gatekeeper';

export const DEMO_BANNER = [
  '[DEMO: replaying recorded golden traces — no API key, no browser, no edits to your repo]',
  '[Run on your own Playwright suite with: npx healgate triage]',
] as const;

export type PreHealGateDecision = 'BLOCKED' | 'SAFE TO HEAL';

export interface DemoSuggestedChange {
  file: string;
  line: number;
  before: string;
  after: string;
}

export interface DemoCompanionFinding {
  fixture: string;
  title: string;
  verdict: Verdict;
  gate: PreHealGateDecision;
  evidenceIds: string[];
  summary: string;
  traceParserVersion: number | null;
}

export interface DemoSceneResult {
  sceneNumber: 1 | 2 | 3;
  title: string;
  fixture: string;
  traceParserVersion: number | null;
  gate: PreHealGateDecision;
  verdict: VerdictReport;
  redactionCount: number;
  highlights: string[];
  takeaway: string;
  companion?: DemoCompanionFinding;
  suggestedChange?: DemoSuggestedChange;
}

export interface DemoReport {
  mode: 'demo';
  schemaVersion: typeof SCHEMA_VERSION;
  banner: readonly string[];
  durationMs: number;
  tracesProcessed: number;
  scenes: DemoSceneResult[];
}

export interface RunDemoOptions {
  assetsDir?: string;
}

export interface FormatDemoOptions {
  color: boolean;
  explain: boolean;
}

const DEMO_SPEC_FILE = 'tests/checkout.spec.ts';
const DEMO_ROOT_DIR = '/demo/checkout-app';

const DEMO_SPEC_SOURCE = [
  "import { test, expect } from '@playwright/test';",
  '',
  "test('graphql-200-errors', async ({ page }) => {",
  "  await page.goto('http://127.0.0.1:4310/page-a');",
  "  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });",
  '});',
  '',
  "test('rsc-flight-error', async ({ page }) => {",
  "  await page.goto('http://127.0.0.1:4310/page-a');",
  "  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });",
  '});',
  '',
  "test('boundary-collapse', async ({ page }) => {",
  "  await page.goto('http://127.0.0.1:4310/page-a');",
  "  await page.getByRole('button', { name: 'Next' }).click();",
  "  await page.getByRole('button', { name: 'Trigger Boundary' }).click();",
  "  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });",
  '});',
  '',
  "test('renamed-button-clean', async ({ page }) => {",
  "  await page.goto('http://127.0.0.1:4310/page-a');",
  "  await page.getByRole('button', { name: 'Next' }).click();",
  "  await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });",
  '});',
  '',
].join('\n');

const DEMO_RENAME_DIFF = [
  'diff --git a/src/components/Button.tsx b/src/components/Button.tsx',
  'index 1111111..2222222 100644',
  '--- a/src/components/Button.tsx',
  '+++ b/src/components/Button.tsx',
  '@@ -11,7 +11,7 @@ export function CheckoutActions() {',
  '   return (',
  '     <div className="actions">',
  '       <button id="go-rename">Next</button>',
  '-      <button id="create">Submit</button>',
  '+      <button id="create">Create Project</button>',
  '       <button id="collapse">Trigger Boundary</button>',
  '     </div>',
  '   );',
].join('\n');

const ESC = String.fromCharCode(0x1b);

const ANSI = {
  reset: `${ESC}[0m`,
  bold: `${ESC}[1m`,
  dim: `${ESC}[2m`,
  red: `${ESC}[31m`,
  green: `${ESC}[32m`,
  yellow: `${ESC}[33m`,
  magenta: `${ESC}[35m`,
  cyan: `${ESC}[36m`,
} as const;

const VERDICT_COLOR: Record<Verdict, string> = {
  APP_ERROR: ANSI.red,
  VALUE_MISMATCH: ANSI.yellow,
  UI_DRIFT: ANSI.cyan,
  UNKNOWN: ANSI.magenta,
  FLAKE: ANSI.green,
};

function paint(text: string, code: string, enabled: boolean): string {
  return enabled ? `${code}${text}${ANSI.reset}` : text;
}

function resolveDefaultAssetsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '..', 'assets', 'demo');
}

function readDemoZip(assetsDir: string, fileName: string): Uint8Array {
  const fullPath = path.join(assetsDir, fileName);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Demo trace fixture not found: ${fullPath}`);
  }
  return new Uint8Array(fs.readFileSync(fullPath));
}

function buildDemoBundle(params: {
  id: string;
  title: string;
  testLine: number;
  failingLine: number;
  zipBytes: Uint8Array;
}): FailureBundle {
  const { signals } = extractTraceSignals(params.zipBytes);
  const rawBundle: FailureBundle = {
    schemaVersion: SCHEMA_VERSION,
    runId: 'demo-offline-replay',
    timestamp: '2026-12-27T00:00:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: process.version,
    rootDir: DEMO_ROOT_DIR,
    retriesConfigured: 1,
    test: {
      id: params.id,
      title: params.title,
      titlePath: [DEMO_SPEC_FILE, params.title],
      file: DEMO_SPEC_FILE,
      absoluteFile: `${DEMO_ROOT_DIR}/${DEMO_SPEC_FILE}`,
      line: params.testLine,
      column: 1,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1550,
        startTime: 1000,
        errors: [
          {
            message:
              "TimeoutError: locator.click: Timeout 1500ms exceeded.\nwaiting for getByRole('button', { name: 'Submit' })",
          },
        ],
      },
      {
        retry: 1,
        status: 'failed',
        durationMs: 1540,
        startTime: 3000,
        errors: [
          {
            message:
              "TimeoutError: locator.click: Timeout 1500ms exceeded.\nwaiting for getByRole('button', { name: 'Submit' })",
          },
        ],
      },
    ],
    failingStep: {
      title: "locator.getByRole('button', { name: 'Submit' }).click()",
      startTime: 3100,
      endTime: 4640,
      errorMessage: 'Timeout 1500ms exceeded.',
      location: {
        file: DEMO_SPEC_FILE,
        absoluteFile: `${DEMO_ROOT_DIR}/${DEMO_SPEC_FILE}`,
        line: params.failingLine,
        column: 54,
      },
    },
    signals,
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
  };

  return redactFailureBundle(rawBundle);
}

function buildSuggestedLocatorChange(
  specSource: string,
  file: string,
  line: number,
  oldLiteral: string,
  newLiteral: string,
): DemoSuggestedChange | undefined {
  const lines = specSource.split(/\r?\n/);
  const rawLine = lines[line - 1];
  if (!rawLine) return undefined;

  const singleOld = `'${oldLiteral}'`;
  const doubleOld = `"${oldLiteral}"`;
  if (rawLine.includes(singleOld)) {
    return {
      file,
      line,
      before: rawLine.trim(),
      after: rawLine.replace(singleOld, `'${newLiteral}'`).trim(),
    };
  }
  if (rawLine.includes(doubleOld)) {
    return {
      file,
      line,
      before: rawLine.trim(),
      after: rawLine.replace(doubleOld, `"${newLiteral}"`).trim(),
    };
  }
  return undefined;
}

function gateForVerdict(verdict: Verdict): PreHealGateDecision {
  return verdict === 'UI_DRIFT' ? 'SAFE TO HEAL' : 'BLOCKED';
}

/**
 * Replays 3 curated golden Playwright traces (plus Next.js RSC Flight companion)
 * completely offline through the real `extractTraceSignals` → `redactFailureBundle`
 * → `triageBundle` pipeline. Makes zero network calls and writes zero files.
 */
export async function runOfflineDemo(options: RunDemoOptions = {}): Promise<DemoReport> {
  const startedAt = performance.now();
  const assetsDir = options.assetsDir ?? resolveDefaultAssetsDir();

  // Scene 1: Silent HTTP 200 GraphQL errors[] (+ RSC text/x-component companion)
  const gqlFixture = 'pw1.66-v10-graphql-200-errors.zip';
  const gqlBundle = buildDemoBundle({
    id: 'demo-scene-1-graphql',
    title: 'graphql-200-errors',
    testLine: 3,
    failingLine: 5,
    zipBytes: readDemoZip(assetsDir, gqlFixture),
  });
  const gqlVerdict = await triageBundle(gqlBundle, {
    noRepro: true,
    sourceText: DEMO_SPEC_SOURCE,
    rawDiff: '',
  });

  const rscFixture = 'pw1.66-v10-rsc-flight-error.zip';
  const rscBundle = buildDemoBundle({
    id: 'demo-scene-1-rsc',
    title: 'rsc-flight-error',
    testLine: 8,
    failingLine: 10,
    zipBytes: readDemoZip(assetsDir, rscFixture),
  });
  const rscVerdict = await triageBundle(rscBundle, {
    noRepro: true,
    sourceText: DEMO_SPEC_SOURCE,
    rawDiff: '',
  });

  const gqlEvent = gqlBundle.signals.networkEvents.find(
    (e) => e.url.includes('/graphql') && e.responseBody?.includes('Inventory lock failed'),
  );
  const authHeader =
    gqlEvent?.requestHeaders?.authorization ?? gqlEvent?.requestHeaders?.Authorization;
  const setCookieHeader =
    gqlEvent?.responseHeaders?.['set-cookie'] ?? gqlEvent?.responseHeaders?.['Set-Cookie'];

  const scene1Highlights: string[] = [];
  if (gqlEvent) {
    scene1Highlights.push(
      `HTTP status was ${gqlEvent.status} OK on ${gqlEvent.method} ${gqlEvent.url} (fools status-code checks).`,
    );
    if (authHeader || setCookieHeader) {
      const headerParts = [
        ...(authHeader ? [`Authorization: ${authHeader}`] : []),
        ...(setCookieHeader ? [`Set-Cookie: ${setCookieHeader}`] : []),
      ];
      scene1Highlights.push(
        `Redacted headers (${gqlBundle.redactionSummary.totalRedactions} redactions): ${headerParts.join(', ')}`,
      );
    }
    if (gqlEvent.responseBody) {
      scene1Highlights.push(`Redacted body: ${gqlEvent.responseBody}`);
    }
  }

  const scene1: DemoSceneResult = {
    sceneNumber: 1,
    title: 'Silent App Error Blocked (GraphQL HTTP 200 errors[])',
    fixture: gqlFixture,
    traceParserVersion: gqlBundle.signals.traceCapabilities.parserVersion,
    gate: gateForVerdict(gqlVerdict.verdict),
    verdict: gqlVerdict,
    redactionCount: gqlBundle.redactionSummary.totalRedactions,
    highlights: scene1Highlights,
    takeaway:
      "A 200 OK isn't a green backend — healgate stops you or your AI agent from masking it.",
    companion: {
      fixture: rscFixture,
      title: 'Next.js Server Action RSC Flight (text/x-component stored as .htc)',
      verdict: rscVerdict.verdict,
      gate: gateForVerdict(rscVerdict.verdict),
      evidenceIds: rscVerdict.evidenceIds,
      summary: rscVerdict.summary,
      traceParserVersion: rscBundle.signals.traceCapabilities.parserVersion,
    },
  };

  // Scene 2: Error Boundary DOM collapse (zero 5xx, zero pageerror, clickable "Retry")
  const boundaryFixture = 'pw1.66-v10-boundary-collapse.zip';
  const boundaryBundle = buildDemoBundle({
    id: 'demo-scene-2-boundary',
    title: 'boundary-collapse',
    testLine: 13,
    failingLine: 17,
    zipBytes: readDemoZip(assetsDir, boundaryFixture),
  });
  const boundaryVerdict = await triageBundle(boundaryBundle, {
    noRepro: true,
    sourceText: DEMO_SPEC_SOURCE,
    rawDiff: '',
  });

  const boundaryDom = boundaryBundle.signals.domContext;
  const boundaryAssessment = boundaryVerdict.stage2.signals.errorBoundary;
  const http5xxCount = boundaryBundle.signals.networkEvents.filter((e) => e.status >= 500).length;
  const scene2Highlights: string[] = [
    `HTTP 5xx: ${http5xxCount} · Uncaught pageerror: ${boundaryBundle.signals.pageErrors.length}`,
  ];
  if (boundaryDom?.previousNodeCount !== undefined && boundaryDom.nodeCount !== undefined) {
    const dropPct = Math.round(
      ((boundaryDom.previousNodeCount - boundaryDom.nodeCount) / boundaryDom.previousNodeCount) *
        100,
    );
    scene2Highlights.push(
      `Frame-snapshot DOM collapse: ${boundaryDom.previousNodeCount} -> ${boundaryDom.nodeCount} nodes (-${dropPct}%) with fallback UI ("Something went wrong" + clickable "Retry").`,
    );
  }
  if (boundaryAssessment?.triggered) {
    scene2Highlights.push(
      `Error Boundary heuristic (score ${boundaryAssessment.score.toFixed(2)}): ${boundaryAssessment.matchedSignals.join('; ')}.`,
    );
  }

  const scene2: DemoSceneResult = {
    sceneNumber: 2,
    title: 'Error Boundary DOM Collapse Blocked (heuristic)',
    fixture: boundaryFixture,
    traceParserVersion: boundaryBundle.signals.traceCapabilities.parserVersion,
    gate: gateForVerdict(boundaryVerdict.verdict),
    verdict: boundaryVerdict,
    redactionCount: boundaryBundle.redactionSummary.totalRedactions,
    highlights: scene2Highlights,
    takeaway:
      'No 500, no pageerror, clickable "Retry" button on screen — still blocked as an app crash.',
  };

  // Scene 3: Diff-proven UI drift ("Submit" -> "Create Project")
  const driftFixture = 'pw1.66-v10-renamed-button-clean.zip';
  const driftBundle = buildDemoBundle({
    id: 'demo-scene-3-drift',
    title: 'renamed-button-clean',
    testLine: 20,
    failingLine: 23,
    zipBytes: readDemoZip(assetsDir, driftFixture),
  });
  const driftVerdict = await triageBundle(driftBundle, {
    noRepro: true,
    sourceText: DEMO_SPEC_SOURCE,
    rawDiff: DEMO_RENAME_DIFF,
  });

  const candidate = driftVerdict.diffCandidate;
  const domConfirm = driftVerdict.stage2.domConfirmation;
  const scene3Highlights: string[] = [
    `App-origin network, console, pageerror, and Error Boundary checks: clean (${driftVerdict.stage2.signals.appErrors.length} errors).`,
  ];
  if (candidate) {
    scene3Highlights.push(
      `PR diff match (${driftVerdict.stage2.diff?.outcome ?? 'EXACT_RENAME'}): "${candidate.oldLiteral}" -> "${candidate.newLiteral}" at ${candidate.file}:${candidate.line}.`,
    );
  }
  if (domConfirm?.confirmed) {
    scene3Highlights.push(domConfirm.reason);
  }

  const suggestedChange =
    candidate && driftVerdict.stage2.failureType.location
      ? buildSuggestedLocatorChange(
          DEMO_SPEC_SOURCE,
          driftVerdict.stage2.failureType.location.file,
          driftVerdict.stage2.failureType.location.line,
          candidate.oldLiteral,
          candidate.newLiteral,
        )
      : undefined;

  const scene3: DemoSceneResult = {
    sceneNumber: 3,
    title: 'Diff-Proven UI Drift Identified ("Submit" -> "Create Project")',
    fixture: driftFixture,
    traceParserVersion: driftBundle.signals.traceCapabilities.parserVersion,
    gate: gateForVerdict(driftVerdict.verdict),
    verdict: driftVerdict,
    redactionCount: driftBundle.redactionSummary.totalRedactions,
    highlights: scene3Highlights,
    takeaway: 'Only when app signals are spotless AND the PR diff + DOM snapshot prove the rename.',
    ...(suggestedChange !== undefined ? { suggestedChange } : {}),
  };

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    mode: 'demo',
    schemaVersion: SCHEMA_VERSION,
    banner: DEMO_BANNER,
    durationMs,
    tracesProcessed: 4,
    scenes: [scene1, scene2, scene3],
  };
}

/**
 * Formats a `DemoReport` into a concise terminal storyboard. Re-redacts final
 * output as defense-in-depth before returning.
 */
export function formatDemoReport(report: DemoReport, options: FormatDemoOptions): string {
  const { color, explain } = options;
  const lines: string[] = [];

  for (const bannerLine of report.banner) {
    lines.push(paint(bannerLine, ANSI.dim, color));
  }
  lines.push('');

  for (const scene of report.scenes) {
    const verdictBadge = paint(
      `[${scene.verdict.verdict}]`,
      `${ANSI.bold}${VERDICT_COLOR[scene.verdict.verdict]}`,
      color,
    );
    const gateColor = scene.gate === 'SAFE TO HEAL' ? ANSI.green : ANSI.red;
    const gateLabel = paint(`Pre-Heal Gate: ${scene.gate}`, `${ANSI.bold}${gateColor}`, color);
    const versionTag =
      scene.traceParserVersion !== null ? ` (trace v${scene.traceParserVersion})` : '';

    lines.push(paint(`Scene ${scene.sceneNumber} — ${scene.title}`, ANSI.bold, color));
    lines.push(`  ${verdictBadge} · ${gateLabel}`);
    lines.push(
      `  ${paint('Fixture:', ANSI.dim, color)} ${scene.fixture}${versionTag} · ${scene.verdict.testFile}:${scene.verdict.testLine}`,
    );
    lines.push(`  ${paint('Evidence:', ANSI.dim, color)} ${scene.verdict.evidenceIds.join(', ')}`);

    for (const h of scene.highlights) {
      lines.push(`  • ${h}`);
    }

    if (scene.verdict.diffExcerpts.length > 0) {
      lines.push(`  ${paint('Diff excerpt:', ANSI.dim, color)}`);
      for (const excerpt of scene.verdict.diffExcerpts) {
        for (const diffLine of excerpt.split('\n')) {
          lines.push(`    ${diffLine}`);
        }
      }
    }

    if (scene.suggestedChange) {
      lines.push(
        `  ${paint(`Suggested 1-line locator update (read-only, ${scene.suggestedChange.file}:${scene.suggestedChange.line}):`, ANSI.dim, color)}`,
      );
      lines.push(`    ${paint(`- ${scene.suggestedChange.before}`, ANSI.red, color)}`);
      lines.push(`    ${paint(`+ ${scene.suggestedChange.after}`, ANSI.green, color)}`);
    }

    if (scene.companion) {
      const compBadge = paint(
        `[${scene.companion.verdict}]`,
        `${ANSI.bold}${VERDICT_COLOR[scene.companion.verdict]}`,
        color,
      );
      lines.push(
        `  ${paint('Also caught:', ANSI.dim, color)} ${compBadge} ${scene.companion.title} (${scene.companion.fixture}, evidence: ${scene.companion.evidenceIds.join(', ')}) — ${scene.companion.summary}`,
      );
    }

    lines.push(`  ${paint('Takeaway:', ANSI.bold, color)} ${scene.takeaway}`);

    if (explain) {
      lines.push(`  ${paint('Decision Trace (--explain):', ANSI.dim, color)}`);
      for (const step of scene.verdict.decisionTrace) {
        const ev = step.evidenceIds.length > 0 ? ` [${step.evidenceIds.join(', ')}]` : '';
        lines.push(`    ${paint(step.stage, ANSI.dim, color)}: ${step.result}${ev}`);
      }
    }

    lines.push('');
  }

  lines.push(
    paint(
      `Demo completed offline in ${report.durationMs}ms · ${report.tracesProcessed} golden traces extracted & triaged · 0 API calls · 0 files modified.`,
      ANSI.dim,
      color,
    ),
  );

  const raw = `${lines.join('\n').trimEnd()}\n`;
  return redactText(raw).value;
}

/**
 * Formats a `DemoReport` as redacted JSON for `healgate demo --json`.
 */
export function formatDemoJson(report: DemoReport): string {
  const raw = `${JSON.stringify(report, null, 2)}\n`;
  return redactText(raw).value;
}
