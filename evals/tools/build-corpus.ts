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

const SECRET_RE = /(?:sk-[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY)/;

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

for (const [cat, list] of Object.entries(byCategory) as Array<[Exclude<Category, 'NOT_DRIFT'>, Candidate[]]>) {
  list.sort((a, b) => a.sha.localeCompare(b.sha));
  // Ensure at least 1 held-out and 1 tuning whenever n >= 2 (round(n * 0.4) held-out)
  const heldOutCount = list.length >= 2 ? Math.max(1, Math.round(list.length * 0.4)) : 0;
  list.forEach((c, idx) => {
    const split: 'tuning' | 'held-out' = idx < heldOutCount ? 'held-out' : 'tuning';
    splits[c.id] = split;
    const label = labels[c.id];
    const overrideFile = patchOverrides[c.id];
    const appDiff = overrideFile && fs.existsSync(overrideFile)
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
    fs.writeFileSync(path.join(outDir, `${c.id}.json`), JSON.stringify(record, null, 2) + '\n');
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
const inScopeRelaxed = counts.LITERAL_RENAME + counts.I18N_RENAME;
// Strict excludes multi-spec commit cfff5355 and {type}-interpolated substring 80e24d42? Actually keep track clearly:
// - strict single-spec exact 1:1 literal rename = actualbudget--ea551608, actualbudget--9ab36c24, supabase--2400e953
const strictIds = Object.entries(splits)
  .map(([id]) => id)
  .filter((id) => {
    const l = labels[id];
    return (
      (l.category === 'LITERAL_RENAME' || l.category === 'I18N_RENAME') &&
      id !== 'mattermost__mattermost--cfff5355' &&
      id !== 'mattermost__mattermost--80e24d42'
    );
  });
const inScopeStrict = strictIds.length;
const roleChanges = Object.entries(subCounts)
  .filter(([k]) => k.includes('role-change') || k.includes('role-name'))
  .reduce((s, [, v]) => s + v, 0);
const ciRelaxed = wilson95(inScopeRelaxed, totalValid);
const ciStrict = wilson95(inScopeStrict, totalValid);
const ciWithRole = wilson95(inScopeRelaxed + roleChanges, totalValid);
const ciWithValue = wilson95(inScopeRelaxed + counts.VALUE_ASSERTION_ONLY, totalValid);

const splitMeta = {
  frozenAt: '2026-12-27',
  totalCandidates,
  totalValidDrift: totalValid,
  reposRepresented: [...repoSet].sort(),
  counts,
  subCounts,
  inScope: {
    relaxed: { k: inScopeRelaxed, n: totalValid, pct: +(inScopeRelaxed / totalValid * 100).toFixed(1), ci95Pct: [+(ciRelaxed[0] * 100).toFixed(1), +(ciRelaxed[1] * 100).toFixed(1)] },
    strict: { k: inScopeStrict, n: totalValid, pct: +(inScopeStrict / totalValid * 100).toFixed(1), ci95Pct: [+(ciStrict[0] * 100).toFixed(1), +(ciStrict[1] * 100).toFixed(1)] },
    ifRoleChangesAdded: { k: inScopeRelaxed + roleChanges, n: totalValid, pct: +((inScopeRelaxed + roleChanges) / totalValid * 100).toFixed(1), ci95Pct: [+(ciWithRole[0] * 100).toFixed(1), +(ciWithRole[1] * 100).toFixed(1)] },
    ifValueAssertionsAdded: { k: inScopeRelaxed + counts.VALUE_ASSERTION_ONLY, n: totalValid, pct: +((inScopeRelaxed + counts.VALUE_ASSERTION_ONLY) / totalValid * 100).toFixed(1), ci95Pct: [+(ciWithValue[0] * 100).toFixed(1), +(ciWithValue[1] * 100).toFixed(1)] },
  },
  splitCounts: {
    tuning: Object.values(splits).filter((s) => s === 'tuning').length,
    'held-out': Object.values(splits).filter((s) => s === 'held-out').length,
  },
  assignments: splits,
};
fs.writeFileSync(path.join(outDir, 'splits.json'), JSON.stringify(splitMeta, null, 2) + '\n');

console.log(JSON.stringify({ secretHits, ...splitMeta, assignments: undefined }, null, 2));
if (secretHits > 0) process.exit(1);
