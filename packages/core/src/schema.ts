export const SCHEMA_VERSION = 1 as const;
export const SUPPORTED_PLAYWRIGHT_FLOOR = '1.57.0' as const;
export const SUPPORTED_TRACE_VERSIONS = [8, 9, 10] as const;

export type SupportedTraceVersion = (typeof SUPPORTED_TRACE_VERSIONS)[number];

export const FAILURE_BUNDLE_STATUSES = ['failed', 'timedOut', 'interrupted', 'flaky'] as const;
export type FailureBundleStatus = (typeof FAILURE_BUNDLE_STATUSES)[number];

export const ATTEMPT_STATUSES = ['passed', 'failed', 'timedOut', 'interrupted', 'skipped'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const SIGNAL_SOURCES = ['trace', 'error-only'] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

export const DOM_CONTEXT_FORMATS = ['aria-yaml', 'frame-snapshot-text'] as const;
export type DomContextFormat = (typeof DOM_CONTEXT_FORMATS)[number];

export interface ShardInfo {
  current: number;
  total: number;
}

export interface SourceLocation {
  /** POSIX-relative path from `rootDir`, or normalized absolute path if outside `rootDir`. */
  file: string;
  /** POSIX-normalized absolute path preserved for local tooling and re-runs. */
  absoluteFile: string;
  /** Raw 1-indexed line number reported by Playwright. */
  line: number;
  /** Raw 1-indexed column number reported by Playwright. */
  column: number;
}

export interface NormalizedError {
  message: string;
  stack?: string;
  value?: string;
  location?: SourceLocation;
}

export interface AttemptRecord {
  retry: number;
  status: AttemptStatus;
  durationMs: number;
  startTime: number;
  errors: NormalizedError[];
}

export interface FailingStep {
  title: string;
  category?: string;
  startTime: number;
  endTime: number;
  errorMessage?: string;
  location?: SourceLocation;
}

export interface TestMetadata {
  id: string;
  title: string;
  titlePath: string[];
  file: string;
  absoluteFile: string;
  line: number;
  column: number;
  projectName: string;
}

export interface TraceCapabilities {
  found: boolean;
  hasNetwork: boolean;
  hasBodies: boolean;
  bodiesTruncated: boolean;
  hasConsole: boolean;
  hasDomSnapshot: boolean;
  parserVersion: number | null;
  warnings: string[];
}

export interface SignalCounts {
  totalNetwork: number;
  totalConsoleErrors: number;
  totalPageErrors: number;
}

export interface NetworkEvent {
  url: string;
  origin: string;
  method: string;
  /** HTTP status code, or -1 for aborted/failed transport requests. */
  status: number;
  resourceType: string;
  mimeType?: string;
  startTime: number;
  durationMs?: number;
  failureText?: string;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  bodyTruncated?: boolean;
  inFailingWindow: boolean;
}

export interface ScriptLocation {
  url: string;
  lineNumber?: number;
  columnNumber?: number;
}

export interface ConsoleEvent {
  type: string;
  text: string;
  timestamp: number;
  location?: ScriptLocation;
  inFailingWindow: boolean;
}

export interface PageErrorEvent {
  name: string;
  message: string;
  stack?: string;
  timestamp: number;
  location?: ScriptLocation;
  inFailingWindow: boolean;
}

export interface DomContext {
  url: string;
  title?: string;
  format: DomContextFormat;
  content: string;
  nodeCount?: number;
  previousNodeCount?: number;
}

export interface FailureSignals {
  source: SignalSource;
  traceCapabilities: TraceCapabilities;
  counts: SignalCounts;
  networkEvents: NetworkEvent[];
  consoleEvents: ConsoleEvent[];
  pageErrors: PageErrorEvent[];
  domContext?: DomContext;
  tracePath?: string;
  videoPath?: string;
  screenshotPath?: string;
}

export interface RedactionSummary {
  totalRedactions: number;
  /** Counts per redaction rule name; never stores raw secret values. */
  ruleCounts: Record<string, number>;
}

export interface FailureBundle {
  schemaVersion: typeof SCHEMA_VERSION;
  runId: string;
  timestamp: string;
  shard?: ShardInfo;
  playwrightVersion: string;
  nodeVersion: string;
  rootDir: string;
  retriesConfigured: number;
  test: TestMetadata;
  status: FailureBundleStatus;
  attempts: AttemptRecord[];
  failingStep?: FailingStep;
  signals: FailureSignals;
  redactionSummary: RedactionSummary;
}

export interface LatestRunPointer {
  schemaVersion: typeof SCHEMA_VERSION;
  runId: string;
  timestamp: string;
  /** Safe POSIX-relative path inside `.gatekeeper/` (e.g. `runs/<runId>.jsonl`). */
  file: string;
  bundleCount: number;
  shard?: ShardInfo;
}

export class SchemaValidationError extends Error {
  readonly path?: string;

  constructor(message: string, path?: string) {
    super(path ? `${path}: ${message}` : message);
    this.name = 'SchemaValidationError';
    this.path = path;
  }
}

const FAILURE_BUNDLE_STATUS_SET = new Set<string>(FAILURE_BUNDLE_STATUSES);
const ATTEMPT_STATUS_SET = new Set<string>(ATTEMPT_STATUSES);
const SIGNAL_SOURCE_SET = new Set<string>(SIGNAL_SOURCES);
const DOM_CONTEXT_FORMAT_SET = new Set<string>(DOM_CONTEXT_FORMATS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertObject(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new SchemaValidationError('expected an object', path);
  }
  return value;
}

function assertString(value: unknown, path: string, nonEmpty = false): string {
  if (typeof value !== 'string') {
    throw new SchemaValidationError('expected a string', path);
  }
  if (nonEmpty && value.length === 0) {
    throw new SchemaValidationError('expected a non-empty string', path);
  }
  return value;
}

function assertOptionalString(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined;
  return assertString(value, path);
}

function assertBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    throw new SchemaValidationError('expected a boolean', path);
  }
  return value;
}

