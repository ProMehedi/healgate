import { describe, expect, it } from 'vitest';
import { dispatchStudioCommand, isStudioCommand } from '../src/studio-dispatch.js';

describe('unified healgate -> @healgate/studio dispatcher', () => {
  it('recognizes all studio subcommands', () => {
    expect(isStudioCommand('init')).toBe(true);
    expect(isStudioCommand('run')).toBe(true);
    expect(isStudioCommand('create')).toBe(true);
    expect(isStudioCommand('rewrite')).toBe(true);
    expect(isStudioCommand('studio')).toBe(true);
    expect(isStudioCommand('auth')).toBe(true);
    expect(isStudioCommand('triage')).toBe(false);
    expect(isStudioCommand('demo')).toBe(false);
  });

  it('invokes locally installed @healgate/studio in-process when available', async () => {
    let capturedArgs: string[] = [];
    let stdout = '';
    const code = await dispatchStudioCommand(['init', '--help'], {
      version: '0.2.0',
      io: {
        stdout: (c) => {
          stdout += c;
        },
        stderr: () => {},
      },
      loadLocalStudio: async () => ({
        runStudioCli: async (argv, io) => {
          capturedArgs = argv;
          io?.stdout('studio init help\n');
          return 0;
        },
      }),
    });

    expect(code).toBe(0);
    expect(capturedArgs).toEqual(['init', '--help']);
    expect(stdout).toBe('studio init help\n');
  });

  it('falls back to npx @healgate/studio@<version> when not installed locally', async () => {
    let spawnedVersion = '';
    let spawnedArgs: string[] = [];

    const code = await dispatchStudioCommand(['studio', '--port', '4100'], {
      version: '0.2.0',
      io: { stdout: () => {}, stderr: () => {} },
      loadLocalStudio: async () => null,
      spawnNpxStudio: async (version, argv) => {
        spawnedVersion = version;
        spawnedArgs = argv;
        return 0;
      },
    });

    expect(code).toBe(0);
    expect(spawnedVersion).toBe('0.2.0');
    expect(spawnedArgs).toEqual(['studio', '--port', '4100']);
  });

  it('fails cleanly with an upgrade hint when Node.js < 22 runs a Studio command', async () => {
    let stderr = '';
    const code = await dispatchStudioCommand(['studio'], {
      version: '0.3.1',
      nodeVersion: '20.18.0',
      io: {
        stdout: () => {},
        stderr: (c) => {
          stderr += c;
        },
      },
      loadLocalStudio: async () => {
        throw new Error('should not load studio on Node 20');
      },
    });

    expect(code).toBe(2);
    expect(stderr).toContain('requires Node.js >= 22');
    expect(stderr).toContain('v20.18.0');
  });
});
