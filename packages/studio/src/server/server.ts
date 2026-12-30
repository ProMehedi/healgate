import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ActiveAuthCapture,
  type StartAuthCaptureOptions,
  startAuthCapture,
} from '../ai/auth-capture.js';
import { compilePlaywrightSpec, type RecordedStep, recordedStepsSchema } from '../ai/compiler.js';
import {
  type CreateFlowEvent,
  type CreateFlowOptions,
  type CreateFlowResult,
  createFlowFromPrompt,
} from '../ai/create-flow.js';
import {
  type ApplySpecEditOptions,
  type ApplySpecEditResult,
  applySpecEditWithVerify,
  previewAiRewrite,
  type RewritePreviewOptions,
  type RewritePreviewResult,
  validateRewrittenSpec,
} from '../ai/rewrite.js';
import { assertValidProfile, clearAuthSession, getAuthSessionStatus } from '../core/auth-store.js';
import {
  type AiProviderId,
  DEFAULT_AUTH_PROFILE,
  isAiProviderId,
  loadConfig,
  saveConfig,
} from '../core/config.js';
import { detectProject } from '../core/detect.js';
import {
  applyDriftFix,
  type DriftFixApplyResult,
  type DriftFixOptions,
  previewDriftFix,
} from '../core/drift-apply.js';
import { getPublicSettings, type UpdateSettingsInput, updateSettings } from '../core/env-store.js';
import {
  assertValidSlug,
  deleteFlow,
  type FlowRecord,
  findDuplicateFlow,
  listFlows,
  loadFlow,
  readFlowSpecCode,
  saveFlow,
} from '../core/flows.js';
import { type InitOptions, type InitResult, initProject } from '../core/init.js';
import {
  createUrlWorkspaceProject,
  loadProjectRegistry,
  type RegisteredProject,
  registerLocalRepoProject,
  removeRegisteredProject,
  setActiveProject,
  updateRegisteredProject,
  validateRemoteUrl,
} from '../core/projects.js';
import { type RunnerEvent, type RunTestsOptions, runTests } from '../core/runner.js';
import { listRuns, loadRun, type RunRecord } from '../core/runs.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const SESSION_TOKEN_HEADER = 'x-healgate-session';

interface DevOriginConfig {
  origin: string;
  host: string;
}

function tokensEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseDevOrigin(raw: string | undefined): DevOriginConfig | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') return null;
  return {
    origin: `${parsed.protocol}//${parsed.host.toLowerCase()}`,
    host: parsed.host.toLowerCase(),
  };
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export interface StudioServerOptions {
  projectDir: string | null;
  port?: number;
  webDistDir?: string;
  version?: string;
  enableProjectRegistry?: boolean;
  runTestsFn?: (options: RunTestsOptions) => Promise<RunRecord>;
  initProjectFn?: (options: InitOptions) => Promise<InitResult>;
  createFlowFn?: (options: CreateFlowOptions) => Promise<CreateFlowResult>;
  applyDriftFixFn?: (options: DriftFixOptions) => Promise<DriftFixApplyResult>;
  previewRewriteFn?: (options: RewritePreviewOptions) => Promise<RewritePreviewResult>;
  applyRewriteFn?: (options: ApplySpecEditOptions) => Promise<ApplySpecEditResult>;
  startAuthCaptureFn?: (options: StartAuthCaptureOptions) => Promise<ActiveAuthCapture>;
}

export interface RegisteredProjectSummary extends RegisteredProject {
  exists: boolean;
}

export interface ProjectsListResponse {
  activeProjectId: string | null;
  projects: RegisteredProjectSummary[];
}

export interface RunningStudioServer {
  server: http.Server;
  host: '127.0.0.1';
  port: number;
  url: string;
  sessionToken: string;
  close: () => Promise<void>;
}

function resolveDefaultWebDistDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  // When bundled in dist/cli.js, web assets live at dist/web; in src/server/, check dist/web
  const siblingWeb = path.resolve(currentDir, 'web');
  if (fs.existsSync(siblingWeb)) return siblingWeb;
  return path.resolve(currentDir, '..', '..', 'dist', 'web');
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendSse(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Expected JSON object body.'), { statusCode: 400 }));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function injectSessionToken(html: string, token: string): string {
  const script = `<script>window.__HEALGATE_SESSION_TOKEN__=${JSON.stringify(token)};</script>`;
  if (html.includes('<head>')) {
    return html.replace('<head>', `<head>${script}`);
  }
  const headMatch = /<head[^>]*>/i.exec(html);
  if (headMatch) {
    return `${html.slice(0, headMatch.index)}${headMatch[0]}${script}${html.slice(headMatch.index + headMatch[0].length)}`;
  }
  return `${script}${html}`;
}