function assertOptionalBoolean(value: unknown, path: string): boolean | undefined {
  if (value === undefined) return undefined;
  return assertBoolean(value, path);
}

function assertFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SchemaValidationError('expected a finite number', path);
  }
  return value;
}

function assertNonNegativeNumber(value: unknown, path: string): number {
  const num = assertFiniteNumber(value, path);
  if (num < 0) {
    throw new SchemaValidationError('expected a non-negative number', path);
  }
  return num;
}

function assertOptionalNonNegativeNumber(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  return assertNonNegativeNumber(value, path);
}

function assertNonNegativeInt(value: unknown, path: string): number {
  const num = assertNonNegativeNumber(value, path);
  if (!Number.isInteger(num)) {
    throw new SchemaValidationError('expected a non-negative integer', path);
  }
  return num;
}

function assertOptionalNonNegativeInt(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  return assertNonNegativeInt(value, path);
}

function assertStringArray(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) {
    throw new SchemaValidationError('expected an array of strings', path);
  }
  for (let i = 0; i < value.length; i += 1) {
    assertString(value[i], `${path}[${i}]`);
  }
  return value as string[];
}

function assertOptionalStringRecord(
  value: unknown,
  path: string,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const obj = assertObject(value, path);
  for (const [k, v] of Object.entries(obj)) {
    assertString(v, `${path}.${k}`);
  }
  return obj as Record<string, string>;
}

function assertSchemaVersion(obj: Record<string, unknown>): void {
  const version = obj.schemaVersion;
  if (version === undefined) {
    throw new SchemaValidationError(
      `missing required field (supported: ${SCHEMA_VERSION})`,
      'schemaVersion',
    );
  }
  if (version !== SCHEMA_VERSION) {
    throw new SchemaValidationError(
      `Unsupported schemaVersion ${String(version)} (supported: ${SCHEMA_VERSION}). Upgrade healgate or regenerate bundles.`,
      'schemaVersion',
    );
  }
}

function assertShard(value: unknown, path: string): ShardInfo | undefined {
  if (value === undefined) return undefined;
  const obj = assertObject(value, path);
  const current = assertNonNegativeInt(obj.current, `${path}.current`);
  const total = assertNonNegativeInt(obj.total, `${path}.total`);
  if (current < 1 || total < 1 || current > total) {
    throw new SchemaValidationError(
      `invalid shard range (${current}/${total}); expected 1 <= current <= total`,
      path,
    );
  }
  return obj as unknown as ShardInfo;
}

