import type {
  AttemptRecord,
  ConsoleEvent,
  DomContext,
  FailingStep,
  FailureBundle,
  NetworkEvent,
  NormalizedError,
  PageErrorEvent,
  RedactionSummary,
} from './schema.js';

export const DEFAULT_MAX_BODY_BYTES = 65_536;
export const DEFAULT_MAX_JSON_DEPTH = 32;

export interface RedactOptions {
  /** Additional user-configured regexes (or pattern strings) to redact. */
  redactPatterns?: ReadonlyArray<string | RegExp>;
  /** Additional user-configured header, query, JSON, or key-value names to redact. */
  redactKeys?: ReadonlyArray<string>;
  /** Per-body UTF-8 byte cap before redaction (default 64 KB). */
  maxBodyBytes?: number;
  /** Maximum recursion depth for JSON walking (default 32). */
  maxDepth?: number;
}

export interface RedactBodyOptions extends RedactOptions {
  mimeType?: string;
}

export interface RedactResult<T> {
  value: T;
  summary: RedactionSummary;
}

export interface RedactBodyResult extends RedactResult<string> {
  truncated: boolean;
}

const ALREADY_REDACTED_EXACT_RE = /^\[REDACTED:[a-z0-9_.:-]+\]$/i;

const SENSITIVE_HEADER_EXACT = new Set([
  'authorization',
  'proxy-authorization',
  'www-authenticate',
  'proxy-authenticate',
  'cookie',
  'set-cookie',
  'cookie2',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-refresh-token',
  'x-csrf-token',
  'x-xsrf-token',
  'csrf-token',
  'xsrf-token',
  'x-session-token',
  'x-session-id',
  'x-secret',
  'x-secret-key',
  'x-signature',
  'x-hub-signature',
  'x-hub-signature-256',
  'x-amz-security-token',
  'x-goog-api-key',
  'x-supabase-auth',
]);

const SENSITIVE_HEADER_SEGMENT_RE =
  /(?:^|[-_])(auth|authorization|token|secret|password|passwd|pwd|cookie|session|api[-_]?key|csrf|xsrf|signature|credential|private[-_]?key)(?:$|[-_])/i;

const URL_BEARING_HEADERS = new Set(['location', 'referer', 'referrer']);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'auth_token',
  'api_key',
  'apikey',
  'secret',
  'client_secret',
  'secret_key',
  'password',
  'passwd',
  'pwd',
  'sig',
  'signature',
  'code',
  'auth_code',
  'jwt',
  'session',
  'session_id',
  'sessionid',
  'sid',
  'csrf',
  'csrf_token',
  'xsrf',
  'xsrf_token',
  'cookie',
  'auth',
  'authorization',
  'bearer',
  'credential',
  'credentials',
  'private_key',
  'access_key',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
]);

const SENSITIVE_QUERY_SEGMENT_RE =
  /(?:^|[-_])(password|passwd|pwd|secret|token|apikey|api[-_]?key|jwt|cookie|session|credential|credentials|private[-_]?key|signature)(?:$|[-_])/i;

/** Normalized (lowercase, stripped of `_` and `-`) sensitive JSON property names. */
const SENSITIVE_JSON_KEYS_NORMALIZED = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'clientsecret',
  'secretkey',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'token',
  'jwt',
  'session',
  'sessionid',
  'sid',
  'cookie',
  'cookies',
  'authorization',
  'privatekey',
  'accesskey',
  'csrftoken',
  'xsrftoken',
  'credential',
  'credentials',
  'signature',
  'ssn',
  'creditcard',
  'cardnumber',
  'cvv',
  'pin',
]);

/** Matches compound JSON keys such as `userPassword`, `resetToken`, `stripeSecret`, `myApiKey`. */
const SENSITIVE_JSON_SUFFIX_RE =
  /(?:password|passwd|secret|token|apikey|privatekey|accesskey|credential|credentials|cookie|cookies|jwt)$/i;

