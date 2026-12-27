/**
 * Small, transparent third-party telemetry/analytics/chat/font blocklist.
 * Errors from these domains are ignored unless explicitly added to `appOrigins`.
 */
export const DEFAULT_THIRD_PARTY_BLOCKLIST: readonly string[] = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'amplitude.com',
  'posthog.com',
  'hotjar.com',
  'fullstory.com',
  'sentry.io',
  'datadoghq.com',
  'intercom.io',
  'intercomcdn.com',
  'launchdarkly.com',
  'clarity.ms',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'facebook.net',
  'plausible.io',
  'heap.io',
  'heapanalytics.com',
  'bugsnag.com',
  'rollbar.com',
  'newrelic.com',
  'nr-data.net',
];

/** Common multi-label public & PaaS suffixes where the next label left identifies the app. */
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.nz',
  'com.br',
  'com.sg',
  'co.in',
  'com.mx',
  'co.kr',
  'com.cn',
  'com.tw',
  'com.hk',
  'co.za',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'fly.dev',
  'onrender.com',
  'herokuapp.com',
  'github.io',
  'web.app',
  'firebaseapp.com',
]);

export type OriginClassificationKind = 'app' | 'third-party' | 'ignored' | 'external';

export interface OriginConfig {
  appOrigins?: ReadonlyArray<string>;
  ignoredOrigins?: ReadonlyArray<string>;
  ignoredEndpoints?: ReadonlyArray<string | RegExp>;
}

export interface ClassifyOriginInput extends OriginConfig {
  url: string;
  origin?: string;
  pageOrigin?: string;
  isJsonOrRscApi?: boolean;
}

export interface OriginClassification {
  kind: OriginClassificationKind;
  reason: string;
}

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.localhost')
  );
}

/**
 * Returns the registrable domain (eTLD+1) for a hostname, handling loopback
 * hosts, IP literals, and common multi-label public/PaaS suffixes.
 */
export function getRegistrableDomain(hostname: string): string {
  const lower = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (lower.length === 0) return '';
  if (isLoopbackHostname(lower) || IPV4_RE.test(lower) || lower.includes(':')) {
    return lower;
  }

  const labels = lower.split('.').filter(Boolean);
  if (labels.length <= 2) {
    return labels.join('.');
  }

  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(lastTwo)) {
    return labels.slice(-3).join('.');
  }

  return lastTwo;
}

function parseOriginHost(rawUrlOrOrigin: string): { origin: string; hostname: string } | null {
  if (!rawUrlOrOrigin) return null;
  try {
    const parsed = new URL(rawUrlOrOrigin);
    if (parsed.origin === 'null') return null;
    return { origin: parsed.origin.toLowerCase(), hostname: parsed.hostname.toLowerCase() };
  } catch {
    return null;
  }
}

function matchesDomainList(hostname: string, domains: readonly string[]): string | null {
  const lower = hostname.toLowerCase();
  for (const domain of domains) {
    const d = domain.toLowerCase();
    if (lower === d || lower.endsWith(`.${d}`)) {
      return d;
    }
  }
  return null;
}

function matchesEndpointRule(url: string, rule: string | RegExp): boolean {
  if (typeof rule === 'string') {
    return rule.length > 0 && url.includes(rule);
  }
  rule.lastIndex = 0;
  return rule.test(url);
}

function normalizeConfiguredOrigin(entry: string): string {
  const parsed = parseOriginHost(entry);
  return parsed ? parsed.origin : entry.trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * Classifies whether a network/script URL belongs to the application under test,
 * a user-ignored endpoint/origin, a third-party telemetry service, or an external host.
 */
export function classifyOrigin(input: ClassifyOriginInput): OriginClassification {
  // 1. Explicit user endpoint & origin ignores take highest precedence
  for (const rule of input.ignoredEndpoints ?? []) {
    if (matchesEndpointRule(input.url, rule)) {
      return { kind: 'ignored', reason: 'matched ignoredEndpoints' };
    }
  }

  const parsed = parseOriginHost(input.origin || input.url) ?? parseOriginHost(input.url);
  if (!parsed) {
    return { kind: 'external', reason: 'unparseable origin' };
  }

  const ignoredSet = new Set((input.ignoredOrigins ?? []).map(normalizeConfiguredOrigin));
  if (ignoredSet.has(parsed.origin)) {
    return { kind: 'ignored', reason: 'matched ignoredOrigins' };
  }

  // 2. Explicit user `appOrigins` overrides third-party/external defaults
  const configuredAppSet = new Set((input.appOrigins ?? []).map(normalizeConfiguredOrigin));
  if (configuredAppSet.has(parsed.origin)) {
    return { kind: 'app', reason: 'configured appOrigin' };
  }

  // 3. Transparent third-party telemetry/analytics blocklist
  const blockedDomain = matchesDomainList(parsed.hostname, DEFAULT_THIRD_PARTY_BLOCKLIST);
  if (blockedDomain !== null) {
    return { kind: 'third-party', reason: `third-party blocklist (${blockedDomain})` };
  }

  // 4. Compare against inferred page origin
  const pageParsed = input.pageOrigin ? parseOriginHost(input.pageOrigin) : null;
  if (pageParsed) {
    if (parsed.origin === pageParsed.origin) {
      return { kind: 'app', reason: 'same-origin' };
    }
    if (isLoopbackHostname(parsed.hostname) && isLoopbackHostname(pageParsed.hostname)) {
      return { kind: 'app', reason: 'loopback sibling port' };
    }
    const targetEtld = getRegistrableDomain(parsed.hostname);
    const pageEtld = getRegistrableDomain(pageParsed.hostname);
    if (targetEtld.length > 0 && targetEtld === pageEtld) {
      return { kind: 'app', reason: `same eTLD+1 (${targetEtld})` };
    }
  } else if (isLoopbackHostname(parsed.hostname)) {
    return { kind: 'app', reason: 'loopback origin' };
  }

  // 5. Inferred JSON/RSC API origin (non-blocklisted)
  if (input.isJsonOrRscApi) {
    return { kind: 'app', reason: 'inferred JSON/RSC API origin' };
  }

  return { kind: 'external', reason: 'different origin' };
}
