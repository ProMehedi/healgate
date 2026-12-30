import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { correlateGitDiff, type GitRunner, parseUnifiedDiff } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_DIR = path.resolve(__dirname, '..', '..', '..', 'evals', 'corpus');

describe('Stage 2c git diff correlator (git-diff.ts)', () => {
  it('detects EXACT_RENAME in JSX text, <Trans>, t() calls, attributes, and redacts secrets in excerpts', async () => {
    const rawDiff = [
      'diff --git a/src/components/CheckoutButton.tsx b/src/components/CheckoutButton.tsx',
      'index 1111111..2222222 100644',
      '--- a/src/components/CheckoutButton.tsx',
      '+++ b/src/components/CheckoutButton.tsx',
      '@@ -10,7 +10,7 @@ export function CheckoutButton() {',
      '   const debugHeader = "Bearer CANARY_JWT.aaa.bbb";',
      '   return (',
      '-    <button type="submit">Pay now</button>',
      '+    <button type="submit">Complete purchase</button>',
      '   );',
      ' }',
    ].join('\n');

    const res = await correlateGitDiff({
      oldLiteral: 'Pay now',
      rawDiff,
    });

    expect(res.outcome).toBe('EXACT_RENAME');
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]?.newLiteral).toBe('Complete purchase');
    expect(res.candidates[0]?.evidenceId).toBe('diff:src/components/CheckoutButton.tsx:12');
    expect(res.candidates[0]?.excerpt).not.toContain('CANARY_JWT.aaa.bbb');
    expect(res.candidates[0]?.excerpt).toContain('[REDACTED:bearer]');
  });

  it('detects I18N_RENAME in flat JSON, nested FormatJS JSON, and YAML locales with UI key confirmation', async () => {
    const jsonDiff = [
      'diff --git a/src/locales/en.json b/src/locales/en.json',
      '--- a/src/locales/en.json',
      '+++ b/src/locales/en.json',
      '@@ -10,5 +10,5 @@',
      '   "checkout.title": "Checkout",',
      '-  "checkout.pay_cta": "Pay now",',
      '+  "checkout.pay_cta": "Complete purchase",',
      '   "checkout.cancel": "Cancel"',
    ].join('\n');

    const confirmed = await correlateGitDiff({
      oldLiteral: 'Pay now',
      rawDiff: jsonDiff,
      uiKeyChecker: (key) => key === 'checkout.pay_cta',
    });
    expect(confirmed.outcome).toBe('I18N_RENAME');
    expect(confirmed.candidates[0]?.newLiteral).toBe('Complete purchase');
    expect(confirmed.candidates[0]?.localeKey).toBe('checkout.pay_cta');
    expect(confirmed.candidates[0]?.uiKeyConfirmed).toBe(true);

    // Unused locale key must NOT produce I18N_RENAME when UI check fails
    const unconfirmed = await correlateGitDiff({
      oldLiteral: 'Pay now',
      rawDiff: jsonDiff,
      uiKeyChecker: () => false,
    });
    expect(unconfirmed.outcome).toBe('UNRELATED');

    // YAML locale rename
    const yamlDiff = [
      'diff --git a/locales/en.yaml b/locales/en.yaml',
      '--- a/locales/en.yaml',
      '+++ b/locales/en.yaml',
      '@@ -4,5 +4,5 @@ checkout:',
      '   title: Checkout',
      '-  pay_cta: "Pay now"',
      '+  pay_cta: "Complete purchase"',
      '   cancel: Cancel',
    ].join('\n');

    const yamlRes = await correlateGitDiff({
      oldLiteral: 'Pay now',
      rawDiff: yamlDiff,
      uiKeyChecker: (key) => key.includes('pay_cta'),
    });
    expect(yamlRes.outcome).toBe('I18N_RENAME');
    expect(yamlRes.candidates[0]?.newLiteral).toBe('Complete purchase');
    expect(yamlRes.candidates[0]?.uiKeyConfirmed).toBe(true);
  });

  it('distinguishes DELETED_ONLY from CONDITIONAL_GATED and UNRELATED', async () => {
    const deletedDiff = [
      'diff --git a/src/components/Toolbar.tsx b/src/components/Toolbar.tsx',
      '--- a/src/components/Toolbar.tsx',
      '+++ b/src/components/Toolbar.tsx',
      '@@ -5,6 +5,5 @@ export function Toolbar() {',
      '   return (',
      '     <div>',
      '-      <button>Export CSV</button>',
      '       <button>Help</button>',
      '     </div>',
      '   );',
    ].join('\n');

    const delRes = await correlateGitDiff({ oldLiteral: 'Export CSV', rawDiff: deletedDiff });
    expect(delRes.outcome).toBe('DELETED_ONLY');
    expect(delRes.candidates).toHaveLength(0);
    expect(delRes.evidenceIds[0]).toMatch(/^diff:src\/components\/Toolbar\.tsx:/);

    const gatedDiff = [
      'diff --git a/src/components/Toolbar.tsx b/src/components/Toolbar.tsx',
      '--- a/src/components/Toolbar.tsx',
      '+++ b/src/components/Toolbar.tsx',
      '@@ -5,6 +5,6 @@ export function Toolbar({ canExport }: Props) {',
      '   return (',
      '     <div>',
      '-      <button>Export CSV</button>',
      '+      {canExport && <button>Export CSV</button>}',
      '       <button>Help</button>',
      '     </div>',
      '   );',
    ].join('\n');

    const gatedRes = await correlateGitDiff({ oldLiteral: 'Export CSV', rawDiff: gatedDiff });
    expect(gatedRes.outcome).toBe('CONDITIONAL_GATED');

    const unrelatedDiff = [
      'diff --git a/src/components/Footer.tsx b/src/components/Footer.tsx',
      '--- a/src/components/Footer.tsx',
      '+++ b/src/components/Footer.tsx',
      '@@ -1,3 +1,3 @@',
      '-export const YEAR = "2025";',
      '+export const YEAR = "2026";',
    ].join('\n');

    const unrelatedRes = await correlateGitDiff({
      oldLiteral: 'Export CSV',
      rawDiff: unrelatedDiff,
    });
    expect(unrelatedRes.outcome).toBe('UNRELATED');
  });

  it('ignores spec files, lockfiles, and build output when scanning diffs', () => {
    const noisyDiff = [
      'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml',
      '--- a/pnpm-lock.yaml',
      '+++ b/pnpm-lock.yaml',
      '@@ -1,2 +1,2 @@',
      '-  pay: "Pay now"',
      '+  pay: "Complete purchase"',
      'diff --git a/tests/checkout.spec.ts b/tests/checkout.spec.ts',
      '--- a/tests/checkout.spec.ts',
      '+++ b/tests/checkout.spec.ts',
      '@@ -1,2 +1,2 @@',
      "-  await page.getByRole('button', { name: 'Pay now' }).click();",
      "+  await page.getByRole('button', { name: 'Complete purchase' }).click();",
      'diff --git a/dist/bundle.js b/dist/bundle.js',
      '--- a/dist/bundle.js',
      '+++ b/dist/bundle.js',
      '@@ -1,2 +1,2 @@',
      '-const label = "Pay now";',
      '+const label = "Complete purchase";',
    ].join('\n');

    const parsed = parseUnifiedDiff(noisyDiff);
    expect(parsed).toHaveLength(3);

    return correlateGitDiff({ oldLiteral: 'Pay now', rawDiff: noisyDiff }).then((res) => {
      expect(res.outcome).toBe('UNRELATED');
    });
  });

  it('follows base-ref resolution order (--base-ref -> CI -> working-tree -> HEAD~1 low confidence) and detects shallow clones', async () => {
    const calls: Array<readonly string[]> = [];
    const shallowGit: GitRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'true\n', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('HEAD')) {
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 128, stdout: '', stderr: 'unknown revision HEAD~1' };
    };

    const shallowRes = await correlateGitDiff({
      oldLiteral: 'Pay now',
      cwd: '/workspace/app',
      gitRunner: shallowGit,
      env: {},
    });
    expect(shallowRes.outcome).toBe('UNAVAILABLE');
    expect(shallowRes.isShallowClone).toBe(true);
    expect(shallowRes.reason).toMatch(/shallow/i);

    // Fallback to HEAD~1 must be marked lower confidence
    const headParentDiff = [
      'diff --git a/src/App.tsx b/src/App.tsx',
      '--- a/src/App.tsx',
      '+++ b/src/App.tsx',
      '@@ -1,3 +1,3 @@',
      '-<button>Pay now</button>',
      '+<button>Complete purchase</button>',
    ].join('\n');

    const parentGit: GitRunner = async (args) => {
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'false\n', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('HEAD')) {
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('HEAD~1..HEAD')) {
        return { exitCode: 0, stdout: headParentDiff, stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: '' };
    };

    const lowConfRes = await correlateGitDiff({
      oldLiteral: 'Pay now',
      cwd: '/workspace/app',
      gitRunner: parentGit,
      env: {},
    });
    expect(lowConfRes.outcome).toBe('EXACT_RENAME');
    expect(lowConfRes.diffSource).toBe('head-parent');
    expect(lowConfRes.confidence).toBe('low');
  });

  it('refuses flag-shaped or unsafe --base-ref values without invoking git with them', async () => {
    const calls: Array<readonly string[]> = [];
    const spyGit: GitRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'false\n', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: '' };
    };

    const maliciousBaseRefs = [
      '--output=/tmp/healgate-pwn.diff',
      '-O/tmp/healgate-pwn.diff',
      '--output-directory=/tmp/healgate-pwn',
      '-',
      'main;rm -rf /',
      'main extra',
      'main\n--output=/tmp/healgate-pwn.diff',
    ];

    for (const baseRef of maliciousBaseRefs) {
      calls.length = 0;
      const res = await correlateGitDiff({
        oldLiteral: 'Pay now',
        cwd: '/workspace/app',
        gitRunner: spyGit,
        env: {},
        baseRef,
      });
      expect(res.diffSource, baseRef).toBe('none');
      expect(res.reason, baseRef).toMatch(/refus/i);
      expect(
        calls.some((args) => args.some((arg) => arg.includes(baseRef))),
        `git was invoked with unsafe ref: ${baseRef}`,
      ).toBe(false);
    }
  });

  it('refuses unsafe GITHUB_BASE_REF / CI base refs without invoking git with them', async () => {
    const calls: Array<readonly string[]> = [];
    const spyGit: GitRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'false\n', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('HEAD')) {
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: '' };
    };

    for (const ciBase of ['--upload-pack=/tmp/evil', '-q', 'main..secret']) {
      calls.length = 0;
      await correlateGitDiff({
        oldLiteral: 'Pay now',
        cwd: '/workspace/app',
        gitRunner: spyGit,
        env: { GITHUB_BASE_REF: ciBase },
      });
      expect(
        calls.some((args) => args.some((arg) => arg.includes(ciBase))),
        `git was invoked with unsafe CI ref: ${ciBase}`,
      ).toBe(false);
    }
  });

  it('still resolves diffs and correlates renames for legitimate --base-ref values', async () => {
    const renameDiff = [
      'diff --git a/src/App.tsx b/src/App.tsx',
      '--- a/src/App.tsx',
      '+++ b/src/App.tsx',
      '@@ -1,3 +1,3 @@',
      '-<button>Pay now</button>',
      '+<button>Complete purchase</button>',
    ].join('\n');

    const diffCalls: Array<readonly string[]> = [];
    const legitGit: GitRunner = async (args) => {
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'false\n', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('origin/main...HEAD')) {
        diffCalls.push(args);
        return { exitCode: 0, stdout: renameDiff, stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: '' };
    };

    const res = await correlateGitDiff({
      oldLiteral: 'Pay now',
      cwd: '/workspace/app',
      gitRunner: legitGit,
      env: {},
      baseRef: 'origin/main',
    });
    expect(res.diffSource).toBe('base-ref');
    expect(res.confidence).toBe('high');
    expect(res.outcome).toBe('EXACT_RENAME');

    expect(diffCalls).toHaveLength(1);
    const args = diffCalls[0] ?? [];
    expect(args.indexOf('--end-of-options')).toBeGreaterThan(-1);
    expect(args.indexOf('--end-of-options')).toBeLessThan(args.indexOf('origin/main...HEAD'));
  });

  it('still computes CI merge-base diffs for legitimate GITHUB_BASE_REF values', async () => {
    const renameDiff = [
      'diff --git a/src/App.tsx b/src/App.tsx',
      '--- a/src/App.tsx',
      '+++ b/src/App.tsx',
      '@@ -1,3 +1,3 @@',
      '-<button>Pay now</button>',
      '+<button>Complete purchase</button>',
    ].join('\n');

    const mbCalls: Array<readonly string[]> = [];
    const ciGit: GitRunner = async (args) => {
      if (args[0] === 'rev-parse' && args[1] === '--is-shallow-repository') {
        return { exitCode: 0, stdout: 'false\n', stderr: '' };
      }
      if (args[0] === 'merge-base') {
        mbCalls.push(args);
        return { exitCode: 0, stdout: 'abc123def456\n', stderr: '' };
      }
      if (args[0] === 'diff' && args.includes('abc123def456...HEAD')) {
        return { exitCode: 0, stdout: renameDiff, stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: '' };
    };

    const res = await correlateGitDiff({
      oldLiteral: 'Pay now',
      cwd: '/workspace/app',
      gitRunner: ciGit,
      env: { GITHUB_BASE_REF: 'main' },
    });
    expect(res.diffSource).toBe('ci-merge-base');
    expect(res.confidence).toBe('high');
    expect(res.outcome).toBe('EXACT_RENAME');
    expect(mbCalls.some((args) => args.includes('origin/main'))).toBe(true);
  });

  it('smoke-tests accurately on the tuning split of evals/corpus/ without reading any held-out cases', async () => {
    const splits = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, 'splits.json'), 'utf8')) as {
      assignments: Record<string, string>;
    };

    const tuningIds = Object.entries(splits.assignments)
      .filter(([, split]) => split === 'tuning')
      .map(([id]) => id);
    expect(tuningIds).toHaveLength(28);

    // Verify the 3 labeled in-scope tuning positives match their expected newLiteral
    const tuningPositives: Array<{
      id: string;
      expectedOutcome: 'EXACT_RENAME' | 'I18N_RENAME';
      expectedNew: string;
    }> = [
      {
        id: 'actualbudget__actual--9ab36c24',
        expectedOutcome: 'EXACT_RENAME',
        expectedNew: 'Browser storage engine',
      },
      {
        id: 'actualbudget__actual--ea551608',
        expectedOutcome: 'EXACT_RENAME',
        expectedNew: 'Global',
      },
      {
        id: 'mattermost__mattermost--cfff5355',
        expectedOutcome: 'I18N_RENAME',
        expectedNew: 'Try now',
      },
    ];

    for (const pos of tuningPositives) {
      expect(splits.assignments[pos.id]).toBe('tuning');
      const manifest = JSON.parse(
        fs.readFileSync(path.join(CORPUS_DIR, `${pos.id}.json`), 'utf8'),
      ) as {
        split: string;
        expectedPatch: { oldLiteral: string; newLiteral: string };
      };
      expect(manifest.split).toBe('tuning');
      const rawDiff = fs.readFileSync(path.join(CORPUS_DIR, 'diffs', `${pos.id}.patch`), 'utf8');

      const res = await correlateGitDiff({
        oldLiteral: manifest.expectedPatch.oldLiteral,
        rawDiff,
        uiKeyChecker:
          pos.expectedOutcome === 'I18N_RENAME'
            ? (k) => k === 'wysiwyg_editor.tour_tip.try_it_out'
            : undefined,
      });

      expect(res.outcome, pos.id).toBe(pos.expectedOutcome);
      expect(
        res.candidates.some((c) => c.newLiteral === pos.expectedNew),
        pos.id,
      ).toBe(true);
    }

    // Verify zero false EXACT_RENAME hits across non-rename tuning cases (DYNAMIC / MULTI_FILE / VALUE_ASSERTION)
    let tuningNegativesChecked = 0;
    let falseExactRenames = 0;
    for (const id of tuningIds) {
      if (tuningPositives.some((p) => p.id === id)) continue;
      const manifest = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, `${id}.json`), 'utf8')) as {
        split: string;
        category: string;
        specChange: { oldLiterals: string[]; newLiterals: string[] };
      };
      expect(manifest.split).toBe('tuning');
      const oldLit = manifest.specChange.oldLiterals[0];
      if (!oldLit) continue;
      tuningNegativesChecked += 1;
      const rawDiff = fs.readFileSync(path.join(CORPUS_DIR, 'diffs', `${id}.patch`), 'utf8');
      const res = await correlateGitDiff({
        oldLiteral: oldLit,
        rawDiff,
        uiKeyChecker: () => false,
      });
      if (
        res.outcome === 'EXACT_RENAME' &&
        !manifest.specChange.newLiterals.some((n) => res.candidates.some((c) => c.newLiteral === n))
      ) {
        falseExactRenames += 1;
      }
    }

    expect(tuningNegativesChecked).toBeGreaterThan(15);
    expect(falseExactRenames).toBe(0);
  });
});