/** Inline key names scanned in free text, form-encoded bodies, and truncated JSON. */
const BUILTIN_INLINE_KEYS = [
  'access_token',
  'refresh_token',
  'id_token',
  'auth_token',
  'client_secret',
  'secret_key',
  'private_key',
  'access_key',
  'api_key',
  'apikey',
  'apiKey',
  'csrf_token',
  'xsrf_token',
  'session_id',
  'sessionid',
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'jwt',
  'session',
  'cookie',
  'authorization',
  'credential',
  'credentials',
  'signature',
  'sig',
];

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const BEARER_RE =
  /(\bBearer\s+)(?!\[REDACTED:)(?!(?:token|tokens|auth|header|scheme)\b)([A-Za-z0-9._~+/=-]{6,})/gi;
const BASIC_RE = /(\bBasic\s+)(?!\[REDACTED:)([A-Za-z0-9+/=]{8,})/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const SK_ANT_RE = /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g;
const SK_KEY_RE = /\b(?:sk-[A-Za-z0-9_-]{10,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,})\b/g;
const GOOGLE_API_KEY_RE = /\bAIza[0-9A-Za-z_-]{16,}\b/g;
const GITHUB_PAT_RE = /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g;
const GITHUB_TOKEN_RE = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const SLACK_TOKEN_RE = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const NPM_TOKEN_RE = /\bnpm_[A-Za-z0-9]{16,}\b/g;
const DB_URL_RE =
  /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^:\s/@]+:)(?!\[REDACTED:)([^@\s/]+)(@)/gi;
const ARIA_SENSITIVE_INPUT_RE =
  /((?:textbox|combobox|searchbox)\s+"[^"\r\n]*(?:password|passwd|secret|token|api[-_\s]?key|credit\s*card|cvv|ssn)[^"\r\n]*"\s*:\s*)(?!\[REDACTED:)([^\r\n]+)/gi;

const RSC_FLIGHT_LINE_RE = /^([0-9a-f]+:[A-Z]?)(\{[\s\S]*\}|\[[\s\S]*\])$/;
const REDACTED_URL_CRED_PREFIX_RE = /^([a-z][a-z0-9+.-]*:\/\/)(\[REDACTED:credentials\]@)(.*)$/i;

class RedactionTracker {
  private total = 0;
  private readonly counts: Record<string, number> = {};

  record(rule: string): void {
    this.total += 1;
    this.counts[rule] = (this.counts[rule] ?? 0) + 1;
  }

  toSummary(): RedactionSummary {
    return {
      totalRedactions: this.total,
      ruleCounts: { ...this.counts },
    };
  }
}

function normalizeKeyLoose(key: string): string {
  return key.toLowerCase().replaceAll(/[-_]/g, '');
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildUserKeySets(options?: RedactOptions): {
  exactLower: Set<string>;
  loose: Set<string>;
  rawKeys: string[];
} {
  const exactLower = new Set<string>();
  const loose = new Set<string>();
  const rawKeys: string[] = [];
  for (const key of options?.redactKeys ?? []) {
    const trimmed = key.trim();
    if (trimmed.length === 0) continue;
    rawKeys.push(trimmed);
    exactLower.add(trimmed.toLowerCase());
    loose.add(normalizeKeyLoose(trimmed));
  }
  return { exactLower, loose, rawKeys };
}

function compileUserPatterns(options?: RedactOptions): Array<{ rule: string; re: RegExp }> {
  const compiled: Array<{ rule: string; re: RegExp }> = [];
  const patterns = options?.redactPatterns ?? [];
  for (let i = 0; i < patterns.length; i += 1) {
    const pat = patterns[i];
    if (pat === undefined) continue;
    try {
      let re: RegExp;
      if (typeof pat === 'string') {
        if (pat.length === 0) continue;
        re = new RegExp(pat, 'g');
      } else {
        if (pat.source === '' || pat.source === '(?:)') continue;
        const flags = pat.flags.includes('g') ? pat.flags : `${pat.flags}g`;
        re = new RegExp(pat.source, flags);
      }
      compiled.push({ rule: `custom:pattern[${i}]`, re });
    } catch {
      // Ignore malformed user regex rather than crashing reporter/CLI.
    }
  }
  return compiled;
}

function isSensitiveHeader(name: string, userKeys: ReturnType<typeof buildUserKeySets>): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_HEADER_EXACT.has(lower)) return true;
  if (userKeys.exactLower.has(lower) || userKeys.loose.has(normalizeKeyLoose(lower))) return true;
  return SENSITIVE_HEADER_SEGMENT_RE.test(lower);
}

function isSensitiveQueryKey(name: string, userKeys: ReturnType<typeof buildUserKeySets>): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_QUERY_KEYS.has(lower)) return true;
  if (userKeys.exactLower.has(lower) || userKeys.loose.has(normalizeKeyLoose(lower))) return true;
  return SENSITIVE_QUERY_SEGMENT_RE.test(lower);
}

