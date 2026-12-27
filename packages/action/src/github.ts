import crypto from 'node:crypto';
import fs from 'node:fs';

export const REPORT_MARKER = '<!-- gatekeeper-report -->';

export type FetchLike = (
  input: string | URL,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}>;

export interface GitHubActionContext {
  owner?: string;
  repo?: string;
  apiUrl: string;
  eventName?: string;
  pullRequestNumber?: number;
  isForkPr: boolean;
  baseRef?: string;
  serverUrl: string;
  runId?: string;
}

export interface UpsertCommentOptions {
  context: GitHubActionContext;
  token?: string;
  body: string;
  marker?: string;
  fetchFn?: FetchLike;
}

export interface UpsertCommentResult {
  status:
    | 'created'
    | 'updated'
    | 'skipped_no_pr'
    | 'skipped_no_token'
    | 'skipped_readonly_permission'
    | 'error';
  commentId?: number;
  commentUrl?: string;
  httpStatus?: number;
  message: string;
}

function escapeCommandValue(value: string): string {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/**
 * Reads a GitHub Actions input (`INPUT_<NAME>`). GitHub preserves hyphens
 * in input names and replaces spaces with underscores.
 */
export function getActionInput(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const key = `INPUT_${name.replaceAll(' ', '_').toUpperCase()}`;
  const altKey = `INPUT_${name.replaceAll(/[\s-]/g, '_').toUpperCase()}`;
  return (env[key] ?? env[altKey] ?? '').trim();
}

export function parseBooleanInput(value: string, defaultValue: boolean): boolean {
  if (value.length === 0) return defaultValue;
  const lower = value.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return defaultValue;
}

export function formatAnnotation(level: 'warning' | 'notice' | 'error', message: string): string {
  return `::${level}::${escapeCommandValue(message)}\n`;
}

export function writeActionOutputs(
  outputs: Readonly<Record<string, string>>,
  outputFilePath: string | undefined,
): void {
  if (!outputFilePath) return;
  const lines: string[] = [];
  for (const [key, rawValue] of Object.entries(outputs)) {
    if (rawValue.includes('\n') || rawValue.includes('\r')) {
      const delimiter = `ghadelim_${crypto.randomBytes(8).toString('hex')}`;
      lines.push(`${key}<<${delimiter}\n${rawValue}\n${delimiter}\n`);
    } else {
      lines.push(`${key}=${rawValue}\n`);
    }
  }
  fs.appendFileSync(outputFilePath, lines.join(''), 'utf8');
}

export function writeStepSummary(markdown: string, summaryFilePath: string | undefined): void {
  if (!summaryFilePath) return;
  const content = markdown.endsWith('\n') ? markdown : `${markdown}\n`;
  fs.appendFileSync(summaryFilePath, content, 'utf8');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Extracts repository, PR number, fork status, and base ref from standard
 * GitHub Actions environment variables and `$GITHUB_EVENT_PATH`.
 */
export function readGitHubContext(
  env: Readonly<Record<string, string | undefined>>,
): GitHubActionContext {
  const repoSlug = env.GITHUB_REPOSITORY ?? '';
  const [owner, repo] = repoSlug.includes('/') ? repoSlug.split('/', 2) : [undefined, undefined];
  const apiUrl = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const serverUrl = (env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '');
  const eventName = env.GITHUB_EVENT_NAME;
  const runId = env.GITHUB_RUN_ID;
  let baseRef = env.GITHUB_BASE_REF || undefined;
  let pullRequestNumber: number | undefined;
  let isForkPr = false;

  const eventPath = env.GITHUB_EVENT_PATH;
  if (eventPath && fs.existsSync(eventPath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
      if (isRecord(parsed)) {
        const pr = isRecord(parsed.pull_request) ? parsed.pull_request : undefined;
        const issue = isRecord(parsed.issue) ? parsed.issue : undefined;
        const repository = isRecord(parsed.repository) ? parsed.repository : undefined;

        if (pr && typeof pr.number === 'number' && Number.isInteger(pr.number)) {
          pullRequestNumber = pr.number;
        } else if (
          issue &&
          isRecord(issue.pull_request) &&
          typeof issue.number === 'number' &&
          Number.isInteger(issue.number)
        ) {
          pullRequestNumber = issue.number;
        }

        if (pr) {
          const head = isRecord(pr.head) ? pr.head : undefined;
          const headRepo = head && isRecord(head.repo) ? head.repo : undefined;
          const base = isRecord(pr.base) ? pr.base : undefined;
          const baseRepo = base && isRecord(base.repo) ? base.repo : undefined;
          const headFullName = typeof headRepo?.full_name === 'string' ? headRepo.full_name : '';
          const baseFullName =
            typeof baseRepo?.full_name === 'string'
              ? baseRepo.full_name
              : typeof repository?.full_name === 'string'
                ? repository.full_name
                : repoSlug;

          if (headFullName.length > 0 && baseFullName.length > 0 && headFullName !== baseFullName) {
            isForkPr = true;
          }
          if (!baseRef && base && typeof base.ref === 'string' && base.ref.length > 0) {
            baseRef = base.ref;
          }
        }
      }
    } catch {
      // Ignore malformed event payload; degrade cleanly without crashing triage.
    }
  }

  return {
    ...(owner ? { owner } : {}),
    ...(repo ? { repo } : {}),
    apiUrl,
    ...(eventName ? { eventName } : {}),
    ...(pullRequestNumber !== undefined ? { pullRequestNumber } : {}),
    isForkPr,
    ...(baseRef ? { baseRef } : {}),
    serverUrl,
    ...(runId ? { runId } : {}),
  };
}

interface GitHubIssueComment {
  id?: unknown;
  body?: unknown;
  html_url?: unknown;
}

const MAX_COMMENT_PAGES = 5;

/**
 * Upserts a single PR triage comment identified by `<!-- gatekeeper-report -->`.
 * Never throws on fork-PR HTTP 401/403 read-only tokens; returns a structured
 * graceful skip status instead.
 */
export async function upsertPrComment(options: UpsertCommentOptions): Promise<UpsertCommentResult> {
  const { context, token, body } = options;
  const marker = options.marker ?? REPORT_MARKER;
  const fetchFn: FetchLike = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);

  if (!context.owner || !context.repo || context.pullRequestNumber === undefined) {
    return {
      status: 'skipped_no_pr',
      message: 'Not a pull request event (or missing repository metadata); skipped PR comment.',
    };
  }

  if (!token) {
    return {
      status: 'skipped_no_token',
      message: 'No github-token provided; skipped PR comment.',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'healgate-action',
  };

  const baseCommentsUrl = `${context.apiUrl}/repos/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}/issues/${context.pullRequestNumber}/comments`;

  // 1. Find existing comment containing marker (bounded pagination)
  let existingCommentId: number | undefined;
  try {
    for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
      const listRes = await fetchFn(`${baseCommentsUrl}?per_page=100&page=${page}`, {
        method: 'GET',
        headers,
      });

      if (listRes.status === 401 || listRes.status === 403) {
        return {
          status: 'skipped_readonly_permission',
          httpStatus: listRes.status,
          message: context.isForkPr
            ? `PR comment skipped (HTTP ${listRes.status}): fork PRs run with a read-only token. Full redacted report was written to the Job Step Summary.`
            : `PR comment skipped (HTTP ${listRes.status}): token lacks pull-requests: write permission. Full redacted report was written to the Job Step Summary.`,
        };
      }

      if (!listRes.ok) {
        return {
          status: 'error',
          httpStatus: listRes.status,
          message: `Failed to list PR comments (HTTP ${listRes.status}).`,
        };
      }

      const rawList = await listRes.json();
      if (!Array.isArray(rawList) || rawList.length === 0) break;

      for (const item of rawList as GitHubIssueComment[]) {
        if (
          typeof item?.id === 'number' &&
          typeof item?.body === 'string' &&
          item.body.includes(marker)
        ) {
          existingCommentId = item.id;
          break;
        }
      }

      if (existingCommentId !== undefined || rawList.length < 100) break;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'error',
      message: `Network error while listing PR comments: ${msg}`,
    };
  }

  // 2. PATCH existing comment or POST new comment
  try {
    const isUpdate = existingCommentId !== undefined;
    const url = isUpdate
      ? `${context.apiUrl}/repos/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}/issues/comments/${existingCommentId}`
      : baseCommentsUrl;

    const writeRes = await fetchFn(url, {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body }),
    });

    if (writeRes.status === 401 || writeRes.status === 403) {
      return {
        status: 'skipped_readonly_permission',
        httpStatus: writeRes.status,
        message: context.isForkPr
          ? `PR comment skipped (HTTP ${writeRes.status}): fork PRs run with a read-only token. Full redacted report was written to the Job Step Summary.`
          : `PR comment skipped (HTTP ${writeRes.status}): token lacks pull-requests: write permission. Full redacted report was written to the Job Step Summary.`,
      };
    }

    if (!writeRes.ok) {
      return {
        status: 'error',
        httpStatus: writeRes.status,
        message: `Failed to ${isUpdate ? 'update' : 'create'} PR comment (HTTP ${writeRes.status}).`,
      };
    }

    const created = (await writeRes.json()) as GitHubIssueComment;
    const commentId = typeof created?.id === 'number' ? created.id : existingCommentId;
    const commentUrl = typeof created?.html_url === 'string' ? created.html_url : undefined;

    return {
      status: isUpdate ? 'updated' : 'created',
      ...(commentId !== undefined ? { commentId } : {}),
      ...(commentUrl ? { commentUrl } : {}),
      httpStatus: writeRes.status,
      message: isUpdate
        ? `Updated existing healgate triage comment (#${commentId ?? 'unknown'}).`
        : `Posted new healgate triage comment (#${commentId ?? 'unknown'}).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'error',
      message: `Network error while posting PR comment: ${msg}`,
    };
  }
}
