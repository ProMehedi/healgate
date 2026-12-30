import fs from 'node:fs';
import path from 'node:path';
import type { RecordedStep } from '../ai/compiler.js';
import { type AiProviderId, HEALGATE_DIR, HEALGATE_FLOWS_DIR } from './config.js';

export interface FlowTokenUsage {
  provider: AiProviderId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  recordedAt: string;
}

export interface FlowRecord {
  schemaVersion: 1;
  slug: string;
  name: string;
  testTitle?: string;
  prompt: string;
  specFile: string;
  steps?: RecordedStep[];
  useAuth?: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: 'ai' | 'manual';
  aiUsage: FlowTokenUsage | null;
}

export interface FlowSummary extends FlowRecord {
  existsOnDisk: boolean;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
const SPEC_FILE_RE = /\.(?:spec|test)\.(?:ts|mts|js|mjs|cjs)$/;

export function slugifyFlowName(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return cleaned || 'flow';
}

export function normalizeFlowNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Finds an existing flow whose display name or derived slug collides with
 * `candidateName` (case-insensitive, whitespace-normalized).
 */
export function findDuplicateFlow(
  projectDir: string,
  candidateName: string,
  testDir = 'tests',
  excludeSlug?: string,
): FlowSummary | null {
  const key = normalizeFlowNameKey(candidateName);
  if (!key) return null;
  const candidateSlug = slugifyFlowName(candidateName);
  return (
    listFlows(projectDir, testDir).find((f) => {
      if (excludeSlug && f.slug === excludeSlug) return false;
      return normalizeFlowNameKey(f.name) === key || f.slug === candidateSlug;
    }) ?? null
  );
}

export function assertValidSlug(slug: string): string {
  if (!SLUG_RE.test(slug)) {
    throw new Error(
      `Invalid flow slug "${slug}". Use lowercase letters, numbers, and hyphens only.`,
    );
  }
  return slug;
}

export function getFlowsDir(projectDir: string): string {
  return path.join(projectDir, HEALGATE_DIR, HEALGATE_FLOWS_DIR);
}

export function getFlowPath(projectDir: string, slug: string): string {
  const safe = assertValidSlug(slug);
  return path.join(getFlowsDir(projectDir), `${safe}.json`);
}

function toPosixRelative(projectDir: string, absFile: string): string {
  return path.relative(projectDir, absFile).split(path.sep).join('/');
}

export function saveFlow(projectDir: string, record: FlowRecord): string {
  assertValidSlug(record.slug);
  const dir = getFlowsDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = getFlowPath(projectDir, record.slug);
  fs.writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return filePath;
}

export function loadFlow(projectDir: string, slug: string): FlowRecord | null {
  const filePath = getFlowPath(projectDir, slug);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid flow metadata at ${filePath}`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || typeof obj.slug !== 'string' || typeof obj.specFile !== 'string') {
    throw new Error(`Malformed flow metadata at ${filePath}`);
  }
  return obj as unknown as FlowRecord;
}

export function deleteFlow(
  projectDir: string,
  slug: string,
  options?: { deleteSpec?: boolean; testDir?: string },
): boolean {
  const existing = loadFlow(projectDir, slug);
  let specFile: string | null = existing?.specFile ?? null;
  const metaPath = getFlowPath(projectDir, slug);
  let removed = false;

  if (fs.existsSync(metaPath)) {
    fs.unlinkSync(metaPath);
    removed = true;
  }

  if (options?.deleteSpec) {
    if (!specFile) {
      const discovered = listFlows(projectDir, options.testDir ?? 'tests').find(
        (f) => f.slug === slug,
      );
      specFile = discovered?.specFile ?? null;
    }
    if (specFile) {
      const resolvedRoot = path.resolve(projectDir);
      const resolvedSpec = path.resolve(projectDir, specFile);
      if (resolvedSpec.startsWith(`${resolvedRoot}${path.sep}`) && fs.existsSync(resolvedSpec)) {
        fs.unlinkSync(resolvedSpec);
        removed = true;
      }
    }
  }

  return removed;
}

function walkSpecFiles(dir: string, acc: string[]): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSpecFiles(full, acc);
    } else if (entry.isFile() && SPEC_FILE_RE.test(entry.name)) {
      acc.push(full);
    }
  }
}

function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join(' ');
}

export function listFlows(projectDir: string, testDir = 'tests'): FlowSummary[] {
  const resolvedRoot = path.resolve(projectDir);
  const flowsDir = getFlowsDir(resolvedRoot);
  const bySpec = new Map<string, FlowSummary>();
  const usedSlugs = new Set<string>();

  // 1. Load managed .healgate/flows/*.json records first
  if (fs.existsSync(flowsDir)) {
    const files = fs
      .readdirSync(flowsDir)
      .filter((f) => f.endsWith('.json'))
      .sort();

    for (const file of files) {
      const abs = path.join(flowsDir, file);
      try {
        const raw = fs.readFileSync(abs, 'utf8');
        const parsed = JSON.parse(raw) as FlowRecord;
        if (parsed.schemaVersion !== 1 || typeof parsed.slug !== 'string') continue;
        const normalizedSpec = parsed.specFile.replace(/\\/g, '/').replace(/^\.\//, '');
        const specAbs = path.resolve(resolvedRoot, normalizedSpec);
        const existsOnDisk = fs.existsSync(specAbs);
        usedSlugs.add(parsed.slug);
        bySpec.set(normalizedSpec, {
          ...parsed,
          specFile: normalizedSpec,
          existsOnDisk,
        });
      } catch {
        // Ignore corrupted metadata file rather than crashing listing
      }
    }
  }

  // 2. Discover untracked Playwright specs in testDir so existing tests work seamlessly
  const specFiles: string[] = [];
  walkSpecFiles(path.resolve(resolvedRoot, testDir), specFiles);
  specFiles.sort();

  for (const absSpec of specFiles) {
    const relSpec = toPosixRelative(resolvedRoot, absSpec);
    if (bySpec.has(relSpec)) continue;

    const baseName = path.basename(absSpec).replace(/\.(?:spec|test)\.(?:ts|mts|js|mjs|cjs)$/, '');
    let slug = slugifyFlowName(baseName);
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${slugifyFlowName(baseName)}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);

    const stat = fs.statSync(absSpec);
    const iso = stat.mtime.toISOString();
    bySpec.set(relSpec, {
      schemaVersion: 1,
      slug,
      name: humanizeSlug(baseName),
      prompt: '',
      specFile: relSpec,
      createdAt: iso,
      updatedAt: iso,
      createdBy: 'manual',
      aiUsage: null,
      existsOnDisk: true,
    });
  }

  return Array.from(bySpec.values()).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function resolveFlowOrSpec(
  projectDir: string,
  target: string,
  testDir = 'tests',
): { flowSlug: string | null; specFile: string } | null {
  const flows = listFlows(projectDir, testDir);
  const bySlug = flows.find((f) => f.slug === target);
  if (bySlug) {
    return { flowSlug: bySlug.slug, specFile: bySlug.specFile };
  }

  const normalized = target.replace(/\\/g, '/').replace(/^\.\//, '');
  const bySpec = flows.find((f) => f.specFile === normalized);
  if (bySpec) {
    return { flowSlug: bySpec.slug, specFile: bySpec.specFile };
  }

  const resolvedRoot = path.resolve(projectDir);
  const abs = path.resolve(resolvedRoot, target);
  if (abs.startsWith(`${resolvedRoot}${path.sep}`) && fs.existsSync(abs)) {
    return { flowSlug: null, specFile: toPosixRelative(resolvedRoot, abs) };
  }

  return null;
}

export function readFlowSpecCode(projectDir: string, specFile: string): string | null {
  const resolvedRoot = path.resolve(projectDir);
  const resolvedSpec = path.resolve(resolvedRoot, specFile);
  if (!resolvedSpec.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Refusing to read spec file outside project root: ${specFile}`);
  }
  if (!fs.existsSync(resolvedSpec)) return null;
  return fs.readFileSync(resolvedSpec, 'utf8');
}