function isSensitiveJsonKey(name: string, userKeys: ReturnType<typeof buildUserKeySets>): boolean {
  const loose = normalizeKeyLoose(name);
  if (SENSITIVE_JSON_KEYS_NORMALIZED.has(loose)) return true;
  if (userKeys.exactLower.has(name.toLowerCase()) || userKeys.loose.has(loose)) return true;
  return SENSITIVE_JSON_SUFFIX_RE.test(loose);
}

function buildInlineKeyGroup(userKeys: ReturnType<typeof buildUserKeySets>): string {
  const all = new Set<string>(BUILTIN_INLINE_KEYS);
  for (const key of userKeys.rawKeys) {
    all.add(key);
  }
  return [...all]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
}

function redactTextInternal(
  input: string,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
): string {
  if (input.length === 0 || ALREADY_REDACTED_EXACT_RE.test(input)) {
    return input;
  }

  let out = input;

  const replaceSimple = (re: RegExp, rule: string, tag: string): void => {
    out = out.replace(re, () => {
      tracker.record(rule);
      return `[REDACTED:${tag}]`;
    });
  };

  replaceSimple(PEM_PRIVATE_KEY_RE, 'pattern:private-key', 'private-key');

  out = out.replace(BEARER_RE, (_match, prefix: string) => {
    tracker.record('pattern:bearer');
    return `${prefix}[REDACTED:bearer]`;
  });

  out = out.replace(BASIC_RE, (_match, prefix: string) => {
    tracker.record('pattern:basic-auth');
    return `${prefix}[REDACTED:basic-auth]`;
  });

  replaceSimple(JWT_RE, 'pattern:jwt', 'jwt');
  replaceSimple(SK_ANT_RE, 'pattern:sk-ant', 'api-key');
  replaceSimple(SK_KEY_RE, 'pattern:sk', 'api-key');
  replaceSimple(GOOGLE_API_KEY_RE, 'pattern:google-api-key', 'api-key');
  replaceSimple(GITHUB_PAT_RE, 'pattern:github-pat', 'github-pat');
  replaceSimple(GITHUB_TOKEN_RE, 'pattern:github-token', 'github-token');
  replaceSimple(AWS_KEY_RE, 'pattern:aws-key', 'aws-key');
  replaceSimple(SLACK_TOKEN_RE, 'pattern:slack-token', 'slack-token');
  replaceSimple(NPM_TOKEN_RE, 'pattern:npm-token', 'npm-token');

  out = out.replace(DB_URL_RE, (_match, prefix: string, _pass: string, at: string) => {
    tracker.record('pattern:db-url');
    return `${prefix}[REDACTED:db-password]${at}`;
  });

  out = out.replace(ARIA_SENSITIVE_INPUT_RE, (_match, prefix: string) => {
    tracker.record('pattern:aria-input');
    return `${prefix}[REDACTED:aria-input]`;
  });

  // Inline key-value pairs: JSON `"key": "val"`, truncated JSON `"key": "val`, and `key=val`
  const keyGroup = buildInlineKeyGroup(userKeys);

  const jsonKvQuotedRe = new RegExp(
    `(["'])(${keyGroup})\\1(\\s*:\\s*)(["'])(?!\\[REDACTED:)((?:\\\\.|[^"'\\\\\\r\\n])+)\\4`,
    'gi',
  );
  out = out.replace(jsonKvQuotedRe, (_m, q1: string, key: string, sep: string, q2: string) => {
    tracker.record('pattern:json-kv');
    return `${q1}${key}${q1}${sep}${q2}[REDACTED:${key.toLowerCase()}]${q2}`;
  });

  // Truncated JSON string cut off by body cap without a closing quote
  const jsonKvTruncatedRe = new RegExp(
    `("(${keyGroup})"\\s*:\\s*")(?!\\[REDACTED:)((?:\\\\.|[^"\\\\\\r\\n])+)$`,
    'i',
  );
  out = out.replace(jsonKvTruncatedRe, (_m, prefix: string, key: string) => {
    tracker.record('pattern:json-kv');
    return `${prefix}[REDACTED:${key.toLowerCase()}]`;
  });

  // Quoted key="secret value" or unquoted key=secret_value (forms, cookies, query fragments, logs)
  const kvQuotedRe = new RegExp(
    `(\\b(${keyGroup})\\s*=\\s*)(["'])(?!\\[REDACTED:)([^"'\\r\\n]+)\\3`,
    'gi',
  );
  out = out.replace(kvQuotedRe, (_m, prefix: string, key: string, quote: string) => {
    tracker.record('pattern:kv');
    return `${prefix}${quote}[REDACTED:${key.toLowerCase()}]${quote}`;
  });

  const kvUnquotedRe = new RegExp(
    `(\\b(${keyGroup})\\s*=\\s*)(?!\\[REDACTED:|["'])([^\\s&;,"'<>\\}\\]\\)]+)`,
    'gi',
  );
  out = out.replace(kvUnquotedRe, (_m, prefix: string, key: string) => {
    tracker.record('pattern:kv');
    return `${prefix}[REDACTED:${key.toLowerCase()}]`;
  });

  // User-configured custom patterns
  for (const { rule, re } of userPatterns) {
    re.lastIndex = 0;
    out = out.replace(re, (match) => {
      if (match.length === 0 || ALREADY_REDACTED_EXACT_RE.test(match)) {
        return match;
      }
      tracker.record(rule);
      return '[REDACTED:custom]';
    });
  }

  return out;
}

