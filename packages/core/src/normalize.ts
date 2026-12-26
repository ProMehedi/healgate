import type { SourceLocation } from './schema.js';

export interface NormalizedRepoPath {
  relative: string;
  absolute: string;
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_PATTERN = new RegExp(
  `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}\\[[0-?]*[ -/]*[@-~]`,
  'g',
);

const WINDOWS_DRIVE_RE = /^([A-Za-z]):(\/.*|$)/;

/**
 * Strips ANSI CSI (SGR color/formatting) and OSC (hyperlink/title) escape
 * sequences from Playwright error messages and console output.
 */
export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, '');
}

function collapseSegments(rawPosixPath: string): string {
  const driveMatch = WINDOWS_DRIVE_RE.exec(rawPosixPath);
  const drivePrefix = driveMatch ? `${driveMatch[1]}:` : '';
  const body = driveMatch ? (driveMatch[2] ?? '/') : rawPosixPath;
  const isAbsolute = drivePrefix.length > 0 || body.startsWith('/');

  const stack: string[] = [];
  for (const part of body.split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!isAbsolute) {
        stack.push('..');
      }
      continue;
    }
    stack.push(part);
  }

  const joined = stack.join('/');
  if (drivePrefix.length > 0) {
    return `${drivePrefix}/${joined}`;
  }
  if (isAbsolute) {
    return `/${joined}`;
  }
  return joined || '.';
}

function splitDrive(normalizedPath: string): { drive: string | null; rest: string } {
  const match = WINDOWS_DRIVE_RE.exec(normalizedPath);
  if (!match) {
    return { drive: null, rest: normalizedPath };
  }
  return {
    drive: (match[1] ?? '').toLowerCase(),
    rest: match[2] || '/',
  };
}

function isAbsolutePosixOrWindows(posixPath: string): boolean {
  return posixPath.startsWith('/') || WINDOWS_DRIVE_RE.test(posixPath);
}

/**
 * Normalizes a file path relative to `rootDir` using POSIX separators while
 * preserving the normalized absolute path. Paths outside `rootDir` never
 * produce `../` traversal sequences and instead fall back to their normalized
 * absolute path.
 */
export function normalizeRepoPath(filePath: string, rootDir: string): NormalizedRepoPath {
  const rawInput = filePath.replaceAll('\\', '/');
  const normalizedRoot = collapseSegments(rootDir.replaceAll('\\', '/'));

  const absolute = isAbsolutePosixOrWindows(rawInput)
    ? collapseSegments(rawInput)
    : collapseSegments(`${normalizedRoot}/${rawInput}`);

  const absParts = splitDrive(absolute);
  const rootParts = splitDrive(normalizedRoot);

  // Mismatched path roots (e.g., POSIX vs Windows drive, or C: vs D:)
  if (absParts.drive !== rootParts.drive) {
    return { relative: absolute, absolute };
  }

  const cleanRoot =
    rootParts.rest.length > 1 && rootParts.rest.endsWith('/')
      ? rootParts.rest.slice(0, -1)
      : rootParts.rest;

  if (cleanRoot === '/') {
    const trimmed = absParts.rest.startsWith('/') ? absParts.rest.slice(1) : absParts.rest;
    return { relative: trimmed || '.', absolute };
  }

  if (absParts.rest === cleanRoot) {
    return { relative: '.', absolute };
  }

  const prefix = `${cleanRoot}/`;
  if (absParts.rest.startsWith(prefix)) {
    return {
      relative: absParts.rest.slice(prefix.length),
      absolute,
    };
  }

  return { relative: absolute, absolute };
}

/**
 * Normalizes a Playwright source location while keeping raw 1-indexed line and
 * column numbers untouched.
 */
export function normalizeLocation(
  location: { file: string; line: number; column: number },
  rootDir: string,
): SourceLocation {
  const normalized = normalizeRepoPath(location.file, rootDir);
  return {
    file: normalized.relative,
    absoluteFile: normalized.absolute,
    line: location.line,
    column: location.column,
  };
}
