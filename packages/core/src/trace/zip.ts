import { type FlateError, Unzip, UnzipInflate, unzipSync } from 'fflate';

export const DEFAULT_MAX_ZIP_ENTRIES = 500;
export const DEFAULT_MAX_ZIP_ENTRY_BYTES = 8 * 1024 * 1024;
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 32 * 1024 * 1024;

export interface ReadZipOptions {
  /** Entry allowlist predicate (evaluated after path safety check). */
  filter?: (entryName: string) => boolean;
  /** Maximum number of accepted entries (default 500). */
  maxEntries?: number;
  /** Maximum uncompressed byte size per accepted entry (default 8 MB). */
  maxEntryBytes?: number;
  /** Maximum cumulative uncompressed bytes across all accepted entries (default 32 MB). */
  maxTotalBytes?: number;
  /**
   * Optional per-entry byte override (e.g. tighter cap for network response bodies
   * while allowing larger `.trace` / `.network` metadata files).
   */
  maxBytesForEntry?: (entryName: string) => number;
  /** Keep partial bytes salvaged before EOF on truncated streaming entries. */
  allowPartialMatch?: (entryName: string) => boolean;
}

export interface SafeZipResult {
  entries: Map<string, Uint8Array>;
  skippedOversize: Set<string>;
  warnings: string[];
  salvagedViaStreaming: boolean;
}

export function isSafeZipEntryPath(name: string): boolean {
  if (name.length === 0 || name.includes('\0') || name.includes('\\')) {
    return false;
  }
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    return false;
  }
  const segments = name.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return false;
    }
  }
  return true;
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1 && chunks[0]) {
    return chunks[0];
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function salvageStreamingZip(
  bytes: Uint8Array,
  options: Required<Pick<ReadZipOptions, 'maxEntries' | 'maxEntryBytes' | 'maxTotalBytes'>> &
    Pick<ReadZipOptions, 'filter' | 'maxBytesForEntry' | 'allowPartialMatch'>,
  initialWarnings: string[],
): SafeZipResult {
  const entries = new Map<string, Uint8Array>();
  const skippedOversize = new Set<string>();
  const warnings = [...initialWarnings];

  let acceptedEntries = 0;
  let totalBytes = 0;
  let entryCapWarned = false;
  let totalCapWarned = false;

  const partialBuffers = new Map<
    string,
    { chunks: Uint8Array[]; length: number; aborted: boolean }
  >();

  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);

  unzipper.onfile = (file) => {
    const name = file.name;
    if (name.endsWith('/')) {
      return;
    }
    if (!isSafeZipEntryPath(name)) {
      warnings.push(`Skipped ZIP entry with unsafe path: ${name}`);
      return;
    }
    if (options.filter && !options.filter(name)) {
      return;
    }
    if (acceptedEntries >= options.maxEntries) {
      if (!entryCapWarned) {
        warnings.push(`Reached ZIP entry cap (${options.maxEntries}); remaining entries skipped.`);
        entryCapWarned = true;
      }
      return;
    }

    const entryLimit = options.maxBytesForEntry
      ? options.maxBytesForEntry(name)
      : options.maxEntryBytes;
    if (
      (typeof file.originalSize === 'number' && file.originalSize > entryLimit) ||
      (typeof file.size === 'number' && file.size > entryLimit) ||
      (file.originalSize === 0 && typeof file.size === 'number' && file.size > 128)
    ) {
      skippedOversize.add(name);
      warnings.push(
        `Skipped oversized or spoofed ZIP entry ${name} (${file.originalSize ?? file.size} B > ${entryLimit} B cap).`,
      );
      return;
    }

    acceptedEntries += 1;
    const state = { chunks: [] as Uint8Array[], length: 0, aborted: false };
    partialBuffers.set(name, state);

    file.ondata = (err, chunk, final) => {
      if (state.aborted) return;
      if (err) {
        state.aborted = true;
        return;
      }

      if (chunk.byteLength > 0) {
        if (state.length + chunk.byteLength > entryLimit) {
          state.aborted = true;
          state.chunks.length = 0;
          skippedOversize.add(name);
          partialBuffers.delete(name);
          warnings.push(`Skipped oversized ZIP entry ${name} (> ${entryLimit} B cap).`);
          return;
        }
        if (totalBytes + chunk.byteLength > options.maxTotalBytes) {
          state.aborted = true;
          state.chunks.length = 0;
          skippedOversize.add(name);
          partialBuffers.delete(name);
          if (!totalCapWarned) {
            warnings.push(
              `Reached cumulative ZIP byte cap (${options.maxTotalBytes} B); remaining entries skipped.`,
            );
            totalCapWarned = true;
          }
          return;
        }
        state.chunks.push(chunk);
        state.length += chunk.byteLength;
        totalBytes += chunk.byteLength;
      }

      if (final) {
        entries.set(name, concatChunks(state.chunks, state.length));
        partialBuffers.delete(name);
      }
    };

    file.start();
  };

  try {
    unzipper.push(bytes, true);
  } catch {
    // Expected on truncated ZIPs once streaming reaches the cut-off tail.
  }

  // Salvage partial text metadata entries (e.g. truncated trailing line in *.trace)
  for (const [name, state] of partialBuffers) {
    if (
      !state.aborted &&
      state.length > 0 &&
      !entries.has(name) &&
      options.allowPartialMatch?.(name)
    ) {
      entries.set(name, concatChunks(state.chunks, state.length));
    }
  }

  return {
    entries,
    skippedOversize,
    warnings,
    salvagedViaStreaming: true,
  };
}

