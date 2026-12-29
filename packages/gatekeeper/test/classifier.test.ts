import { type FailureBundle, SCHEMA_VERSION } from '@healgate/core';
import { describe, expect, it } from 'vitest';
import { clusterVerdicts, triageBundle, triageRun, type VerdictReport } from '../src/index.js';

const SPEC_SOURCE = `import { test, expect } from '@playwright/test';

test('checkout', async ({ page }) => {
  await page.getByRole('button', { name: 'Pay now' }).click();
  await expect(page.getByTestId('total')).toHaveText('$49.00');
});
`;

function makeBundle(overrides: Partial<FailureBundle> = {}): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: 'run-triage',
    timestamp: '2026-12-27T09:10:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: 'v20.19.0',
    rootDir: '/workspace/app',
    retriesConfigured: 1,
    test: {
      id: 'checkout-1',
      title: 'submits order',
      titlePath: ['checkout.spec.ts', 'submits order'],
      file: 'tests/checkout.spec.ts',
      absoluteFile: '/workspace/app/tests/checkout.spec.ts',
      line: 3,
      column: 1,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1600,
        startTime: 1000,
        errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Pay now' })" }],
      },
      {
        retry: 1,
        status: 'failed',
        durationMs: 1600,
        startTime: 3000,
        errors: [{ message: "TimeoutError: waiting for getByRole('button', { name: 'Pay now' })" }],
      },
    ],
    failingStep: {
      title: "locator.getByRole('button', { name: 'Pay now' }).click()",
      startTime: 1100,
      endTime: 2600,
      errorMessage: 'Timeout 1500ms exceeded.',
      location: {
        file: 'tests/checkout.spec.ts',
        absoluteFile: '/workspace/app/tests/checkout.spec.ts',
        line: 4,
        column: 55,
      },
    },
    signals: {
      source: 'trace',
      traceCapabilities: {
        found: true,
        hasNetwork: true,
        hasBodies: true,
        bodiesTruncated: false,
        hasConsole: false,
        hasDomSnapshot: true,
        parserVersion: 10,
        warnings: [],
      },
      counts: { totalNetwork: 1, totalConsoleErrors: 0, totalPageErrors: 0 },
      networkEvents: [
        {
          url: 'http://127.0.0.1:4310/checkout',
          origin: 'http://127.0.0.1:4310',
          method: 'GET',
          status: 200,
          resourceType: 'document',
          startTime: 1050,
          inFailingWindow: true,
        },
      ],
      consoleEvents: [],
      pageErrors: [],
      domContext: {
        url: 'http://127.0.0.1:4310/checkout',
        format: 'aria-yaml',
        content: '- main:\n  - heading "Checkout"\n  - button "Complete purchase"',
        nodeCount: 20,
        previousNodeCount: 20,
      },
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    ...overrides,
  };
}

const RENAME_DIFF = [
  'diff --git a/src/Checkout.tsx b/src/Checkout.tsx',
  '--- a/src/Checkout.tsx',
  '+++ b/src/Checkout.tsx',
  '@@ -12,5 +12,5 @@ export function Checkout() {',
  '   return (',
  '-    <button>Pay now</button>',
  '+    <button>Complete purchase</button>',
  '   );',
  ' }',
].join('\n');