function redactQueryPairs(
  rawQuery: string,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
): string {
  if (rawQuery.length === 0) return rawQuery;
  return rawQuery
    .split('&')
    .map((segment) => {
      if (segment.length === 0) return segment;
      const eqIdx = segment.indexOf('=');
      if (eqIdx === -1) {
        return redactTextInternal(segment, tracker, userKeys, userPatterns);
      }
      const rawKey = segment.slice(0, eqIdx);
      const rawVal = segment.slice(eqIdx + 1);
      let decodedKey = rawKey;
      try {
        decodedKey = decodeURIComponent(rawKey);
      } catch {
        // Keep rawKey if malformed percent-encoding.
      }
      if (isSensitiveQueryKey(decodedKey, userKeys)) {
        if (rawVal.length === 0 || ALREADY_REDACTED_EXACT_RE.test(rawVal)) {
          return segment;
        }
        const lower = decodedKey.toLowerCase();
        tracker.record(`url-param:${lower}`);
        return `${rawKey}=[REDACTED:${lower}]`;
      }
      const scrubbedVal = redactTextInternal(rawVal, tracker, userKeys, userPatterns);
      return `${rawKey}=${scrubbedVal}`;
    })
    .join('&');
}

function redactUrlInternal(
  rawUrl: string,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
): string {
  if (rawUrl.length === 0) return rawUrl;

  // Handle already-redacted credential prefix cleanly for idempotent re-runs
  const priorCredMatch = REDACTED_URL_CRED_PREFIX_RE.exec(rawUrl);
  const hadRedactedCreds = priorCredMatch !== null;
  const parseCandidate = priorCredMatch ? `${priorCredMatch[1]}${priorCredMatch[3]}` : rawUrl;

  const isAbsolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(parseCandidate);
  const dummyOrigin = 'http://healgate.invalid';

  try {
    const parsed = isAbsolute ? new URL(parseCandidate) : new URL(parseCandidate, dummyOrigin);

    let credsPrefix = hadRedactedCreds ? '[REDACTED:credentials]@' : '';
    if (isAbsolute && (parsed.username.length > 0 || parsed.password.length > 0)) {
      tracker.record('url:credentials');
      credsPrefix = '[REDACTED:credentials]@';
    }

    const queryPart =
      parsed.search.length > 1
        ? `?${redactQueryPairs(parsed.search.slice(1), tracker, userKeys, userPatterns)}`
        : parsed.search;

    let hashPart = parsed.hash;
    if (hashPart.length > 1) {
      const inner = hashPart.slice(1);
      hashPart = inner.includes('=')
        ? `#${redactQueryPairs(inner, tracker, userKeys, userPatterns)}`
        : `#${redactTextInternal(inner, tracker, userKeys, userPatterns)}`;
    }

    const cleanPath = redactTextInternal(parsed.pathname, tracker, userKeys, userPatterns);
    if (isAbsolute) {
      return `${parsed.protocol}//${credsPrefix}${parsed.host}${cleanPath}${queryPart}${hashPart}`;
    }

    // Preserve relative URL shape without synthetic origin
    const relativePath = parseCandidate.startsWith('/') ? cleanPath : cleanPath.replace(/^\//, '');
    return `${relativePath}${queryPart}${hashPart}`;
  } catch {
    return redactTextInternal(rawUrl, tracker, userKeys, userPatterns);
  }
}

function redactHeadersInternal(
  headers: Readonly<Record<string, string>>,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (isSensitiveHeader(name, userKeys)) {
      if (ALREADY_REDACTED_EXACT_RE.test(value)) {
        out[name] = value;
      } else {
        tracker.record(`header:${lower}`);
        out[name] = `[REDACTED:${lower}]`;
      }
      continue;
    }

    if (URL_BEARING_HEADERS.has(lower)) {
      out[name] = redactUrlInternal(value, tracker, userKeys, userPatterns);
      continue;
    }

    out[name] = redactTextInternal(value, tracker, userKeys, userPatterns);
  }
  return out;
}