/**
 * Extracts selected entries from a `trace.zip` entirely in memory using `fflate`.
 * Enforces path-traversal rejection, entry-count caps, per-entry byte caps, and
 * cumulative uncompressed byte caps. Falls back to streaming `fflate.Unzip` when
 * `unzipSync` encounters a truncated archive (`code: 13`, missing central directory).
 */
export function readZipEntriesSafely(
  bytes: Uint8Array,
  options: ReadZipOptions = {},
): SafeZipResult {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;

  if (bytes.byteLength === 0) {
    return {
      entries: new Map(),
      skippedOversize: new Set(),
      warnings: ['Trace ZIP buffer is empty (0 bytes).'],
      salvagedViaStreaming: false,
    };
  }

  const warnings: string[] = [];
  const skippedOversize = new Set<string>();
  let acceptedEntries = 0;
  let plannedBytes = 0;
  let entryCapWarned = false;
  let totalCapWarned = false;

  try {
    const raw = unzipSync(bytes, {
      filter(file) {
        const name = file.name;
        if (name.endsWith('/')) {
          return false;
        }
        if (!isSafeZipEntryPath(name)) {
          warnings.push(`Skipped ZIP entry with unsafe path: ${name}`);
          return false;
        }
        if (options.filter && !options.filter(name)) {
          return false;
        }
        if (acceptedEntries >= maxEntries) {
          if (!entryCapWarned) {
            warnings.push(`Reached ZIP entry cap (${maxEntries}); remaining entries skipped.`);
            entryCapWarned = true;
          }
          return false;
        }

        const entryLimit = options.maxBytesForEntry
          ? options.maxBytesForEntry(name)
          : maxEntryBytes;

        if (
          file.originalSize > entryLimit ||
          file.size > entryLimit ||
          (file.originalSize === 0 && file.size > 128)
        ) {
          skippedOversize.add(name);
          warnings.push(
            `Skipped oversized or spoofed ZIP entry ${name} (${file.originalSize} B > ${entryLimit} B cap).`,
          );
          return false;
        }
        if (plannedBytes + file.originalSize > maxTotalBytes) {
          skippedOversize.add(name);
          if (!totalCapWarned) {
            warnings.push(
              `Reached cumulative ZIP byte cap (${maxTotalBytes} B); remaining entries skipped.`,
            );
            totalCapWarned = true;
          }
          return false;
        }

        acceptedEntries += 1;
        plannedBytes += file.originalSize;
        return true;
      },
    });

    const entries = new Map<string, Uint8Array>();
    let actualTotal = 0;
    for (const [name, data] of Object.entries(raw)) {
      const entryLimit = options.maxBytesForEntry ? options.maxBytesForEntry(name) : maxEntryBytes;
      if (data.byteLength > entryLimit || actualTotal + data.byteLength > maxTotalBytes) {
        skippedOversize.add(name);
        warnings.push(`Dropped ZIP entry ${name} exceeding post-inflation size cap.`);
        continue;
      }
      actualTotal += data.byteLength;
      entries.set(name, data);
    }

    return {
      entries,
      skippedOversize,
      warnings,
      salvagedViaStreaming: false,
    };
  } catch (err) {
    const flateErr = err as FlateError | undefined;
    const code = typeof flateErr?.code === 'number' ? flateErr.code : null;
    const msg = err instanceof Error ? err.message : String(err);

    // Code 13 = invalid zip data (typically truncated ZIP missing EOCD/central directory)
    if (code === 13 || /invalid zip/i.test(msg)) {
      return salvageStreamingZip(
        bytes,
        {
          maxEntries,
          maxEntryBytes,
          maxTotalBytes,
          filter: options.filter,
          maxBytesForEntry: options.maxBytesForEntry,
          allowPartialMatch: options.allowPartialMatch,
        },
        [
          `Trace ZIP appears truncated or corrupt (code ${code ?? 'unknown'}); salvaged via streaming Unzip.`,
        ],
      );
    }

    return {
      entries: new Map(),
      skippedOversize,
      warnings: [`Failed to read trace ZIP: ${msg}`],
      salvagedViaStreaming: false,
    };
  }
}
