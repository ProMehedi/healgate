/**
 * Builds the labeled, stratified, frozen evals/corpus/ from mined candidates + manual labels.
 *
 * Run with Node >= 22.6:
 *   node evals/tools/build-corpus.ts --candidates <dir> --labels evals/tools/labels.json --out evals/corpus
 */

import fs from 'node:fs';
import path from 'node:path';

type Category =
  | 'LITERAL_RENAME'
  | 'I18N_RENAME'
  | 'DYNAMIC_OR_COMPONENT_PROP'
  | 'VALUE_ASSERTION_ONLY'
  | 'MULTI_FILE_OR_POM'
  | 'NOT_DRIFT';

interface ExpectedPatch {
  line: number;
  oldLiteral: string;
  newLiteral: string;
}

interface LabelEntry {
  category: Category;
  subCategory: string;
  expectedPatch: ExpectedPatch | null;
  notes: string;
}

interface Candidate {
  id: string;
  repo: string;
  license: string;
  sha: string;
  url: string;
  subject: string;
  specFiles: string[];
  appFiles: string[];
  changedFileKinds: string[];
  specChanges: Array<{
    file: string;
    removedLine: string;
    addedLine: string;
    removedLineNo: number;
    addedLineNo: number;
    kind: string;
    oldLiterals: string[];
    newLiterals: string[];
  }>;
  appDiff: string;
  specBeforeExcerpt: string;
  specBeforeFullPath: string;
}

