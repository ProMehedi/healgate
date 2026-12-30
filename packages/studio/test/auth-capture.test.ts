import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAuthCapture } from '../src/ai/auth-capture.js';
import type { PlaywrightModuleLike, PlaywrightPageLike } from '../src/ai/explorer.js';
import {
  getAuthSessionStatus,
  getAuthStatePath,
  type PlaywrightStorageState,
  saveAuthStorageState,
} from '../src/core/auth-store.js';
import { saveConfig } from '../src/core/config.js';

const tempDirs: string[] = [];

function makeTempProject(baseURL = 'http://localhost:3000'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-auth-capture-'));
  tempDirs.push(dir);
  saveConfig(dir, {
    schemaVersion: 1,
    framework: 'next',
    packageManager: 'pnpm',
    baseURL,
    devCommand: 'pnpm run dev',
    testDir: 'tests',
    playwrightConfig: 'playwright.config.ts',
    defaultProvider: 'openai',
    defaultModel: 'gpt-4o',
  });
  return dir;
}

interface MockPlaywrightHarness {
  pw: PlaywrightModuleLike;
  browserEmitter: EventEmitter;
  pageEmitter: EventEmitter;
  launchCalls: Array<{ headless: boolean }>;
  newContextCalls: Array<{ baseURL: string; storageState?: string }>;
  gotoCalls: string[];
  closeContext: ReturnType<typeof vi.fn>;
  closeBrowser: ReturnType<typeof vi.fn>;
  setState: (state: PlaywrightStorageState) => void;
  setCurrentUrl: (url: string) => void;
  setClosed: (closed: boolean) => void;
}