function redactJsonInternal(
  value: unknown,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
  maxDepth: number,
  depth: number,
  ancestors: WeakSet<object>,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactTextInternal(value, tracker, userKeys, userPatterns);
  }
  if (typeof value !== 'object') {
    return value;
  }

  if (ancestors.has(value)) {
    return '[Circular]';
  }
  if (depth >= maxDepth) {
    return '[Truncated:max-depth]';
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) =>
        redactJsonInternal(item, tracker, userKeys, userPatterns, maxDepth, depth + 1, ancestors),
      );
    }

    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      let nextVal: unknown;
      if (isSensitiveJsonKey(key, userKeys)) {
        if (entry === null || entry === undefined) {
          nextVal = entry;
        } else if (typeof entry === 'string' && ALREADY_REDACTED_EXACT_RE.test(entry)) {
          nextVal = entry;
        } else {
          const normalized = normalizeKeyLoose(key);
          tracker.record(`json-key:${normalized}`);
          nextVal = `[REDACTED:${normalized}]`;
        }
      } else {
        nextVal = redactJsonInternal(
          entry,
          tracker,
          userKeys,
          userPatterns,
          maxDepth,
          depth + 1,
          ancestors,
        );
      }

      // Use defineProperty so untrusted "__proto__" keys cannot mutate out's prototype
      Object.defineProperty(out, key, {
        value: nextVal,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function truncateUtf8Safe(input: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(input, 'utf8');
  if (buf.length <= maxBytes) {
    return { text: input, truncated: false };
  }

  let end = maxBytes;
  // Back off from UTF-8 continuation bytes (10xxxxxx) to avoid splitting a code point
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: buf.subarray(0, end).toString('utf8'),
    truncated: true,
  };
}

function redactBodyInternal(
  body: string,
  tracker: RedactionTracker,
  userKeys: ReturnType<typeof buildUserKeySets>,
  userPatterns: Array<{ rule: string; re: RegExp }>,
  options?: RedactBodyOptions,
): { value: string; truncated: boolean } {
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_JSON_DEPTH;
  const { text: capped, truncated } = truncateUtf8Safe(body, maxBodyBytes);

  const mimeLower = (options?.mimeType ?? '').toLowerCase();
  const trimmed = capped.trimStart();

  let redactedBody: string;
  if (
    (trimmed.startsWith('{') || trimmed.startsWith('[')) &&
    !mimeLower.includes('text/x-component')
  ) {
    try {
      const parsed: unknown = JSON.parse(capped);
      const redacted = redactJsonInternal(
        parsed,
        tracker,
        userKeys,
        userPatterns,
        maxDepth,
        0,
        new WeakSet<object>(),
      );
      redactedBody = JSON.stringify(redacted);
    } catch {
      redactedBody = redactTextInternal(capped, tracker, userKeys, userPatterns);
    }
  } else if (
    mimeLower.includes('text/x-component') ||
    RSC_FLIGHT_LINE_RE.test(trimmed.split('\n')[0] ?? '')
  ) {
    const lines = capped.split('\n');
    const redactedLines = lines.map((line) => {
      const match = RSC_FLIGHT_LINE_RE.exec(line);
      if (match) {
        const prefix = match[1] ?? '';
        const jsonPart = match[2] ?? '';
        try {
          const parsed: unknown = JSON.parse(jsonPart);
          const redacted = redactJsonInternal(
            parsed,
            tracker,
            userKeys,
            userPatterns,
            maxDepth,
            0,
            new WeakSet<object>(),
          );
          return `${prefix}${JSON.stringify(redacted)}`;
        } catch {
          // Fall through to text redaction for malformed/truncated frame line
        }
      }
      return redactTextInternal(line, tracker, userKeys, userPatterns);
    });
    redactedBody = redactedLines.join('\n');
  } else {
    redactedBody = redactTextInternal(capped, tracker, userKeys, userPatterns);
  }

  const finalCapped = truncateUtf8Safe(redactedBody, maxBodyBytes);
  return {
    value: finalCapped.text,
    truncated: truncated || finalCapped.truncated,
  };
}

function mergeRedactionSummaries(
  existing: RedactionSummary,
  added: RedactionSummary,
): RedactionSummary {
  const ruleCounts: Record<string, number> = { ...existing.ruleCounts };
  for (const [rule, count] of Object.entries(added.ruleCounts)) {
    ruleCounts[rule] = (ruleCounts[rule] ?? 0) + count;
  }
  return {
    totalRedactions: existing.totalRedactions + added.totalRedactions,
    ruleCounts,
  };
}

export function redactHeaders(
  headers: Readonly<Record<string, string>>,
  options?: RedactOptions,
): RedactResult<Record<string, string>> {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);
  return {
    value: redactHeadersInternal(headers, tracker, userKeys, userPatterns),
    summary: tracker.toSummary(),
  };
}