describe('Stage 3 deterministic verdict engine (classifier.ts)', () => {
  it('verdicts FLAKE first when retry passed', async () => {
    const bundle = makeBundle({
      status: 'flaky',
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 1200,
          startTime: 1000,
          errors: [{ message: 'fail' }],
        },
        { retry: 1, status: 'passed', durationMs: 400, startTime: 3000, errors: [] },
      ],
    });

    const report = await triageBundle(bundle, {
      sourceText: SPEC_SOURCE,
      rawDiff: RENAME_DIFF,
      noRepro: true,
    });

    expect(report.verdict).toBe('FLAKE');
    expect(report.evidenceIds.length).toBeGreaterThan(0);
    expect(report.decisionTrace.length).toBeGreaterThan(0);
  });

  it('verdicts APP_ERROR over UI_DRIFT when app-origin 500 or DELETED_ONLY is present (fail-closed)', async () => {
    // Even with a clean rename diff, an app-origin 500 MUST win -> APP_ERROR
    const with500 = makeBundle();
    with500.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/checkout',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });

    const errReport = await triageBundle(with500, {
      sourceText: SPEC_SOURCE,
      rawDiff: RENAME_DIFF,
      noRepro: true,
    });
    expect(errReport.verdict).toBe('APP_ERROR');
    expect(errReport.evidenceIds).toContain('network[1]');

    // DELETED_ONLY in UI diff -> APP_ERROR
    const deletedDiff = [
      'diff --git a/src/Checkout.tsx b/src/Checkout.tsx',
      '--- a/src/Checkout.tsx',
      '+++ b/src/Checkout.tsx',
      '@@ -12,4 +12,3 @@ export function Checkout() {',
      '   return (',
      '-    <button>Pay now</button>',
      '   );',
      ' }',
    ].join('\n');
    const delReport = await triageBundle(makeBundle(), {
      sourceText: SPEC_SOURCE,
      rawDiff: deletedDiff,
      noRepro: true,
    });
    expect(delReport.verdict).toBe('APP_ERROR');
    expect(delReport.evidenceIds[0]).toMatch(/^diff:src\/Checkout\.tsx:/);
  });

  it('verdicts VALUE_MISMATCH for clean VALUE_ASSERTION and notes diff change when present', async () => {
    const valBundle = makeBundle({
      failingStep: {
        title: "expect(page.getByTestId('total')).toHaveText('$49.00')",
        startTime: 1100,
        endTime: 2600,
        errorMessage: "Expected string: '$49.00'\nReceived string: '$59.00'",
        location: {
          file: 'tests/checkout.spec.ts',
          absoluteFile: '/workspace/app/tests/checkout.spec.ts',
          line: 5,
          column: 45,
        },
      },
    });

    const priceDiff = [
      'diff --git a/src/Checkout.tsx b/src/Checkout.tsx',
      '--- a/src/Checkout.tsx',
      '+++ b/src/Checkout.tsx',
      '@@ -20,3 +20,3 @@',
      '-  <span>$49.00</span>',
      '+  <span>$59.00</span>',
    ].join('\n');

    const report = await triageBundle(valBundle, {
      sourceText: SPEC_SOURCE,
      rawDiff: priceDiff,
      noRepro: true,
    });
    expect(report.verdict).toBe('VALUE_MISMATCH');
    expect(report.summary).toContain('$49.00');
    expect(report.evidenceIds.some((id) => id.startsWith('diff:src/Checkout.tsx:'))).toBe(true);
  });

  it('verdicts UI_DRIFT only when ALL 4 conditions hold (locator + clean signals + diff rename + single role-matched DOM target)', async () => {
    const report = await triageBundle(makeBundle(), {
      sourceText: SPEC_SOURCE,
      rawDiff: RENAME_DIFF,
      noRepro: true,
    });
    expect(report.verdict).toBe('UI_DRIFT');
    expect(report.evidenceIds.some((id) => id.startsWith('diff:src/Checkout.tsx:'))).toBe(true);
    expect(report.evidenceIds.some((id) => id.startsWith('dom:'))).toBe(true);

    // Fail-closed 1: role mismatch in DOM (link instead of button) -> UNKNOWN
    const wrongRole = makeBundle();
    wrongRole.signals.domContext = {
      url: 'http://127.0.0.1:4310/checkout',
      format: 'aria-yaml',
      content: '- main:\n  - link "Complete purchase"',
      nodeCount: 20,
      previousNodeCount: 20,
    };
    expect(
      (
        await triageBundle(wrongRole, {
          sourceText: SPEC_SOURCE,
          rawDiff: RENAME_DIFF,
          noRepro: true,
        })
      ).verdict,
    ).toBe('UNKNOWN');

    // Fail-closed 2: duplicate target (2 matching buttons in DOM) -> UNKNOWN with matched labels shown
    const dupTarget = makeBundle();
    dupTarget.signals.domContext = {
      url: 'http://127.0.0.1:4310/checkout',
      format: 'aria-yaml',
      content: '- main:\n  - button "Complete purchase"\n  - button "Complete purchase now"',
      nodeCount: 20,
      previousNodeCount: 20,
    };
    const dupReport = await triageBundle(dupTarget, {
      sourceText: SPEC_SOURCE,
      rawDiff: RENAME_DIFF,
      noRepro: true,
    });
    expect(dupReport.verdict).toBe('UNKNOWN');
    expect(dupReport.stage2.domConfirmation?.matchedLabels).toEqual([
      'Complete purchase',
      'Complete purchase now',
    ]);
    expect(dupReport.summary).toContain('"Complete purchase", "Complete purchase now"');
    expect(dupReport.hypotheses[0]).toContain('"Complete purchase", "Complete purchase now"');

    // Fail-closed 3: CONDITIONAL_GATED -> UNKNOWN
    const gatedDiff = [
      'diff --git a/src/Checkout.tsx b/src/Checkout.tsx',
      '--- a/src/Checkout.tsx',
      '+++ b/src/Checkout.tsx',
      '@@ -12,4 +12,4 @@',
      '-    <button>Pay now</button>',
      '+    {isReady && <button>Pay now</button>}',
    ].join('\n');
    expect(
      (
        await triageBundle(makeBundle(), {
          sourceText: SPEC_SOURCE,
          rawDiff: gatedDiff,
          noRepro: true,
        })
      ).verdict,
    ).toBe('UNKNOWN');

    // Fail-closed 4: missing DOM snapshot -> UNKNOWN
    const noDom = makeBundle();
    noDom.signals.domContext = undefined;
    expect(
      (await triageBundle(noDom, { sourceText: SPEC_SOURCE, rawDiff: RENAME_DIFF, noRepro: true }))
        .verdict,
    ).toBe('UNKNOWN');
  });

  it('clusters multiple failures sharing the same broken API endpoint or same UI rename hunk into one finding', async () => {
    const makeBoom = (id: string, title: string, query: string): FailureBundle => {
      const b = makeBundle({
        test: {
          id,
          title,
          titlePath: ['checkout.spec.ts', title],
          file: 'tests/checkout.spec.ts',
          absoluteFile: '/workspace/app/tests/checkout.spec.ts',
          line: 3,
          column: 1,
          projectName: 'chromium',
        },
      });
      b.signals.networkEvents.push({
        url: `http://127.0.0.1:4311/api/orders/${query}`,
        origin: 'http://127.0.0.1:4311',
        method: 'POST',
        status: 500,
        resourceType: 'fetch',
        startTime: 1200,
        inFailingWindow: true,
      });
      return b;
    };

    const runReport = await triageRun(
      [
        makeBoom('t1', 'order flow A', '101?ref=a'),
        makeBoom('t2', 'order flow B', '202?ref=b'),
        makeBoom('t3', 'order flow C', '303?ref=c'),
      ],
      { sourceText: SPEC_SOURCE, rawDiff: RENAME_DIFF, noRepro: true },
    );

    expect(runReport.verdicts).toHaveLength(3);
    expect(runReport.counts.APP_ERROR).toBe(3);
    expect(runReport.clusters).toHaveLength(1);
    expect(runReport.clusters[0]?.count).toBe(3);
    expect(runReport.clusters[0]?.verdict).toBe('APP_ERROR');

    // Also verify direct clusterVerdicts groups shared UI_DRIFT hunks
    const v1 = await triageBundle(
      makeBundle({ test: { ...makeBundle().test, id: 'd1', title: 'drift 1' } }),
      {
        sourceText: SPEC_SOURCE,
        rawDiff: RENAME_DIFF,
        noRepro: true,
      },
    );
    const v2 = await triageBundle(
      makeBundle({ test: { ...makeBundle().test, id: 'd2', title: 'drift 2' } }),
      {
        sourceText: SPEC_SOURCE,
        rawDiff: RENAME_DIFF,
        noRepro: true,
      },
    );
    const driftClusters = clusterVerdicts([v1, v2] as VerdictReport[]);
    expect(driftClusters).toHaveLength(1);
    expect(driftClusters[0]?.verdict).toBe('UI_DRIFT');
    expect(driftClusters[0]?.count).toBe(2);
    expect(driftClusters[0]?.evidenceDetails.length).toBeGreaterThanOrEqual(1);
  });

  it('keeps APP_ERROR fail-closed when a concurrent UI rename exists, surfaces diagnostic diff note, and deduplicates evidenceDetails', async () => {
    const bundle = makeBundle();
    bundle.signals.networkEvents.push({
      url: 'http://127.0.0.1:4311/api/checkout',
      origin: 'http://127.0.0.1:4311',
      method: 'POST',
      status: 500,
      resourceType: 'fetch',
      startTime: 1200,
      inFailingWindow: true,
    });
    bundle.signals.consoleEvents.push(
      {
        type: 'error',
        text: 'Checkout API failed',
        timestamp: 1205,
        inFailingWindow: true,
      },
      {
        type: 'error',
        text: 'Checkout API failed',
        timestamp: 1210,
        inFailingWindow: true,
      },
    );

    const report = await triageRun([bundle], {
      sourceText: SPEC_SOURCE,
      rawDiff: RENAME_DIFF,
      noRepro: true,
    });

    expect(report.counts.APP_ERROR).toBe(1);
    expect(report.counts.UI_DRIFT).toBe(0);
    expect(report.verdicts[0]?.verdict).toBe('APP_ERROR');
    expect(report.verdicts[0]?.diffCandidate?.newLiteral).toBe('Complete purchase');
    expect(report.verdicts[0]?.hypotheses[0]).toContain('healing stays BLOCKED');

    const cluster = report.clusters[0];
    expect(cluster?.evidenceDetails).toHaveLength(2);
    const consoleDetail = cluster?.evidenceDetails.find((d) => d.id === 'console[0]');
    expect(consoleDetail?.count).toBe(2);
    expect(consoleDetail?.summary).toContain('Checkout API failed');
  });

  it('surfaces colliding element labels in strict mode violation hypotheses', async () => {
    const strictMsg = [
      "Error: locator.click: Error: strict mode violation: getByRole('button', { name: 'Pay now' }) resolved to 2 elements:",
      "    1) <button>Pay now</button> aka getByRole('button', { name: 'Pay now', exact: true })",
      "    2) <button>Pay now with card</button> aka getByRole('button', { name: 'Pay now with card' })",
    ].join('\n');
    const strictBundle = makeBundle({
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 400,
          startTime: 1000,
          errors: [{ message: strictMsg }],
        },
      ],
      failingStep: {
        title: "locator.getByRole('button', { name: 'Pay now' }).click()",
        startTime: 1100,
        endTime: 1500,
        errorMessage: strictMsg,
        location: {
          file: 'tests/checkout.spec.ts',
          absoluteFile: '/workspace/app/tests/checkout.spec.ts',
          line: 4,
          column: 55,
        },
      },
    });

    const report = await triageBundle(strictBundle, {
      sourceText: SPEC_SOURCE,
      rawDiff: '',
      noRepro: true,
    });

    expect(report.verdict).toBe('UNKNOWN');
    expect(report.hypotheses[0]).toContain("getByRole('button', { name: 'Pay now', exact: true })");
    expect(report.hypotheses[0]).toContain("getByRole('button', { name: 'Pay now with card' })");
  });
});
