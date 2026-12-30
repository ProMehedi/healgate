import fs from 'node:fs';
import path from 'node:path';
import {
  type AuthSessionStatus,
  assertValidProfile,
  ensureUrlWorkspaceStorageStateConfig,
  filterStorageStateToAllowedHosts,
  getRegistrableHost,
  resolveActiveAuthStatePath,
  saveAuthStorageState,
} from '../core/auth-store.js';
import { DEFAULT_AUTH_PROFILE, loadConfig } from '../core/config.js';
import { detectProject } from '../core/detect.js';
import { type AppServerHandle, ensureAppServer } from './app-server.js';
import {
  defaultStartPathFromBaseUrl,
  loadProjectPlaywright,
  normalizeAppPath,
  type PlaywrightBrowserLike,
  type PlaywrightContextLike,
  type PlaywrightModuleLike,
  type PlaywrightPageLike,
} from './explorer.js';

const CAPTURE_NAVIGATION_TIMEOUT_MS = 30_000;

export interface StartAuthCaptureOptions {
  projectDir: string;
  startPath?: string;
  profile?: string;
  onStatus?: (message: string) => void;
  onClosed?: () => void;
  // Injectable overrides for deterministic unit tests
  playwrightOverride?: PlaywrightModuleLike;
  skipServerBoot?: boolean;
  ensureServerFn?: typeof ensureAppServer;
}

export interface ActiveAuthCapture {
  readonly projectDir: string;
  readonly profile: string;
  readonly targetUrl: string;
  readonly startedAt: string;
  isOpen: () => boolean;
  getCurrentUrl: () => string;
  save: () => Promise<AuthSessionStatus>;
  cancel: () => Promise<void>;
}

/**
 * Opens a real headed Chromium window so the user can sign in once
 * (email/password, OAuth, 2FA, passkeys) without ever sending credentials to an LLM.
 * Call `save()` to persist Playwright `storageState` to `.healgate/auth/<profile>.json`
 * (0600, git-ignored) and close the browser, or `cancel()` to discard and clean up.
 */
