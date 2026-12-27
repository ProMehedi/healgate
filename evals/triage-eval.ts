import fs from 'node:fs';
import path from 'node:path';
import { assertFailureBundle, parseFailureBundleJsonl } from '../packages/core/src/index.js';
import { triageBundle, VERDICTS, type Verdict } from '../packages/gatekeeper/src/index.js';

const REPO_ROOT = process.env.HEALGATE_REPO_ROOT
  ? path.resolve(process.env.HEALGATE_REPO_ROOT)
  : process.cwd();
const CORPUS_DIR = path.join(REPO_ROOT, 'evals', 'triage-corpus');
const CASES_DIR = path.join(CORPUS_DIR, 'cases');

const PII_PATTERNS = [/\/Users\/[a-z0-9._-]+/i, /\/Volumes\/T7/i];
const SECRET_CANARIES = [
  'CANARY_JWT.aaa.bbb',
  'CANARY_SECRET_SESSION',
  'CANARY_API_TOKEN_999',
] as const;

type SplitName = 'tuning' | 'held-out' | 'all';

interface CaseManifest {
  id: string;
  repo: string;
  license: string;
  commitSha: string;
  framework: string;
  provenance: string;
  split: 'tuning' | 'held-out';
  expectedVerdict: Verdict;
  uiKeys?: string[];
  rationale: string;
}

interface SplitsFile {
  frozenAt: string;
  totalCases: number;
  splitCounts: { tuning: number; 'held-out': number };
  repoDistribution: Record<string, number>;
  maxRepoSharePct: number;
  assignments: Record<string, 'tuning' | 'held-out'>;
}

interface CaseEvalResult {
  id: string;
  repo: string;
  split: 'tuning' | 'held-out';
  expected: Verdict;
  predicted: Verdict;
  correct: boolean;
  evidenceIds: string[];
  summary: string;
}

interface WilsonCi {
  k: number;
  n: number;
  pct: number;
  ci95LowPct: number;
  ci95HighPct: number;
}

/** Wilson score 95% confidence interval for a binomial proportion (z = 1.959964). */
function wilsonCi95(k: number, n: number): WilsonCi {
  if (n === 0) {
    return { k: 0, n: 0, pct: 0, ci95LowPct: 0, ci95HighPct: 0 };
  }
  const z = 1.959963984540054;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    k,
    n,
    pct: Number((p * 100).toFixed(1)),
    ci95LowPct: Number((Math.max(0, center - margin) * 100).toFixed(1)),
    ci95HighPct: Number((Math.min(1, center + margin) * 100).toFixed(1)),
  };
}

/** Exact Clopper-Pearson one-sided 95% upper bound for 0/n (and exact two-sided fallback). */
function zeroErrorUpperBound95Pct(k: number, n: number): number {
  if (n === 0) return 100;
  if (k === 0) {
    return Number(((1 - 0.05 ** (1 / n)) * 100).toFixed(1));
  }
  return wilsonCi95(k, n).ci95HighPct;
}

function parseCliArgs(argv: string[]): { split: SplitName; asJson: boolean; verbose: boolean } {
  let split: SplitName = 'tuning';
  let asJson = false;
  let verbose = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--split' && argv[i + 1]) {
      const val = argv[i + 1];
      if (val === 'tuning' || val === 'held-out' || val === 'all') {
        split = val;
      } else {
        throw new Error(`Invalid --split "${val}" (expected tuning | held-out | all).`);
      }
      i += 1;
    } else if (arg === '--json') {
      asJson = true;
    } else if (arg === '--verbose') {
      verbose = true;
    }
  }
  return { split, asJson, verbose };
}