function renderFallbackHtml(projectDir: string, version: string): string {
  const safeDir = projectDir.replace(/[&<>"]/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    return '&quot;';
  });
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head><meta charset="utf-8" /><title>healgate Studio</title></head>',
    '<body style="font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#111">',
    `<h1>healgate Studio <small style="color:#666">v${version}</small></h1>`,
    `<p>Local API server is running for <code>${safeDir}</code>.</p>`,
    '<p>The web dashboard UI bundle (<code>dist/web/</code>) has not been built yet. API endpoints are live at <a href="/api/project">/api/project</a>.</p>',
    '</body>',
    '</html>',
  ].join('\n');
}

function serveStaticFile(
  webDistDir: string,
  urlPath: string,
  res: ServerResponse,
  projectDir: string,
  version: string,
  sessionToken: string,
): void {
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(injectSessionToken(renderFallbackHtml(projectDir, version), sessionToken));
    return;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path.' });
    return;
  }
  const normalized = path.posix.normalize(decodedPath);
  const relPath = normalized === '/' ? 'index.html' : normalized.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(webDistDir);
  const candidate = path.resolve(resolvedRoot, relPath);

  if (
    candidate.startsWith(`${resolvedRoot}${path.sep}`) &&
    fs.existsSync(candidate) &&
    fs.statSync(candidate).isFile()
  ) {
    const ext = path.extname(candidate).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    };
    if (ext === '.html') {
      res.writeHead(200, headers);
      res.end(injectSessionToken(fs.readFileSync(candidate, 'utf8'), sessionToken));
      return;
    }
    res.writeHead(200, headers);
    fs.createReadStream(candidate).pipe(res);
    return;
  }

  // SPA fallback to index.html for client-side routes
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(injectSessionToken(fs.readFileSync(indexHtmlPath, 'utf8'), sessionToken));
}

export interface StudioServerInstance {
  server: http.Server;
  sessionToken: string;
}