function assertSourceLocation(value: unknown, path: string): SourceLocation {
  const obj = assertObject(value, path);
  assertString(obj.file, `${path}.file`, true);
  assertString(obj.absoluteFile, `${path}.absoluteFile`, true);
  assertNonNegativeInt(obj.line, `${path}.line`);
  assertNonNegativeInt(obj.column, `${path}.column`);
  return obj as unknown as SourceLocation;
}

function assertOptionalScriptLocation(value: unknown, path: string): ScriptLocation | undefined {
  if (value === undefined) return undefined;
  const obj = assertObject(value, path);
  assertString(obj.url, `${path}.url`);
  assertOptionalNonNegativeInt(obj.lineNumber, `${path}.lineNumber`);
  assertOptionalNonNegativeInt(obj.columnNumber, `${path}.columnNumber`);
  return obj as unknown as ScriptLocation;
}

function assertNormalizedError(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertString(obj.message, `${path}.message`);
  assertOptionalString(obj.stack, `${path}.stack`);
  assertOptionalString(obj.value, `${path}.value`);
  if (obj.location !== undefined) {
    assertSourceLocation(obj.location, `${path}.location`);
  }
}

function assertAttempt(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertNonNegativeInt(obj.retry, `${path}.retry`);
  const status = assertString(obj.status, `${path}.status`);
  if (!ATTEMPT_STATUS_SET.has(status)) {
    throw new SchemaValidationError(
      `invalid attempt status "${status}" (expected one of: ${ATTEMPT_STATUSES.join(', ')})`,
      `${path}.status`,
    );
  }
  assertNonNegativeNumber(obj.durationMs, `${path}.durationMs`);
  assertFiniteNumber(obj.startTime, `${path}.startTime`);
  if (!Array.isArray(obj.errors)) {
    throw new SchemaValidationError('expected an array', `${path}.errors`);
  }
  for (let i = 0; i < obj.errors.length; i += 1) {
    assertNormalizedError(obj.errors[i], `${path}.errors[${i}]`);
  }
}

function assertFailingStep(value: unknown, path: string): void {
  if (value === undefined) return;
  const obj = assertObject(value, path);
  assertString(obj.title, `${path}.title`, true);
  assertOptionalString(obj.category, `${path}.category`);
  assertFiniteNumber(obj.startTime, `${path}.startTime`);
  assertFiniteNumber(obj.endTime, `${path}.endTime`);
  assertOptionalString(obj.errorMessage, `${path}.errorMessage`);
  if (obj.location !== undefined) {
    assertSourceLocation(obj.location, `${path}.location`);
  }
}

function assertNetworkEvent(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertString(obj.url, `${path}.url`, true);
  assertString(obj.origin, `${path}.origin`);
  assertString(obj.method, `${path}.method`, true);
  const status = assertFiniteNumber(obj.status, `${path}.status`);
  if (!Number.isInteger(status) || status < -1) {
    throw new SchemaValidationError('expected an integer >= -1', `${path}.status`);
  }
  assertString(obj.resourceType, `${path}.resourceType`);
  assertOptionalString(obj.mimeType, `${path}.mimeType`);
  assertFiniteNumber(obj.startTime, `${path}.startTime`);
  assertOptionalNonNegativeNumber(obj.durationMs, `${path}.durationMs`);
  assertOptionalString(obj.failureText, `${path}.failureText`);
  assertOptionalStringRecord(obj.requestHeaders, `${path}.requestHeaders`);
  assertOptionalStringRecord(obj.responseHeaders, `${path}.responseHeaders`);
  assertOptionalString(obj.responseBody, `${path}.responseBody`);
  assertOptionalBoolean(obj.bodyTruncated, `${path}.bodyTruncated`);
  assertBoolean(obj.inFailingWindow, `${path}.inFailingWindow`);
}

function assertConsoleEvent(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertString(obj.type, `${path}.type`, true);
  assertString(obj.text, `${path}.text`);
  assertFiniteNumber(obj.timestamp, `${path}.timestamp`);
  assertOptionalScriptLocation(obj.location, `${path}.location`);
  assertBoolean(obj.inFailingWindow, `${path}.inFailingWindow`);
}

function assertPageErrorEvent(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertString(obj.name, `${path}.name`);
  assertString(obj.message, `${path}.message`);
  assertOptionalString(obj.stack, `${path}.stack`);
  assertFiniteNumber(obj.timestamp, `${path}.timestamp`);
  assertOptionalScriptLocation(obj.location, `${path}.location`);
  assertBoolean(obj.inFailingWindow, `${path}.inFailingWindow`);
}

