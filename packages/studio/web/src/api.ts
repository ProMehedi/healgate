import type {
  AiProviderId,
  AuthStatusResponse,
  FlowItem,
  ProjectOverview,
  ProjectsListResponse,
  PublicSettings,
  RecordedStep,
  RegisteredProject,
  RegisteredProjectSummary,
  RunRecord,
  SettingsScope,
} from './types';

declare global {
  interface Window {
    __HEALGATE_SESSION_TOKEN__?: string;
  }
}

function sessionHeaders(): Record<string, string> {
  const token = typeof window !== 'undefined' ? window.__HEALGATE_SESSION_TOKEN__ : undefined;
  return token ? { 'X-Healgate-Session': token } : {};
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...sessionHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function fetchProject(): Promise<ProjectOverview> {
  return requestJson<ProjectOverview>('/api/project');
}

export function fetchProjects(): Promise<ProjectsListResponse> {
  return requestJson<ProjectsListResponse>('/api/projects');
}

export interface AddUrlProjectResult {
  project: RegisteredProject;
  projects: RegisteredProjectSummary[];
  activeProjectId: string;
  runtimeInstalled?: boolean;
  warnings?: string[];
}

export interface AddRepoProjectResult {
  project: RegisteredProject;
  projects: RegisteredProjectSummary[];
  activeProjectId: string;
}

export function addUrlProjectApi(body: {
  url: string;
  name?: string;
  skipInstall?: boolean;
}): Promise<AddUrlProjectResult> {
  return requestJson<AddUrlProjectResult>('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ kind: 'url', ...body }),
  });
}

export function addRepoProjectApi(body: {
  path: string;
  name?: string;
}): Promise<AddRepoProjectResult> {
  return requestJson<AddRepoProjectResult>('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ kind: 'repo', ...body }),
  });
}

