import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_RETENTION_RUNS,
  type FailureBundle,
  generateRunId,
  readLatestRunPointer,
  readRunBundles,
  SCHEMA_VERSION,
  SchemaValidationError,
  shouldPrintGitignoreTip,
  writeRunBundles,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-store-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeBundle(runId: string, secret?: string): FailureBundle {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId,
    timestamp: '2026-12-27T02:15:00.000Z',
    playwrightVersion: '1.66.1',
    nodeVersion: process.version,
    rootDir: '/workspace/app',
    retriesConfigured: 0,
    test: {
      id: 'spec-1',
      title: 'submits form',
      titlePath: ['form.spec.ts', 'submits form'],
      file: 'tests/form.spec.ts',
      absoluteFile: '/workspace/app/tests/form.spec.ts',
      line: 12,
      column: 5,
      projectName: 'chromium',
    },
    status: 'failed',
    attempts: [
      {
        retry: 0,
        status: 'failed',
        durationMs: 1200,
        startTime: 1798316000000,
        errors: [
          {
            message: secret ? `Auth failed Bearer ${secret}` : 'Button not found',
          },
        ],
      },
    ],
    signals: {
      source: 'error-only',
      traceCapabilities: {
        found: false,
        hasNetwork: false,
        hasBodies: false,
        bodiesTruncated: false,
        hasConsole: false,
        hasDomSnapshot: false,
        parserVersion: null,
        warnings: [],
      },
      counts: { totalNetwork: 0, totalConsoleErrors: 0, totalPageErrors: 0 },
      networkEvents: [],
      consoleEvents: [],
      pageErrors: [],
    },
    redactionSummary: { totalRedactions: 0, ruleCounts: {} },
  };
}

describe('.gatekeeper JSONL store', () => {
  it('writes atomic JSONL + plain latest.json (no symlinks) and redacts secrets before persisting', () => {
    const root = makeTempDir();
    const storeDir = path.join(root, '.gatekeeper');
    const runId = generateRunId(new Date('2026-12-27T02:15:00.123Z'));
    expect(runId).toMatch(/^2026-12-27T02-15-00-123Z-[a-f0-9]+$/);

    const canary = 'CANARY_JWT.aaa.bbb';
    const result = writeRunBundles({
      storeDir,
      runId,
      timestamp: '2026-12-27T02:15:00.123Z',
      bundles: [makeBundle(runId, canary)],
      shard: { current: 1, total: 2 },
    });

    expect(result.wasNewStoreDir).toBe(true);
    expect(fs.existsSync(result.runFile)).toBe(true);
    expect(fs.lstatSync(result.latestFile).isSymbolicLink()).toBe(false);

    // Zero secret leakage on disk
    const rawDisk = fs.readFileSync(result.runFile, 'utf8');
    expect(rawDisk).not.toContain(canary);
    expect(rawDisk).toContain('[REDACTED:bearer]');

    // Round-trip read via latest.json and via runId
    const pointer = readLatestRunPointer(storeDir);
    expect(pointer.runId).toBe(runId);
    expect(pointer.bundleCount).toBe(1);
    expect(pointer.shard).toEqual({ current: 1, total: 2 });

    const viaLatest = readRunBundles(storeDir);
    expect(viaLatest.bundles).toHaveLength(1);
    expect(viaLatest.bundles[0]?.redactionSummary.totalRedactions).toBeGreaterThan(0);

    const viaRunId = readRunBundles(storeDir, { runId });
    expect(viaRunId.bundles).toEqual(viaLatest.bundles);
  });

  it('enforces rolling retention (default 20, configurable) and keeps the latest run', () => {
    expect(DEFAULT_RETENTION_RUNS).toBe(20);
    const root = makeTempDir();
    const storeDir = path.join(root, '.gatekeeper');

    const runIds = [
      '2026-12-27T02-01-00-000Z-0001',
      '2026-12-27T02-02-00-000Z-0002',
      '2026-12-27T02-03-00-000Z-0003',
      '2026-12-27T02-04-00-000Z-0004',
      '2026-12-27T02-05-00-000Z-0005',
    ];

    for (const id of runIds) {
      writeRunBundles({
        storeDir,
        runId: id,
        timestamp: '2026-12-27T02:15:00.000Z',
        bundles: [makeBundle(id)],
        retentionRuns: 3,
      });
    }

    const remaining = fs
      .readdirSync(path.join(storeDir, 'runs'))
      .filter((f) => f.endsWith('.jsonl'))
      .sort();
    expect(remaining).toEqual([
      '2026-12-27T02-03-00-000Z-0003.jsonl',
      '2026-12-27T02-04-00-000Z-0004.jsonl',
      '2026-12-27T02-05-00-000Z-0005.jsonl',
    ]);
  });

  it('rejects tampered latest.json and unsafe runId path traversal', () => {
    const root = makeTempDir();
    const storeDir = path.join(root, '.gatekeeper');
    fs.mkdirSync(storeDir, { recursive: true });
    fs.writeFileSync(
      path.join(storeDir, 'latest.json'),
      JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        runId: 'evil',
        timestamp: '2026-12-27T02:15:00.000Z',
        file: '../secret.jsonl',
        bundleCount: 1,
      }),
    );

    expect(() => readRunBundles(storeDir)).toThrow(SchemaValidationError);
    expect(() => readRunBundles(storeDir, { runId: '../escape' })).toThrow(SchemaValidationError);
  });

  it('computes one-time .gitignore tip cleanly without ever modifying .gitignore', () => {
    const root = makeTempDir();
    expect(shouldPrintGitignoreTip(root, false)).toBe(false);
    expect(shouldPrintGitignoreTip(root, true)).toBe(true);

    const gitignorePath = path.join(root, '.gitignore');
    fs.writeFileSync(gitignorePath, 'node_modules/\ndist/\n');
    expect(shouldPrintGitignoreTip(root, true)).toBe(true);
    // Must never modify user's .gitignore
    expect(fs.readFileSync(gitignorePath, 'utf8')).toBe('node_modules/\ndist/\n');

    fs.writeFileSync(gitignorePath, 'node_modules/\n.gatekeeper/\n');
    expect(shouldPrintGitignoreTip(root, true)).toBe(false);
  });
});
