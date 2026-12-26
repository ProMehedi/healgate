import { strFromU8 } from 'fflate';
import { stripAnsi } from '../normalize.js';
import type {
  ConsoleEvent,
  DomContext,
  FailureSignals,
  NetworkEvent,
  PageErrorEvent,
  ScriptLocation,
} from '../schema.js';
import { decodeFrameSnapshots, parseErrorContextYaml, type RawFrameSnapshot } from './dom.js';
import { createTimeMapper, isInFailingWindow, type TimeMapper, type TimeWindow } from './time.js';
import {
  DEFAULT_MAX_ZIP_ENTRIES,
  DEFAULT_MAX_ZIP_ENTRY_BYTES,
  DEFAULT_MAX_ZIP_TOTAL_BYTES,
  readZipEntriesSafely,
} from './zip.js';

export const DEFAULT_MAX_RESOURCE_BODY_BYTES = 512 * 1024;
export const DEFAULT_MAX_ERROR_CONTEXT_BYTES = 512 * 1024;

const MAX_NETWORK_EVENTS_RETAINED = 60;
const MAX_CONSOLE_EVENTS_RETAINED = 60;
const MAX_PAGE_ERRORS_RETAINED = 30;
const CHROME_HTTP_STATUS_CONSOLE_RE =
  /^Failed to load resource: the server responded with a status of (\d{3})\b/i;

const CONTEXT_TRACE_RE = /^(\d+)-trace\.trace$/;
const CONTEXT_NETWORK_RE = /^(\d+)-trace\.network$/;

export interface ExtractTraceOptions {
  /** Wall-clock failing step window `[startTime, endTime]` from the reporter. */
  failingWindow?: TimeWindow;
  /** Optional `error-context.md` content attached directly to `TestResult`. */
  errorContextMarkdown?: string;
  /** Per-resource uncompressed byte cap for textual network bodies (default 512 KB). */
  maxResourceBodyBytes?: number;
  /** Maximum ZIP entries accepted per pass (default 500). */
  maxEntries?: number;
  /** Maximum uncompressed byte size for metadata files (`.trace`/`.network`, default 8 MB). */
  maxEntryBytes?: number;
  /** Maximum cumulative uncompressed bytes per pass (default 32 MB). */
  maxTotalBytes?: number;
}

export interface ExtractTraceResult {
  signals: FailureSignals;
  /** Diagnostic delta (`mappedWallTime - Date.parse(startedDateTime)`) in ms when measurable. */
  timeBaseDriftMs: number | null;
}

interface ParsedJsonlResult {
  events: Record<string, unknown>[];
  badLineCount: number;
}

interface PendingNetworkEvent {
  event: NetworkEvent;
  bodyZipKey?: string;
  mimeType: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTolerantJsonl(bytes: Uint8Array): ParsedJsonlResult {
  const text = strFromU8(bytes);
  const lines = text.split(/\r?\n/);
  const events: Record<string, unknown>[] = [];
  let badLineCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) {
        events.push(parsed);
      } else {
        badLineCount += 1;
      }
    } catch {
      badLineCount += 1;
    }
  }

  return { events, badLineCount };
}

function extractOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === 'null' ? '' : parsed.origin;
  } catch {
    return '';
  }
}

function normalizeHeaderList(rawHeaders: unknown): Record<string, string> | undefined {
  if (!Array.isArray(rawHeaders) || rawHeaders.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const entry of rawHeaders) {
    if (!isRecord(entry)) continue;
    const name = typeof entry.name === 'string' ? entry.name : '';
    const value = typeof entry.value === 'string' ? entry.value : '';
    if (name.length === 0) continue;
    const existing = out[name];
    out[name] = existing !== undefined ? `${existing}; ${value}` : value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  targetLower: string,
): string | undefined {
  if (!headers) return undefined;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === targetLower) return v;
  }
  return undefined;
}