function assertDomContext(value: unknown, path: string): void {
  if (value === undefined) return;
  const obj = assertObject(value, path);
  assertString(obj.url, `${path}.url`);
  assertOptionalString(obj.title, `${path}.title`);
  const format = assertString(obj.format, `${path}.format`);
  if (!DOM_CONTEXT_FORMAT_SET.has(format)) {
    throw new SchemaValidationError(
      `invalid domContext format "${format}" (expected one of: ${DOM_CONTEXT_FORMATS.join(', ')})`,
      `${path}.format`,
    );
  }
  assertString(obj.content, `${path}.content`);
  assertOptionalNonNegativeInt(obj.nodeCount, `${path}.nodeCount`);
  assertOptionalNonNegativeInt(obj.previousNodeCount, `${path}.previousNodeCount`);
}

function assertSignals(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  const source = assertString(obj.source, `${path}.source`);
  if (!SIGNAL_SOURCE_SET.has(source)) {
    throw new SchemaValidationError(
      `invalid signals source "${source}" (expected one of: ${SIGNAL_SOURCES.join(', ')})`,
      `${path}.source`,
    );
  }

  const caps = assertObject(obj.traceCapabilities, `${path}.traceCapabilities`);
  assertBoolean(caps.found, `${path}.traceCapabilities.found`);
  assertBoolean(caps.hasNetwork, `${path}.traceCapabilities.hasNetwork`);
  assertBoolean(caps.hasBodies, `${path}.traceCapabilities.hasBodies`);
  assertBoolean(caps.bodiesTruncated, `${path}.traceCapabilities.bodiesTruncated`);
  assertBoolean(caps.hasConsole, `${path}.traceCapabilities.hasConsole`);
  assertBoolean(caps.hasDomSnapshot, `${path}.traceCapabilities.hasDomSnapshot`);
  if (caps.parserVersion !== null) {
    assertNonNegativeInt(caps.parserVersion, `${path}.traceCapabilities.parserVersion`);
  }
  assertStringArray(caps.warnings, `${path}.traceCapabilities.warnings`);

  const counts = assertObject(obj.counts, `${path}.counts`);
  assertNonNegativeInt(counts.totalNetwork, `${path}.counts.totalNetwork`);
  assertNonNegativeInt(counts.totalConsoleErrors, `${path}.counts.totalConsoleErrors`);
  assertNonNegativeInt(counts.totalPageErrors, `${path}.counts.totalPageErrors`);

  if (!Array.isArray(obj.networkEvents)) {
    throw new SchemaValidationError('expected an array', `${path}.networkEvents`);
  }
  for (let i = 0; i < obj.networkEvents.length; i += 1) {
    assertNetworkEvent(obj.networkEvents[i], `${path}.networkEvents[${i}]`);
  }

  if (!Array.isArray(obj.consoleEvents)) {
    throw new SchemaValidationError('expected an array', `${path}.consoleEvents`);
  }
  for (let i = 0; i < obj.consoleEvents.length; i += 1) {
    assertConsoleEvent(obj.consoleEvents[i], `${path}.consoleEvents[${i}]`);
  }

  if (!Array.isArray(obj.pageErrors)) {
    throw new SchemaValidationError('expected an array', `${path}.pageErrors`);
  }
  for (let i = 0; i < obj.pageErrors.length; i += 1) {
    assertPageErrorEvent(obj.pageErrors[i], `${path}.pageErrors[${i}]`);
  }

  assertDomContext(obj.domContext, `${path}.domContext`);
  assertOptionalString(obj.tracePath, `${path}.tracePath`);
  assertOptionalString(obj.videoPath, `${path}.videoPath`);
  assertOptionalString(obj.screenshotPath, `${path}.screenshotPath`);
}

function assertRedactionSummary(value: unknown, path: string): void {
  const obj = assertObject(value, path);
  assertNonNegativeInt(obj.totalRedactions, `${path}.totalRedactions`);
  const ruleCounts = assertObject(obj.ruleCounts, `${path}.ruleCounts`);
  for (const [rule, count] of Object.entries(ruleCounts)) {
    assertNonNegativeInt(count, `${path}.ruleCounts.${rule}`);
  }
}

