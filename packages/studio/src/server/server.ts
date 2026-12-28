import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { type AiProviderId, isAiProviderId, loadConfig } from '../core/config.js';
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
  listFlows,
  loadFlow,
  readFlowSpecCode,
  saveFlow,
} from '../core/flows.js';
import { type InitOptions, type InitResult, initProject } from '../core/init.js';
import { type RunnerEvent, type RunTestsOptions, runTests } from '../core/runner.js';
import { listRuns, loadRun, type RunRecord } from '../core/runs.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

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
  projectDir: string;
  port?: number;
  webDistDir?: string;
  version?: string;
  runTestsFn?: (options: RunTestsOptions) => Promise<RunRecord>;
  initProjectFn?: (options: InitOptions) => Promise<InitResult>;
  createFlowFn?: (options: CreateFlowOptions) => Promise<CreateFlowResult>;
  applyDriftFixFn?: (options: DriftFixOptions) => Promise<DriftFixApplyResult>;
  previewRewriteFn?: (options: RewritePreviewOptions) => Promise<RewritePreviewResult>;
  applyRewriteFn?: (options: ApplySpecEditOptions) => Promise<ApplySpecEditResult>;
}

export interface RunningStudioServer {
  server: http.Server;
  host: '127.0.0.1';
  port: number;
  url: string;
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

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return LOCALHOST_ORIGIN_RE.test(origin);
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
): void {
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderFallbackHtml(projectDir, version));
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
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    fs.createReadStream(candidate).pipe(res);
    return;
  }

  // SPA fallback to index.html for client-side routes
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(indexHtmlPath).pipe(res);
}

export function createStudioServer(options: StudioServerOptions): http.Server {
  const projectDir = path.resolve(options.projectDir);
  const webDistDir = options.webDistDir ?? resolveDefaultWebDistDir();
  const version = options.version ?? '0.1.0';
  const execRunTests = options.runTestsFn ?? runTests;
  const execInitProject = options.initProjectFn ?? initProject;
  const execCreateFlow = options.createFlowFn ?? createFlowFromPrompt;
  const execApplyDrift = options.applyDriftFixFn ?? applyDriftFix;
  const execPreviewRewrite = options.previewRewriteFn ?? previewAiRewrite;
  const execApplyRewrite = options.applyRewriteFn ?? applySpecEditWithVerify;

  let activeRun = false;

  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    // Enforce localhost-only Origin on mutating endpoints
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin)) {
      sendJson(res, 403, {
        error: 'Cross-origin requests from non-localhost origins are blocked.',
      });
      return;
    }
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
    }

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, version, projectDir, runInProgress: activeRun });
        return;
      }

      // GET /api/project
      if (method === 'GET' && pathname === '/api/project') {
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
          detected,
          config,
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
        const config = loadConfig(projectDir);
        const testDir = config?.testDir ?? detectProject(projectDir).testDir;
        const flows = listFlows(projectDir, testDir);
        const runs = listRuns(projectDir, 30);

        const enriched = flows.map((flow) => {
          const lastRun =
            runs.find(
              (r) =>
                r.flowSlug === flow.slug || r.specFilter === flow.specFile || r.specFilter === null,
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
        const name = typeof body.name === 'string' ? body.name : undefined;
        const startPath = typeof body.startPath === 'string' ? body.startPath : undefined;
        const headed = body.headed === true;
        const verify = body.verify !== false;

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
              onEvent: (event: CreateFlowEvent) => {
                sendSse(res, event.type, event);
              },
            });
            sendSse(res, 'done', { result });
          } catch (err: unknown) {
            sendSse(res, 'error', {
              error: err instanceof Error ? err.message : String(err),
            });
          } finally {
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

        if (activeRun) {
          sendJson(res, 409, { error: 'Another browser run is already in progress.' });
          return;
        }
        if (typeof body.beforeContent !== 'string' || typeof body.afterContent !== 'string') {
          sendJson(res, 400, { error: 'Fields "beforeContent" and "afterContent" are required.' });
          return;
        }
        activeRun = true;
        try {
          const result = await execApplyRewrite({
            projectDir,
            slug,
            beforeContent: body.beforeContent,
            afterContent: body.afterContent,
            instruction: typeof body.instruction === 'string' ? body.instruction : undefined,
            verify: body.verify !== false,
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
              const specCode = compilePlaywrightSpec({
                testTitle,
                prompt: flow.prompt || name,
                steps,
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
          const removed = deleteFlow(projectDir, slug, { deleteSpec });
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
        const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '30', 10);
        const limit =
          Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 30;
        sendJson(res, 200, { runs: listRuns(projectDir, limit) });
        return;
      }

      // POST /api/runs/:runId/drift/preview or /apply ($0 deterministic 1-line UI_DRIFT fix)
      const driftMatch = /^\/api\/runs\/([^/]+)\/drift\/(preview|apply)$/.exec(pathname);
      if (method === 'POST' && driftMatch?.[1] && driftMatch[2]) {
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
        if (activeRun) {
          sendJson(res, 409, { error: 'A test run is already in progress.' });
          return;
        }

        const body = await readJsonBody(req);
        const wantsSse =
          url.searchParams.get('stream') === '1' ||
          (req.headers.accept ?? '').includes('text/event-stream');

        const target =
          typeof body.flow === 'string'
            ? body.flow
            : typeof body.target === 'string'
              ? body.target
              : undefined;
        const headed = body.headed === true;
        const grep = typeof body.grep === 'string' ? body.grep : undefined;
        const baseRef = typeof body.baseRef === 'string' ? body.baseRef : undefined;
        const triageOnFailure = body.triageOnFailure !== false;

        activeRun = true;
        if (wantsSse) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });
          try {
            const run = await execRunTests({
              projectDir,
              target,
              headed,
              grep,
              baseRef,
              triageOnFailure,
              onEvent: (event: RunnerEvent) => {
                sendSse(res, event.type, event);
              },
            });
            sendSse(res, 'complete', { run });
          } catch (err: unknown) {
            sendSse(res, 'error', {
              error: err instanceof Error ? err.message : String(err),
            });
          } finally {
            activeRun = false;
            res.end();
          }
          return;
        }

        try {
          const run = await execRunTests({
            projectDir,
            target,
            headed,
            grep,
            baseRef,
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
        serveStaticFile(webDistDir, pathname, res, projectDir, version);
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
}

export async function startStudioServer(
  options: StudioServerOptions,
): Promise<RunningStudioServer> {
  const server = createStudioServer(options);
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