function inferResourceType(
  rawResourceType: unknown,
  requestHeaders: Record<string, string> | undefined,
  mimeType: string,
): string {
  if (typeof rawResourceType === 'string' && rawResourceType.length > 0) {
    return rawResourceType;
  }

  const secDest = getHeaderCaseInsensitive(requestHeaders, 'sec-fetch-dest')?.toLowerCase();
  const secMode = getHeaderCaseInsensitive(requestHeaders, 'sec-fetch-mode')?.toLowerCase();

  if (secDest === 'document' || secMode === 'navigate') return 'document';
  if (secDest === 'empty') return 'fetch';
  if (secDest === 'style') return 'stylesheet';
  if (
    secDest === 'script' ||
    secDest === 'image' ||
    secDest === 'font' ||
    secDest === 'media' ||
    secDest === 'manifest' ||
    secDest === 'worker' ||
    secDest === 'iframe'
  ) {
    return secDest;
  }

  const baseMime = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (baseMime === 'text/html') return 'document';
  if (
    baseMime === 'application/json' ||
    baseMime.endsWith('+json') ||
    baseMime === 'text/x-component'
  ) {
    return 'fetch';
  }
  if (baseMime === 'text/css') return 'stylesheet';
  if (baseMime.includes('javascript')) return 'script';
  if (baseMime.startsWith('image/')) return 'image';
  if (baseMime.startsWith('font/')) return 'font';
  return 'other';
}

function isTextualMimeType(mimeType: string): boolean {
  const base = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (base.length === 0 || base === 'x-unknown') return false;
  if (base.startsWith('text/')) return true; // includes text/x-component (.htc), text/plain, text/html
  if (base === 'application/json' || base.endsWith('+json')) return true;
  if (base === 'application/xml' || base.endsWith('+xml')) return true;
  if (
    base === 'application/javascript' ||
    base === 'application/ecmascript' ||
    base === 'application/x-www-form-urlencoded'
  ) {
    return true;
  }
  return false;
}

function normalizeScriptLocation(raw: unknown): ScriptLocation | undefined {
  if (!isRecord(raw)) return undefined;
  const url = typeof raw.url === 'string' ? raw.url : '';
  if (url.length === 0) return undefined;
  const lineNumber =
    typeof raw.lineNumber === 'number' && Number.isFinite(raw.lineNumber) && raw.lineNumber >= 0
      ? Math.trunc(raw.lineNumber)
      : typeof raw.line === 'number' && Number.isFinite(raw.line) && raw.line >= 0
        ? Math.trunc(raw.line)
        : undefined;
  const columnNumber =
    typeof raw.columnNumber === 'number' &&
    Number.isFinite(raw.columnNumber) &&
    raw.columnNumber >= 0
      ? Math.trunc(raw.columnNumber)
      : typeof raw.column === 'number' && Number.isFinite(raw.column) && raw.column >= 0
        ? Math.trunc(raw.column)
        : undefined;

  return {
    url,
    ...(lineNumber !== undefined ? { lineNumber } : {}),
    ...(columnNumber !== undefined ? { columnNumber } : {}),
  };
}

function makeErrorOnlySignals(warnings: string[]): FailureSignals {
  return {
    source: 'error-only',
    traceCapabilities: {
      found: false,
      hasNetwork: false,
      hasBodies: false,
      bodiesTruncated: false,
      hasConsole: false,
      hasDomSnapshot: false,
      parserVersion: null,
      warnings,
    },
    counts: {
      totalNetwork: 0,
      totalConsoleErrors: 0,
      totalPageErrors: 0,
    },
    networkEvents: [],
    consoleEvents: [],
    pageErrors: [],
  };
}

