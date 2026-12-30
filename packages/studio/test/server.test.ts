import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveAuthCapture } from '../src/ai/auth-capture.js';
import { saveAuthStorageState } from '../src/core/auth-store.js';
import { DEFAULT_MODELS, saveConfig } from '../src/core/config.js';
import { saveFlow } from '../src/core/flows.js';
import { type RunRecord, saveRun } from '../src/core/runs.js';
import {
  type RegisteredProjectSummary,
  type RunningStudioServer,
  startStudioServer,
} from '../src/server/server.js';

const tempDirs: string[] = [];
const activeServers: RunningStudioServer[] = [];
const originalHome = process.env.HEALGATE_HOME;

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-studio-'));
  tempDirs.push(dir);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-home-'));
  tempDirs.push(home);
  process.env.HEALGATE_HOME = home;
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'studio-test-app',
      scripts: { dev: 'next dev' },
      dependencies: { next: '16.0.0' },
      devDependencies: { typescript: '5.9.0' },
    }),
    'utf8',
  );
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'tests', 'login.spec.ts'),
    "import { test } from '@playwright/test';\ntest('login', async () => {});\n",
    'utf8',
  );
  saveConfig(dir, {
    schemaVersion: 1,
    framework: 'next',
    packageManager: 'npm',
    baseURL: 'http://localhost:3000',
    devCommand: 'npm run dev',
    testDir: 'tests',
    playwrightConfig: 'playwright.config.ts',
    defaultProvider: 'openai',
    defaultModel: DEFAULT_MODELS.openai,
  });
  saveFlow(dir, {
    schemaVersion: 1,
    slug: 'login',
    name: 'Login Flow',
    prompt: 'Sign in with demo credentials',
    specFile: 'tests/login.spec.ts',
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    createdBy: 'ai',
    aiUsage: {
      provider: 'openai',
      model: 'gpt-4o',
      inputTokens: 900,
      outputTokens: 200,
      totalTokens: 1100,
      recordedAt: '2026-12-28T00:00:00.000Z',
    },
  });
  return dir;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
  if (originalHome === undefined) delete process.env.HEALGATE_HOME;
  else process.env.HEALGATE_HOME = originalHome;
});

function api(srv: RunningStudioServer, url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Healgate-Session': srv.sessionToken,
      ...(init?.headers ?? {}),
    },
  });
}

interface RawResponse {
  status: number;
  body: string;
}

