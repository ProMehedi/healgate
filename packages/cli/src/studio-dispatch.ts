import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STUDIO_COMMANDS = new Set(['init', 'run', 'create', 'rewrite', 'studio', 'auth']);

export interface StudioCliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
}

export interface StudioModuleLike {
  runStudioCli: (argv: string[], io?: StudioCliIo) => Promise<number>;
}

export interface StudioDispatchOptions {
  version: string;
  io: StudioCliIo;
  nodeVersion?: string;
  loadLocalStudio?: () => Promise<StudioModuleLike | null>;
  spawnNpxStudio?: (version: string, argv: string[]) => Promise<number>;
}

const STUDIO_MIN_NODE_MAJOR = 22;

export function isStudioCommand(cmd: string | undefined): boolean {
  return cmd !== undefined && STUDIO_COMMANDS.has(cmd);
}

async function defaultLoadLocalStudio(): Promise<StudioModuleLike | null> {
  // 1. Check installed @healgate/studio in project or ancestor node_modules
  const resolvers = [
    createRequire(import.meta.url),
    createRequire(path.join(process.cwd(), 'package.json')),
  ];

  for (const req of resolvers) {
    try {
      const resolved = req.resolve('@healgate/studio');
      const mod = (await import(pathToFileURL(resolved).href)) as Partial<StudioModuleLike>;
      if (typeof mod.runStudioCli === 'function') {
        return mod as StudioModuleLike;
      }
    } catch {
      // Not installed at this resolution root
    }
  }

  // 2. Check workspace sibling packages/studio/dist/cli.js in monorepo dev
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  for (const rel of ['../../studio/dist/cli.js', '../../../studio/dist/cli.js']) {
    const candidate = path.resolve(currentDir, rel);
    if (fs.existsSync(candidate)) {
      const mod = (await import(pathToFileURL(candidate).href)) as Partial<StudioModuleLike>;
      if (typeof mod.runStudioCli === 'function') {
        return mod as StudioModuleLike;
      }
    }
  }

  return null;
}

async function defaultSpawnNpxStudio(version: string, argv: string[]): Promise<number> {
  const isWin = process.platform === 'win32';
  const npxBin = isWin ? 'npx.cmd' : 'npx';
  const pkgSpec = `@healgate/studio@${version}`;

  return new Promise<number>((resolve, reject) => {
    const child = spawn(npxBin, ['--yes', pkgSpec, ...argv], {
      cwd: process.cwd(),
      stdio: 'inherit',
      shell: false,
      env: process.env,
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/**
 * Dispatches Studio commands (`init`, `run`, `create`, `rewrite`, `studio`, `auth`) to
 * `@healgate/studio` while keeping the core `healgate` CLI zero-LLM and tiny for CI.
 */
export async function dispatchStudioCommand(
  argv: string[],
  options: StudioDispatchOptions,
): Promise<number> {
  const rawNodeVer = options.nodeVersion ?? process.versions.node;
  const nodeMajor = Number.parseInt(rawNodeVer.replace(/^v/, '').split('.')[0] ?? '0', 10);
  if (Number.isFinite(nodeMajor) && nodeMajor > 0 && nodeMajor < STUDIO_MIN_NODE_MAJOR) {
    const cmdName = argv[0] ?? 'studio';
    options.io.stderr(
      `healgate ${cmdName}: requires Node.js >= ${STUDIO_MIN_NODE_MAJOR} (detected v${rawNodeVer.replace(/^v/, '')}).\n` +
        'Upgrade Node.js to >= 22 for Studio commands (healgate triage and healgate demo work on Node >= 20).\n',
    );
    return 2;
  }

  const loader = options.loadLocalStudio ?? defaultLoadLocalStudio;
  const local = await loader();
  if (local) {
    return local.runStudioCli(argv, options.io);
  }

  const spawner = options.spawnNpxStudio ?? defaultSpawnNpxStudio;
  try {
    return await spawner(options.version, argv);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    options.io.stderr(
      `healgate: could not launch @healgate/studio (${msg}). Install it with: npm i -D @healgate/studio\n`,
    );
    return 2;
  }
}