function summarizeSplit(name: string, rows: readonly CaseEvalResult[]) {
  const n = rows.length;
  const correctCount = rows.filter((r) => r.correct).length;
  const accuracy = wilsonCi95(correctCount, n);

  const unknownPredicted = rows.filter((r) => r.predicted === 'UNKNOWN').length;
  const unknownRate = wilsonCi95(unknownPredicted, n);

  const nonDriftRows = rows.filter((r) => r.expected !== 'UI_DRIFT');
  const falseUiDriftCount = nonDriftRows.filter((r) => r.predicted === 'UI_DRIFT').length;
  const falseUiDriftCi = wilsonCi95(falseUiDriftCount, nonDriftRows.length);
  const falseUiDriftUpper95Pct = zeroErrorUpperBound95Pct(falseUiDriftCount, nonDriftRows.length);

  const perVerdict: Record<
    Verdict,
    {
      support: number;
      predicted: number;
      tp: number;
      precision: WilsonCi;
      recall: WilsonCi;
    }
  > = {} as Record<
    Verdict,
    { support: number; predicted: number; tp: number; precision: WilsonCi; recall: WilsonCi }
  >;

  const confusion: Record<Verdict, Record<Verdict, number>> = {} as Record<
    Verdict,
    Record<Verdict, number>
  >;

  for (const v of VERDICTS) {
    confusion[v] = { FLAKE: 0, APP_ERROR: 0, VALUE_MISMATCH: 0, UI_DRIFT: 0, UNKNOWN: 0 };
  }
  for (const r of rows) {
    confusion[r.expected][r.predicted] += 1;
  }

  for (const v of VERDICTS) {
    const support = rows.filter((r) => r.expected === v).length;
    const predicted = rows.filter((r) => r.predicted === v).length;
    const tp = rows.filter((r) => r.expected === v && r.predicted === v).length;
    perVerdict[v] = {
      support,
      predicted,
      tp,
      precision: wilsonCi95(tp, predicted),
      recall: wilsonCi95(tp, support),
    };
  }

  return {
    split: name,
    n,
    accuracy,
    unknownRate,
    falseUiDrift: {
      ...falseUiDriftCi,
      upperBound95Pct: falseUiDriftUpper95Pct,
    },
    perVerdict,
    confusion,
    mismatches: rows.filter((r) => !r.correct),
  };
}

function formatCi(ci: WilsonCi): string {
  return `${ci.k}/${ci.n} = ${ci.pct.toFixed(1)}% (95% CI: ${ci.ci95LowPct.toFixed(1)}%–${ci.ci95HighPct.toFixed(1)}%)`;
}

function printSummary(summary: ReturnType<typeof summarizeSplit>, verbose: boolean): void {
  console.log(`\n=== Split: ${summary.split} (n = ${summary.n}) ===`);
  console.log(`  Verdict accuracy : ${formatCi(summary.accuracy)}`);
  console.log(`  UNKNOWN rate     : ${formatCi(summary.unknownRate)}`);
  console.log(
    `  False UI_DRIFT   : ${summary.falseUiDrift.k}/${summary.falseUiDrift.n} = ${summary.falseUiDrift.pct.toFixed(1)}% (95% upper bound: ${summary.falseUiDrift.upperBound95Pct.toFixed(1)}%)`,
  );
  console.log('\n  Per-verdict Precision / Recall:');
  for (const v of VERDICTS) {
    const p = summary.perVerdict[v];
    console.log(
      `    ${v.padEnd(15)} support=${String(p.support).padStart(2)}  P=${p.precision.k}/${p.precision.n} (${p.precision.pct.toFixed(1)}%)  R=${p.recall.k}/${p.recall.n} (${p.recall.pct.toFixed(1)}%)`,
    );
  }
  if (summary.mismatches.length > 0) {
    console.log(`\n  Mismatches (${summary.mismatches.length}):`);
    for (const m of summary.mismatches) {
      console.log(
        `    MISS ${m.id}: expected=${m.expected} predicted=${m.predicted} [${m.evidenceIds.join(', ')}] — ${m.summary}`,
      );
    }
  } else {
    console.log('\n  Mismatches: 0');
  }
  if (verbose) {
    console.log('\n  Confusion Matrix (rows=expected, cols=predicted):');
    console.log(`    ${''.padEnd(15)} ${VERDICTS.map((v) => v.slice(0, 6).padStart(7)).join('')}`);
    for (const exp of VERDICTS) {
      const cells = VERDICTS.map((pred) => String(summary.confusion[exp][pred]).padStart(7)).join(
        '',
      );
      console.log(`    ${exp.padEnd(15)} ${cells}`);
    }
  }
}