function rawRequest(
  srv: RunningStudioServer,
  options: { path: string; method?: string; headers?: Record<string, string>; body?: string },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: srv.port,
        path: options.path,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe('local Studio HTTP/SSE API server', () => {
  it('binds strictly to 127.0.0.1, serves project/flows/masked settings, and blocks cross-origin requests', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);
    expect(srv.host).toBe('127.0.0.1');

    // Cross-origin request must be blocked with 403
    const evil = await api(srv, `${srv.url}/api/settings`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evil.status).toBe(403);

    // GET /api/project
    const projRes = await api(srv, `${srv.url}/api/project`);
    expect(projRes.status).toBe(200);
    const proj = (await projRes.json()) as {
      initialized: boolean;
      stats: { flowCount: number; tokensUsedOnRuns: number; totalAiCreationTokens: number };
    };
    expect(proj.initialized).toBe(true);
    expect(proj.stats.flowCount).toBe(1);
    expect(proj.stats.tokensUsedOnRuns).toBe(0);
    expect(proj.stats.totalAiCreationTokens).toBe(1100);

    // GET /api/flows and /api/flows/login
    const flowsRes = await api(srv, `${srv.url}/api/flows`);
    const flowsData = (await flowsRes.json()) as { flows: Array<{ slug: string }> };
    expect(flowsData.flows.map((f) => f.slug)).toEqual(['login']);

    const detailRes = await api(srv, `${srv.url}/api/flows/login`);
    const detail = (await detailRes.json()) as { specCode: string };
    expect(detail.specCode).toContain("test('login'");

    // PUT /api/settings stores key and never echoes raw secret
    const rawSecret = 'sk-server-test-secret-abcdef9999';
    const putRes = await api(srv, `${srv.url}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultProvider: 'google',
        apiKeys: { openai: rawSecret },
      }),
    });
    expect(putRes.status).toBe(200);
    const putText = await putRes.text();
    expect(putText).not.toContain(rawSecret);
    expect(putText).toContain('sk-...9999');
    expect(putText).toContain('"defaultProvider":"google"');
  });

  it('streams live SSE events from POST /api/run at 0 tokens and serves static web assets', async () => {
    const dir = makeTempProject();
    const webDir = path.join(dir, 'mock-web');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, 'index.html'), '<h1>healgate UI</h1>', 'utf8');

    const mockRun: RunRecord = {
      schemaVersion: 1,
      runId: 'run-sse-test-1',
      startedAt: '2026-12-28T00:00:00.000Z',
      finishedAt: '2026-12-28T00:00:01.000Z',
      durationMs: 1000,
      status: 'passed',
      exitCode: 0,
      tokensUsed: 0,
      flowSlug: 'login',
      specFilter: 'tests/login.spec.ts',
      command: 'playwright test tests/login.spec.ts',
      testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
      outputTail: '1 passed (1.0s)',
      triage: null,
    };

    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      webDistDir: webDir,
      runTestsFn: async ({ onEvent }) => {
        onEvent?.({ type: 'start', timestamp: mockRun.startedAt });
        onEvent?.({ type: 'stdout', timestamp: mockRun.startedAt, chunk: '1 passed (1.0s)\n' });
        onEvent?.({ type: 'done', timestamp: mockRun.finishedAt, run: mockRun });
        return mockRun;
      },
    });
    activeServers.push(srv);

    // Static SPA served cleanly
    const htmlRes = await fetch(`${srv.url}/`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('healgate UI');

    // SSE stream
    const sseRes = await api(srv, `${srv.url}/api/run?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ flow: 'login' }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const sseBody = await sseRes.text();
    expect(sseBody).toContain('event: start');
    expect(sseBody).toContain('event: stdout');
    expect(sseBody).toContain('event: complete');
    expect(sseBody).toContain('"tokensUsed":0');
  });

  it('deletes untracked specs through DELETE /api/flows/:slug?deleteSpec=true (B3)', async () => {
    const dir = makeTempProject();
    fs.writeFileSync(
      path.join(dir, 'tests', 'untracked.spec.ts'),
      "import { test } from '@playwright/test';\ntest('untracked', async () => {});\n",
      'utf8',
    );
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const missing = await api(srv, `${srv.url}/api/flows/untracked`);
    expect(missing.status).toBe(200);
    const listed = (await missing.json()) as { flow: { slug: string; specFile: string } };
    expect(listed.flow.slug).toBe('untracked');

    const deleted = await api(srv, `${srv.url}/api/flows/untracked?deleteSpec=true`, {
      method: 'DELETE',
    });
    expect(deleted.status).toBe(200);
    expect(fs.existsSync(path.join(dir, 'tests', 'untracked.spec.ts'))).toBe(false);

    const again = await api(srv, `${srv.url}/api/flows/untracked?deleteSpec=true`, {
      method: 'DELETE',
    });
    expect(again.status).toBe(404);
  });

  it('streams POST /api/flows/create SSE progress and returns compiled flow result', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      createFlowFn: async ({ prompt, onEvent }) => {
        onEvent?.({ type: 'status', timestamp: '2026-12-28T00:00:00.000Z', message: 'Exploring' });
        return {
          flow: {
            schemaVersion: 1,
            slug: 'signup',
            name: 'Signup',
            prompt,
            specFile: 'tests/signup.spec.ts',
            createdAt: '2026-12-28T00:00:00.000Z',
            updatedAt: '2026-12-28T00:00:00.000Z',
            createdBy: 'ai',
            aiUsage: null,
          },
          specCode: '// compiled',
          stepsCount: 3,
          verified: true,
          verificationRun: null,
          summary: 'Verified signup flow',
        };
      },
    });
    activeServers.push(srv);

    const res = await api(srv, `${srv.url}/api/flows/create?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ prompt: 'Sign up new user' }),
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('event: status');
    expect(body).toContain('event: done');
    expect(body).toContain('"slug":"signup"');
  });

  it('PUT /api/flows/:slug with mode "steps" recompiles the spec and persists steps at $0', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const steps = [
      { kind: 'goto', path: '/' },
      { kind: 'clickRole', role: 'button', name: 'Sign in' },
      { kind: 'assertVisibleText', text: 'Welcome' },
    ];
    const putRes = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'steps', steps }),
    });
    expect(putRes.status).toBe(200);
    const data = (await putRes.json()) as {
      flow: { slug: string; steps?: typeof steps; testTitle?: string; updatedAt: string };
      specCode: string;
    };
    expect(data.flow.slug).toBe('login');
    expect(data.flow.steps).toEqual(steps);
    expect(data.flow.testTitle).toBe('Login Flow');
    expect(data.specCode).toContain('await page.goto("/");');
    expect(data.specCode).toContain('await page.getByRole("button", { name: "Sign in" }).click();');
    expect(data.specCode).toContain('await expect(page.getByText("Welcome")).toBeVisible();');

    const onDisk = fs.readFileSync(path.join(dir, 'tests', 'login.spec.ts'), 'utf8');
    expect(onDisk).toBe(data.specCode);

    const meta = JSON.parse(
      fs.readFileSync(path.join(dir, '.healgate', 'flows', 'login.json'), 'utf8'),
    ) as { steps?: typeof steps; updatedAt: string };
    expect(meta.steps).toEqual(steps);
    expect(meta.updatedAt).not.toBe('2026-12-28T00:00:00.000Z');

    // Invalid steps (non-relative path or whitespace-only name) are rejected without writing
    const badRes = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'steps',
        steps: [{ kind: 'goto', path: 'https://evil.example' }],
      }),
    });
    expect(badRes.status).toBe(400);

    const blankRes = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'steps',
        steps: [{ kind: 'clickRole', role: 'button', name: '   ' }],
      }),
    });
    expect(blankRes.status).toBe(400);
  });

  it('PUT /api/flows/:slug with mode "code" saves valid TS, rejects unsafe code, and clears stale steps', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    // Seed stale visual steps into the metadata first
    saveFlow(dir, {
      schemaVersion: 1,
      slug: 'login',
      name: 'Login Flow',
      prompt: 'Sign in with demo credentials',
      specFile: 'tests/login.spec.ts',
      steps: [{ kind: 'goto', path: '/' }],
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
      createdBy: 'ai',
      aiUsage: null,
    });

    const validCode = [
      "import { expect, test } from '@playwright/test';",
      '',
      "test('login hand-edited', async ({ page }) => {",
      "  await page.goto('/login');",
      "  await expect(page.getByRole('heading', { name: 'Login' })).toBeVisible();",
      '});',
      '',
    ].join('\n');
    const putRes = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'code', code: validCode }),
    });
    expect(putRes.status).toBe(200);
    const data = (await putRes.json()) as {
      flow: { slug: string; steps?: unknown };
      specCode: string;
    };
    expect(data.specCode).toBe(validCode);
    expect('steps' in data.flow).toBe(false);

    const onDisk = fs.readFileSync(path.join(dir, 'tests', 'login.spec.ts'), 'utf8');
    expect(onDisk).toBe(validCode);

    const metaRaw = fs.readFileSync(path.join(dir, '.healgate', 'flows', 'login.json'), 'utf8');
    expect(metaRaw).not.toContain('"steps"');

    const beforeUnsafe = fs.readFileSync(path.join(dir, 'tests', 'login.spec.ts'), 'utf8');

    const unsafeChildProcess = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'code',
        code: "import { execSync } from 'child_process';\nimport { test } from '@playwright/test';\ntest('bad', () => { execSync('rm -rf /'); });\n",
      }),
    });
    expect(unsafeChildProcess.status).toBe(400);

    const unsafeEval = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'code',
        code: "import { test } from '@playwright/test';\ntest('bad', () => { eval('1+1'); });\n",
      }),
    });
    expect(unsafeEval.status).toBe(400);

    const emptyCodeRes = await api(srv, `${srv.url}/api/flows/login`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'code', code: '   ' }),
    });
    expect(emptyCodeRes.status).toBe(400);
    expect(await emptyCodeRes.text()).toContain('Playwright spec cannot be empty');

    const afterUnsafe = fs.readFileSync(path.join(dir, 'tests', 'login.spec.ts'), 'utf8');
    expect(afterUnsafe).toBe(beforeUnsafe);
  });

  it('auto-registers the startup project and serves the multi-project registry', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const listRes = await api(srv, `${srv.url}/api/projects`);
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      activeProjectId: string | null;
      projects: RegisteredProjectSummary[];
    };
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]?.kind).toBe('repo');
    expect(list.projects[0]?.exists).toBe(true);
    expect(list.activeProjectId).toBe(list.projects[0]?.id);

    const projRes = await api(srv, `${srv.url}/api/project`);
    const proj = (await projRes.json()) as { activeProject: RegisteredProjectSummary | null };
    expect(proj.activeProject?.id).toBe(list.projects[0]?.id);
    expect(proj.activeProject?.kind).toBe('repo');
  });

  it('POST /api/projects creates URL workspaces and repo entries, then switching redirects all APIs', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    // Create a URL workspace project
    const urlRes = await api(srv, `${srv.url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'url', url: 'https://promehedi.com', skipInstall: true }),
    });
    expect(urlRes.status).toBe(201);
    const urlData = (await urlRes.json()) as {
      project: RegisteredProjectSummary;
      activeProjectId: string;
    };
    expect(urlData.project.kind).toBe('url');
    expect(urlData.activeProjectId).toBe(urlData.project.id);
    expect(fs.existsSync(urlData.project.projectDir)).toBe(true);

    // Active project switched — GET /api/project reflects the URL workspace without restart
    const projRes = await api(srv, `${srv.url}/api/project`);
    const proj = (await projRes.json()) as {
      activeProject: RegisteredProjectSummary | null;
      detected: { framework: string; name: string } | null;
    };
    expect(proj.activeProject?.id).toBe(urlData.project.id);
    expect(proj.detected?.framework).toBe('generic');
    expect(proj.detected?.name).toBe(urlData.project.id);

    // Switch back to the repo project
    const repoEntryRes = await api(srv, `${srv.url}/api/projects`);
    const repoList = (await repoEntryRes.json()) as { projects: RegisteredProjectSummary[] };
    const repoProject = repoList.projects.find((p) => p.kind === 'repo');
    expect(repoProject).toBeDefined();

    const switchRes = await api(srv, `${srv.url}/api/projects/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: repoProject?.id }),
    });
    expect(switchRes.status).toBe(200);

    const flowsRes = await api(srv, `${srv.url}/api/flows`);
    const flowsData = (await flowsRes.json()) as { flows: Array<{ slug: string }> };
    expect(flowsData.flows.map((f) => f.slug)).toEqual(['login']);

    // Unknown project id → 404
    const unknownRes = await api(srv, `${srv.url}/api/projects/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'does-not-exist' }),
    });
    expect(unknownRes.status).toBe(404);

    // Invalid URL rejected with 400
    const badUrlRes = await api(srv, `${srv.url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'url', url: 'file:///etc/passwd' }),
    });
    expect(badUrlRes.status).toBe(400);
  });

  it('PATCH /api/projects/:id retargets baseURL in registry + .healgate/config.json', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const list = (await (await api(srv, `${srv.url}/api/projects`)).json()) as {
      projects: RegisteredProjectSummary[];
    };
    const id = list.projects[0]?.id;
    expect(id).toBeDefined();

    const patchRes = await api(srv, `${srv.url}/api/projects/${encodeURIComponent(id ?? '')}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed App', baseURL: 'https://staging.myapp.com/' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { project: RegisteredProjectSummary };
    expect(patched.project.name).toBe('Renamed App');
    expect(patched.project.baseURL).toBe('https://staging.myapp.com');

    const configRaw = fs.readFileSync(path.join(dir, '.healgate', 'config.json'), 'utf8');
    expect(configRaw).toContain('"https://staging.myapp.com"');
  });

  it('DELETE /api/projects/:id guards the last project and only deletes URL workspace files', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    // Cannot delete the only remaining project
    const list = (await (await api(srv, `${srv.url}/api/projects`)).json()) as {
      activeProjectId: string | null;
      projects: RegisteredProjectSummary[];
    };
    const onlyId = list.projects[0]?.id ?? '';
    const lastRes = await api(srv, `${srv.url}/api/projects/${encodeURIComponent(onlyId)}`, {
      method: 'DELETE',
    });
    expect(lastRes.status).toBe(409);

    // Add a URL workspace, delete it with files, and confirm auto-switch back to repo
    const urlRes = await api(srv, `${srv.url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'url', url: 'https://temp.example.com', skipInstall: true }),
    });
    expect(urlRes.status).toBe(201);
    const urlData = (await urlRes.json()) as { project: RegisteredProjectSummary };

    const deleteRes = await api(
      srv,
      `${srv.url}/api/projects/${encodeURIComponent(urlData.project.id)}?deleteFiles=true`,
      { method: 'DELETE' },
    );
    expect(deleteRes.status).toBe(200);
    const deleteData = (await deleteRes.json()) as {
      deleted: boolean;
      deletedFiles: boolean;
      activeProjectId: string | null;
    };
    expect(deleteData.deletedFiles).toBe(true);
    expect(fs.existsSync(urlData.project.projectDir)).toBe(false);
    expect(deleteData.activeProjectId).toBe(onlyId);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it('rejects duplicate flow names with HTTP 409 on POST /api/flows/create and PUT /api/flows/:slug', async () => {
    const dir = makeTempProject();
    let createInvoked = false;
    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      createFlowFn: async () => {
        createInvoked = true;
        throw new Error('Should not run when duplicate name is rejected');
      },
    });
    activeServers.push(srv);

    // "login" already exists in makeTempProject() as tests/login.spec.ts ("Login")
    const dupCreateRes = await api(srv, `${srv.url}/api/flows/create?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ name: 'LOGIN', prompt: 'Log in to app' }),
    });
    expect(dupCreateRes.status).toBe(409);
    const dupCreateData = (await dupCreateRes.json()) as { error: string };
    expect(dupCreateData.error).toMatch(/already exists/i);
    expect(createInvoked).toBe(false);

    // Create a second spec on disk and try renaming it to "Login" via PUT
    fs.writeFileSync(
      path.join(dir, 'tests', 'checkout.spec.ts'),
      "import { test } from '@playwright/test';\ntest('checkout', async () => {});\n",
      'utf8',
    );
    const dupRenameRes = await api(srv, `${srv.url}/api/flows/checkout`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'steps',
        name: 'login',
        steps: [{ kind: 'goto', path: '/' }],
      }),
    });
    expect(dupRenameRes.status).toBe(409);
    const dupRenameData = (await dupRenameRes.json()) as { error: string };
    expect(dupRenameData.error).toMatch(/already exists/i);
  });

  it('handles full auth capture lifecycle, enforces 409 mutex locks, never leaks secrets, and cleans up on close', async () => {
    const dir = makeTempProject();
    const secretVal = 'AUTH_COOKIE_SECRET_DO_NOT_LEAK_42';
    let open = false;
    const cancelSpy = vi.fn(async () => {
      open = false;
    });

    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      startAuthCaptureFn: async ({ projectDir, startPath, profile = 'default' }) => {
        open = true;
        const capture: ActiveAuthCapture = {
          projectDir,
          profile,
          targetUrl: `http://localhost:3000${startPath ?? '/'}`,
          startedAt: '2026-12-30T00:00:00.000Z',
          isOpen: () => open,
          getCurrentUrl: () => 'http://localhost:3000/dashboard',
          save: async () => {
            open = false;
            return saveAuthStorageState(
              projectDir,
              {
                cookies: [
                  {
                    name: 'session_token',
                    value: secretVal,
                    domain: 'localhost',
                    path: '/',
                    expires: Math.floor(Date.now() / 1000) + 3600,
                    httpOnly: true,
                    secure: false,
                    sameSite: 'Lax',
                  },
                ],
                origins: [],
              },
              profile,
            );
          },
          cancel: cancelSpy,
        };
        return capture;
      },
    });
    activeServers.push(srv);

    // 1. Initial status: unconfigured
    const initial = (await (await api(srv, `${srv.url}/api/auth`)).json()) as {
      session: { configured: boolean };
      capture: { active: boolean };
    };
    expect(initial.session.configured).toBe(false);
    expect(initial.capture.active).toBe(false);

    // 2. Start capture
    const startRes = await api(srv, `${srv.url}/api/auth/capture/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startPath: '/login' }),
    });
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as {
      capture: { active: boolean; targetUrl: string; currentUrl: string };
    };
    expect(started.capture.active).toBe(true);
    expect(started.capture.targetUrl).toBe('http://localhost:3000/login');

    // 3. Mutex: duplicate start, run, flow create, and project switch all return 409
    expect(
      (
        await api(srv, `${srv.url}/api/auth/capture/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await api(srv, `${srv.url}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await api(srv, `${srv.url}/api/flows/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'test' }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await api(srv, `${srv.url}/api/projects/active`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'anything' }),
        })
      ).status,
    ).toBe(409);

    // 4. Save capture -> returns public metadata only (zero secrets!)
    const saveRes = await api(srv, `${srv.url}/api/auth/capture/save`, { method: 'POST' });
    expect(saveRes.status).toBe(200);
    const saveText = await saveRes.text();
    expect(saveText).not.toContain(secretVal);
    expect(saveText).not.toContain('session_token');
    const saved = JSON.parse(saveText) as {
      session: { configured: boolean; cookieCount: number };
      capture: { active: boolean };
    };
    expect(saved.session.configured).toBe(true);
    expect(saved.session.cookieCount).toBe(1);
    expect(saved.capture.active).toBe(false);

    // 5. GET /api/project exposes auth metadata with zero secrets
    const projText = await (await api(srv, `${srv.url}/api/project`)).text();
    expect(projText).not.toContain(secretVal);
    const proj = JSON.parse(projText) as { auth: { configured: boolean; cookieCount: number } };
    expect(proj.auth.configured).toBe(true);
    expect(proj.auth.cookieCount).toBe(1);

    // 6. DELETE /api/auth clears saved session
    const delRes = await api(srv, `${srv.url}/api/auth`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { cleared: boolean; session: { configured: boolean } };
    expect(delData.cleared).toBe(true);
    expect(delData.session.configured).toBe(false);

    // 7. Open capture is automatically cancelled when the Studio server closes
    const startAgain = await api(srv, `${srv.url}/api/auth/capture/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(startAgain.status).toBe(200);
    await srv.close();
    activeServers.pop();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards useAuth flag from POST /api/run and POST /api/flows/create', async () => {
    const dir = makeTempProject();
    const seenRunUseAuth: Array<boolean | undefined> = [];
    const seenCreateUseAuth: Array<boolean | undefined> = [];

    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      runTestsFn: async (opts) => {
        seenRunUseAuth.push(opts.useAuth);
        return {
          schemaVersion: 1,
          runId: 'run-auth-fwd',
          startedAt: '2026-12-30T00:00:00.000Z',
          finishedAt: '2026-12-30T00:00:01.000Z',
          durationMs: 100,
          status: 'passed',
          exitCode: 0,
          tokensUsed: 0,
          flowSlug: null,
          specFilter: null,
          command: 'playwright test',
          testCounts: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0 },
          outputTail: '',
          triage: null,
        };
      },
      createFlowFn: async (opts) => {
        seenCreateUseAuth.push(opts.useAuth);
        return {
          flow: {
            schemaVersion: 1,
            slug: 'pub',
            name: 'Pub',
            prompt: opts.prompt,
            specFile: 'tests/pub.spec.ts',
            createdAt: '2026-12-30T00:00:00.000Z',
            updatedAt: '2026-12-30T00:00:00.000Z',
            createdBy: 'ai',
            aiUsage: null,
          },
          specCode: '// ok',
          stepsCount: 1,
          verified: true,
          verificationRun: null,
          summary: 'ok',
        };
      },
    });
    activeServers.push(srv);

    await api(srv, `${srv.url}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    await api(srv, `${srv.url}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useAuth: false }),
    });
    await api(srv, `${srv.url}/api/flows/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'test public page', useAuth: false }),
    });

    expect(seenRunUseAuth).toEqual([true, false]);
    expect(seenCreateUseAuth).toEqual([false]);
  });
});