export function switchProjectApi(
  id: string,
): Promise<{ activeProjectId: string; project: RegisteredProject }> {
  return requestJson('/api/projects/active', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
}

export function updateProjectApi(
  id: string,
  patch: { name?: string; baseURL?: string },
): Promise<{ project: RegisteredProject }> {
  return requestJson(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteProjectApi(
  id: string,
  deleteFiles = false,
): Promise<{
  deleted: boolean;
  deletedFiles: boolean;
  activeProjectId: string | null;
  projects: RegisteredProjectSummary[];
}> {
  return requestJson(
    `/api/projects/${encodeURIComponent(id)}?deleteFiles=${deleteFiles ? 'true' : 'false'}`,
    { method: 'DELETE' },
  );
}

export function initProjectApi(body?: {
  baseURL?: string;
  devCommand?: string;
  skipInstall?: boolean;
}): Promise<unknown> {
  return requestJson('/api/init', {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  });
}

export async function fetchFlows(): Promise<FlowItem[]> {
  const res = await requestJson<{ flows: FlowItem[] }>('/api/flows');
  return res.flows;
}

export function fetchFlowDetail(
  slug: string,
): Promise<{ flow: FlowItem; specCode: string | null }> {
  return requestJson(`/api/flows/${encodeURIComponent(slug)}`);
}

export function deleteFlowApi(slug: string, deleteSpec = false): Promise<{ deleted: boolean }> {
  return requestJson(
    `/api/flows/${encodeURIComponent(slug)}?deleteSpec=${deleteSpec ? 'true' : 'false'}`,
    { method: 'DELETE' },
  );
}

export function updateFlowStepsApi(
  slug: string,
  payload: { steps: RecordedStep[]; name?: string; testTitle?: string },
): Promise<{ flow: FlowItem; specCode: string }> {
  return requestJson(`/api/flows/${encodeURIComponent(slug)}`, {
    method: 'PUT',
    body: JSON.stringify({ mode: 'steps', ...payload }),
  });
}

export function updateFlowCodeApi(
  slug: string,
  code: string,
): Promise<{ flow: FlowItem; specCode: string }> {
  return requestJson(`/api/flows/${encodeURIComponent(slug)}`, {
    method: 'PUT',
    body: JSON.stringify({ mode: 'code', code }),
  });
}

export async function fetchRuns(limit = 30): Promise<RunRecord[]> {
  const res = await requestJson<{ runs: RunRecord[] }>(`/api/runs?limit=${limit}`);
  return res.runs;
}

export function fetchSettings(): Promise<PublicSettings> {
  return requestJson<PublicSettings>('/api/settings');
}

export function fetchAuthStatus(profile?: string): Promise<AuthStatusResponse> {
  const qs = profile ? `?profile=${encodeURIComponent(profile)}` : '';
  return requestJson<AuthStatusResponse>(`/api/auth${qs}`);
}

export function startAuthCaptureApi(body?: {
  startPath?: string;
  profile?: string;
}): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>('/api/auth/capture/start', {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  });
}

export function saveAuthCaptureApi(): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>('/api/auth/capture/save', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function cancelAuthCaptureApi(): Promise<{ cancelled: boolean } & AuthStatusResponse> {
  return requestJson<{ cancelled: boolean } & AuthStatusResponse>('/api/auth/capture/cancel', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function clearAuthSessionApi(
  profile?: string,
): Promise<{ cleared: boolean } & AuthStatusResponse> {
  const qs = profile ? `?profile=${encodeURIComponent(profile)}` : '';
  return requestJson<{ cleared: boolean } & AuthStatusResponse>(`/api/auth${qs}`, {
    method: 'DELETE',
  });
}

export interface DriftPreviewResponse {
  preview: {
    runId: string;
    specFile: string;
    line: number;
    oldLiteral: string;
    newLiteral: string;
    unifiedDiff: string;
    tokensUsed: 0;
  };
}

export interface DriftApplyResponse {
  result: {
    applied: boolean;
    rolledBack: boolean;
    message: string;
    tokensUsed: 0;
    verificationRun: RunRecord | null;
  };
}

export function previewDriftFixApi(
  runId: string,
  rootCauseKey?: string,
): Promise<DriftPreviewResponse> {
  return requestJson<DriftPreviewResponse>(`/api/runs/${encodeURIComponent(runId)}/drift/preview`, {
    method: 'POST',
    body: JSON.stringify(rootCauseKey ? { rootCauseKey } : {}),
  });
}

export function applyDriftFixApi(
  runId: string,
  rootCauseKey?: string,
): Promise<DriftApplyResponse> {
  return requestJson<DriftApplyResponse>(`/api/runs/${encodeURIComponent(runId)}/drift/apply`, {
    method: 'POST',
    body: JSON.stringify(rootCauseKey ? { rootCauseKey } : {}),
  });
}

export interface RewritePreviewResponse {
  preview: {
    specFile: string;
    beforeContent: string;
    afterContent: string;
    unifiedDiff: string;
    aiUsage: {
      provider: AiProviderId;
      model: string;
      totalTokens: number;
    };
  };
}

export interface RewriteApplyResponse {
  result: {
    applied: boolean;
    rolledBack: boolean;
    specFile: string;
    message: string;
    failureSummary?: string;
    verificationRun: RunRecord | null;
  };
}

export function previewRewriteApi(
  slug: string,
  instruction: string,
): Promise<RewritePreviewResponse> {
  return requestJson<RewritePreviewResponse>(
    `/api/flows/${encodeURIComponent(slug)}/rewrite/preview`,
    {
      method: 'POST',
      body: JSON.stringify({ instruction }),
    },
  );
}

export function applyRewriteApi(
  slug: string,
  payload: {
    beforeContent: string;
    afterContent: string;
    instruction: string;
    verify?: boolean;
    rollbackOnFailure?: boolean;
  },
): Promise<RewriteApplyResponse> {
  return requestJson<RewriteApplyResponse>(`/api/flows/${encodeURIComponent(slug)}/rewrite/apply`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function saveSettingsApi(payload: {
  defaultProvider?: AiProviderId;
  defaultModel?: string;
  apiKeys?: Partial<Record<AiProviderId, string | null>>;
  scope?: SettingsScope;
  baseURL?: string;
  devCommand?: string | null;
}): Promise<PublicSettings> {
  return requestJson<PublicSettings>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export interface CreateFlowStreamEvent {
  type: 'status' | 'step' | 'compiled' | 'verifying' | 'complete' | 'done' | 'error';
  message?: string;
  ok?: boolean;
  step?: RecordedStep;
  partialCode?: string;
  specCode?: string;
  result?: {
    flow: {
      slug: string;
      name: string;
      specFile: string;
      testTitle?: string;
      steps?: RecordedStep[];
      aiUsage: { provider: AiProviderId; model: string; totalTokens: number } | null;
    };
    specCode: string;
    verified: boolean;
    stepsCount: number;
    summary: string;
    verificationRun: RunRecord | null;
  };
}

export interface StreamCreateCallbacks {
  onEvent: (event: CreateFlowStreamEvent) => void;
  onError: (message: string) => void;
}

export async function streamCreateFlow(
  options: {
    prompt: string;
    name?: string;
    startPath?: string;
    headed?: boolean;
    verify?: boolean;
    useAuth?: boolean;
  },
  callbacks: StreamCreateCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/flows/create?stream=1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...sessionHeaders(),
      },
      body: JSON.stringify(options),
      signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    callbacks.onError(err instanceof Error ? err.message : 'Create flow request failed.');
    return;
  }

  if (!res.ok) {
    const text = await res.text();
    let message = `Create flow failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // ignore parse errors
    }
    callbacks.onError(message);
    return;
  }

  if (!res.body) {
    callbacks.onError('Streaming response body was empty.');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchFrame = (frame: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'error') {
      callbacks.onError(typeof payload.error === 'string' ? payload.error : 'Create flow failed.');
      return;
    }
    callbacks.onEvent({
      ...(payload as Omit<CreateFlowStreamEvent, 'type'>),
      type: eventName as CreateFlowStreamEvent['type'],
    });
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let splitIdx = buffer.indexOf('\n\n');
      while (splitIdx !== -1) {
        const frame = buffer.slice(0, splitIdx);
        buffer = buffer.slice(splitIdx + 2);
        if (frame.trim()) dispatchFrame(frame);
        splitIdx = buffer.indexOf('\n\n');
      }
    }
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    callbacks.onError(err instanceof Error ? err.message : 'Stream disconnected.');
  }
}

export interface StreamRunCallbacks {
  onChunk: (chunk: string) => void;
  onStatus: (status: string) => void;
  onComplete: (run: RunRecord) => void;
  onError: (message: string) => void;
}

export async function streamTestRun(
  options: { flow?: string; flows?: string[]; headed?: boolean; useAuth?: boolean },
  callbacks: StreamRunCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/run?stream=1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...sessionHeaders(),
      },
      body: JSON.stringify(options),
      signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    callbacks.onError(err instanceof Error ? err.message : 'Test run request failed.');
    return;
  }

  if (!res.ok) {
    const text = await res.text();
    let message = `Run failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // ignore parse errors
    }
    callbacks.onError(message);
    return;
  }

  if (!res.body) {
    callbacks.onError('Streaming response body was empty.');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchFrame = (frame: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'start') {
      callbacks.onStatus('Running Playwright at $0 tokens...');
    } else if (
      (eventName === 'stdout' || eventName === 'stderr') &&
      typeof payload.chunk === 'string'
    ) {
      callbacks.onChunk(payload.chunk);
    } else if (eventName === 'triage-start') {
      callbacks.onStatus('Failure detected — running healgate Pre-Heal Gate triage...');
    } else if (eventName === 'triage-done') {
      callbacks.onStatus('Triage complete.');
    } else if (eventName === 'complete' && payload.run) {
      callbacks.onComplete(payload.run as RunRecord);
    } else if (eventName === 'error') {
      callbacks.onError(typeof payload.error === 'string' ? payload.error : 'Test run failed.');
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let splitIdx = buffer.indexOf('\n\n');
      while (splitIdx !== -1) {
        const frame = buffer.slice(0, splitIdx);
        buffer = buffer.slice(splitIdx + 2);
        if (frame.trim()) dispatchFrame(frame);
        splitIdx = buffer.indexOf('\n\n');
      }
    }
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    callbacks.onError(err instanceof Error ? err.message : 'Stream disconnected.');
  }
}