export function createStudioServer(options: StudioServerOptions): StudioServerInstance {
  const webDistDir = options.webDistDir ?? resolveDefaultWebDistDir();
  const version = options.version ?? '0.1.0';
  const execRunTests = options.runTestsFn ?? runTests;
  const execInitProject = options.initProjectFn ?? initProject;
  const execCreateFlow = options.createFlowFn ?? createFlowFromPrompt;
  const execApplyDrift = options.applyDriftFixFn ?? applyDriftFix;
  const execPreviewRewrite = options.previewRewriteFn ?? previewAiRewrite;
  const execApplyRewrite = options.applyRewriteFn ?? applySpecEditWithVerify;
  const execStartAuthCapture = options.startAuthCaptureFn ?? startAuthCapture;
  const enableProjectRegistry = options.enableProjectRegistry !== false;
  const sessionToken = randomBytes(32).toString('base64url');

  // Mutable multi-project state. `null` means welcome mode (no active project).
  let currentProjectDir: string | null = null;
  let currentProjectId: string | null = null;

  if (options.projectDir !== null) {
    currentProjectDir = path.resolve(options.projectDir);
    if (enableProjectRegistry) {
      try {
        const registered = registerLocalRepoProject(currentProjectDir);
        currentProjectId = registered.id;
        currentProjectDir = registered.projectDir;
      } catch {
        // Registry failures must never block studio startup for legacy single-dir usage.
      }
    }
  }

  const getActiveProject = (): RegisteredProject | null => {
    if (!currentProjectId) return null;
    try {
      return loadProjectRegistry().projects.find((p) => p.id === currentProjectId) ?? null;
    } catch {
      return null;
    }
  };

  const switchToProject = (project: RegisteredProject): void => {
    currentProjectId = project.id;
    currentProjectDir = project.projectDir;
  };

  const requireProjectDir = (): string | null => currentProjectDir;

  const listProjectSummaries = (): ProjectsListResponse => {
    const registry = loadProjectRegistry();
    return {
      activeProjectId: currentProjectId,
      projects: registry.projects.map((p) => ({
        ...p,
        exists: fs.existsSync(p.projectDir),
      })),
    };
  };

  let activeRun = false;
  let activeCapture: ActiveAuthCapture | null = null;
  let captureStarting = false;

  const getLiveCapture = (): ActiveAuthCapture | null => {
    if (!activeCapture) return null;
    if (!activeCapture.isOpen()) {
      activeCapture = null;
      return null;
    }
    return activeCapture;
  };

  const isCaptureBusy = (): boolean => captureStarting || getLiveCapture() !== null;

  const buildAuthResponse = (dir: string | null, profile: string = DEFAULT_AUTH_PROFILE) => {
    const live = getLiveCapture();
    return {
      session: dir ? getAuthSessionStatus(dir, profile) : null,
      capture: live
        ? {
            active: true,
            profile: live.profile,
            targetUrl: live.targetUrl,
            currentUrl: live.getCurrentUrl(),
            startedAt: live.startedAt,
          }
        : { active: false },
    };
  };

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );

    const addr = server.address();
    const port = addr && typeof addr === 'object' ? addr.port : (options.port ?? 4100);
    const devOrigin = parseDevOrigin(process.env.HEALGATE_STUDIO_DEV_ORIGIN);
    const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
    if (port === 80) {
      allowedHosts.add('localhost');
      allowedHosts.add('127.0.0.1');
    }
    const allowedOrigins = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
    if (port === 80) {
      allowedOrigins.add('http://localhost');
      allowedOrigins.add('http://127.0.0.1');
    }
    if (devOrigin) {
      allowedHosts.add(devOrigin.host);
      allowedOrigins.add(devOrigin.origin);
    }

    const hostHeader = (req.headers.host ?? '').toLowerCase();
    if (!hostHeader || !allowedHosts.has(hostHeader)) {
      sendJson(res, 403, { error: 'Request Host header is not allowed for this local server.' });
      return;
    }

    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin.toLowerCase())) {
      sendJson(res, 403, {
        error: 'Cross-origin requests from non-localhost origins are blocked.',
      });
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Healgate-Session');
    }

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const devOriginRequest = Boolean(
      origin && devOrigin && origin.toLowerCase() === devOrigin.origin,
    );
    const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    if (isMutating && pathname.startsWith('/api/') && !devOriginRequest) {
      const provided = req.headers[SESSION_TOKEN_HEADER];
      if (typeof provided !== 'string' || !tokensEqual(provided, sessionToken)) {
        sendJson(res, 403, { error: 'Missing or invalid studio session token.' });
        return;
      }
    }

    try {
      const projectDir = requireProjectDir();

      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          version,
          projectDir,
          runInProgress: activeRun,
          captureActive: isCaptureBusy(),
        });
        return;
      }

      // GET /api/auth (public metadata + active capture status — never returns secrets)
      if (method === 'GET' && pathname === '/api/auth') {
        const rawProfile = url.searchParams.get('profile') ?? DEFAULT_AUTH_PROFILE;
        let profile: string;
        try {
          profile = assertValidProfile(rawProfile);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }
        sendJson(res, 200, buildAuthResponse(projectDir, profile));
        return;
      }

      // POST /api/auth/capture/start (launch headed Chromium for 1-time interactive sign-in)
      if (method === 'POST' && pathname === '/api/auth/capture/start') {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        if (isCaptureBusy()) {
          sendJson(res, 409, {
            error: 'A login browser window is already open. Save or cancel it first.',
          });
          return;
        }
        if (activeRun) {
          sendJson(res, 409, {
            error:
              'Wait for the active test run or flow build to finish before starting login capture.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const startPath =
          typeof body.startPath === 'string' && body.startPath.trim()
            ? body.startPath.trim()
            : undefined;
        let profile: string;
        try {
          profile = assertValidProfile(
            typeof body.profile === 'string' && body.profile.trim()
              ? body.profile.trim()
              : DEFAULT_AUTH_PROFILE,
          );
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }

        captureStarting = true;
        try {
          const capture = await execStartAuthCapture({
            projectDir,
            startPath,
            profile,
            onClosed: () => {
              if (activeCapture === capture) {
                activeCapture = null;
              }
            },
          });
          activeCapture = capture;
          sendJson(res, 200, buildAuthResponse(projectDir, capture.profile));
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        } finally {
          captureStarting = false;
        }
        return;
      }

      // POST /api/auth/capture/save (persist captured storageState & close Chromium)
      if (method === 'POST' && pathname === '/api/auth/capture/save') {
        const live = getLiveCapture();
        if (!live) {
          sendJson(res, 409, {
            error: 'No active login browser window to save. Start a login capture first.',
          });
          return;
        }
        try {
          const session = await live.save();
          if (activeCapture === live) {
            activeCapture = null;
          }
          sendJson(res, 200, { session, capture: { active: false } });
        } catch (err: unknown) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : String(err),
            ...buildAuthResponse(projectDir, live.profile),
          });
        }
        return;
      }

      // POST /api/auth/capture/cancel (discard open capture & close Chromium)
      if (method === 'POST' && pathname === '/api/auth/capture/cancel') {
        const live = getLiveCapture();
        if (live) {
          activeCapture = null;
          await live.cancel();
        }
        sendJson(res, 200, {
          cancelled: Boolean(live),
          ...buildAuthResponse(projectDir),
        });
        return;
      }

      // DELETE /api/auth (remove saved session file)
      if (method === 'DELETE' && pathname === '/api/auth') {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const rawProfile = url.searchParams.get('profile') ?? DEFAULT_AUTH_PROFILE;
        let profile: string;
        try {
          profile = assertValidProfile(rawProfile);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const cleared = clearAuthSession(projectDir, profile);
        sendJson(res, 200, {
          cleared,
          ...buildAuthResponse(projectDir, profile),
        });
        return;
      }

      // GET /api/projects (multi-project registry)
      if (method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, listProjectSummaries());
        return;
      }

      // POST /api/projects (add a website URL workspace or a local repository)
      if (method === 'POST' && pathname === '/api/projects') {
        if (activeRun || isCaptureBusy()) {
          sendJson(res, 409, {
            error: isCaptureBusy()
              ? 'Cannot switch projects while a login capture window is open. Save or cancel it first.'
              : 'Cannot switch projects while a test run or flow build is in progress.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const kind = body.kind === 'repo' || body.kind === 'url' ? body.kind : null;
        if (!kind) {
          sendJson(res, 400, { error: 'Field "kind" must be "url" or "repo".' });
          return;
        }
        const name =
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;

        try {
          if (kind === 'url') {
            const url = typeof body.url === 'string' ? body.url : '';
            if (!url.trim()) {
              sendJson(res, 400, { error: 'Field "url" is required for kind "url".' });
              return;
            }
            const result = await createUrlWorkspaceProject({
              url,
              name,
              skipInstall: body.skipInstall === true,
              makeActive: true,
            });
            switchToProject(result.project);
            sendJson(res, 201, {
              project: result.project,
              projects: listProjectSummaries().projects,
              activeProjectId: result.project.id,
              runtimeInstalled: result.runtimeInstalled,
              warnings: result.warnings,
            });
            return;
          }

          const repoPath = typeof body.path === 'string' ? body.path : '';
          if (!repoPath.trim()) {
            sendJson(res, 400, { error: 'Field "path" is required for kind "repo".' });
            return;
          }
          const project = registerLocalRepoProject(repoPath, name, { makeActive: true });
          switchToProject(project);
          sendJson(res, 201, {
            project,
            projects: listProjectSummaries().projects,
            activeProjectId: project.id,
          });
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // POST /api/projects/active (switch the active project)
      if (method === 'POST' && pathname === '/api/projects/active') {
        if (activeRun || isCaptureBusy()) {
          sendJson(res, 409, {
            error: isCaptureBusy()
              ? 'Cannot switch projects while a login capture window is open. Save or cancel it first.'
              : 'Cannot switch projects while a test run or flow build is in progress.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const id = typeof body.id === 'string' ? body.id : '';
        if (!id.trim()) {
          sendJson(res, 400, { error: 'Field "id" is required.' });
          return;
        }
        try {
          const project = setActiveProject(id);
          switchToProject(project);
          sendJson(res, 200, { activeProjectId: project.id, project });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          sendJson(res, message.includes('Unknown project id') ? 404 : 400, { error: message });
        }
        return;
      }

      // PATCH /api/projects/:id (rename or retarget)
      const projectPatchMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (method === 'PATCH' && projectPatchMatch?.[1]) {
        const id = decodeURIComponent(projectPatchMatch[1]);
        const body = await readJsonBody(req);
        const patch: { name?: string; baseURL?: string } = {};
        if (typeof body.name === 'string') patch.name = body.name;
        if (typeof body.baseURL === 'string') patch.baseURL = body.baseURL;
        if (Object.keys(patch).length === 0) {
          sendJson(res, 400, { error: 'Provide "name" and/or "baseURL" to update.' });
          return;
        }
        try {
          const updated = updateRegisteredProject(id, patch);
          if (patch.baseURL !== undefined) {
            const config = loadConfig(updated.projectDir);
            if (config) {
              saveConfig(updated.projectDir, {
                ...config,
                baseURL: validateRemoteUrl(patch.baseURL),
              });
            }
          }
          if (id === currentProjectId) {
            currentProjectDir = updated.projectDir;
          }
          sendJson(res, 200, { project: updated });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          sendJson(res, message.includes('Unknown project id') ? 404 : 400, { error: message });
        }
        return;
      }

      // DELETE /api/projects/:id?deleteFiles=true (URL workspaces only)
      const projectDeleteMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && projectDeleteMatch?.[1]) {
        if (activeRun || isCaptureBusy()) {
          sendJson(res, 409, {
            error: isCaptureBusy()
              ? 'Cannot switch projects while a login capture window is open. Save or cancel it first.'
              : 'Cannot switch projects while a test run or flow build is in progress.',
          });
          return;
        }
        const id = decodeURIComponent(projectDeleteMatch[1]);
        const deleteFiles = url.searchParams.get('deleteFiles') === 'true';
        try {
          const result = removeRegisteredProject(id, { deleteWorkspaceFiles: deleteFiles });
          if (result.nextActiveProjectId) {
            const next = setActiveProject(result.nextActiveProjectId);
            switchToProject(next);
          } else {
            currentProjectId = null;
            currentProjectDir = null;
          }
          sendJson(res, 200, {
            deleted: true,
            deletedFiles: result.deletedFiles,
            ...listProjectSummaries(),
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          sendJson(res, message.includes('Unknown project id') ? 404 : 409, { error: message });
        }
        return;
      }

      // GET /api/project
      if (method === 'GET' && pathname === '/api/project') {
        if (!projectDir) {
          sendJson(res, 200, {
            initialized: false,
            welcome: true,
            detected: null,
            config: null,
            activeProject: null,
            auth: null,
            captureActive: isCaptureBusy(),
            runInProgress: activeRun,
            stats: {
              flowCount: 0,
              totalRuns: 0,
              passedRuns: 0,
              failedRuns: 0,
              tokensUsedOnRuns: 0,
              totalAiCreationTokens: 0,
            },
          });
          return;
        }
        const detected = detectProject(projectDir);
        const config = loadConfig(projectDir);
        const testDir = config?.testDir ?? detected.testDir;
        const flows = listFlows(projectDir, testDir);
        const runs = listRuns(projectDir, 30);
        const passedRuns = runs.filter((r) => r.status === 'passed').length;
        const failedRuns = runs.filter((r) => r.status !== 'passed').length;
        const totalAiCreationTokens = flows.reduce(
          (sum, f) => sum + (f.aiUsage?.totalTokens ?? 0),
          0,
        );

        sendJson(res, 200, {
          initialized: config !== null,
          welcome: false,
          detected,
          config,
          activeProject: getActiveProject(),
          auth: getAuthSessionStatus(projectDir),
          captureActive: isCaptureBusy(),
          runInProgress: activeRun,
          stats: {
            flowCount: flows.length,
            totalRuns: runs.length,
            passedRuns,
            failedRuns,
            tokensUsedOnRuns: 0,
            totalAiCreationTokens,
          },
        });
        return;
      }

      // POST /api/init
      if (method === 'POST' && pathname === '/api/init') {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const body = await readJsonBody(req);
        const result = await execInitProject({
          projectDir,
          baseURL: typeof body.baseURL === 'string' ? body.baseURL : undefined,
          devCommand: typeof body.devCommand === 'string' ? body.devCommand : undefined,
          testDir: typeof body.testDir === 'string' ? body.testDir : undefined,
          force: body.force === true,
          skipInstall: body.skipInstall === true,
          installBrowsers:
            typeof body.installBrowsers === 'boolean' ? body.installBrowsers : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      // GET /api/flows
      if (method === 'GET' && pathname === '/api/flows') {
        if (!projectDir) {
          sendJson(res, 200, { flows: [] });
          return;
        }
        const config = loadConfig(projectDir);
        const testDir = config?.testDir ?? detectProject(projectDir).testDir;
        const flows = listFlows(projectDir, testDir);
        const runs = listRuns(projectDir, 30);

        const enriched = flows.map((flow) => {
          const lastRun =
            runs.find(
              (r) =>
                r.flowSlug === flow.slug ||
                r.flowSlugs?.includes(flow.slug) ||
                r.specFilter === flow.specFile ||
                r.specFilters?.includes(flow.specFile) ||
                r.specFilter === null,
            ) ?? null;
          return {
            ...flow,
            lastRunStatus: lastRun?.status ?? null,
            lastRunAt: lastRun?.finishedAt ?? null,
            lastRunId: lastRun?.runId ?? null,
          };
        });

        sendJson(res, 200, { flows: enriched });
        return;
      }

      // POST /api/flows/create (BYOK AI explorer + Playwright compiler — JSON or SSE)
      if (method === 'POST' && pathname === '/api/flows/create') {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        if (isCaptureBusy()) {
          sendJson(res, 409, {
            error: 'Finish or cancel the open login browser window before building a flow.',
          });
          return;
        }
        if (activeRun) {
          sendJson(res, 409, {
            error: 'Another browser run or flow creation is already in progress.',
          });
          return;
        }

        const body = await readJsonBody(req);
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          sendJson(res, 400, { error: 'Field "prompt" is required.' });
          return;
        }

        const rawProvider = body.provider;
        const provider: AiProviderId | undefined = isAiProviderId(rawProvider)
          ? rawProvider
          : undefined;
        const model = typeof body.model === 'string' ? body.model : undefined;
        const name =
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
        const startPath = typeof body.startPath === 'string' ? body.startPath : undefined;
        const headed = body.headed === true;
        const verify = body.verify !== false;
        const useAuth = body.useAuth !== false;
        let authProfile: string | undefined;
        if (typeof body.authProfile === 'string' && body.authProfile.trim()) {
          try {
            authProfile = assertValidProfile(body.authProfile.trim());
          } catch (err: unknown) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
            return;
          }
        }

        if (name) {
          const config = loadConfig(projectDir);
          const testDir = config?.testDir ?? detectProject(projectDir).testDir;
          const duplicate = findDuplicateFlow(projectDir, name, testDir);
          if (duplicate) {
            sendJson(res, 409, {
              error: `A flow named "${duplicate.name}" (${duplicate.specFile}) already exists. Choose a different flow name.`,
            });
            return;
          }
        }

        const wantsSse =
          url.searchParams.get('stream') === '1' ||
          (req.headers.accept ?? '').includes('text/event-stream');

        activeRun = true;
        if (wantsSse) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });
          const abortController = new AbortController();
          const onClientDisconnect = () => {
            if (!res.writableEnded) abortController.abort();
          };
          res.once('close', onClientDisconnect);
          try {
            const result = await execCreateFlow({
              projectDir,
              prompt,
              name,
              startPath,
              provider,
              model,
              headed,
              verify,
              useAuth,
              authProfile,
              abortSignal: abortController.signal,
              onEvent: (event: CreateFlowEvent) => {
                sendSse(res, event.type, event);
              },
            });
            sendSse(res, 'done', { result });
          } catch (err: unknown) {
            if (!abortController.signal.aborted) {
              sendSse(res, 'error', {
                error: err instanceof Error ? err.message : String(err),
              });
            }
          } finally {
            res.off('close', onClientDisconnect);
            activeRun = false;
            res.end();
          }
          return;
        }

        try {
          const result = await execCreateFlow({
            projectDir,
            prompt,
            name,
            startPath,
            provider,
            model,
            headed,
            verify,
            useAuth,
            authProfile,
          });
          sendJson(res, 200, { result });
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        } finally {
          activeRun = false;
        }
        return;
      }

      // POST /api/flows/:slug/rewrite/preview or /apply
      const rewriteMatch = /^\/api\/flows\/([^/]+)\/rewrite\/(preview|apply)$/.exec(pathname);
      if (method === 'POST' && rewriteMatch?.[1] && rewriteMatch[2]) {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const slug = decodeURIComponent(rewriteMatch[1]);
        const action = rewriteMatch[2];
        try {
          assertValidSlug(slug);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }

        const body = await readJsonBody(req);
        if (action === 'preview') {
          const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
          if (!instruction) {
            sendJson(res, 400, { error: 'Field "instruction" is required.' });
            return;
          }
          const rawProvider = body.provider;
          const provider: AiProviderId | undefined = isAiProviderId(rawProvider)
            ? rawProvider
            : undefined;
          try {
            const preview = await execPreviewRewrite({
              projectDir,
              slug,
              instruction,
              provider,
              model: typeof body.model === 'string' ? body.model : undefined,
            });
            sendJson(res, 200, { preview });
          } catch (err: unknown) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }

        if (isCaptureBusy()) {
          sendJson(res, 409, {
            error: 'Finish or cancel the open login browser window before applying edits.',
          });
          return;
        }
        if (activeRun) {
          sendJson(res, 409, { error: 'Another browser run is already in progress.' });
          return;
        }
        if (typeof body.beforeContent !== 'string' || typeof body.afterContent !== 'string') {
          sendJson(res, 400, { error: 'Fields "beforeContent" and "afterContent" are required.' });
          return;
        }
        const useAuth = body.useAuth !== false;
        activeRun = true;
        try {
          const result = await execApplyRewrite({
            projectDir,
            slug,
            beforeContent: body.beforeContent,
            afterContent: body.afterContent,
            instruction: typeof body.instruction === 'string' ? body.instruction : undefined,
            verify: body.verify !== false,
            useAuth,
            rollbackOnFailure: body.rollbackOnFailure !== false,
          });
          sendJson(res, 200, { result });
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        } finally {
          activeRun = false;
        }
        return;
      }

      // GET /api/flows/:slug, PUT /api/flows/:slug, or DELETE /api/flows/:slug
      const flowMatch = /^\/api\/flows\/([^/]+)$/.exec(pathname);
      if (flowMatch?.[1]) {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const slug = decodeURIComponent(flowMatch[1]);
        try {
          assertValidSlug(slug);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }

        if (method === 'GET') {
          const config = loadConfig(projectDir);
          const testDir = config?.testDir ?? detectProject(projectDir).testDir;
          const flow = listFlows(projectDir, testDir).find((f) => f.slug === slug);
          if (!flow) {
            sendJson(res, 404, { error: `Flow "${slug}" not found.` });
            return;
          }
          const specCode = readFlowSpecCode(projectDir, flow.specFile);
          sendJson(res, 200, { flow, specCode });
          return;
        }

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const config = loadConfig(projectDir);
          const testDir = config?.testDir ?? detectProject(projectDir).testDir;
          const flow = listFlows(projectDir, testDir).find((f) => f.slug === slug);
          if (!flow) {
            sendJson(res, 404, { error: `Flow "${slug}" not found.` });
            return;
          }
          const resolvedRoot = path.resolve(projectDir);
          const resolvedSpec = path.resolve(projectDir, flow.specFile);
          if (!resolvedSpec.startsWith(`${resolvedRoot}${path.sep}`)) {
            sendJson(res, 400, {
              error: `Refusing to write outside project root: ${flow.specFile}`,
            });
            return;
          }

          const mode = body.mode === 'steps' || body.mode === 'code' ? body.mode : null;
          if (!mode) {
            sendJson(res, 400, { error: 'Field "mode" must be "steps" or "code".' });
            return;
          }

          try {
            if (mode === 'steps') {
              const parsedSteps = recordedStepsSchema.safeParse(body.steps);
              if (!parsedSteps.success) {
                const issue = parsedSteps.error.issues[0];
                const loc = issue ? issue.path.join('.') || 'steps' : 'steps';
                const detail = issue?.message ?? 'validation failed';
                sendJson(res, 400, { error: `Invalid steps (${loc}): ${detail}` });
                return;
              }
              const steps = parsedSteps.data as RecordedStep[];
              const testTitle =
                typeof body.testTitle === 'string' && body.testTitle.trim()
                  ? body.testTitle.trim()
                  : (flow.testTitle ?? flow.name);
              const name =
                typeof body.name === 'string' && body.name.trim() ? body.name.trim() : flow.name;
              if (typeof body.name === 'string' && body.name.trim()) {
                const duplicate = findDuplicateFlow(projectDir, name, testDir, slug);
                if (duplicate) {
                  sendJson(res, 409, {
                    error: `A flow named "${duplicate.name}" (${duplicate.specFile}) already exists. Choose a different flow name.`,
                  });
                  return;
                }
              }
              const specCode = compilePlaywrightSpec({
                testTitle,
                prompt: flow.prompt || name,
                steps,
                useAuth: flow.useAuth,
              });
              fs.mkdirSync(path.dirname(resolvedSpec), { recursive: true });
              fs.writeFileSync(resolvedSpec, specCode, 'utf8');
              const now = new Date().toISOString();
              const existingMeta = loadFlow(projectDir, slug);
              const updatedFlow: FlowRecord = {
                ...(existingMeta ?? {
                  schemaVersion: 1,
                  slug,
                  name,
                  prompt: flow.prompt,
                  specFile: flow.specFile,
                  createdAt: now,
                  updatedAt: now,
                  createdBy: 'manual',
                  aiUsage: null,
                }),
                name,
                testTitle,
                steps,
                updatedAt: now,
              };
              saveFlow(projectDir, updatedFlow);
              sendJson(res, 200, { flow: { ...updatedFlow, existsOnDisk: true }, specCode });
              return;
            }

            // mode === 'code': strictly $0 manual edit, no AI involved
            if (typeof body.code !== 'string') {
              sendJson(res, 400, { error: 'Field "code" must be a string.' });
              return;
            }
            const normalizedCode = body.code.endsWith('\n') ? body.code : `${body.code}\n`;
            validateRewrittenSpec(normalizedCode, 'manual');
            fs.mkdirSync(path.dirname(resolvedSpec), { recursive: true });
            fs.writeFileSync(resolvedSpec, normalizedCode, 'utf8');
            const now = new Date().toISOString();
            const existingMeta = loadFlow(projectDir, slug);
            // Hand-edited code means persisted visual steps are stale — clear them
            // so Visual mode never silently overwrites manual code.
            const updatedFlow = existingMeta
              ? { ...existingMeta, updatedAt: now, steps: undefined }
              : { ...flow, updatedAt: now, steps: undefined };
            if (existingMeta) {
              saveFlow(projectDir, updatedFlow);
            }
            sendJson(res, 200, {
              flow: { ...updatedFlow, existsOnDisk: true },
              specCode: normalizedCode,
            });
          } catch (err: unknown) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }

        if (method === 'DELETE') {
          const deleteSpec = url.searchParams.get('deleteSpec') === 'true';
          let testDir: string | undefined;
          if (deleteSpec) {
            const config = loadConfig(projectDir);
            testDir = config?.testDir ?? detectProject(projectDir).testDir;
          }
          const removed = deleteFlow(projectDir, slug, { deleteSpec, testDir });
          if (!removed) {
            sendJson(res, 404, { error: `Flow "${slug}" not found.` });
            return;
          }
          sendJson(res, 200, { deleted: true, slug });
          return;
        }
      }

      // GET /api/runs
      if (method === 'GET' && pathname === '/api/runs') {
        if (!projectDir) {
          sendJson(res, 200, { runs: [] });
          return;
        }
        const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '30', 10);
        const limit =
          Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 30;
        sendJson(res, 200, { runs: listRuns(projectDir, limit) });
        return;
      }

      // POST /api/runs/:runId/drift/preview or /apply ($0 deterministic 1-line UI_DRIFT fix)
      const driftMatch = /^\/api\/runs\/([^/]+)\/drift\/(preview|apply)$/.exec(pathname);
      if (method === 'POST' && driftMatch?.[1] && driftMatch[2]) {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const runId = decodeURIComponent(driftMatch[1]);
        const action = driftMatch[2];
        const body = await readJsonBody(req);
        const rootCauseKey = typeof body.rootCauseKey === 'string' ? body.rootCauseKey : undefined;

        if (action === 'preview') {
          try {
            const preview = previewDriftFix(projectDir, runId, rootCauseKey);
            sendJson(res, 200, { preview });
          } catch (err: unknown) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }

        if (isCaptureBusy()) {
          sendJson(res, 409, {
            error: 'Finish or cancel the open login browser window before applying drift fixes.',
          });
          return;
        }
        if (activeRun) {
          sendJson(res, 409, { error: 'Another browser run is already in progress.' });
          return;
        }
        activeRun = true;
        try {
          const result = await execApplyDrift({
            projectDir,
            runId,
            rootCauseKey,
            verify: body.verify !== false,
          });
          sendJson(res, 200, { result });
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        } finally {
          activeRun = false;
        }
        return;
      }

      // GET /api/runs/:runId
      const runMatch = /^\/api\/runs\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && runMatch?.[1]) {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        const runId = decodeURIComponent(runMatch[1]);
        try {
          const record = loadRun(projectDir, runId);
          if (!record) {
            sendJson(res, 404, { error: `Run "${runId}" not found.` });
            return;
          }
          sendJson(res, 200, { run: record });
          return;
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }
      }

      // POST /api/run (JSON or SSE live stream — $0 tokens)
      if (method === 'POST' && pathname === '/api/run') {
        if (!projectDir) {
          sendJson(res, 409, { error: 'No active project. Add a website or repository first.' });
          return;
        }
        if (isCaptureBusy()) {
          sendJson(res, 409, {
            error: 'Finish or cancel the open login browser window before running tests.',
          });
          return;
        }
        if (activeRun) {
          sendJson(res, 409, { error: 'A test run is already in progress.' });
          return;
        }

        const body = await readJsonBody(req);
        const wantsSse =
          url.searchParams.get('stream') === '1' ||
          (req.headers.accept ?? '').includes('text/event-stream');

        const rawList =
          body.flows !== undefined
            ? body.flows
            : body.targets !== undefined
              ? body.targets
              : undefined;
        let targets: string[] | undefined;
        if (rawList !== undefined) {
          if (
            !Array.isArray(rawList) ||
            rawList.length > 200 ||
            !rawList.every((item) => typeof item === 'string' && item.trim().length > 0)
          ) {
            sendJson(res, 400, {
              error: 'Field "flows" must be an array of non-empty flow slugs or spec paths.',
            });
            return;
          }
          targets = rawList.map((item) => item.trim());
        }

        const target =
          !targets && typeof body.flow === 'string'
            ? body.flow
            : !targets && typeof body.target === 'string'
              ? body.target
              : undefined;
        const headed = body.headed === true;
        const grep = typeof body.grep === 'string' ? body.grep : undefined;
        const baseRef = typeof body.baseRef === 'string' ? body.baseRef : undefined;
        const triageOnFailure = body.triageOnFailure !== false;
        const useAuth = body.useAuth !== false;
        let authProfile: string | undefined;
        if (typeof body.authProfile === 'string' && body.authProfile.trim()) {
          try {
            authProfile = assertValidProfile(body.authProfile.trim());
          } catch (err: unknown) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
            return;
          }
        }

        activeRun = true;
        if (wantsSse) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });
          const abortController = new AbortController();
          const onClientDisconnect = () => {
            if (!res.writableEnded) abortController.abort();
          };
          res.once('close', onClientDisconnect);
          try {
            const run = await execRunTests({
              projectDir,
              target,
              targets,
              headed,
              grep,
              baseRef,
              useAuth,
              authProfile,
              abortSignal: abortController.signal,
              triageOnFailure,
              onEvent: (event: RunnerEvent) => {
                sendSse(res, event.type, event);
              },
            });
            sendSse(res, 'complete', { run });
          } catch (err: unknown) {
            if (!abortController.signal.aborted) {
              sendSse(res, 'error', {
                error: err instanceof Error ? err.message : String(err),
              });
            }
          } finally {
            res.off('close', onClientDisconnect);
            activeRun = false;
            res.end();
          }
          return;
        }

        try {
          const run = await execRunTests({
            projectDir,
            target,
            targets,
            headed,
            grep,
            baseRef,
            useAuth,
            authProfile,
            triageOnFailure,
          });
          sendJson(res, 200, { run });
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        } finally {
          activeRun = false;
        }
        return;
      }

      // GET /api/settings (strictly masked — never returns raw API keys)
      if (method === 'GET' && pathname === '/api/settings') {
        sendJson(res, 200, getPublicSettings(projectDir));
        return;
      }

      // PUT /api/settings
      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        if (body.scope !== undefined && body.scope !== 'global' && body.scope !== 'project') {
          sendJson(res, 400, { error: 'Field "scope" must be "global" or "project".' });
          return;
        }
        try {
          const updated = updateSettings(projectDir, body as UpdateSettingsInput);
          sendJson(res, 200, updated);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      // Unknown /api/* route
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API endpoint: ${method} ${pathname}` });
        return;
      }

      // Static SPA assets
      if (method === 'GET' || method === 'HEAD') {
        serveStaticFile(webDistDir, pathname, res, projectDir ?? 'welcome', version, sessionToken);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (err: unknown) {
      const statusCode =
        typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, statusCode, { error: message });
      } else {
        res.end();
      }
    }
  });

  server.on('close', () => {
    const cap = activeCapture;
    activeCapture = null;
    if (cap) {
      void cap.cancel();
    }
  });

  return { server, sessionToken };
}

export async function startStudioServer(
  options: StudioServerOptions,
): Promise<RunningStudioServer> {
  const { server, sessionToken } = createStudioServer(options);
  const requestedPort = options.port ?? 4100;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const port = addr.port;
  const url = `http://localhost:${port}`;

  return {
    server,
    host: '127.0.0.1',
    port,
    url,
    sessionToken,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