export function redactUrl(url: string, options?: RedactOptions): RedactResult<string> {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);
  return {
    value: redactUrlInternal(url, tracker, userKeys, userPatterns),
    summary: tracker.toSummary(),
  };
}

export function redactText(text: string, options?: RedactOptions): RedactResult<string> {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);
  return {
    value: redactTextInternal(text, tracker, userKeys, userPatterns),
    summary: tracker.toSummary(),
  };
}

export function redactJsonValue(value: unknown, options?: RedactOptions): RedactResult<unknown> {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_JSON_DEPTH;
  return {
    value: redactJsonInternal(
      value,
      tracker,
      userKeys,
      userPatterns,
      maxDepth,
      0,
      new WeakSet<object>(),
    ),
    summary: tracker.toSummary(),
  };
}

export function redactBody(body: string, options?: RedactBodyOptions): RedactBodyResult {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);
  const { value, truncated } = redactBodyInternal(body, tracker, userKeys, userPatterns, options);
  return {
    value,
    truncated,
    summary: tracker.toSummary(),
  };
}

/**
 * Returns a deeply redacted copy of a `FailureBundle` without mutating the input.
 * Safe to invoke before persisting to `.gatekeeper/` and idempotently again
 * before any external output or PR comment.
 */
export function redactFailureBundle(bundle: FailureBundle, options?: RedactOptions): FailureBundle {
  const tracker = new RedactionTracker();
  const userKeys = buildUserKeySets(options);
  const userPatterns = compileUserPatterns(options);

  const scrubText = (s: string): string => redactTextInternal(s, tracker, userKeys, userPatterns);
  const scrubUrl = (u: string): string => redactUrlInternal(u, tracker, userKeys, userPatterns);

  const redactError = (err: NormalizedError): NormalizedError => ({
    ...err,
    message: scrubText(err.message),
    ...(err.stack !== undefined ? { stack: scrubText(err.stack) } : {}),
    ...(err.value !== undefined ? { value: scrubText(err.value) } : {}),
  });

  const attempts: AttemptRecord[] = bundle.attempts.map((attempt) => ({
    ...attempt,
    errors: attempt.errors.map(redactError),
  }));

  const failingStep: FailingStep | undefined = bundle.failingStep
    ? {
        ...bundle.failingStep,
        title: scrubText(bundle.failingStep.title),
        ...(bundle.failingStep.errorMessage !== undefined
          ? { errorMessage: scrubText(bundle.failingStep.errorMessage) }
          : {}),
      }
    : undefined;

  let anyBodyTruncated = bundle.signals.traceCapabilities.bodiesTruncated;

  const networkEvents: NetworkEvent[] = bundle.signals.networkEvents.map((event) => {
    let responseBody = event.responseBody;
    let bodyTruncated = event.bodyTruncated;
    if (responseBody !== undefined) {
      const bodyRes = redactBodyInternal(responseBody, tracker, userKeys, userPatterns, {
        ...options,
        mimeType: event.mimeType,
      });
      responseBody = bodyRes.value;
      if (bodyRes.truncated) {
        bodyTruncated = true;
        anyBodyTruncated = true;
      }
    }

    return {
      ...event,
      url: scrubUrl(event.url),
      ...(event.failureText !== undefined ? { failureText: scrubText(event.failureText) } : {}),
      ...(event.requestHeaders !== undefined
        ? {
            requestHeaders: redactHeadersInternal(
              event.requestHeaders,
              tracker,
              userKeys,
              userPatterns,
            ),
          }
        : {}),
      ...(event.responseHeaders !== undefined
        ? {
            responseHeaders: redactHeadersInternal(
              event.responseHeaders,
              tracker,
              userKeys,
              userPatterns,
            ),
          }
        : {}),
      ...(responseBody !== undefined ? { responseBody } : {}),
      ...(bodyTruncated !== undefined ? { bodyTruncated } : {}),
    };
  });

  const consoleEvents: ConsoleEvent[] = bundle.signals.consoleEvents.map((event) => ({
    ...event,
    text: scrubText(event.text),
    ...(event.location !== undefined
      ? { location: { ...event.location, url: scrubUrl(event.location.url) } }
      : {}),
  }));

  const pageErrors: PageErrorEvent[] = bundle.signals.pageErrors.map((event) => ({
    ...event,
    message: scrubText(event.message),
    ...(event.stack !== undefined ? { stack: scrubText(event.stack) } : {}),
    ...(event.location !== undefined
      ? { location: { ...event.location, url: scrubUrl(event.location.url) } }
      : {}),
  }));

  const domContext: DomContext | undefined = bundle.signals.domContext
    ? {
        ...bundle.signals.domContext,
        url: scrubUrl(bundle.signals.domContext.url),
        ...(bundle.signals.domContext.title !== undefined
          ? { title: scrubText(bundle.signals.domContext.title) }
          : {}),
        content: scrubText(bundle.signals.domContext.content),
      }
    : undefined;

  return {
    ...bundle,
    test: {
      ...bundle.test,
      title: scrubText(bundle.test.title),
      titlePath: bundle.test.titlePath.map(scrubText),
    },
    attempts,
    ...(failingStep !== undefined ? { failingStep } : {}),
    signals: {
      ...bundle.signals,
      traceCapabilities: {
        ...bundle.signals.traceCapabilities,
        bodiesTruncated: anyBodyTruncated,
      },
      networkEvents,
      consoleEvents,
      pageErrors,
      ...(domContext !== undefined ? { domContext } : {}),
    },
    redactionSummary: mergeRedactionSummaries(bundle.redactionSummary, tracker.toSummary()),
  };
}