async function main(): Promise<void> {
  const { split, asJson, verbose } = parseCliArgs(process.argv.slice(2));
  const splitsMeta = JSON.parse(
    fs.readFileSync(path.join(CORPUS_DIR, 'splits.json'), 'utf8'),
  ) as SplitsFile;

  const caseIds = Object.keys(splitsMeta.assignments).sort();
  const selectedIds =
    split === 'all' ? caseIds : caseIds.filter((id) => splitsMeta.assignments[id] === split);

  let piiHits = 0;
  let canaryHits = 0;
  const results: CaseEvalResult[] = [];

  for (const id of selectedIds) {
    const cDir = path.join(CASES_DIR, id);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(cDir, 'manifest.json'), 'utf8'),
    ) as CaseManifest;

    if (manifest.split !== splitsMeta.assignments[id]) {
      throw new Error(
        `Split mismatch for ${id}: manifest=${manifest.split}, splits.json=${splitsMeta.assignments[id]}`,
      );
    }

    const rawJsonl = fs.readFileSync(path.join(cDir, 'bundle.jsonl'), 'utf8');
    for (const re of PII_PATTERNS) {
      if (re.test(rawJsonl)) piiHits += 1;
    }
    for (const canary of SECRET_CANARIES) {
      if (rawJsonl.includes(canary)) canaryHits += 1;
    }

    const bundles = parseFailureBundleJsonl(rawJsonl);
    const bundle = bundles[0];
    if (!bundle) throw new Error(`No bundle found in ${id}/bundle.jsonl`);
    assertFailureBundle(bundle);

    const specText = fs.readFileSync(path.join(cDir, 'test.spec.ts'), 'utf8');
    const rawDiff = fs.readFileSync(path.join(cDir, 'diff.patch'), 'utf8');

    const report = await triageBundle(bundle, {
      cwd: cDir,
      noRepro: true,
      sourceText: specText,
      rawDiff,
      ...(manifest.uiKeys ? { uiKeyChecker: (k) => manifest.uiKeys?.includes(k) ?? false } : {}),
    });

    results.push({
      id,
      repo: manifest.repo,
      split: manifest.split,
      expected: manifest.expectedVerdict,
      predicted: report.verdict,
      correct: report.verdict === manifest.expectedVerdict,
      evidenceIds: report.evidenceIds,
      summary: report.summary,
    });
  }

  if (piiHits > 0 || canaryHits > 0) {
    throw new Error(`Corpus hygiene check failed: piiHits=${piiHits}, canaryHits=${canaryHits}`);
  }

  const summaries =
    split === 'all'
      ? [
          summarizeSplit(
            'tuning',
            results.filter((r) => r.split === 'tuning'),
          ),
          summarizeSplit(
            'held-out',
            results.filter((r) => r.split === 'held-out'),
          ),
          summarizeSplit('all', results),
        ]
      : [summarizeSplit(split, results)];

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          corpusMeta: {
            frozenAt: splitsMeta.frozenAt,
            totalCases: splitsMeta.totalCases,
            repoDistribution: splitsMeta.repoDistribution,
            maxRepoSharePct: splitsMeta.maxRepoSharePct,
            piiHits,
            canaryHits,
          },
          summaries,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    `[healgate triage-eval] corpus n=${splitsMeta.totalCases} (6 MIT OSS repos, maxRepoShare=${splitsMeta.maxRepoSharePct}%, piiHits=0, canaryHits=0)`,
  );
  for (const s of summaries) {
    printSummary(s, verbose);
  }
}

main().catch((err) => {
  console.error('[healgate triage-eval] Fatal error:', err);
  process.exit(1);
});