function createMockPlaywright(opts?: {
  initialState?: PlaywrightStorageState;
  failGoto?: Error;
}): MockPlaywrightHarness {
  const browserEmitter = new EventEmitter();
  const pageEmitter = new EventEmitter();
  const launchCalls: Array<{ headless: boolean }> = [];
  const newContextCalls: Array<{ baseURL: string; storageState?: string }> = [];
  const gotoCalls: string[] = [];
  const closeContext = vi.fn(async () => {});
  const closeBrowser = vi.fn(async () => {});

  let currentUrl = 'about:blank';
  let pageClosed = false;
  let state: PlaywrightStorageState = opts?.initialState ?? {
    cookies: [
      {
        name: 'auth_session',
        value: 'SECRET_SESSION_COOKIE_123',
        domain: 'localhost',
        path: '/',
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
      },
    ],
    origins: [
      {
        origin: 'http://localhost:3000',
        localStorage: [{ name: 'jwt', value: 'SECRET_JWT_456' }],
      },
    ],
  };

  const page: PlaywrightPageLike = {
    goto: async (url) => {
      gotoCalls.push(url);
      if (opts?.failGoto) throw opts.failGoto;
      currentUrl = url;
      return { status: () => 200 };
    },
    url: () => currentUrl,
    locator: () => {
      throw new Error('not used in capture');
    },
    getByRole: () => {
      throw new Error('not used in capture');
    },
    getByText: () => {
      throw new Error('not used in capture');
    },
    getByLabel: () => {
      throw new Error('not used in capture');
    },
    getByPlaceholder: () => {
      throw new Error('not used in capture');
    },
    keyboard: { press: async () => {} },
    waitForLoadState: async () => {},
    once: (event, listener) => {
      pageEmitter.once(event, listener);
    },
    isClosed: () => pageClosed,
  };

  const pw: PlaywrightModuleLike = {
    chromium: {
      launch: async (launchOpts) => {
        launchCalls.push(launchOpts);
        return {
          newContext: async (ctxOpts) => {
            newContextCalls.push(ctxOpts);
            return {
              newPage: async () => page,
              storageState: async () => state,
              close: closeContext,
            };
          },
          close: closeBrowser,
          once: (event, listener) => {
            browserEmitter.once(event, listener);
          },
        };
      },
    },
  };

  return {
    pw,
    browserEmitter,
    pageEmitter,
    launchCalls,
    newContextCalls,
    gotoCalls,
    closeContext,
    closeBrowser,
    setState: (next) => {
      state = next;
    },
    setCurrentUrl: (url) => {
      currentUrl = url;
    },
    setClosed: (closed) => {
      pageClosed = closed;
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('startAuthCapture', () => {
  it('filters third-party OAuth/SSO cookies out of the saved session (S3)', async () => {
    const dir = makeTempProject('https://app.example.com');
    const mock = createMockPlaywright({
      initialState: {
        cookies: [
          {
            name: 'app_session',
            value: 'APP_SESSION_SECRET_1',
            domain: 'app.example.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: 'idp_hint',
            value: 'IDP_HINT_2',
            domain: 'auth.example.com',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
          {
            name: 'SID',
            value: 'GOOGLE_MASTER_SESSION_SECRET_3',
            domain: '.google.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400 * 30,
            httpOnly: true,
            secure: true,
            sameSite: 'None',
          },
          {
            name: 'user_session',
            value: 'GITHUB_MASTER_SESSION_SECRET_4',
            domain: '.github.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400 * 30,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
        origins: [
          {
            origin: 'https://app.example.com',
            localStorage: [{ name: 'jwt', value: 'APP_JWT_SECRET_5' }],
          },
          {
            origin: 'https://accounts.google.com',
            localStorage: [{ name: 'g_state', value: 'GOOGLE_STATE_SECRET_6' }],
          },
        ],
      },
    });

    const capture = await startAuthCapture({
      projectDir: dir,
      playwrightOverride: mock.pw,
      skipServerBoot: true,
    });
    const status = await capture.save();

    expect(status.cookieCount).toBe(2);
    expect(status.originCount).toBe(1);
    expect(status.origins).toEqual(['https://app.example.com']);

    const saved = JSON.parse(fs.readFileSync(getAuthStatePath(dir), 'utf8')) as {
      cookies: Array<{ name: string; value: string; domain: string }>;
      origins: Array<{ origin: string }>;
    };
    expect(saved.cookies.map((c) => c.name).sort()).toEqual(['app_session', 'idp_hint']);
    expect(saved.origins.map((o) => o.origin)).toEqual(['https://app.example.com']);
    const serialized = JSON.stringify(saved);
    expect(serialized).not.toContain('GOOGLE_MASTER_SESSION_SECRET_3');
    expect(serialized).not.toContain('GITHUB_MASTER_SESSION_SECRET_4');
    expect(serialized).not.toContain('GOOGLE_STATE_SECRET_6');
    expect(capture.isOpen()).toBe(false);
  });

  it('throws an actionable error when only third-party cookies were captured', async () => {
    const dir = makeTempProject('https://app.example.com');
    const mock = createMockPlaywright({
      initialState: {
        cookies: [
          {
            name: 'SID',
            value: 'GOOGLE_MASTER_SESSION_SECRET_3',
            domain: '.google.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400,
            httpOnly: true,
            secure: true,
            sameSite: 'None',
          },
        ],
        origins: [],
      },
    });

    const capture = await startAuthCapture({
      projectDir: dir,
      playwrightOverride: mock.pw,
      skipServerBoot: true,
    });

    await expect(capture.save()).rejects.toThrow(/third-party/i);
    expect(capture.isOpen()).toBe(true);
    expect(getAuthSessionStatus(dir).configured).toBe(false);
  });

  it('launches headed Chromium, saves storageState securely, and cleans up browser + server', async () => {
    const dir = makeTempProject('http://localhost:3000');
    const mock = createMockPlaywright();
    const stopServer = vi.fn(async () => {});
    const onClosed = vi.fn();

    const capture = await startAuthCapture({
      projectDir: dir,
      startPath: '/login',
      playwrightOverride: mock.pw,
      ensureServerFn: async () => ({ reused: false, stop: stopServer }),
      onClosed,
    });

    expect(mock.launchCalls).toEqual([{ headless: false }]);
    expect(mock.newContextCalls).toEqual([{ baseURL: 'http://localhost:3000' }]);
    expect(mock.gotoCalls).toEqual(['http://localhost:3000/login']);
    expect(capture.isOpen()).toBe(true);
    expect(capture.targetUrl).toBe('http://localhost:3000/login');

    mock.setCurrentUrl('http://localhost:3000/dashboard');
    expect(capture.getCurrentUrl()).toBe('http://localhost:3000/dashboard');

    const status = await capture.save();

    expect(status.configured).toBe(true);
    expect(status.cookieCount).toBe(1);
    expect(status.originCount).toBe(1);
    expect(JSON.stringify(status)).not.toContain('SECRET_SESSION_COOKIE_123');
    expect(JSON.stringify(status)).not.toContain('SECRET_JWT_456');

    expect(capture.isOpen()).toBe(false);
    expect(mock.closeContext).toHaveBeenCalledTimes(1);
    expect(mock.closeBrowser).toHaveBeenCalledTimes(1);
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(getAuthStatePath(dir))).toBe(true);
  });

  it('preloads existing storageState when re-capturing and defaults startPath from baseURL subpath', async () => {
    const dir = makeTempProject('https://staging.example.com/app');
    saveAuthStorageState(dir, {
      cookies: [
        {
          name: 'existing',
          value: 'abc',
          domain: 'staging.example.com',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    });

    const mock = createMockPlaywright();
    const capture = await startAuthCapture({
      projectDir: dir,
      playwrightOverride: mock.pw,
      skipServerBoot: true,
    });

    expect(mock.newContextCalls).toEqual([
      {
        baseURL: 'https://staging.example.com/app',
        storageState: getAuthStatePath(dir),
      },
    ]);
    expect(mock.gotoCalls).toEqual(['https://staging.example.com/app']);

    await capture.cancel();
    expect(capture.isOpen()).toBe(false);
  });

  it('keeps the window open if Save is clicked before any cookies or localStorage exist', async () => {
    const dir = makeTempProject();
    const mock = createMockPlaywright({ initialState: { cookies: [], origins: [] } });

    const capture = await startAuthCapture({
      projectDir: dir,
      playwrightOverride: mock.pw,
      skipServerBoot: true,
    });

    await expect(capture.save()).rejects.toThrow(/No cookies or localStorage were captured yet/);
    expect(capture.isOpen()).toBe(true);
    expect(mock.closeBrowser).not.toHaveBeenCalled();

    // User finishes signing in, then clicks Save again
    mock.setState({
      cookies: [
        {
          name: 'sid',
          value: 'fresh-session',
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

    const status = await capture.save();
    expect(status.configured).toBe(true);
    expect(status.cookieCount).toBe(1);
    expect(capture.isOpen()).toBe(false);
    expect(mock.closeBrowser).toHaveBeenCalledTimes(1);
  });

  it('cleans up cleanly when user manually closes Chromium before saving', async () => {
    const dir = makeTempProject();
    const mock = createMockPlaywright();
    const stopServer = vi.fn(async () => {});
    const onClosed = vi.fn();

    const capture = await startAuthCapture({
      projectDir: dir,
      playwrightOverride: mock.pw,
      ensureServerFn: async () => ({ reused: false, stop: stopServer }),
      onClosed,
    });

    // Simulate user clicking the Chromium window's X button
    mock.setClosed(true);
    mock.browserEmitter.emit('disconnected');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(capture.isOpen()).toBe(false);
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(getAuthSessionStatus(dir).configured).toBe(false);

    await expect(capture.save()).rejects.toThrow(
      /window was closed before the session could be saved/i,
    );
    // Repeated cancel is idempotent
    await capture.cancel();
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('cleans up browser and server when initial navigation fails', async () => {
    const dir = makeTempProject();
    const mock = createMockPlaywright({ failGoto: new Error('net::ERR_CONNECTION_REFUSED') });
    const stopServer = vi.fn(async () => {});

    await expect(
      startAuthCapture({
        projectDir: dir,
        startPath: '/login',
        playwrightOverride: mock.pw,
        ensureServerFn: async () => ({ reused: false, stop: stopServer }),
      }),
    ).rejects.toThrow(/ERR_CONNECTION_REFUSED/);

    expect(mock.closeContext).toHaveBeenCalledTimes(1);
    expect(mock.closeBrowser).toHaveBeenCalledTimes(1);
    expect(stopServer).toHaveBeenCalledTimes(1);
  });

  it('rejects off-origin startPath before launching Chromium', async () => {
    const dir = makeTempProject('http://localhost:3000');
    const mock = createMockPlaywright();

    await expect(
      startAuthCapture({
        projectDir: dir,
        startPath: 'https://evil.example/phish',
        playwrightOverride: mock.pw,
        skipServerBoot: true,
      }),
    ).rejects.toThrow(/Refusing to navigate outside target app origin/);

    expect(mock.launchCalls).toHaveLength(0);
  });
});
