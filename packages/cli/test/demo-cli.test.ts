import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { stripAnsi } from '@healgate/core';
import { describe, expect, it } from 'vitest';
import { DEMO_BANNER, type DemoReport, runCli, runOfflineDemo } from '../src/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_DIST_ENTRY = path.resolve(__dirname, '..', 'dist', 'index.js');

function createIo(options: { isTTY?: boolean; env?: Record<string, string | undefined> } = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (chunk: string) => {
        stdout += chunk;
      },
      stderr: (chunk: string) => {
        stderr += chunk;
      },
      isTTY: options.isTTY ?? false,
      env: options.env ?? {},
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

describe('healgate demo (Step 3.1 offline golden replay)', () => {
  it('replays all 3 scenes + RSC companion offline in <5s with real trace extraction and redaction', async () => {
    const report = await runOfflineDemo();

    expect(report.mode).toBe('demo');
    expect(report.tracesProcessed).toBe(4);
    expect(report.durationMs).toBeLessThan(5_000);
    expect(report.scenes).toHaveLength(3);

    // Scene 1: Silent HTTP 200 GraphQL errors[] -> APP_ERROR (BLOCKED) + RSC Flight companion
    const scene1 = report.scenes[0];
    expect(scene1?.verdict.verdict).toBe('APP_ERROR');
    expect(scene1?.gate).toBe('BLOCKED');
    expect(scene1?.traceParserVersion).toBe(10);
    expect(scene1?.redactionCount).toBeGreaterThan(0);
    expect(scene1?.verdict.evidenceIds.some((id) => id.startsWith('network['))).toBe(true);
    expect(scene1?.highlights.join('\n')).toContain('Inventory lock failed');
    expect(scene1?.highlights.join('\n')).toContain('[REDACTED:authorization]');
    expect(scene1?.highlights.join('\n')).toContain('[REDACTED:set-cookie]');
    expect(scene1?.companion?.verdict).toBe('APP_ERROR');
    expect(scene1?.companion?.gate).toBe('BLOCKED');
    expect(scene1?.companion?.summary).toContain('NEXT_ERR_DIGEST_42');

    // Scene 2: Error Boundary DOM collapse -> APP_ERROR (heuristic, BLOCKED)
    const scene2 = report.scenes[1];
    expect(scene2?.verdict.verdict).toBe('APP_ERROR');
    expect(scene2?.gate).toBe('BLOCKED');
    expect(scene2?.verdict.stage2.signals.errorBoundary?.triggered).toBe(true);
    expect(scene2?.verdict.evidenceIds.some((id) => id.startsWith('errorBoundary:'))).toBe(true);
    expect(scene2?.verdict.evidenceIds.some((id) => id.startsWith('console['))).toBe(true);
    expect(scene2?.highlights.join('\n')).toContain('16 -> 11');
    expect(scene2?.highlights.join('\n')).toContain('Retry');

    // Scene 3: Diff-proven rename -> UI_DRIFT (SAFE TO HEAL) + read-only suggestion
    const scene3 = report.scenes[2];
    expect(scene3?.verdict.verdict).toBe('UI_DRIFT');
    expect(scene3?.gate).toBe('SAFE TO HEAL');
    expect(scene3?.verdict.diffCandidate?.oldLiteral).toBe('Submit');
    expect(scene3?.verdict.diffCandidate?.newLiteral).toBe('Create Project');
    expect(scene3?.verdict.stage2.domConfirmation?.confirmed).toBe(true);
    expect(scene3?.verdict.evidenceIds).toContain('diff:src/components/Button.tsx:14');
    expect(scene3?.suggestedChange?.before).toContain("'Submit'");
    expect(scene3?.suggestedChange?.after).toContain("'Create Project'");
  });

  it('prints mandatory honesty banner, redacts all canary secrets, and honors NO_COLOR / --explain / --json', async () => {
    // 1. Default text output (non-TTY -> no ANSI codes)
    const textRun = createIo({ isTTY: false });
    const textCode = await runCli(['demo'], textRun.io);
    expect(textCode).toBe(0);
    expect(textRun.getStderr()).toBe('');

    const textOut = textRun.getStdout();
    expect(textOut).toBe(stripAnsi(textOut));
    for (const bannerLine of DEMO_BANNER) {
      expect(textOut).toContain(bannerLine);
    }
    expect(textOut).toContain('[APP_ERROR]');
    expect(textOut).toContain('Pre-Heal Gate: BLOCKED');
    expect(textOut).toContain('[UI_DRIFT]');
    expect(textOut).toContain('Pre-Heal Gate: SAFE TO HEAL');
    expect(textOut).toContain('diff:src/components/Button.tsx:14');
    expect(textOut).toContain("name: 'Create Project'");

    // Zero canary leakage in text output
    expect(textOut).not.toContain('CANARY_JWT');
    expect(textOut).not.toContain('CANARY_SECRET_SESSION');
    expect(textOut).not.toContain('CANARY_API_TOKEN_999');

    // 2. --explain includes Stage 1-3 decision traces
    const explainRun = createIo({ isTTY: true, env: { NO_COLOR: '1' } });
    expect(await runCli(['demo', '--explain'], explainRun.io)).toBe(0);
    expect(explainRun.getStdout()).toBe(stripAnsi(explainRun.getStdout()));
    expect(explainRun.getStdout()).toContain('Stage 1 (Flake)');
    expect(explainRun.getStdout()).toContain('Stage 2a (Signals)');
    expect(explainRun.getStdout()).toContain('Stage 2c (Diff)');
    expect(explainRun.getStdout()).toContain('Stage 3 (Verdict)');

    // 3. --json emits valid JSON with zero canary leakage
    const jsonRun = createIo();
    expect(await runCli(['demo', '--json'], jsonRun.io)).toBe(0);
    const jsonOut = jsonRun.getStdout();
    expect(jsonOut).not.toContain('CANARY_JWT');
    expect(jsonOut).not.toContain('CANARY_SECRET_SESSION');
    const parsed = JSON.parse(jsonOut) as DemoReport;
    expect(parsed.mode).toBe('demo');
    expect(parsed.scenes).toHaveLength(3);
    expect(parsed.scenes.map((s) => s.verdict.verdict)).toEqual([
      'APP_ERROR',
      'APP_ERROR',
      'UI_DRIFT',
    ]);

    // 4. Usage error & --help
    const badFlag = createIo();
    expect(await runCli(['demo', '--unknown'], badFlag.io)).toBe(2);
    expect(badFlag.getStderr()).toContain('healgate demo');

    const helpRun = createIo();
    expect(await runCli(['demo', '--help'], helpRun.io)).toBe(0);
    expect(helpRun.getStdout()).toContain('healgate demo [options]');
  });

  it('does not write any files into an empty working directory when invoked via built CLI binary', async () => {
    if (!fs.existsSync(CLI_DIST_ENTRY)) {
      return;
    }

    const emptyWorkdir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-demo-clean-'));
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_DIST_ENTRY, 'demo'], {
        cwd: emptyWorkdir,
        timeout: 5_000,
        env: { ...process.env, NO_COLOR: '1' },
      });

      expect(stderr).toBe('');
      expect(stdout).toContain(DEMO_BANNER[0]);
      expect(stdout).toContain('[APP_ERROR]');
      expect(stdout).toContain('[UI_DRIFT]');
      expect(stdout).not.toContain('CANARY_JWT');
      expect(stdout).not.toContain('CANARY_SECRET_SESSION');

      // Zero files or directories created in user's repo
      expect(fs.readdirSync(emptyWorkdir)).toEqual([]);
    } finally {
      fs.rmSync(emptyWorkdir, { recursive: true, force: true });
    }
  });
});
