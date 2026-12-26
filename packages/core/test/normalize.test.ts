import { describe, expect, it } from 'vitest';
import { normalizeLocation, normalizeRepoPath, stripAnsi } from '../src/index.js';

describe('stripAnsi', () => {
  it('strips Playwright SGR color and formatting sequences', () => {
    const raw =
      '\x1b[2mexpect(\x1b[22m\x1b[31mlocator\x1b[39m\x1b[2m).toBeVisible()\x1b[22m\n' +
      'Expected: \x1b[32mvisible\x1b[39m\nReceived: \x1b[31mhidden\x1b[39m';
    expect(stripAnsi(raw)).toBe(
      'expect(locator).toBeVisible()\nExpected: visible\nReceived: hidden',
    );
  });

  it('strips 256-color, truecolor, and OSC 8 hyperlinks without mangling plain text', () => {
    const raw =
      '\x1b[38;5;196mError\x1b[0m: \x1b]8;;https://playwright.dev\x07see docs\x1b]8;;\x07 ' +
      'for [data-testid="pay-btn"] → ✓';
    expect(stripAnsi(raw)).toBe('Error: see docs for [data-testid="pay-btn"] → ✓');
  });

  it('strips OSC sequences terminated with ST (ESC \\)', () => {
    const raw = '\x1b]8;;file:///app/test.spec.ts\x1b\\test.spec.ts:10\x1b]8;;\x1b\\';
    expect(stripAnsi(raw)).toBe('test.spec.ts:10');
  });
});

describe('normalizeRepoPath', () => {
  it('converts a POSIX path inside rootDir to POSIX-relative while preserving absolute', () => {
    expect(normalizeRepoPath('/workspace/app/tests/checkout.spec.ts', '/workspace/app')).toEqual({
      relative: 'tests/checkout.spec.ts',
      absolute: '/workspace/app/tests/checkout.spec.ts',
    });
  });

  it('resolves redundant dot segments and trailing slashes', () => {
    expect(
      normalizeRepoPath('/workspace/app/./tests/../tests/checkout.spec.ts', '/workspace/app/'),
    ).toEqual({
      relative: 'tests/checkout.spec.ts',
      absolute: '/workspace/app/tests/checkout.spec.ts',
    });
  });

  it('normalizes Windows backslash paths consistently on any OS', () => {
    expect(
      normalizeRepoPath('C:\\Users\\dev\\app\\tests\\login.spec.ts', 'C:\\Users\\dev\\app\\'),
    ).toEqual({
      relative: 'tests/login.spec.ts',
      absolute: 'C:/Users/dev/app/tests/login.spec.ts',
    });

    expect(normalizeRepoPath('c:\\repo\\e2e\\home.spec.ts', 'C:\\repo')).toEqual({
      relative: 'e2e/home.spec.ts',
      absolute: 'c:/repo/e2e/home.spec.ts',
    });
  });

  it('avoids ../ traversal and prefix collisions for paths outside rootDir', () => {
    expect(normalizeRepoPath('/workspace/app-other/tests/a.spec.ts', '/workspace/app')).toEqual({
      relative: '/workspace/app-other/tests/a.spec.ts',
      absolute: '/workspace/app-other/tests/a.spec.ts',
    });

    expect(normalizeRepoPath('/tmp/trace.zip', '/workspace/app')).toEqual({
      relative: '/tmp/trace.zip',
      absolute: '/tmp/trace.zip',
    });

    expect(normalizeRepoPath('D:\\other\\a.spec.ts', 'C:\\repo')).toEqual({
      relative: 'D:/other/a.spec.ts',
      absolute: 'D:/other/a.spec.ts',
    });
  });

  it('resolves an already-relative path against rootDir', () => {
    expect(normalizeRepoPath('tests\\sub\\a.spec.ts', '/workspace/app')).toEqual({
      relative: 'tests/sub/a.spec.ts',
      absolute: '/workspace/app/tests/sub/a.spec.ts',
    });
  });
});

describe('normalizeLocation', () => {
  it('normalizes paths while preserving raw 1-indexed line and column verbatim', () => {
    expect(
      normalizeLocation(
        { file: 'C:\\repo\\tests\\checkout.spec.ts', line: 42, column: 17 },
        'C:\\repo',
      ),
    ).toEqual({
      file: 'tests/checkout.spec.ts',
      absoluteFile: 'C:/repo/tests/checkout.spec.ts',
      line: 42,
      column: 17,
    });
  });
});
