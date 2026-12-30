import fs from 'node:fs';
import path from 'node:path';
import { HEALGATE_DIR, HEALGATE_RUNS_DIR } from './config.js';

export type TriageVerdict = 'APP_ERROR' | 'UI_DRIFT' | 'VALUE_MISMATCH' | 'FLAKE' | 'UNKNOWN';

export interface HealgateEvidenceDetail {
  id: string;
  summary: string;
  count: number;
}

export interface HealgateDiffCandidate {
  file: string;
  line: number;
  oldLiteral: string;
  newLiteral: string;
  evidenceId: string;
  excerpt: string;
}

export interface HealgateClusterSummary {
  clusterId: string;
  rootCauseKey: string;
  verdict: TriageVerdict;
  summary: string;
  count: number;
  evidenceIds: string[];
  evidenceDetails: HealgateEvidenceDetail[];
  diffExcerpts: string[];
  hypotheses: string[];
  tests: Array<{
    testFile: string;
    testLine: number;
    testTitle: string;
  }>;
}

export interface HealgateVerdictSummary {
  testFile: string;
  testLine: number;
  testTitle: string;
  verdict: TriageVerdict;
  summary: string;
  rootCauseKey: string;
  evidenceIds: string[];
  diffCandidate?: HealgateDiffCandidate;
  diffExcerpts: string[];
  hypotheses: string[];
}

export interface HealgateTriageSummary {
  available: boolean;
  error?: string;
  counts: Record<TriageVerdict, number>;
  clusters: HealgateClusterSummary[];
  verdicts: HealgateVerdictSummary[];
}

export interface RunTestCounts {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
}

export interface RunRecord {
  schemaVersion: 1;
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'passed' | 'failed' | 'error';
  exitCode: number;
  tokensUsed: 0;
  flowSlug: string | null;
  flowSlugs?: string[];
  specFilter: string | null;
  specFilters?: string[];
  command: string;
  testCounts: RunTestCounts;
  outputTail: string;
  triage: HealgateTriageSummary | null;
}

const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const DEFAULT_MAX_RUNS = 30;

export function getRunsDir(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR, HEALGATE_RUNS_DIR);
}

export function createRunId(now = new Date()): string {
  const iso = now.toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(36).slice(2, 8);
  return `run-${iso}-${rand}`;
}

export function assertValidRunId(runId: string): string {
  if (!RUN_ID_RE.test(runId) || runId === 'latest') {
    throw new Error(`Invalid runId "${runId}".`);
  }
  return runId;
}

export function saveRun(
  projectDir: string,
  record: RunRecord,
  maxRetention = DEFAULT_MAX_RUNS,
): string {
  assertValidRunId(record.runId);
  const runsDir = getRunsDir(projectDir);
  fs.mkdirSync(runsDir, { recursive: true });

  const filePath = path.join(runsDir, `${record.runId}.json`);
  const serialized = `${JSON.stringify(record, null, 2)}\n`;
  fs.writeFileSync(filePath, serialized, 'utf8');
  fs.writeFileSync(
    path.join(runsDir, 'latest.json'),
    `${JSON.stringify({ runId: record.runId, finishedAt: record.finishedAt }, null, 2)}\n`,
    'utf8',
  );

  // Prune old runs beyond retention window
  const runFiles = fs
    .readdirSync(runsDir)
    .filter((f) => f.endsWith('.json') && f !== 'latest.json')
    .sort();

  if (runFiles.length > maxRetention) {
    const excess = runFiles.slice(0, runFiles.length - maxRetention);
    for (const oldFile of excess) {
      try {
        fs.unlinkSync(path.join(runsDir, oldFile));
      } catch {
        // Best-effort cleanup
      }
    }
  }

  return filePath;
}

export function loadRun(projectDir: string, runId: string): RunRecord | null {
  assertValidRunId(runId);
  const filePath = path.join(getRunsDir(projectDir), `${runId}.json`);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as RunRecord;
}

export function loadLatestRun(projectDir: string): RunRecord | null {
  const latestPath = path.join(getRunsDir(projectDir), 'latest.json');
  if (!fs.existsSync(latestPath)) return null;
  try {
    const ptr = JSON.parse(fs.readFileSync(latestPath, 'utf8')) as { runId?: unknown };
    if (typeof ptr.runId !== 'string') return null;
    return loadRun(projectDir, ptr.runId);
  } catch {
    return null;
  }
}

export function listRuns(projectDir: string, limit = DEFAULT_MAX_RUNS): RunRecord[] {
  const runsDir = getRunsDir(projectDir);
  if (!fs.existsSync(runsDir)) return [];

  const files = fs
    .readdirSync(runsDir)
    .filter((f) => f.endsWith('.json') && f !== 'latest.json')
    .sort()
    .reverse()
    .slice(0, limit);

  const records: RunRecord[] = [];
  for (const file of files) {
    try {
      const raw = fs.readFileSync(path.join(runsDir, file), 'utf8');
      const parsed = JSON.parse(raw) as RunRecord;
      if (parsed.schemaVersion === 1 && typeof parsed.runId === 'string') {
        records.push(parsed);
      }
    } catch {
      // Skip malformed run file
    }
  }

  return records.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function emptyVerdictCounts(): Record<TriageVerdict, number> {
  return {
    APP_ERROR: 0,
    UI_DRIFT: 0,
    VALUE_MISMATCH: 0,
    FLAKE: 0,
    UNKNOWN: 0,
  };
}