function inferWindowFromTestTrace(
  events: readonly Record<string, unknown>[],
  mapper: TimeMapper | undefined,
): TimeWindow | undefined {
  if (!mapper) return undefined;
  const beforeStartByCallId = new Map<string, number>();
  let failingWindow: TimeWindow | undefined;
  let lastActionWindow: TimeWindow | undefined;

  for (const ev of events) {
    const type = ev.type;
    if (type === 'before' && typeof ev.callId === 'string' && typeof ev.startTime === 'number') {
      beforeStartByCallId.set(ev.callId, ev.startTime);
    } else if (
      type === 'after' &&
      typeof ev.callId === 'string' &&
      typeof ev.endTime === 'number'
    ) {
      const startMono = beforeStartByCallId.get(ev.callId) ?? ev.endTime;
      const win: TimeWindow = {
        startTime: mapper.toWallTime(startMono),
        endTime: mapper.toWallTime(ev.endTime),
      };
      lastActionWindow = win;
      if (ev.error !== undefined) {
        failingWindow = win;
      }
    }
  }

  return failingWindow ?? lastActionWindow;
}

function isDuplicateHttpConsoleError(
  consoleEvent: ConsoleEvent,
  networkEvents: readonly NetworkEvent[],
): boolean {
  if (consoleEvent.type !== 'error') return false;
  const match = CHROME_HTTP_STATUS_CONSOLE_RE.exec(consoleEvent.text);
  if (!match) return false;
  const status = Number(match[1]);
  const consoleUrl = consoleEvent.location?.url;

  return networkEvents.some((net) => {
    if (net.status !== status) return false;
    if (Math.abs(consoleEvent.timestamp - net.startTime) > 2_500) return false;
    if (consoleUrl && consoleUrl.length > 0) {
      return net.url === consoleUrl;
    }
    return true;
  });
}

function retainPriorityItems<T extends { inFailingWindow: boolean }>(
  items: readonly T[],
  isPriorityOutsideWindow: (item: T) => boolean,
  cap: number,
): T[] {
  const inWindow: T[] = [];
  const earlierPriority: T[] = [];
  for (const item of items) {
    if (item.inFailingWindow) {
      inWindow.push(item);
    } else if (isPriorityOutsideWindow(item)) {
      earlierPriority.push(item);
    }
  }
  const combined = [...earlierPriority, ...inWindow];
  if (combined.length <= cap) return combined;
  return combined.slice(combined.length - cap);
}

/**
 * Extracts normalized, version-independent signals from a Playwright `trace.zip`
 * (supporting trace format versions `v8`, `v9`, and `v10`, Playwright `>= 1.57.0`).
 *
 * Uses two-pass in-memory `fflate` extraction with strict safety caps, streaming
 * `Unzip` salvage on truncated ZIPs (`code: 13`), MIME-based body loading (never
 * filtering `resources/*` by extension), opportunistic `error-context.md` parsing,
 * and guaranteed `frame-snapshot` delta decoding.
 */