function assertSafeRelativePointerFile(value: unknown, path: string): string {
  const file = assertString(value, path, true);
  if (
    file.includes('\\') ||
    file.includes('\0') ||
    file.startsWith('/') ||
    /^[A-Za-z]:/.test(file)
  ) {
    throw new SchemaValidationError('must be a safe POSIX-relative path inside .gatekeeper/', path);
  }
  const segments = file.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new SchemaValidationError('must not contain empty, ".", or ".." path segments', path);
  }
  return file;
}

/**
 * Runtime-validates an untrusted value as a v1 `FailureBundle`.
 * Throws `SchemaValidationError` with an actionable message on version or shape errors.
 */
export function assertFailureBundle(value: unknown): FailureBundle {
  const obj = assertObject(value, 'bundle');
  assertSchemaVersion(obj);
  assertString(obj.runId, 'runId', true);
  assertString(obj.timestamp, 'timestamp', true);
  assertShard(obj.shard, 'shard');
  assertString(obj.playwrightVersion, 'playwrightVersion', true);
  assertString(obj.nodeVersion, 'nodeVersion', true);
  assertString(obj.rootDir, 'rootDir', true);
  assertNonNegativeInt(obj.retriesConfigured, 'retriesConfigured');

  const test = assertObject(obj.test, 'test');
  assertString(test.id, 'test.id', true);
  assertString(test.title, 'test.title', true);
  assertStringArray(test.titlePath, 'test.titlePath');
  assertString(test.file, 'test.file', true);
  assertString(test.absoluteFile, 'test.absoluteFile', true);
  assertNonNegativeInt(test.line, 'test.line');
  assertNonNegativeInt(test.column, 'test.column');
  assertString(test.projectName, 'test.projectName');

  const status = assertString(obj.status, 'status');
  if (!FAILURE_BUNDLE_STATUS_SET.has(status)) {
    throw new SchemaValidationError(
      `invalid status "${status}" (expected one of: ${FAILURE_BUNDLE_STATUSES.join(', ')})`,
      'status',
    );
  }

  if (!Array.isArray(obj.attempts) || obj.attempts.length === 0) {
    throw new SchemaValidationError('expected a non-empty array of attempts', 'attempts');
  }
  for (let i = 0; i < obj.attempts.length; i += 1) {
    assertAttempt(obj.attempts[i], `attempts[${i}]`);
  }

  assertFailingStep(obj.failingStep, 'failingStep');
  assertSignals(obj.signals, 'signals');
  assertRedactionSummary(obj.redactionSummary, 'redactionSummary');

  return obj as unknown as FailureBundle;
}

export function isFailureBundle(value: unknown): value is FailureBundle {
  try {
    assertFailureBundle(value);
    return true;
  } catch {
    return false;
  }
}

export function serializeFailureBundleJsonl(bundles: readonly FailureBundle[]): string {
  if (bundles.length === 0) return '';
  return `${bundles.map((bundle) => JSON.stringify(bundle)).join('\n')}\n`;
}

export function parseFailureBundleJsonl(content: string): FailureBundle[] {
  const bundles: FailureBundle[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]?.trim() ?? '';
    if (raw.length === 0) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new SchemaValidationError(`invalid JSON on line ${i + 1}: ${detail}`, `line:${i + 1}`);
    }

    try {
      bundles.push(assertFailureBundle(parsed));
    } catch (err) {
      if (err instanceof SchemaValidationError) {
        throw new SchemaValidationError(
          `line ${i + 1}: ${err.message}`,
          err.path ? `line:${i + 1}.${err.path}` : `line:${i + 1}`,
        );
      }
      throw err;
    }
  }

  return bundles;
}

export function assertLatestRunPointer(value: unknown): LatestRunPointer {
  const obj = assertObject(value, 'latestRunPointer');
  assertSchemaVersion(obj);
  assertString(obj.runId, 'runId', true);
  assertString(obj.timestamp, 'timestamp', true);
  assertSafeRelativePointerFile(obj.file, 'file');
  assertNonNegativeInt(obj.bundleCount, 'bundleCount');
  assertShard(obj.shard, 'shard');
  return obj as unknown as LatestRunPointer;
}

export function isLatestRunPointer(value: unknown): value is LatestRunPointer {
  try {
    assertLatestRunPointer(value);
    return true;
  } catch {
    return false;
  }
}
