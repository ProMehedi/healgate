import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AuthLoginCaptureSession,
  getHelpText,
  getVersionLine,
  resolveStudioProjectTarget,
  runAuthLoginCapture,
  runCli,
  STUDIO_VERSION,
} from '../src/cli.js';
import { getAuthSessionStatus, saveAuthStorageState } from '../src/core/auth-store.js';

const tempDirs: string[] = [];

function createIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (c: string) => {
        stdout += c;
      },
      stderr: (c: string) => {
        stderr += c;
      },
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('healgate CLI', () => {
  it('prints version and help with exit code 0', async () => {
    const v = createIo();
    expect(await runCli(['--version'], v.io)).toBe(0);
    expect(v.getStdout().trim()).toBe(`healgate ${STUDIO_VERSION}`);
    expect(getVersionLine()).toContain(STUDIO_VERSION);

    const h = createIo();
    expect(await runCli(['--help'], h.io)).toBe(0);
    expect(h.getStdout()).toBe(getHelpText());
    expect(h.getStdout()).toContain('zero-token Playwright runs');
  });

  it('returns exit code 2 on unknown commands', async () => {
    const bad = createIo();
    expect(await runCli(['bogus'], bad.io)).toBe(2);
    expect(bad.getStderr()).toContain('unknown');
  });

  it('runs healgate init --skip-install --json on a target directory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
    tempDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'cli-test-app',
        scripts: { dev: 'next dev' },
        dependencies: { next: '16.0.0' },
        devDependencies: { typescript: '5.9.0' },
      }),
      'utf8',
    );

    const out = createIo();
    const code = await runCli(['init', '--dir', dir, '--skip-install', '--json'], out.io);
    expect(code).toBe(0);
    const parsed = JSON.parse(out.getStdout()) as {
      config: { framework: string; baseURL: string };
      playwrightConfigStatus: string;
    };
    expect(parsed.config.framework).toBe('next');
    expect(parsed.config.baseURL).toBe('http://localhost:3000');
    expect(parsed.playwrightConfigStatus).toBe('created');
  });

  it('prints init help and exits 2 on invalid init flag', async () => {
    const help = createIo();
    expect(await runCli(['init', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate init');

    const badFlag = createIo();
    expect(await runCli(['init', '--nope'], badFlag.io)).toBe(2);
    expect(badFlag.getStderr()).toContain('healgate init:');
  });

  it('prints run help and exits 2 when target flow does not exist', async () => {
    const help = createIo();
    expect(await runCli(['run', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate run');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
    tempDirs.push(dir);
    const missing = createIo();
    expect(await runCli(['run', 'nonexistent-flow', '--dir', dir], missing.io)).toBe(2);
    expect(missing.getStderr()).toContain('Could not find flow or spec');
  });

  it('prints studio help and rejects invalid studio port', async () => {
    const help = createIo();
    expect(await runCli(['studio', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate studio');

    const badPort = createIo();
    expect(await runCli(['studio', '--port', '99999'], badPort.io)).toBe(2);
    expect(badPort.getStderr()).toContain('invalid --port');
  });

  it('resolves studio targets: --url workspaces, project dirs, last-used, and welcome mode', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
    tempDirs.push(home);
    const previousHome = process.env.HEALGATE_HOME;
    process.env.HEALGATE_HOME = home;

    try {
      // Welcome mode when nothing is registered
      const welcome = await resolveStudioProjectTarget({ dir: home });
      expect(welcome.projectDir).toBeNull();
      expect(welcome.displayProject).toContain('welcome');

      // --url creates a managed workspace
      const urlTarget = await resolveStudioProjectTarget({
        url: 'https://promehedi.com',
        skipInstall: true,
      });
      expect(urlTarget.projectDir).toContain(path.join(home, 'workspaces', 'promehedi-com'));
      expect(urlTarget.displayProject).toContain('promehedi.com');

      // Running from ~ falls back to the last-used project
      const lastUsed = await resolveStudioProjectTarget({ dir: home });
      expect(lastUsed.projectDir).toContain('promehedi-com');
      expect(lastUsed.displayProject).toContain('last-used');
    } finally {
      if (previousHome === undefined) delete process.env.HEALGATE_HOME;
      else process.env.HEALGATE_HOME = previousHome;
    }
  });

  it('studio --url with an invalid URL fails fast without starting the server', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
    tempDirs.push(home);
    const previousHome = process.env.HEALGATE_HOME;
    process.env.HEALGATE_HOME = home;

    try {
      const out = createIo();
      const code = await runCli(['studio', '--url', 'file:///etc/passwd', '--no-open'], out.io);
      expect(code).toBe(1);
      expect(out.getStderr()).toContain('Protocol must be http: or https:');
    } finally {
      if (previousHome === undefined) delete process.env.HEALGATE_HOME;
      else process.env.HEALGATE_HOME = previousHome;
    }
  });

  it('prints create help and exits 2 when prompt or provider is invalid', async () => {
    const help = createIo();
    expect(await runCli(['create', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate create');

    const empty = createIo();
    expect(await runCli(['create'], empty.io)).toBe(2);
    expect(empty.getStderr()).toContain('missing plain-English test prompt');

    const badProvider = createIo();
    expect(await runCli(['create', 'test home', '--provider', 'unknown'], badProvider.io)).toBe(2);
    expect(badProvider.getStderr()).toContain('invalid --provider');
  });

  it('prints rewrite help and exits 2 when arguments are missing', async () => {
    const help = createIo();
    expect(await runCli(['rewrite', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate rewrite');

    const missing = createIo();
    expect(await runCli(['rewrite', 'home'], missing.io)).toBe(2);
    expect(missing.getStderr()).toContain('expected <flow-slug>');
  });

  it('supports healgate auth help, status, clear, and validates subcommands/profiles', async () => {
    const help = createIo();
    expect(await runCli(['auth', '--help'], help.io)).toBe(0);
    expect(help.getStdout()).toContain('Usage: healgate auth <login|status|clear>');

    const badSub = createIo();
    expect(await runCli(['auth', 'bogus'], badSub.io)).toBe(2);
    expect(badSub.getStderr()).toContain('unknown subcommand');

    const badProfile = createIo();
    expect(await runCli(['auth', 'status', '--profile', '../evil'], badProfile.io)).toBe(2);
    expect(badProfile.getStderr()).toContain('Invalid auth profile');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-cli-auth-'));
    tempDirs.push(dir);

    // Status when unconfigured
    const emptyStatus = createIo();
    expect(await runCli(['auth', 'status', '--dir', dir, '--json'], emptyStatus.io)).toBe(0);
    expect(JSON.parse(emptyStatus.getStdout()).configured).toBe(false);

    // Save a session and verify status --json never leaks secrets
    const canary = 'CLI_SECRET_COOKIE_987';
    saveAuthStorageState(dir, {
      cookies: [
        {
          name: 'sid',
          value: canary,
          domain: 'localhost',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    });

    const activeStatus = createIo();
    expect(await runCli(['auth', 'status', '--dir', dir, '--json'], activeStatus.io)).toBe(0);
    expect(activeStatus.getStdout()).not.toContain(canary);
    const parsedStatus = JSON.parse(activeStatus.getStdout()) as {
      configured: boolean;
      cookieCount: number;
    };
    expect(parsedStatus.configured).toBe(true);
    expect(parsedStatus.cookieCount).toBe(1);

    // Clear removes the saved session
    const cleared = createIo();
    expect(await runCli(['auth', 'clear', '--dir', dir, '--json'], cleared.io)).toBe(0);
    const parsedClear = JSON.parse(cleared.getStdout()) as {
      cleared: boolean;
      session: { configured: boolean };
    };
    expect(parsedClear.cleared).toBe(true);
    expect(parsedClear.session.configured).toBe(false);
  });

  it('saves the auth login session with exit code 0 even though cleanup fires onClosed mid-save', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-cli-auth-login-'));
    tempDirs.push(dir);

    const input = new PassThrough();
    const output = new PassThrough();
    let onClosed!: () => void;
    let open = true;

    const capture: AuthLoginCaptureSession = {
      targetUrl: 'http://localhost:3000/login',
      isOpen: () => open,
      save: async () => {
        const status = saveAuthStorageState(dir, {
          cookies: [
            {
              name: 'sid',
              value: 'LOGIN_SAVE_COOKIE_1',
              domain: 'localhost',
              path: '/',
              expires: -1,
              httpOnly: true,
              secure: false,
              sameSite: 'Lax',
            },
          ],
          origins: [],
        });
        onClosed();
        open = false;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return status;
      },
      cancel: async () => {
        open = false;
      },
    };

    const out = createIo();
    const pending = runAuthLoginCapture(
      async (cb) => {
        onClosed = cb;
        return capture;
      },
      { asJson: false, io: out.io, input, output },
    );
    input.write('\n');
    const code = await pending;

    expect(code).toBe(0);
    expect(out.getStderr()).not.toContain('closed before saving');
    expect(out.getStdout()).toContain('Auth session (default): ACTIVE');
    expect(getAuthSessionStatus(dir).configured).toBe(true);
  });

  it('auth login exits 1 when the browser window closes before saving', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-cli-auth-login-'));
    tempDirs.push(dir);

    const input = new PassThrough();
    const output = new PassThrough();
    let onClosed!: () => void;
    let open = true;

    const capture: AuthLoginCaptureSession = {
      targetUrl: 'http://localhost:3000/login',
      isOpen: () => open,
      save: async () => {
        throw new Error('save should not be called');
      },
      cancel: async () => {
        open = false;
      },
    };

    const out = createIo();
    const pending = runAuthLoginCapture(
      async (cb) => {
        onClosed = cb;
        return capture;
      },
      { asJson: false, io: out.io, input, output },
    );
    onClosed();
    const code = await pending;

    expect(code).toBe(1);
    expect(out.getStderr()).toContain('closed before saving session');
    expect(getAuthSessionStatus(dir).configured).toBe(false);
  });
});
