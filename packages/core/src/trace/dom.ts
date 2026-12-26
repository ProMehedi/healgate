export interface RawFrameSnapshot {
  frameId: string;
  frameUrl: string;
  timestamp: number;
  wallTime: number;
  html: unknown;
}

export interface DecodedDomSummary {
  url: string;
  title?: string;
  content: string;
  nodeCount: number;
  previousNodeCount?: number;
}

const MAX_SNAPSHOT_DEPTH = 128;
const MAX_FALLBACK_CONTENT_CHARS = 32_768;

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'PATH',
  'META',
  'LINK',
  'BASE',
]);
const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL']);
const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

type ResolvedNode = string | [string, Record<string, string> | undefined, ...ResolvedNode[]];

function isBackRef(node: unknown): node is [[number, number]] {
  if (!Array.isArray(node) || node.length !== 1) return false;
  const inner = node[0];
  return (
    Array.isArray(inner) &&
    inner.length === 2 &&
    typeof inner[0] === 'number' &&
    typeof inner[1] === 'number'
  );
}

function isPlainAttrObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveSnapshotSequence(
  snapshots: readonly RawFrameSnapshot[],
): Array<ResolvedNode | undefined> {
  // Playwright indexes delta back-references against a per-frame array of
  // newly-emitted (non-backref) nodes recorded in post-order during flattening.
  const flattenedBySnap: Array<Array<ResolvedNode | undefined>> = [];
  const resolvedRoots: Array<ResolvedNode | undefined> = [];

  for (let snapIdx = 0; snapIdx < snapshots.length; snapIdx += 1) {
    const newNodes: Array<ResolvedNode | undefined> = [];

    const resolve = (node: unknown, depth: number): ResolvedNode | undefined => {
      if (depth > MAX_SNAPSHOT_DEPTH) return undefined;

      if (typeof node === 'string') {
        newNodes.push(node);
        return node;
      }

      if (!Array.isArray(node) || node.length === 0) {
        return undefined;
      }

      if (isBackRef(node)) {
        const [delta, nodeIdx] = node[0];
        const targetSnap = flattenedBySnap[snapIdx - delta];
        return targetSnap?.[nodeIdx];
      }

      const tag = typeof node[0] === 'string' ? node[0] : '';
      if (tag.length === 0) return undefined;

      let attrs: Record<string, string> | undefined;
      let childStart = 1;
      if (node.length > 1 && isPlainAttrObject(node[1])) {
        childStart = 2;
        attrs = {};
        for (const [k, v] of Object.entries(node[1])) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            attrs[k] = String(v);
          }
        }
      }

      const children: ResolvedNode[] = [];
      for (let i = childStart; i < node.length; i += 1) {
        const resolvedChild = resolve(node[i], depth + 1);
        if (resolvedChild !== undefined) {
          children.push(resolvedChild);
        }
      }

      const resolved: ResolvedNode = [tag, attrs, ...children];
      newNodes.push(resolved);
      return resolved;
    };

    const raw = snapshots[snapIdx];
    const tree = raw ? resolve(raw.html, 0) : undefined;
    flattenedBySnap.push(newNodes);
    resolvedRoots.push(tree);
  }

  return resolvedRoots;
}

function countElementNodes(node: ResolvedNode | undefined, depth = 0): number {
  if (!node || typeof node === 'string' || depth > MAX_SNAPSHOT_DEPTH) {
    return 0;
  }
  let count = 1;
  for (let i = 2; i < node.length; i += 1) {
    count += countElementNodes(node[i] as ResolvedNode, depth + 1);
  }
  return count;
}