export async function startAuthCapture(
  options: StartAuthCaptureOptions,
): Promise<ActiveAuthCapture> {
  const projectDir = path.resolve(options.projectDir);
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory does not exist: ${projectDir}`);
  }

  const profile = assertValidProfile(options.profile ?? DEFAULT_AUTH_PROFILE);
  const config = loadConfig(projectDir);
  const detected = config ? null : detectProject(projectDir);
  const baseURL = config?.baseURL ?? detected?.baseURL ?? 'http://localhost:3000';
  const devCommand = config?.devCommand ?? detected?.devCommand ?? null;

  const initialPath = options.startPath?.trim()
    ? normalizeAppPath(options.startPath.trim(), baseURL)
    : defaultStartPathFromBaseUrl(baseURL);
  const targetUrl = new URL(initialPath, baseURL).toString();

  const pw = options.playwrightOverride ?? loadProjectPlaywright(projectDir);

  let serverHandle: AppServerHandle = { reused: true, stop: async () => {} };
  if (!options.skipServerBoot) {
    const bootServer = options.ensureServerFn ?? ensureAppServer;
    serverHandle = await bootServer({
      projectDir,
      baseURL,
      devCommand,
      onStatus: options.onStatus,
    });
  }

  let browser: PlaywrightBrowserLike | null = null;
  let context: PlaywrightContextLike | null = null;
  let page: PlaywrightPageLike | null = null;

  try {
    options.onStatus?.(`Opening headed Chromium at ${targetUrl}...`);
    browser = await pw.chromium.launch({ headless: false });
    const existingStatePath = resolveActiveAuthStatePath(projectDir, profile);
    context = await browser.newContext({
      baseURL,
      ...(existingStatePath ? { storageState: existingStatePath } : {}),
    });
    page = await context.newPage();
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: CAPTURE_NAVIGATION_TIMEOUT_MS,
    });
  } catch (err) {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await serverHandle.stop().catch(() => {});
    throw err;
  }

  const startedAt = new Date().toISOString();
  const activeBrowser = browser;
  const activeContext = context;
  const activePage = page;

  let open = true;
  let saving = false;
  let lastKnownUrl = targetUrl;
  let cleanupPromise: Promise<void> | null = null;
  let closedNotified = false;

  const notifyClosed = () => {
    if (closedNotified) return;
    closedNotified = true;
    options.onClosed?.();
  };

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise;
    open = false;
    cleanupPromise = (async () => {
      await activeContext.close().catch(() => {});
      await activeBrowser.close().catch(() => {});
      await serverHandle.stop().catch(() => {});
      notifyClosed();
    })();
    return cleanupPromise;
  };

  const handleExternalClose = () => {
    if (!open || cleanupPromise) return;
    void cleanup();
  };

  activeBrowser.once?.('disconnected', handleExternalClose);
  activePage.once?.('close', handleExternalClose);

  const isOpen = (): boolean => {
    if (!open || cleanupPromise) return false;
    if (typeof activePage.isClosed === 'function' && activePage.isClosed()) {
      void cleanup();
      return false;
    }
    return true;
  };

  const getCurrentUrl = (): string => {
    if (!isOpen()) return lastKnownUrl;
    try {
      const current = activePage.url();
      if (current) lastKnownUrl = current;
    } catch {
      // Browser may have disconnected mid-call
    }
    return lastKnownUrl;
  };

  const save = async (): Promise<AuthSessionStatus> => {
    if (!isOpen()) {
      throw new Error(
        'Login browser window was closed before the session could be saved. Start a new login capture and click "Save session" while the window is still open.',
      );
    }
    if (saving) {
      throw new Error('Session save is already in progress.');
    }
    if (typeof activeContext.storageState !== 'function') {
      throw new Error('Playwright BrowserContext does not support storageState().');
    }

    saving = true;
    try {
      const rawState = await activeContext.storageState();
      if (rawState.cookies.length === 0 && rawState.origins.length === 0) {
        throw new Error(
          'No cookies or localStorage were captured yet. Complete sign-in in the Chromium window, then click "Save session" again.',
        );
      }
      const KNOWN_THIRD_PARTY_IDP_ROOTS = new Set([
        'google.com',
        'microsoftonline.com',
        'live.com',
        'apple.com',
        'github.com',
        'auth0.com',
        'okta.com',
      ]);
      const allowedRoots = new Set<string>();
      for (const candidate of [baseURL, targetUrl]) {
        try {
          const root = getRegistrableHost(new URL(candidate).hostname);
          allowedRoots.add(root);
          if (root === 'localhost') allowedRoots.add('127.0.0.1');
          if (root === '127.0.0.1') allowedRoots.add('localhost');
        } catch {
          // Skip malformed URLs; the remaining hosts still constrain filtering.
        }
      }
      try {
        const currentRoot = getRegistrableHost(new URL(getCurrentUrl()).hostname);
        if (!KNOWN_THIRD_PARTY_IDP_ROOTS.has(currentRoot)) {
          allowedRoots.add(currentRoot);
        }
      } catch {
        // Ignore non-URL states such as about:blank
      }
      const filteredState = filterStorageStateToAllowedHosts(rawState, [...allowedRoots]);
      if (filteredState.cookies.length === 0 && filteredState.origins.length === 0) {
        throw new Error(
          `Only third-party cookies were captured (nothing for ${[...allowedRoots].join(', ')}). Complete sign-in for the target app in the Chromium window, then click "Save session" again.`,
        );
      }
      ensureUrlWorkspaceStorageStateConfig(projectDir);
      const status = saveAuthStorageState(projectDir, filteredState, profile);
      await cleanup();
      return status;
    } finally {
      saving = false;
    }
  };

  const cancel = async (): Promise<void> => {
    await cleanup();
  };

  return {
    projectDir,
    profile,
    targetUrl,
    startedAt,
    isOpen,
    getCurrentUrl,
    save,
    cancel,
  };
}
