import type { FailureBundle, NetworkEvent } from '@healgate/core';
import { classifyOrigin, type OriginConfig } from './origins.js';

export type SignalFindingKind =
  | 'NETWORK_5XX'
  | 'NETWORK_4XX_UNEXPECTED'
  | 'NETWORK_TRANSPORT_ERROR'
  | 'GRAPHQL_200_ERROR'
  | 'RSC_FLIGHT_ERROR'
  | 'PAGE_ERROR'
  | 'CONSOLE_ERROR'
  | 'ERROR_BOUNDARY_HEURISTIC';

export interface SignalFinding {
  kind: SignalFindingKind;
  evidenceId: string;
  summary: string;
  /** True when the event occurred inside `[failingStep.start - 5s, end + 1s]`. */
  inFailingWindow: boolean;
  /** True only for weighted heuristics (e.g. Error Boundary collapse). */
  isHeuristic?: boolean;
}

export interface ErrorBoundaryAssessment {
  triggered: boolean;
  score: number;
  matchedSignals: string[];
}

export interface SignalClassificationResult {
  hasAppError: boolean;
  pageOrigin?: string;
  appErrors: SignalFinding[];
  errorBoundary?: ErrorBoundaryAssessment;
  ignoredCount: number;
}

const STATIC_ASSET_RESOURCE_TYPES = new Set(['image', 'font', 'stylesheet', 'media', 'manifest']);
const STATIC_ASSET_EXT_RE =
  /\.(?:ico|png|jpe?g|gif|webp|avif|svg|woff2?|ttf|eot|otf|css|map)(?:[?#]|$)/i;
const AUTH_REDIRECT_PATH_RE =
  /\/(?:login|log-in|signin|sign-in|auth|sso|oauth|session)(?:[/?#]|$)/i;
const NEGATIVE_AUTH_TEST_RE =
  /\b(?:unauthenticated|logged[- ]out|unauthorized|forbidden|401|403|redirect.*login)\b/i;
const NEGATIVE_VALIDATION_TEST_RE =
  /\b(?:invalid|validation|error\s+message|shows?\s+error|rejects?|denied|required\s+field|bad\s+request)\b/i;
const DEV_SERVER_HMR_PATH_RE =
  /\/(?:_next\/(?:webpack-)?hmr|__webpack_hmr|__vite_ping|@vite\/(?:client|hmr)|sockjs-node|__turbopack_hmr__|browser-sync\/socket\.io)(?:[/?#]|$)/i;
const BENIGN_CONSOLE_RE =
  /^(?:%c)?(?:Warning:|Download the React DevTools|\[HMR\]|\[vite\]|Deprecation warning)/i;
const RSC_ERROR_FRAME_RE = /^[0-9a-f]+:E(\{[\s\S]*\})/m;
const ERROR_BOUNDARY_DOM_RE =
  /\b(?:something went wrong|unexpected error|application error|client-side exception|error boundary|page crashed|try again)\b/i;
const ERROR_BOUNDARY_CONSOLE_RE =
  /\b(?:error boundary|caught error|the above error occurred in|componentDidCatch|getDerivedStateFromError|render crash|react-dom|[A-Z]\w*ErrorBoundary)\b/i;

function inferPageOrigin(bundle: FailureBundle): string | undefined {
  const domUrl = bundle.signals.domContext?.url;
  if (domUrl && domUrl.length > 0 && !domUrl.startsWith('about:')) {
    try {
      const origin = new URL(domUrl).origin;
      if (origin !== 'null') return origin;
    } catch {
      // Fall through to document network events.
    }
  }

  for (const net of bundle.signals.networkEvents) {
    if (net.resourceType === 'document' && net.origin.length > 0) {
      return net.origin;
    }
  }

  for (const net of bundle.signals.networkEvents) {
    if (net.origin.length > 0) return net.origin;
  }

  return undefined;
}

function isStaticAsset404(event: NetworkEvent): boolean {
  if (event.status !== 404) return false;
  if (STATIC_ASSET_RESOURCE_TYPES.has(event.resourceType.toLowerCase())) return true;
  return STATIC_ASSET_EXT_RE.test(event.url);
}

function isBenignLoggedOutProbe(
  event: NetworkEvent,
  index: number,
  allEvents: readonly NetworkEvent[],
  bundle: FailureBundle,
): boolean {
  if (event.status !== 401 && event.status !== 403) return false;

  // Only treat as intentional negative auth test when the failing assertion/step itself expects auth/401/403
  const stepContextText = `${bundle.failingStep?.title ?? ''} ${bundle.failingStep?.errorMessage ?? ''}`;
  if (NEGATIVE_AUTH_TEST_RE.test(stepContextText)) {
    return true;
  }

  // Check if followed within 3s by a redirect/navigation to a login/auth route
  const domUrl = bundle.signals.domContext?.url ?? '';
  if (AUTH_REDIRECT_PATH_RE.test(domUrl)) {
    return true;
  }

  for (let j = index + 1; j < allEvents.length; j += 1) {
    const later = allEvents[j];
    if (!later) continue;
    if (later.startTime - event.startTime > 3_000) break;
    if (later.resourceType === 'document' && AUTH_REDIRECT_PATH_RE.test(later.url)) {
      return true;
    }
    const locHeader = later.responseHeaders?.location ?? later.responseHeaders?.Location;
    if (locHeader && AUTH_REDIRECT_PATH_RE.test(locHeader)) {
      return true;
    }
  }

  return false;
}

function isIntentionalNegativeValidationTest(bundle: FailureBundle): boolean {
  const stepText = `${bundle.failingStep?.title ?? ''} ${bundle.failingStep?.errorMessage ?? ''}`;
  const titleText = bundle.test.title;
  return NEGATIVE_VALIDATION_TEST_RE.test(titleText) && NEGATIVE_VALIDATION_TEST_RE.test(stepText);
}

function extractGraphqlErrorSummary(body: string): string | null {
  const trimmed = body.trimStart();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const errors = (parsed as Record<string, unknown>).errors;
    if (!Array.isArray(errors) || errors.length === 0) return null;
    const first = errors[0];
    if (
      typeof first === 'object' &&
      first !== null &&
      typeof (first as Record<string, unknown>).message === 'string'
    ) {
      return (first as Record<string, unknown>).message as string;
    }
    return `${errors.length} GraphQL error(s)`;
  } catch {
    return null;
  }
}

function extractRscErrorSummary(event: NetworkEvent): string | null {
  const body = event.responseBody;
  if (!body) return null;
  const isRscMime = (event.mimeType ?? '').toLowerCase().includes('text/x-component');
  const hasNextAction = Boolean(
    event.requestHeaders?.['Next-Action'] ?? event.requestHeaders?.['next-action'],
  );
  if (!isRscMime && !hasNextAction) return null;

  const match = RSC_ERROR_FRAME_RE.exec(body);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]) as Record<string, unknown>;
    const digest = typeof parsed.digest === 'string' ? `digest=${parsed.digest}` : '';
    const message = typeof parsed.message === 'string' ? parsed.message : '';
    const parts = [message, digest].filter(Boolean);
    return parts.length > 0 ? parts.join(' ') : 'RSC Flight error frame';
  } catch {
    return 'RSC Flight error frame';
  }
}

function assessErrorBoundaryHeuristic(bundle: FailureBundle): ErrorBoundaryAssessment {
  const matchedSignals: string[] = [];
  let score = 0;

  const dom = bundle.signals.domContext;
  if (
    dom?.previousNodeCount !== undefined &&
    dom.nodeCount !== undefined &&
    dom.previousNodeCount >= 10 &&
    dom.nodeCount < dom.previousNodeCount
  ) {
    const dropRatio = (dom.previousNodeCount - dom.nodeCount) / dom.previousNodeCount;
    if (dropRatio >= 0.25) {
      score += 0.4;
      matchedSignals.push(
        `DOM collapse (${dom.previousNodeCount} -> ${dom.nodeCount} nodes, -${Math.round(dropRatio * 100)}%)`,
      );
    }
  }

  if (dom?.content && ERROR_BOUNDARY_DOM_RE.test(dom.content)) {
    score += 0.35;
    matchedSignals.push('fallback error UI text in DOM snapshot');
  }

  const hasBoundaryConsole =
    bundle.signals.consoleEvents.some(
      (c) => c.type === 'error' && ERROR_BOUNDARY_CONSOLE_RE.test(c.text),
    ) ||
    bundle.signals.pageErrors.some((p) =>
      ERROR_BOUNDARY_CONSOLE_RE.test(`${p.name} ${p.message} ${p.stack ?? ''}`),
    );
  if (hasBoundaryConsole) {
    score += 0.35;
    matchedSignals.push('framework error-boundary console/runtime error');
  }

  const clampedScore = Math.min(1, Math.round(score * 100) / 100);
  return {
    triggered: matchedSignals.length >= 2,
    score: clampedScore,
    matchedSignals,
  };
}

/**
 * Stage 2a — Classifies redacted network, console, `pageerror`, and DOM collapse
 * signals into cited app-origin error findings.
 */
export function classifySignals(
  bundle: FailureBundle,
  config: OriginConfig = {},
): SignalClassificationResult {
  const pageOrigin = inferPageOrigin(bundle);
  const appErrors: SignalFinding[] = [];
  let ignoredCount = 0;
  const negativeValidationTest = isIntentionalNegativeValidationTest(bundle);

  // 1. Network events
  const networkEvents = bundle.signals.networkEvents;
  for (let i = 0; i < networkEvents.length; i += 1) {
    const event = networkEvents[i];
    if (!event) continue;

    if (DEV_SERVER_HMR_PATH_RE.test(event.url)) {
      ignoredCount += 1;
      continue;
    }

    const mimeLower = (event.mimeType ?? '').toLowerCase();
    const isJsonOrRscApi =
      (event.resourceType === 'fetch' || event.resourceType === 'xhr') &&
      (mimeLower.includes('application/json') ||
        mimeLower.includes('+json') ||
        mimeLower.includes('text/x-component'));

    const originClass = classifyOrigin({
      url: event.url,
      origin: event.origin,
      pageOrigin,
      isJsonOrRscApi,
      ...config,
    });

    if (originClass.kind !== 'app') {
      ignoredCount += 1;
      continue;
    }

    const evidenceId = `network[${i}]`;

    // 1a. HTTP 5xx (in window or earlier fatal)
    if (event.status >= 500) {
      appErrors.push({
        kind: 'NETWORK_5XX',
        evidenceId,
        summary: `${event.method} ${event.url} returned HTTP ${event.status}`,
        inFailingWindow: event.inFailingWindow,
      });
      continue;
    }

    // 1b. Transport / dropped socket failures (explicitly ignore benign ERR_ABORTED cancellations)
    if (event.failureText) {
      if (/ERR_ABORTED/i.test(event.failureText)) {
        ignoredCount += 1;
        continue;
      }
      appErrors.push({
        kind: 'NETWORK_TRANSPORT_ERROR',
        evidenceId,
        summary: `${event.method} ${event.url} failed (${event.failureText})`,
        inFailingWindow: event.inFailingWindow,
      });
      continue;
    }

    // 1c. Contextual 401/403/404 (in failing window, API or document only)
    if (event.status === 401 || event.status === 403 || event.status === 404) {
      if (!event.inFailingWindow || isStaticAsset404(event)) {
        ignoredCount += 1;
        continue;
      }
      if (isBenignLoggedOutProbe(event, i, networkEvents, bundle)) {
        ignoredCount += 1;
        continue;
      }
      const isApiOrDoc =
        event.resourceType === 'fetch' ||
        event.resourceType === 'xhr' ||
        event.resourceType === 'document';
      if (isApiOrDoc) {
        appErrors.push({
          kind: 'NETWORK_4XX_UNEXPECTED',
          evidenceId,
          summary: `${event.method} ${event.url} returned unexpected HTTP ${event.status}`,
          inFailingWindow: event.inFailingWindow,
        });
      }
      continue;
    }

    // 1d. HTTP 2xx error envelopes (GraphQL non-empty errors[] and RSC Flight error frames)
    if (event.status >= 200 && event.status < 300 && event.responseBody) {
      const rscErr = extractRscErrorSummary(event);
      if (rscErr !== null) {
        appErrors.push({
          kind: 'RSC_FLIGHT_ERROR',
          evidenceId,
          summary: `RSC Flight error on ${event.method} ${event.url}: ${rscErr}`,
          inFailingWindow: event.inFailingWindow,
        });
        continue;
      }

      const gqlErr = extractGraphqlErrorSummary(event.responseBody);
      if (gqlErr !== null) {
        if (negativeValidationTest) {
          ignoredCount += 1;
          continue;
        }
        appErrors.push({
          kind: 'GRAPHQL_200_ERROR',
          evidenceId,
          summary: `GraphQL HTTP ${event.status} error on ${event.url}: ${gqlErr}`,
          inFailingWindow: event.inFailingWindow,
        });
      }
    }
  }

  // 2. Uncaught pageerror events
  for (let i = 0; i < bundle.signals.pageErrors.length; i += 1) {
    const perr = bundle.signals.pageErrors[i];
    if (!perr) continue;
    if (perr.location?.url) {
      const originClass = classifyOrigin({
        url: perr.location.url,
        pageOrigin,
        ...config,
      });
      if (originClass.kind === 'third-party' || originClass.kind === 'ignored') {
        ignoredCount += 1;
        continue;
      }
    }
    appErrors.push({
      kind: 'PAGE_ERROR',
      evidenceId: `pageError[${i}]`,
      summary: `Uncaught ${perr.name}: ${perr.message}`,
      inFailingWindow: perr.inFailingWindow,
    });
  }

  // 3. Fatal app-origin console.error events
  for (let i = 0; i < bundle.signals.consoleEvents.length; i += 1) {
    const con = bundle.signals.consoleEvents[i];
    if (con?.type !== 'error') continue;
    if (BENIGN_CONSOLE_RE.test(con.text.trim()) || DEV_SERVER_HMR_PATH_RE.test(con.text)) {
      ignoredCount += 1;
      continue;
    }
    if (con.location?.url) {
      const originClass = classifyOrigin({
        url: con.location.url,
        pageOrigin,
        ...config,
      });
      if (originClass.kind === 'third-party' || originClass.kind === 'ignored') {
        ignoredCount += 1;
        continue;
      }
    }
    appErrors.push({
      kind: 'CONSOLE_ERROR',
      evidenceId: `console[${i}]`,
      summary: `Console error: ${con.text.split('\n')[0] ?? con.text}`,
      inFailingWindow: con.inFailingWindow,
    });
  }

  // 4. Weighted Error Boundary heuristic (>=2 signals, explicitly labeled "heuristic")
  const errorBoundary = assessErrorBoundaryHeuristic(bundle);
  if (errorBoundary.triggered) {
    appErrors.push({
      kind: 'ERROR_BOUNDARY_HEURISTIC',
      evidenceId: `errorBoundary:${errorBoundary.score.toFixed(2)}`,
      summary: `Error Boundary detected (heuristic, score ${errorBoundary.score.toFixed(2)}): ${errorBoundary.matchedSignals.join('; ')}`,
      inFailingWindow: true,
      isHeuristic: true,
    });
  }

  return {
    hasAppError: appErrors.length > 0,
    ...(pageOrigin !== undefined ? { pageOrigin } : {}),
    appErrors,
    errorBoundary,
    ignoredCount,
  };
}