function extractTitle(node: ResolvedNode | undefined, depth = 0): string | undefined {
  if (!node || typeof node === 'string' || depth > MAX_SNAPSHOT_DEPTH) {
    return undefined;
  }
  if (node[0].toUpperCase() === 'TITLE') {
    const text = collectPlainText(node, 0).trim();
    return text.length > 0 ? text : undefined;
  }
  for (let i = 2; i < node.length; i += 1) {
    const found = extractTitle(node[i] as ResolvedNode, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function collectPlainText(node: ResolvedNode | undefined, depth = 0): string {
  if (!node || depth > MAX_SNAPSHOT_DEPTH) return '';
  if (typeof node === 'string') return node;
  const tag = node[0].toUpperCase();
  if (SKIP_TAGS.has(tag)) return '';
  const parts: string[] = [];
  for (let i = 2; i < node.length; i += 1) {
    const childText = collectPlainText(node[i] as ResolvedNode, depth + 1);
    if (childText.length > 0) parts.push(childText);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function renderFallbackSnapshotText(root: ResolvedNode | undefined): string {
  if (!root) return '';
  const lines: string[] = [];

  const visit = (node: ResolvedNode, depth: number): void => {
    if (depth > MAX_SNAPSHOT_DEPTH || typeof node === 'string') return;
    const tag = node[0].toUpperCase();
    if (SKIP_TAGS.has(tag) || tag === 'HEAD') return;

    const attrs = node[1];
    if (HEADING_TAGS.has(tag) || INTERACTIVE_TAGS.has(tag) || attrs?.role) {
      const label =
        attrs?.['aria-label'] ||
        collectPlainText(node, depth + 1) ||
        attrs?.placeholder ||
        attrs?.value ||
        '';
      const role = attrs?.role || tag.toLowerCase();
      const extra: string[] = [];
      if (attrs?.id) extra.push(`#${attrs.id}`);
      if (attrs?.['data-testid']) extra.push(`testid=${attrs['data-testid']}`);
      const suffix = extra.length > 0 ? ` [${extra.join(' ')}]` : '';
      lines.push(`- ${role}${label ? ` "${label}"` : ''}${suffix}`);
      if (INTERACTIVE_TAGS.has(tag) || HEADING_TAGS.has(tag)) {
        return;
      }
    }

    for (let i = 2; i < node.length; i += 1) {
      const child = node[i] as ResolvedNode;
      if (typeof child === 'string') {
        const trimmed = child.replace(/\s+/g, ' ').trim();
        if (trimmed.length > 0 && tag !== 'BODY' && tag !== 'HTML') {
          lines.push(`- text "${trimmed}"`);
        }
      } else {
        visit(child, depth + 1);
      }
    }
  };

  visit(root, 0);
  const rendered = lines.length > 0 ? lines.join('\n') : collectPlainText(root);
  return rendered.length > MAX_FALLBACK_CONTENT_CHARS
    ? rendered.slice(0, MAX_FALLBACK_CONTENT_CHARS)
    : rendered;
}

function isBlankUrl(url: string): boolean {
  return url.length === 0 || url === 'about:blank' || url.startsWith('about:blank#');
}

/**
 * Decodes Playwright `frame-snapshot` sequences (including delta back-references)
 * to produce the latest failing-frame DOM summary and baseline `previousNodeCount`
 * for Error Boundary collapse detection.
 */
export function decodeFrameSnapshots(
  rawSnapshots: readonly RawFrameSnapshot[],
): DecodedDomSummary | undefined {
  if (rawSnapshots.length === 0) return undefined;

  const byFrame = new Map<string, RawFrameSnapshot[]>();
  for (const snap of rawSnapshots) {
    let list = byFrame.get(snap.frameId);
    if (!list) {
      list = [];
      byFrame.set(snap.frameId, list);
    }
    list.push(snap);
  }

  let bestCandidate:
    | {
        nonBlank: boolean;
        wallTime: number;
        summary: DecodedDomSummary;
      }
    | undefined;

  for (const frameSnaps of byFrame.values()) {
    const resolved = resolveSnapshotSequence(frameSnaps);
    const decodedItems = frameSnaps.map((snap, idx) => ({
      snap,
      tree: resolved[idx],
      nodeCount: countElementNodes(resolved[idx]),
    }));

    const nonBlankItems = decodedItems.filter((item) => !isBlankUrl(item.snap.frameUrl));
    const pool = nonBlankItems.length > 0 ? nonBlankItems : decodedItems;
    const latest = pool[pool.length - 1];
    if (!latest) continue;

    let previousNodeCount: number | undefined;
    if (pool.length > 1) {
      let maxPrev = 0;
      for (let i = 0; i < pool.length - 1; i += 1) {
        const count = pool[i]?.nodeCount ?? 0;
        if (count > maxPrev) maxPrev = count;
      }
      previousNodeCount = maxPrev;
    }

    const summary: DecodedDomSummary = {
      url: latest.snap.frameUrl,
      ...(extractTitle(latest.tree) !== undefined ? { title: extractTitle(latest.tree) } : {}),
      content: renderFallbackSnapshotText(latest.tree),
      nodeCount: latest.nodeCount,
      ...(previousNodeCount !== undefined ? { previousNodeCount } : {}),
    };

    const nonBlank = !isBlankUrl(latest.snap.frameUrl);
    if (
      !bestCandidate ||
      (nonBlank && !bestCandidate.nonBlank) ||
      (nonBlank === bestCandidate.nonBlank && latest.snap.wallTime >= bestCandidate.wallTime)
    ) {
      bestCandidate = {
        nonBlank,
        wallTime: latest.snap.wallTime,
        summary,
      };
    }
  }

  return bestCandidate?.summary;
}

const ARIA_LIST_ITEM_RE = /^\s*-\s+\S/m;
const PAGE_SNAPSHOT_YAML_RE = /#\s*Page snapshot[\s\S]*?```yaml[ \t]*\r?\n([\s\S]*?)\r?\n```/i;
const GENERIC_YAML_BLOCK_RE = /```yaml[ \t]*\r?\n([\s\S]*?)\r?\n```/gi;

/**
 * Defensively extracts the ARIA YAML snapshot from Playwright's `error-context.md`.
 * Supports both observed layouts (`# Page snapshot` + ` ```yaml ` and bare ` ```yaml `
 * under `# Error details`). Returns `null` if missing or unrecognizable so callers
 * seamlessly fall back to `frame-snapshot` decoding.
 */
export function parseErrorContextYaml(markdown: string): string | null {
  if (markdown.trim().length === 0) return null;

  const explicit = PAGE_SNAPSHOT_YAML_RE.exec(markdown);
  if (explicit?.[1]) {
    const candidate = explicit[1].trim();
    if (ARIA_LIST_ITEM_RE.test(candidate)) {
      return candidate;
    }
  }

  GENERIC_YAML_BLOCK_RE.lastIndex = 0;
  let match = GENERIC_YAML_BLOCK_RE.exec(markdown);
  while (match !== null) {
    const candidate = (match[1] ?? '').trim();
    if (ARIA_LIST_ITEM_RE.test(candidate)) {
      return candidate;
    }
    match = GENERIC_YAML_BLOCK_RE.exec(markdown);
  }

  return null;
}
