/**
 * Unbiased OSS Playwright drift commit miner (Phase 0 Step 0.3).
 *
 * Scans git history of real-world OSS repos for commits that touch BOTH:
 *   1. A Playwright spec file where a locator OR web-first assertion string literal changed.
 *   2. At least one non-test UI/template/i18n/source file.
 *
 * Crucially, it does NOT require the old/new literal to appear verbatim in the app diff —
 * otherwise the mined sample would artificially inflate the v1 literal-rename in-scope rate.
 *
 * Run with Node >= 22.6 (native TypeScript type-stripping):
 *   node evals/tools/mine.ts --out <candidates-dir> --work <clone-cache-dir> [--depth 350] [--max-per-repo 5] [--concurrency 6]
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

interface SpecChange {
  file: string;
  removedLine: string;
  addedLine: string;
  removedLineNo: number;
  addedLineNo: number;
  kind: 'locator' | 'value-assertion' | 'both';
  oldLiterals: string[];
  newLiterals: string[];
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
  specChanges: SpecChange[];
  appDiff: string;
  specBeforeExcerpt: string;
  specBeforeFullPath: string;
  preHint: string;
  matchStats: {
    exactLiteralInAppDiff: boolean;
    i18nFileTouched: boolean;
    pomOrHelperTouched: boolean;
  };
}

const args = process.argv.slice(2);
function getArg(name: string, fallback: string): string {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const keepExisting = args.includes('--keep-existing');
const skipFetch = args.includes('--skip-fetch');
const reposPath = getArg('--repos', path.resolve('evals/tools/repos.json'));
const outDir = path.resolve(getArg('--out', '.cache/candidates'));
const workDir = path.resolve(getArg('--work', '.cache/repos'));
const depth = Number(getArg('--depth', '350'));
const maxPerRepo = Number(getArg('--max-per-repo', '5'));
const maxDualInspected = Number(getArg('--max-dual', '35'));
const concurrency = Number(getArg('--concurrency', '6'));
const limitRepos = Number(getArg('--limit-repos', '0'));

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });

const LOCATOR_RE =
  /\b(?:getByRole|getByText|getByLabel|getByPlaceholder|getByTestId|getByTitle|getByAltText|locator)\s*\(/;
const VALUE_ASSERT_RE =
  /\b(?:toHaveText|toContainText|toHaveValue|toHaveURL|toHaveAttribute|toHaveTitle)\s*\(/;
const RTL_LINE_RE = /\b(?:screen|within|render|cleanup)\s*[.(]/;
const PW_CONTENT_RE =
  /@playwright\/test|playwright\b|page\.(?:getBy|locator|goto)|expect\(\s*(?:page|frame|locator|\w*Page)\b/;
// Restrict to Playwright-style spec paths (exclude React Testing Library *.test.tsx / *.test.jsx)
const SPEC_FILE_RE =
  /(?:^|\/)(?:e2e|playwright|pw-tests|tests\/e2e|test\/e2e)\/.*\.(?:spec|test)\.[cm]?[jt]s$|\.spec\.[cm]?[jt]s$/i;
const POM_FILE_RE =
  /(?:^|\/)(?:e2e|tests?|playwright|specs?)\/.*(?:page|pom|helper|fixture|util|screen).*\.[cm]?[jt]sx?$/i;
const APP_FILE_RE = /\.(?:tsx|jsx|ts|js|vue|svelte|astro|html|json|yaml|yml|po)$/i;
const I18N_FILE_RE =
  /(?:i18n|locales?|lang|translations?|messages?)\/.*\.(?:json|ya?ml|po)$|\.po$/i;
const IGNORE_PATH_RE =
  /(?:^|\/)(?:node_modules|dist|build|\.next|\.github|docs|__tests__|__mocks__|fixtures|snapshots?|migrations?|stories?|unit|integration)\/|(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|package\.json|tsconfig.*\.json|CHANGELOG|\.(?:test|spec)\.[cm]?[jt]sx?$)/i;
const SPEC_IGNORE_RE =
  /(?:^|\/)(?:node_modules|dist|build|\.next|\.github|docs|__tests__|__mocks__|fixtures|snapshots?|migrations?|stories?|unit|integration)\/|(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|package\.json|tsconfig.*\.json|CHANGELOG)/i;
const SECRET_RE =
  /(?:sk-[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY)/;
const ALLOWED_LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD', 'ISC', 'MPL-2.0']);

async function git(cwd: string, gitArgs: string[], timeoutMs = 45000): Promise<string> {
  const { stdout } = await execFileAsync('git', gitArgs, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  });
  return stdout;
}

async function detectLicense(repoDir: string): Promise<string> {
  for (const candidate of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'COPYING']) {
    try {
      const txt = (await git(repoDir, ['show', `HEAD:${candidate}`], 15000)).slice(0, 1500);
      if (/MIT License|Permission is hereby granted, free of charge/i.test(txt)) return 'MIT';
      if (/Apache License\s+Version 2\.0/i.test(txt)) return 'Apache-2.0';
      if (/BSD 3-Clause|Redistribution and use in source and binary forms/i.test(txt)) return 'BSD';
      if (/ISC License/i.test(txt)) return 'ISC';
      if (/Mozilla Public License Version 2\.0/i.test(txt)) return 'MPL-2.0';
      if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(txt)) return 'AGPL';
      if (/GNU GENERAL PUBLIC LICENSE/i.test(txt)) return 'GPL';
      if (/Business Source License/i.test(txt)) return 'BSL';
      return 'UNKNOWN';
    } catch {
      // try next filename
    }
  }
  try {
    const pkg = JSON.parse(await git(repoDir, ['show', 'HEAD:package.json'], 15000));
    if (typeof pkg.license === 'string') return pkg.license;
  } catch {
    // ignore
  }
  return 'UNKNOWN';
}

function extractLiterals(line: string): string[] {
  const out: string[] = [];
  const re = /(?:'([^'\\\n]{1,120})'|"([^"\\\n]{1,120})")/g;
  let m: RegExpExecArray | null = re.exec(line);
  while (m !== null) {
    const val = (m[1] ?? m[2] ?? '').trim();
    if (val && val.length >= 2) out.push(val);
    m = re.exec(line);
  }
  return out;
}

function classifyLine(line: string): 'locator' | 'value-assertion' | 'both' | null {
  if (RTL_LINE_RE.test(line)) return null;
  const hasLoc = LOCATOR_RE.test(line);
  const hasVal = VALUE_ASSERT_RE.test(line);
  if (hasLoc && hasVal) return 'both';
  if (hasLoc) return 'locator';
  if (hasVal) return 'value-assertion';
  return null;
}

function parseFileDiff(diffText: string): Map<string, string> {
  const byFile = new Map<string, string>();
  const parts = diffText.split(/^diff --git /m);
  for (const part of parts) {
    if (!part.trim()) continue;
    const header = part.split('\n', 1)[0] ?? '';
    const m = header.match(/ b\/(.+)$/);
    if (!m) continue;
    byFile.set(m[1], `diff --git ${part}`);
  }
  return byFile;
}

function findSpecChanges(file: string, fileDiff: string): SpecChange[] {
  const changes: SpecChange[] = [];
  const lines = fileDiff.split('\n');
  let oldLine = 0;
  let newLine = 0;
  let removedBuf: Array<{ no: number; text: string }> = [];
  let addedBuf: Array<{ no: number; text: string }> = [];

  const flush = () => {
    if (removedBuf.length && addedBuf.length && removedBuf.length <= 8 && addedBuf.length <= 8) {
      const pairs = Math.min(removedBuf.length, addedBuf.length);
      for (let i = 0; i < pairs; i++) {
        const rem = removedBuf[i];
        const add = addedBuf[i];
        const kRem = classifyLine(rem.text);
        const kAdd = classifyLine(add.text);
        const kind = kRem ?? kAdd;
        if (!kind) continue;
        const oldLits = extractLiterals(rem.text);
        const newLits = extractLiterals(add.text);
        if (!oldLits.length && !newLits.length) continue;
        const oldSet = new Set(oldLits);
        const newSet = new Set(newLits);
        const changed = oldLits.some((l) => !newSet.has(l)) || newLits.some((l) => !oldSet.has(l));
        if (!changed) continue;
        changes.push({
          file,
          removedLine: rem.text.trim(),
          addedLine: add.text.trim(),
          removedLineNo: rem.no,
          addedLineNo: add.no,
          kind: kRem === 'value-assertion' && kAdd === 'value-assertion' ? 'value-assertion' : kind,
          oldLiterals: oldLits.filter((l) => !newSet.has(l)),
          newLiterals: newLits.filter((l) => !oldSet.has(l)),
        });
      }
    }
    removedBuf = [];
    addedBuf = [];
  };

  for (const line of lines) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      flush();
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (
      line.startsWith('---') ||
      line.startsWith('+++') ||
      line.startsWith('diff ') ||
      line.startsWith('index ')
    ) {
      continue;
    }
    if (line.startsWith('-')) {
      removedBuf.push({ no: oldLine++, text: line.slice(1) });
    } else if (line.startsWith('+')) {
      addedBuf.push({ no: newLine++, text: line.slice(1) });
    } else {
      flush();
      if (line.startsWith(' ')) {
        oldLine++;
        newLine++;
      }
    }
  }
  flush();
  return changes;
}

interface RepoSummary {
  repo: string;
  license: string;
  commitsScanned: number;
  dualCommits: number;
  candidates: number;
  skipped?: string;
}

async function processRepo(
  repo: string,
): Promise<{ summary: RepoSummary; candidates: Candidate[] }> {
  const slug = repo.replace('/', '__');
  const repoDir = path.join(workDir, slug);
  const found: Candidate[] = [];
  try {
    if (!fs.existsSync(path.join(repoDir, '.git'))) {
      console.log(`[clone] ${repo}`);
      await git(
        workDir,
        [
          'clone',
          '--filter=blob:none',
          '--no-checkout',
          '--depth',
          String(depth),
          `https://github.com/${repo}.git`,
          slug,
        ],
        60000,
      );
    } else if (!skipFetch && depth > 350) {
      try {
        const countRaw = (await git(repoDir, ['rev-list', '--count', 'HEAD'], 15000)).trim();
        const cur = Number(countRaw);
        if (cur > 0 && cur < depth) {
          console.log(`[deepen] ${repo} (${cur} -> ${depth})`);
          await git(repoDir, ['fetch', '--filter=blob:none', `--deepen=${depth - cur}`], 90000);
        }
      } catch {
        // proceed with existing depth
      }
    }

    const license = await detectLicense(repoDir);
    if (!ALLOWED_LICENSES.has(license)) {
      console.log(`[skip] ${repo}: license=${license}`);
      return {
        summary: {
          repo,
          license,
          commitsScanned: 0,
          dualCommits: 0,
          candidates: 0,
          skipped: `license:${license}`,
        },
        candidates: [],
      };
    }

    const logRaw = await git(
      repoDir,
      ['log', '--no-merges', '-n', String(depth), '--format=@@@%H%x09%s', '--name-only'],
      180000,
    );
    const blocks = logRaw.split('@@@').filter((b) => b.trim());
    let dualCommits = 0;
    let inspected = 0;

    for (const block of blocks) {
      if (found.length >= maxPerRepo || inspected >= maxDualInspected) break;
      const lines = block.trim().split('\n');
      const header = lines[0] ?? '';
      const tab = header.indexOf('\t');
      if (tab < 0) continue;
      const sha = header.slice(0, tab);
      const subject = header.slice(tab + 1);
      const files = lines
        .slice(1)
        .map((f) => f.trim())
        .filter(Boolean);
      if (files.length < 2 || files.length > 25) continue;

      const specFiles = files.filter((f) => SPEC_FILE_RE.test(f) && !SPEC_IGNORE_RE.test(f));
      if (!specFiles.length) continue;

      const pomFiles = files.filter(
        (f) => POM_FILE_RE.test(f) && !SPEC_FILE_RE.test(f) && !SPEC_IGNORE_RE.test(f),
      );
      const appFiles = files.filter(
        (f) =>
          APP_FILE_RE.test(f) &&
          !SPEC_FILE_RE.test(f) &&
          !POM_FILE_RE.test(f) &&
          !/(?:^|\/)(?:e2e|tests?|playwright|specs?)\//i.test(f) &&
          !IGNORE_PATH_RE.test(f),
      );
      if (!appFiles.length) continue;

      dualCommits++;
      inspected++;

      let diffText = '';
      try {
        diffText = await git(
          repoDir,
          ['show', '--unified=3', '--no-color', '--format=', sha, '--', ...specFiles, ...appFiles],
          30000,
        );
      } catch {
        continue;
      }
      if (!diffText || diffText.length > 200_000) continue;

      const byFile = parseFileDiff(diffText);
      const specChanges: SpecChange[] = [];
      for (const sf of specFiles) {
        const d = byFile.get(sf);
        if (!d) continue;
        specChanges.push(...findSpecChanges(sf, d));
      }
      if (!specChanges.length) continue;

      const appDiffParts: string[] = [];
      for (const af of appFiles) {
        const d = byFile.get(af);
        if (d) appDiffParts.push(d);
      }
      const appDiff = appDiffParts.join('\n').trim();
      if (!appDiff || appDiff.length > 60_000) continue;
      if (SECRET_RE.test(diffText)) continue;

      // Verify primary spec is actually Playwright (not Vitest/Jest/RTL or Cypress)
      const primarySpec = specChanges[0].file;
      let fullSpec = '';
      try {
        fullSpec = await git(repoDir, ['show', `${sha}^:${primarySpec}`], 25000);
      } catch {
        continue;
      }
      if (SECRET_RE.test(fullSpec)) continue;
      if (
        !PW_CONTENT_RE.test(fullSpec) ||
        /@testing-library\/|from\s+['"]cypress['"]|\bcy\./.test(fullSpec)
      ) {
        continue;
      }

      const addedLinesLower = appDiff
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .join('\n')
        .toLowerCase();
      const removedLinesLower = appDiff
        .split('\n')
        .filter((l) => l.startsWith('-') && !l.startsWith('---'))
        .join('\n')
        .toLowerCase();
      const exactLiteralInAppDiff = specChanges.some(
        (sc) =>
          sc.oldLiterals.some(
            (ol) => ol.length >= 3 && removedLinesLower.includes(ol.toLowerCase()),
          ) &&
          sc.newLiterals.some((nl) => nl.length >= 3 && addedLinesLower.includes(nl.toLowerCase())),
      );
      const i18nFileTouched = appFiles.some((f) => I18N_FILE_RE.test(f));
      const changedFileKinds = [
        ...new Set(appFiles.map((f) => path.extname(f).toLowerCase()).filter(Boolean)),
      ].sort();

      const specLines = fullSpec.split('\n');
      const target = Math.max(0, specChanges[0].removedLineNo - 1);
      const start = Math.max(0, target - 20);
      const end = Math.min(specLines.length, target + 21);
      const specBeforeExcerpt = specLines
        .slice(start, end)
        .map((l, idx) => `${start + idx + 1}: ${l}`)
        .join('\n');

      let preHint = 'needs-review';
      if (pomFiles.length > 0 || specFiles.length > 1) {
        preHint = 'likely-pom-or-multi';
      } else if (specChanges.every((sc) => sc.kind === 'value-assertion')) {
        preHint = 'likely-value-assertion';
      } else if (exactLiteralInAppDiff && i18nFileTouched) {
        preHint = 'likely-i18n-rename';
      } else if (exactLiteralInAppDiff) {
        preHint = 'likely-literal-rename';
      }

      const id = `${slug}--${sha.slice(0, 8)}`;
      const cand: Candidate = {
        id,
        repo,
        license,
        sha,
        url: `https://github.com/${repo}/commit/${sha}`,
        subject,
        specFiles,
        appFiles,
        changedFileKinds,
        specChanges: specChanges.slice(0, 10),
        appDiff: appDiff.slice(0, 20_000),
        specBeforeExcerpt,
        specBeforeFullPath: primarySpec,
        preHint,
        matchStats: {
          exactLiteralInAppDiff,
          i18nFileTouched,
          pomOrHelperTouched: pomFiles.length > 0,
        },
      };
      found.push(cand);
      fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(cand, null, 2));
      console.log(`  [+] ${id} (${preHint}) ${subject.slice(0, 70)}`);
    }

    console.log(
      `[done] ${repo}: license=${license} scanned=${blocks.length} dual=${dualCommits} hits=${found.length}`,
    );
    return {
      summary: {
        repo,
        license,
        commitsScanned: blocks.length,
        dualCommits,
        candidates: found.length,
      },
      candidates: found,
    };
  } catch (err) {
    const e = err as { message?: string; stderr?: string; killed?: boolean };
    const msg = `${e.killed ? 'TIMEOUT ' : ''}${(e.stderr || e.message || String(err)).replace(/\s+/g, ' ').trim()}`;
    console.log(`[err] ${repo}: ${msg.slice(0, 180)}`);
    return {
      summary: {
        repo,
        license: 'ERR',
        commitsScanned: 0,
        dualCommits: 0,
        candidates: 0,
        skipped: msg.slice(0, 180),
      },
      candidates: [],
    };
  }
}

const repos: string[] = JSON.parse(fs.readFileSync(reposPath, 'utf8'));
const targetRepos = limitRepos > 0 ? repos.slice(0, limitRepos) : repos;

const summary: RepoSummary[] = [];
const allCandidates: Candidate[] = [];
let cursor = 0;

async function worker() {
  while (cursor < targetRepos.length) {
    const repo = targetRepos[cursor++];
    const res = await processRepo(repo);
    summary.push(res.summary);
    allCandidates.push(...res.candidates);
  }
}

await Promise.all(
  Array.from({ length: Math.min(concurrency, targetRepos.length) }, () => worker()),
);

if (!keepExisting) {
  fs.writeFileSync(
    path.join(outDir, '_summary.json'),
    JSON.stringify({ totalCandidates: allCandidates.length, summary }, null, 2),
  );
} else {
  fs.writeFileSync(
    path.join(outDir, '_summary_part2.json'),
    JSON.stringify({ totalCandidates: allCandidates.length, summary }, null, 2),
  );
}
console.log(
  `\nDONE: ${allCandidates.length} candidates across ${summary.filter((s) => s.candidates > 0).length} repos -> ${outDir}`,
);