export function extractTraceSignals(
  zipBytes: Uint8Array,
  options: ExtractTraceOptions = {},
): ExtractTraceResult {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;
  const maxResourceBodyBytes = options.maxResourceBodyBytes ?? DEFAULT_MAX_RESOURCE_BODY_BYTES;

  // Pass 1: metadata & JSONL traces only (never inflate binary assets or large blobs here)
  const pass1 = readZipEntriesSafely(zipBytes, {
    filter: (name) =>
      name === 'test.trace' || CONTEXT_TRACE_RE.test(name) || CONTEXT_NETWORK_RE.test(name),
    allowPartialMatch: (name) =>
      name === 'test.trace' || CONTEXT_TRACE_RE.test(name) || CONTEXT_NETWORK_RE.test(name),
    maxEntries,
    maxEntryBytes,
    maxTotalBytes,
  });

  const warnings = [...pass1.warnings];
  if (pass1.entries.size === 0) {
    if (warnings.length === 0) {
      warnings.push('Trace ZIP contained no readable Playwright trace entries.');
    }
    return { signals: makeErrorOnlySignals(warnings), timeBaseDriftMs: null };
  }

  let parserVersion: number | null = null;
  let inferredWindow: TimeWindow | undefined;
  let embeddedErrorContextKey: string | undefined;

  // 1. Parse `test.trace` for testRunner version, failing window fallback, and error-context ref
  const testTraceBytes = pass1.entries.get('test.trace');
  if (testTraceBytes) {
    const parsed = parseTolerantJsonl(testTraceBytes);
    if (parsed.badLineCount > 0) {
      warnings.push(`Skipped ${parsed.badLineCount} malformed JSONL line(s) in test.trace.`);
    }
    let testMapper: TimeMapper | undefined;
    for (const ev of parsed.events) {
      if (ev.type === 'context-options') {
        if (typeof ev.version === 'number') {
          parserVersion = Math.max(parserVersion ?? 0, ev.version);
        }
        if (typeof ev.wallTime === 'number' && typeof ev.monotonicTime === 'number') {
          testMapper = createTimeMapper({
            wallTime: ev.wallTime,
            monotonicTime: ev.monotonicTime,
          });
        }
      }
      if (Array.isArray(ev.attachments)) {
        for (const rawAtt of ev.attachments) {
          if (!isRecord(rawAtt) || rawAtt.name !== 'error-context') continue;
          if (typeof rawAtt.file === 'string' && rawAtt.file.length > 0) {
            embeddedErrorContextKey = rawAtt.file;
          } else if (typeof rawAtt.sha1 === 'string' && rawAtt.sha1.length > 0) {
            embeddedErrorContextKey = `resources/${rawAtt.sha1}`;
          }
        }
      }
    }
    if (!options.failingWindow) {
      inferredWindow = inferWindowFromTestTrace(parsed.events, testMapper);
    }
  }

  // 2. Parse context traces (`<ordinal>-trace.trace`) sorted by ordinal
  const contextMappers = new Map<number, TimeMapper>();
  const allConsoleEvents: ConsoleEvent[] = [];
  const allPageErrors: PageErrorEvent[] = [];
  const allFrameSnapshots: RawFrameSnapshot[] = [];
  let maxObservedWallTime = 0;

  const traceEntries = [...pass1.entries.entries()]
    .map(([name, data]) => {
      const m = CONTEXT_TRACE_RE.exec(name);
      return m ? { ordinal: Number(m[1]), name, data } : null;
    })
    .filter((item): item is { ordinal: number; name: string; data: Uint8Array } => item !== null)
    .sort((a, b) => a.ordinal - b.ordinal);

  for (const { ordinal, name, data } of traceEntries) {
    const parsed = parseTolerantJsonl(data);
    if (parsed.badLineCount > 0) {
      warnings.push(`Skipped ${parsed.badLineCount} malformed JSONL line(s) in ${name}.`);
    }

    let mapper: TimeMapper | undefined;
    for (const ev of parsed.events) {
      if (ev.type === 'context-options') {
        if (typeof ev.version === 'number') {
          parserVersion = Math.max(parserVersion ?? 0, ev.version);
        }
        if (typeof ev.wallTime === 'number' && typeof ev.monotonicTime === 'number') {
          mapper = createTimeMapper({
            wallTime: ev.wallTime,
            monotonicTime: ev.monotonicTime,
          });
          contextMappers.set(ordinal, mapper);
          maxObservedWallTime = Math.max(maxObservedWallTime, ev.wallTime);
        }
        continue;
      }

      if (ev.type === 'console') {
        const monoTime = typeof ev.time === 'number' ? ev.time : 0;
        const wallTs = mapper ? mapper.toWallTime(monoTime) : monoTime;
        maxObservedWallTime = Math.max(maxObservedWallTime, wallTs);
        const msgType = typeof ev.messageType === 'string' ? ev.messageType : 'log';
        const rawText = typeof ev.text === 'string' ? ev.text : '';
        const loc = normalizeScriptLocation(ev.location);
        allConsoleEvents.push({
          type: msgType,
          text: stripAnsi(rawText),
          timestamp: wallTs,
          ...(loc !== undefined ? { location: loc } : {}),
          inFailingWindow: false,
        });
        continue;
      }

      if (ev.type === 'event' && ev.method === 'pageError' && isRecord(ev.params)) {
        const monoTime = typeof ev.time === 'number' ? ev.time : 0;
        const wallTs = mapper ? mapper.toWallTime(monoTime) : monoTime;
        maxObservedWallTime = Math.max(maxObservedWallTime, wallTs);

        const outerErr = isRecord(ev.params.error) ? ev.params.error : undefined;
        const innerErr = outerErr && isRecord(outerErr.error) ? outerErr.error : outerErr;
        const errName =
          innerErr && typeof innerErr.name === 'string' && innerErr.name.length > 0
            ? innerErr.name
            : 'Error';
        const errMessage =
          innerErr && typeof innerErr.message === 'string'
            ? stripAnsi(innerErr.message)
            : typeof outerErr?.value === 'string'
              ? stripAnsi(outerErr.value)
              : 'Uncaught page error';
        const errStack =
          innerErr && typeof innerErr.stack === 'string' ? stripAnsi(innerErr.stack) : undefined;
        const loc = normalizeScriptLocation(ev.params.location);

        allPageErrors.push({
          name: errName,
          message: errMessage,
          ...(errStack !== undefined ? { stack: errStack } : {}),
          timestamp: wallTs,
          ...(loc !== undefined ? { location: loc } : {}),
          inFailingWindow: false,
        });
        continue;
      }

      if (ev.type === 'frame-snapshot' && isRecord(ev.snapshot)) {
        const snap = ev.snapshot;
        const frameId = typeof snap.frameId === 'string' ? snap.frameId : '';
        const frameUrl = typeof snap.frameUrl === 'string' ? snap.frameUrl : '';
        const monoTs = typeof snap.timestamp === 'number' ? snap.timestamp : 0;
        const wallTs = mapper ? mapper.toWallTime(monoTs) : monoTs;
        maxObservedWallTime = Math.max(maxObservedWallTime, wallTs);
        if (frameId.length > 0 && snap.html !== undefined) {
          allFrameSnapshots.push({
            frameId,
            frameUrl,
            timestamp: monoTs,
            wallTime: wallTs,
            html: snap.html,
          });
        }
      }
    }
  }

  // 3. Parse context network files (`<ordinal>-trace.network`) paired with owning context mapper
  const pendingNetwork: PendingNetworkEvent[] = [];
  const pass2BodyKeys = new Set<string>();
  let timeBaseDriftMs: number | null = null;

  const networkEntries = [...pass1.entries.entries()]
    .map(([name, data]) => {
      const m = CONTEXT_NETWORK_RE.exec(name);
      return m ? { ordinal: Number(m[1]), name, data } : null;
    })
    .filter((item): item is { ordinal: number; name: string; data: Uint8Array } => item !== null)
    .sort((a, b) => a.ordinal - b.ordinal);

  for (const { ordinal, name, data } of networkEntries) {
    const parsed = parseTolerantJsonl(data);
    if (parsed.badLineCount > 0) {
      warnings.push(`Skipped ${parsed.badLineCount} malformed JSONL line(s) in ${name}.`);
    }
    const mapper = contextMappers.get(ordinal);

    for (const ev of parsed.events) {
      if (ev.type !== 'resource-snapshot' || !isRecord(ev.snapshot)) continue;
      const snap = ev.snapshot;
      const req = isRecord(snap.request) ? snap.request : undefined;
      const res = isRecord(snap.response) ? snap.response : undefined;
      if (!req || !res) continue;

      const url = typeof req.url === 'string' ? req.url : '';
      const method = typeof req.method === 'string' ? req.method : 'GET';
      if (url.length === 0) continue;

      const status =
        typeof res.status === 'number' && Number.isFinite(res.status) ? Math.trunc(res.status) : -1;
      const requestHeaders = normalizeHeaderList(req.headers);
      const responseHeaders = normalizeHeaderList(res.headers);
      const content = isRecord(res.content) ? res.content : undefined;
      const mimeType = typeof content?.mimeType === 'string' ? content.mimeType : '';
      const resourceType = inferResourceType(snap._resourceType, requestHeaders, mimeType);

      const startedIsoMs =
        typeof snap.startedDateTime === 'string' ? Date.parse(snap.startedDateTime) : Number.NaN;
      let startTime: number;
      if (
        mapper &&
        typeof snap._monotonicTime === 'number' &&
        Number.isFinite(snap._monotonicTime)
      ) {
        startTime = mapper.toWallTime(snap._monotonicTime);
        if (timeBaseDriftMs === null && Number.isFinite(startedIsoMs)) {
          timeBaseDriftMs = startTime - startedIsoMs;
        }
      } else if (Number.isFinite(startedIsoMs)) {
        startTime = startedIsoMs;
      } else {
        startTime = 0;
      }
      maxObservedWallTime = Math.max(maxObservedWallTime, startTime);

      const durationMs =
        typeof snap.time === 'number' && Number.isFinite(snap.time) && snap.time >= 0
          ? snap.time
          : undefined;
      const failureText =
        typeof res._failureText === 'string' && res._failureText.length > 0
          ? res._failureText
          : undefined;

      // Normalize both v9/v10 `_file` and v8 `_sha1`
      let bodyZipKey: string | undefined;
      if (content && isTextualMimeType(mimeType)) {
        if (typeof content._file === 'string' && content._file.length > 0) {
          bodyZipKey = content._file;
        } else if (typeof content._sha1 === 'string' && content._sha1.length > 0) {
          bodyZipKey = `resources/${content._sha1}`;
        }
      }
      if (bodyZipKey) {
        pass2BodyKeys.add(bodyZipKey);
      }

      const event: NetworkEvent = {
        url,
        origin: extractOrigin(url),
        method,
        status,
        resourceType,
        ...(mimeType.length > 0 ? { mimeType } : {}),
        startTime,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(failureText !== undefined ? { failureText } : {}),
        ...(requestHeaders !== undefined ? { requestHeaders } : {}),
        ...(responseHeaders !== undefined ? { responseHeaders } : {}),
        inFailingWindow: false,
      };

      pendingNetwork.push({ event, bodyZipKey, mimeType });
    }
  }

  // 4. Pass 2: inflate ONLY MIME-selected textual bodies + embedded error-context attachment
  const wantEmbeddedErrorContext =
    options.errorContextMarkdown === undefined && embeddedErrorContextKey !== undefined;
  const pass2Keys = new Set<string>(pass2BodyKeys);
  if (wantEmbeddedErrorContext && embeddedErrorContextKey) {
    pass2Keys.add(embeddedErrorContextKey);
  }

  let bodiesTruncated = false;
  let hasBodies = false;
  let embeddedErrorContextText: string | undefined;

  if (pass2Keys.size > 0) {
    const pass2 = readZipEntriesSafely(zipBytes, {
      filter: (name) => pass2Keys.has(name),
      maxEntries,
      maxEntryBytes: Math.max(maxResourceBodyBytes, DEFAULT_MAX_ERROR_CONTEXT_BYTES),
      maxTotalBytes,
      maxBytesForEntry: (name) =>
        name === embeddedErrorContextKey ? DEFAULT_MAX_ERROR_CONTEXT_BYTES : maxResourceBodyBytes,
    });

    for (const w of pass2.warnings) {
      // Avoid duplicating the truncated-ZIP streaming warning already emitted in Pass 1
      if (!warnings.includes(w)) {
        warnings.push(w);
      }
    }

    if (wantEmbeddedErrorContext && embeddedErrorContextKey) {
      const attBytes = pass2.entries.get(embeddedErrorContextKey);
      if (attBytes) {
        embeddedErrorContextText = strFromU8(attBytes);
      }
    }

    for (const item of pendingNetwork) {
      if (!item.bodyZipKey) continue;
      if (pass2.skippedOversize.has(item.bodyZipKey)) {
        item.event.bodyTruncated = true;
        bodiesTruncated = true;
        continue;
      }
      const bodyBytes = pass2.entries.get(item.bodyZipKey);
      if (bodyBytes) {
        item.event.responseBody = strFromU8(bodyBytes);
        item.event.bodyTruncated = false;
        hasBodies = true;
      }
    }
  }

  // 5. Deduplicate Chrome's automatic HTTP status console.error against networkEvents
  const allNetworkEvents = pendingNetwork.map((p) => p.event);
  const dedupedConsoleEvents = allConsoleEvents.filter(
    (c) => !isDuplicateHttpConsoleError(c, allNetworkEvents),
  );

  // 6. Compute failing window and flag `inFailingWindow`
  const effectiveWindow: TimeWindow | undefined =
    options.failingWindow ??
    inferredWindow ??
    (maxObservedWallTime > 0
      ? { startTime: maxObservedWallTime, endTime: maxObservedWallTime }
      : undefined);

  for (const net of allNetworkEvents) {
    net.inFailingWindow = effectiveWindow
      ? isInFailingWindow(net.startTime, effectiveWindow)
      : true;
  }
  for (const con of dedupedConsoleEvents) {
    con.inFailingWindow = effectiveWindow
      ? isInFailingWindow(con.timestamp, effectiveWindow)
      : true;
  }
  for (const perr of allPageErrors) {
    perr.inFailingWindow = effectiveWindow
      ? isInFailingWindow(perr.timestamp, effectiveWindow)
      : true;
  }

  // 7. Full-trace counts + bounded failing-window / fatal-earlier retention
  const totalConsoleErrors = dedupedConsoleEvents.filter((c) => c.type === 'error').length;
  const retainedNetwork = retainPriorityItems(
    allNetworkEvents,
    (e) =>
      e.status >= 400 ||
      e.status === -1 ||
      e.failureText !== undefined ||
      (e.mimeType?.includes('text/x-component') ?? false) ||
      (e.responseBody?.includes('"errors"') ?? false),
    MAX_NETWORK_EVENTS_RETAINED,
  );
  const retainedConsole = retainPriorityItems(
    dedupedConsoleEvents,
    (c) => c.type === 'error',
    MAX_CONSOLE_EVENTS_RETAINED,
  );
  const retainedPageErrors = retainPriorityItems(
    allPageErrors,
    () => true,
    MAX_PAGE_ERRORS_RETAINED,
  );

  // 8. DOM assembly: always decode frame-snapshots for baseline collapse + fallback,
  //    opportunistically use error-context.md YAML when available and valid.
  const frameDom = decodeFrameSnapshots(allFrameSnapshots);
  const rawErrorContext = options.errorContextMarkdown ?? embeddedErrorContextText;
  const ariaYaml = rawErrorContext !== undefined ? parseErrorContextYaml(rawErrorContext) : null;

  let domContext: DomContext | undefined;
  if (ariaYaml !== null) {
    domContext = {
      url: frameDom?.url ?? '',
      ...(frameDom?.title !== undefined ? { title: frameDom.title } : {}),
      format: 'aria-yaml',
      content: ariaYaml,
      ...(frameDom !== undefined ? { nodeCount: frameDom.nodeCount } : {}),
      ...(frameDom?.previousNodeCount !== undefined
        ? { previousNodeCount: frameDom.previousNodeCount }
        : {}),
    };
  } else if (frameDom !== undefined) {
    domContext = {
      url: frameDom.url,
      ...(frameDom.title !== undefined ? { title: frameDom.title } : {}),
      format: 'frame-snapshot-text',
      content: frameDom.content,
      nodeCount: frameDom.nodeCount,
      ...(frameDom.previousNodeCount !== undefined
        ? { previousNodeCount: frameDom.previousNodeCount }
        : {}),
    };
  }

  return {
    signals: {
      source: 'trace',
      traceCapabilities: {
        found: true,
        hasNetwork: allNetworkEvents.length > 0,
        hasBodies,
        bodiesTruncated,
        hasConsole: dedupedConsoleEvents.length > 0 || allPageErrors.length > 0,
        hasDomSnapshot: domContext !== undefined,
        parserVersion,
        warnings,
      },
      counts: {
        totalNetwork: allNetworkEvents.length,
        totalConsoleErrors,
        totalPageErrors: allPageErrors.length,
      },
      networkEvents: retainedNetwork,
      consoleEvents: retainedConsole,
      pageErrors: retainedPageErrors,
      ...(domContext !== undefined ? { domContext } : {}),
    },
    timeBaseDriftMs,
  };
}