const args = process.argv.slice(2);
function getArg(name: string, fallback: string): string {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const candDir = path.resolve(getArg('--candidates', '.cache/candidates'));
const labelsPath = path.resolve(getArg('--labels', 'evals/tools/labels.json'));
const outDir = path.resolve(getArg('--out', 'evals/corpus'));
const overridesDir = getArg('--overrides-dir', '');

const diffsDir = path.join(outDir, 'diffs');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(diffsDir, { recursive: true });

const labels: Record<string, LabelEntry> = JSON.parse(fs.readFileSync(labelsPath, 'utf8'));

// Optional clean patch overrides (e.g. when the miner's 20KB appDiff slice truncated an i18n file)
const patchOverrides: Record<string, string> = overridesDir
  ? {
      'mattermost__mattermost--cfff5355': path.join(overridesDir, 'cfff5355-i18n.patch'),
      'mattermost__mattermost--80e24d42': path.join(overridesDir, '80e24d42-clean.patch'),
    }
  : {};

const SECRET_RE =
  /(?:sk-[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY)/;

const candFiles = fs
  .readdirSync(candDir)
  .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
  .sort();

const unlabeled: string[] = [];
const counts: Record<Category, number> = {
  LITERAL_RENAME: 0,
  I18N_RENAME: 0,
  DYNAMIC_OR_COMPONENT_PROP: 0,
  VALUE_ASSERTION_ONLY: 0,
  MULTI_FILE_OR_POM: 0,
  NOT_DRIFT: 0,
};
const subCounts: Record<string, number> = {};
const byCategory: Record<Exclude<Category, 'NOT_DRIFT'>, Candidate[]> = {
  LITERAL_RENAME: [],
  I18N_RENAME: [],
  DYNAMIC_OR_COMPONENT_PROP: [],
  VALUE_ASSERTION_ONLY: [],
  MULTI_FILE_OR_POM: [],
};

for (const file of candFiles) {
  const c: Candidate = JSON.parse(fs.readFileSync(path.join(candDir, file), 'utf8'));
  const label = labels[c.id];
  if (!label) {
    unlabeled.push(c.id);
    continue;
  }
  counts[label.category]++;
  subCounts[`${label.category}:${label.subCategory}`] =
    (subCounts[`${label.category}:${label.subCategory}`] || 0) + 1;
  if (label.category !== 'NOT_DRIFT') {
    byCategory[label.category].push(c);
  }
}

if (unlabeled.length) {
  console.error('Unlabeled candidates:', unlabeled);
  process.exit(1);
}

// Stratified deterministic split: 60% tuning / 40% held-out per category, sorted by sha.
const splits: Record<string, 'tuning' | 'held-out'> = {};
const repoSet = new Set<string>();
let secretHits = 0;

for (const [cat, list] of Object.entries(byCategory) as Array<
  [Exclude<Category, 'NOT_DRIFT'>, Candidate[]]
>) {
  list.sort((a, b) => a.sha.localeCompare(b.sha));
  // Ensure at least 1 held-out and 1 tuning whenever n >= 2 (round(n * 0.4) held-out)
  const heldOutCount = list.length >= 2 ? Math.max(1, Math.round(list.length * 0.4)) : 0;
  list.forEach((c, idx) => {
    const split: 'tuning' | 'held-out' = idx < heldOutCount ? 'held-out' : 'tuning';
    splits[c.id] = split;
    const label = labels[c.id];
    const overrideFile = patchOverrides[c.id];
    const appDiff =
      overrideFile && fs.existsSync(overrideFile)
        ? fs.readFileSync(overrideFile, 'utf8')
        : c.appDiff;

    if (SECRET_RE.test(appDiff) || SECRET_RE.test(c.specBeforeExcerpt)) {
      secretHits++;
      console.error('SECRET HIT in', c.id);
    }

    const patchRel = `evals/corpus/diffs/${c.id}.patch`;
    fs.writeFileSync(path.join(diffsDir, `${c.id}.patch`), appDiff);
    repoSet.add(c.repo);

    const record = {
      id: c.id,
      repo: c.repo,
      license: c.license,
      sha: c.sha,
      url: c.url,
      subject: c.subject,
      split,
      category: cat,
      subCategory: label.subCategory,
      specPath: c.specBeforeFullPath,
      specFileCountInCommit: c.specFiles.length,
      changedFileKinds: c.changedFileKinds,
      specBefore: c.specBeforeExcerpt,
      specChange: c.specChanges[0],
      appDiffPath: patchRel,
      expectedPatch: label.expectedPatch,
      notes: label.notes,
    };
    fs.writeFileSync(path.join(outDir, `${c.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
  });
}

// Wilson 95% confidence interval helper
function wilson95(k: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.959963984540054;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

const totalCandidates = candFiles.length;
const totalValid = totalCandidates - counts.NOT_DRIFT;
const inScopeAll = counts.LITERAL_RENAME + counts.I18N_RENAME;

// Track stricter subsets transparently:
// - singleSpecExactNoExtraArgs: excludes mattermost--cfff5355 (2-spec commit) and supabase--2400e953 (human also added exact: true)
// - singleSpecWithExactRisk: excludes mattermost--cfff5355 only
const validIds = Object.keys(splits);
const inScopeStrictNoExtra = validIds.filter((id) => {
  const l = labels[id];
  return (
    (l.category === 'LITERAL_RENAME' || l.category === 'I18N_RENAME') &&
    id !== 'mattermost__mattermost--cfff5355' &&
    id !== 'supabase__supabase--2400e953'
  );
}).length;
const inScopeStrictWithSupabase = validIds.filter((id) => {
  const l = labels[id];
  return (
    (l.category === 'LITERAL_RENAME' || l.category === 'I18N_RENAME') &&
    id !== 'mattermost__mattermost--cfff5355'
  );
}).length;

// Exact role-change counts (excluding role-name-multi-spec which was dynamic user.name -> aria-label)
const singleSpecRoleChanges = subCounts['DYNAMIC_OR_COMPONENT_PROP:role-change'] || 0;
const multiSpecRoleChanges = subCounts['MULTI_FILE_OR_POM:role-change-multi-spec'] || 0;

// Repo clustering stats
const repoDistribution: Record<string, number> = {};
for (const id of validIds) {
  const c = JSON.parse(fs.readFileSync(path.join(outDir, `${id}.json`), 'utf8')) as {
    repo: string;
  };
  repoDistribution[c.repo] = (repoDistribution[c.repo] || 0) + 1;
}
const sortedRepoCounts = Object.entries(repoDistribution).sort((a, b) => b[1] - a[1]);
const top5ReposShare = sortedRepoCounts.slice(0, 5).reduce((s, [, n]) => s + n, 0);

const ciAll = wilson95(inScopeAll, totalValid);
const ciStrictWithSup = wilson95(inScopeStrictWithSupabase, totalValid);
const ciStrictNoExtra = wilson95(inScopeStrictNoExtra, totalValid);
const ciWithSingleRole = wilson95(inScopeAll + singleSpecRoleChanges, totalValid);
const ciWithValue = wilson95(inScopeAll + counts.VALUE_ASSERTION_ONLY, totalValid);

const splitMeta = {
  frozenAt: '2026-12-27',
  totalCandidates,
  totalValidDrift: totalValid,
  reposRepresented: [...repoSet].sort(),
  repoDistribution: Object.fromEntries(sortedRepoCounts),
  clusteringWarning: `Top 5 repos account for ${top5ReposShare}/${totalValid} (${((top5ReposShare / totalValid) * 100).toFixed(1)}%) of valid drift cases; standard i.i.d. Wilson CIs understate uncertainty.`,
  counts,
  subCounts,
  inScope: {
    allLabeledInScope: {
      k: inScopeAll,
      n: totalValid,
      pct: +((inScopeAll / totalValid) * 100).toFixed(1),
      ci95Pct: [+(ciAll[0] * 100).toFixed(1), +(ciAll[1] * 100).toFixed(1)],
    },
    singleSpecLiteralOnly: {
      k: inScopeStrictWithSupabase,
      n: totalValid,
      pct: +((inScopeStrictWithSupabase / totalValid) * 100).toFixed(1),
      ci95Pct: [+(ciStrictWithSup[0] * 100).toFixed(1), +(ciStrictWithSup[1] * 100).toFixed(1)],
    },
    cleanestLiteralWithoutExtraArgs: {
      k: inScopeStrictNoExtra,
      n: totalValid,
      pct: +((inScopeStrictNoExtra / totalValid) * 100).toFixed(1),
      ci95Pct: [+(ciStrictNoExtra[0] * 100).toFixed(1), +(ciStrictNoExtra[1] * 100).toFixed(1)],
    },
    singleSpecRoleChangesOnly: {
      k: singleSpecRoleChanges,
      n: totalValid,
      pct: +((singleSpecRoleChanges / totalValid) * 100).toFixed(1),
    },
    multiSpecRoleChangesOnly: {
      k: multiSpecRoleChanges,
      n: totalValid,
      pct: +((multiSpecRoleChanges / totalValid) * 100).toFixed(1),
    },
    ifSingleSpecRoleChangesAdded: {
      k: inScopeAll + singleSpecRoleChanges,
      n: totalValid,
      pct: +(((inScopeAll + singleSpecRoleChanges) / totalValid) * 100).toFixed(1),
      ci95Pct: [+(ciWithSingleRole[0] * 100).toFixed(1), +(ciWithSingleRole[1] * 100).toFixed(1)],
    },
    ifValueAssertionsAdded: {
      k: inScopeAll + counts.VALUE_ASSERTION_ONLY,
      n: totalValid,
      pct: +(((inScopeAll + counts.VALUE_ASSERTION_ONLY) / totalValid) * 100).toFixed(1),
      ci95Pct: [+(ciWithValue[0] * 100).toFixed(1), +(ciWithValue[1] * 100).toFixed(1)],
    },
  },
  splitCounts: {
    tuning: Object.values(splits).filter((s) => s === 'tuning').length,
    'held-out': Object.values(splits).filter((s) => s === 'held-out').length,
  },
  assignments: splits,
};
fs.writeFileSync(path.join(outDir, 'splits.json'), `${JSON.stringify(splitMeta, null, 2)}\n`);

// Generate third-party attribution NOTICE.md for evals/corpus/
const byRepo = new Map<
  string,
  { license: string; commits: Array<{ id: string; sha: string; url: string }> }
>();
for (const id of validIds.sort()) {
  const c = JSON.parse(fs.readFileSync(path.join(outDir, `${id}.json`), 'utf8')) as {
    id: string;
    repo: string;
    license: string;
    sha: string;
    url: string;
  };
  const entry = byRepo.get(c.repo) ?? { license: c.license, commits: [] };
  entry.commits.push({ id: c.id, sha: c.sha.slice(0, 8), url: c.url });
  byRepo.set(c.repo, entry);
}
const noticeLines = [
  '# Third-Party Attribution (`evals/corpus/`)',
  '',
  'The diff excerpts and spec snippets in `evals/corpus/` are mined from public open-source repositories under their respective permissive licenses for evaluation and research purposes.',
  '',
  '| Repository | License | Cases | Commits |',
  '| :-- | :-- | --: | :-- |',
  ...[...byRepo.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(
      ([repo, info]) =>
        `| [\`${repo}\`](https://github.com/${repo}) | ${info.license} | ${info.commits.length} | ${info.commits.map((x) => `[\`${x.sha}\`](${x.url})`).join(', ')} |`,
    ),
  '',
];
fs.writeFileSync(path.join(outDir, 'NOTICE.md'), noticeLines.join('\n'));

console.log(JSON.stringify({ secretHits, ...splitMeta, assignments: undefined }, null, 2));
if (secretHits > 0) process.exit(1);