describe('S1 studio server hardening', () => {
  it('rejects Host headers that are not this server localhost binding (DNS rebinding)', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const rebound = await rawRequest(srv, {
      path: '/api/health',
      headers: { Host: 'attacker.example' },
    });
    expect(rebound.status).toBe(403);

    const siblingPort = await rawRequest(srv, {
      path: '/api/health',
      headers: { Host: `localhost:${srv.port + 1}` },
    });
    expect(siblingPort.status).toBe(403);

    const byName = await rawRequest(srv, {
      path: '/api/health',
      headers: { Host: `localhost:${srv.port}` },
    });
    expect(byName.status).toBe(200);

    const byIp = await rawRequest(srv, {
      path: '/api/health',
      headers: { Host: `127.0.0.1:${srv.port}` },
    });
    expect(byIp.status).toBe(200);
  });

  it('blocks cross-port localhost origins on mutating API calls even with a valid token', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const probe = await fetch(`${srv.url}/api/auth/capture/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
        'X-Healgate-Session': srv.sessionToken,
      },
      body: '{}',
    });
    expect(probe.status).toBe(403);

    const samePort = await api(srv, `${srv.url}/api/auth/capture/cancel`, {
      method: 'POST',
      headers: { Origin: `http://localhost:${srv.port}` },
      body: '{}',
    });
    expect(samePort.status).toBe(200);
    expect(samePort.headers.get('access-control-allow-origin')).toBe(
      `http://localhost:${srv.port}`,
    );
    expect(samePort.headers.get('access-control-allow-headers')).toContain('X-Healgate-Session');
    expect(samePort.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

    const badScope = await api(srv, `${srv.url}/api/settings`, {
      method: 'PUT',
      body: JSON.stringify({ scope: 'bogus', apiKeys: { openai: 'sk-test' } }),
    });
    expect(badScope.status).toBe(400);
  });

  it('requires the per-launch session token on mutating API calls', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const missing = await fetch(`${srv.url}/api/auth/capture/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(missing.status).toBe(403);

    const wrong = await fetch(`${srv.url}/api/auth/capture/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Healgate-Session': 'not-the-token' },
      body: '{}',
    });
    expect(wrong.status).toBe(403);

    const valid = await api(srv, `${srv.url}/api/auth/capture/cancel`, {
      method: 'POST',
      body: '{}',
    });
    expect(valid.status).toBe(200);
    const health = await fetch(`${srv.url}/api/health`);
    expect(health.status).toBe(200);
  });

  it('sends nosniff, frame-deny, and referrer-policy headers on every response', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    for (const reqPath of ['/api/health', '/']) {
      const res = await fetch(`${srv.url}${reqPath}`);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    }
  });

  it('injects the per-launch session token into served HTML', async () => {
    const dir = makeTempProject();
    const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'healgate-webdist-'));
    tempDirs.push(webDir);
    fs.writeFileSync(
      path.join(webDir, 'index.html'),
      '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>healgate UI</title></head><body></body></html>',
      'utf8',
    );
    const srv = await startStudioServer({ projectDir: dir, port: 0, webDistDir: webDir });
    activeServers.push(srv);

    const res = await fetch(`${srv.url}/`);
    const html = await res.text();
    const scriptTag = `<script>window.__HEALGATE_SESSION_TOKEN__="${srv.sessionToken}";</script>`;
    expect(html).toContain(scriptTag);
    expect(html.indexOf(scriptTag)).toBeLessThan(html.indexOf('<title>'));
  });

  it('allows the vite dev origin only when HEALGATE_STUDIO_DEV_ORIGIN is set', async () => {
    const dir = makeTempProject();
    const srv = await startStudioServer({ projectDir: dir, port: 0 });
    activeServers.push(srv);

    const previousDevOrigin = process.env.HEALGATE_STUDIO_DEV_ORIGIN;
    const devRequest = () =>
      rawRequest(srv, {
        path: '/api/auth/capture/cancel',
        method: 'POST',
        headers: {
          Host: 'localhost:5173',
          Origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
        },
        body: '{}',
      });

    try {
      expect((await devRequest()).status).toBe(403);
      expect(
        (
          await rawRequest(srv, {
            path: '/api/health',
            headers: { Host: 'localhost:5173' },
          })
        ).status,
      ).toBe(403);
    } finally {
      if (previousDevOrigin === undefined) delete process.env.HEALGATE_STUDIO_DEV_ORIGIN;
      else process.env.HEALGATE_STUDIO_DEV_ORIGIN = previousDevOrigin;
    }

    process.env.HEALGATE_STUDIO_DEV_ORIGIN = 'http://localhost:5173';
    try {
      expect(
        (
          await rawRequest(srv, {
            path: '/api/health',
            headers: { Host: 'localhost:5173' },
          })
        ).status,
      ).toBe(200);

      expect((await devRequest()).status).toBe(200);

      expect(
        (
          await rawRequest(srv, {
            path: '/api/auth/capture/cancel',
            method: 'POST',
            headers: {
              Host: 'localhost:5173',
              Origin: 'http://localhost:3000',
              'Content-Type': 'application/json',
            },
            body: '{}',
          })
        ).status,
      ).toBe(403);
    } finally {
      if (previousDevOrigin === undefined) delete process.env.HEALGATE_STUDIO_DEV_ORIGIN;
      else process.env.HEALGATE_STUDIO_DEV_ORIGIN = previousDevOrigin;
    }
  });

  it('POST /api/run forwards multi-flow targets, rejects invalid flows payloads, and GET /api/flows matches batch lastRun', async () => {
    const dir = makeTempProject();
    fs.writeFileSync(
      path.join(dir, 'tests', 'checkout.spec.ts'),
      "import { test } from '@playwright/test';\ntest('checkout', async () => {});\n",
      'utf8',
    );
    let receivedTargets: string[] | undefined;

    const srv = await startStudioServer({
      projectDir: dir,
      port: 0,
      runTestsFn: async (opts) => {
        receivedTargets = opts.targets;
        const record: RunRecord = {
          schemaVersion: 1,
          runId: 'run-2026-12-31-batch',
          startedAt: '2026-12-31T00:00:00.000Z',
          finishedAt: '2026-12-31T00:00:01.000Z',
          durationMs: 1000,
          status: 'passed',
          exitCode: 0,
          tokensUsed: 0,
          flowSlug: null,
          flowSlugs: ['login', 'checkout'],
          specFilter: 'tests/login.spec.ts, tests/checkout.spec.ts',
          specFilters: ['tests/login.spec.ts', 'tests/checkout.spec.ts'],
          command: 'playwright test tests/login.spec.ts tests/checkout.spec.ts',
          testCounts: { total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0 },
          outputTail: '  2 passed (1.0s)\n',
          triage: null,
        };
        saveRun(dir, record);
        return record;
      },
    });
    activeServers.push(srv);

    const badPayload = await api(srv, `${srv.url}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flows: 'login' }),
    });
    expect(badPayload.status).toBe(400);

    const badItem = await api(srv, `${srv.url}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flows: ['login', '   '] }),
    });
    expect(badItem.status).toBe(400);

    const batchRes = await api(srv, `${srv.url}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flows: ['login', 'checkout'] }),
    });
    expect(batchRes.status).toBe(200);
    expect(receivedTargets).toEqual(['login', 'checkout']);

    const flowsRes = await api(srv, `${srv.url}/api/flows`);
    expect(flowsRes.status).toBe(200);
    const flowsData = (await flowsRes.json()) as {
      flows: Array<{ slug: string; lastRunStatus: string | null; lastRunId: string | null }>;
    };
    const loginFlow = flowsData.flows.find((f) => f.slug === 'login');
    const checkoutFlow = flowsData.flows.find((f) => f.slug === 'checkout');
    expect(loginFlow?.lastRunStatus).toBe('passed');
    expect(loginFlow?.lastRunId).toBe('run-2026-12-31-batch');
    expect(checkoutFlow?.lastRunStatus).toBe('passed');
    expect(checkoutFlow?.lastRunId).toBe('run-2026-12-31-batch');
  });
});
