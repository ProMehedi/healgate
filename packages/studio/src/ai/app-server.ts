import { type ChildProcess, spawn } from 'node:child_process';

export interface AppServerHandle {
  reused: boolean;
  stop: () => Promise<void>;
}

function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export async function isUrlReachable(url: string, timeoutMs?: number): Promise<boolean> {
  const effectiveTimeout = timeoutMs ?? (isLocalhostUrl(url) ? 1500 : 8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    return res.status < 500 || res.status === 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function splitCommandArgs(command: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (!ch) continue;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureAppServer(options: {
  projectDir: string;
  baseURL: string;
  devCommand: string | null;
  timeoutMs?: number;
  onStatus?: (msg: string) => void;
}): Promise<AppServerHandle> {
  const { projectDir, baseURL, devCommand, timeoutMs = 60_000, onStatus } = options;

  if (await isUrlReachable(baseURL)) {
    onStatus?.(`Reusing running app server at ${baseURL}`);
    return {
      reused: true,
      stop: async () => {},
    };
  }

  if (!devCommand) {
    throw new Error(
      `App at ${baseURL} is not reachable and no devCommand is configured. Start your dev server or set devCommand in .healgate/config.json.`,
    );
  }

  const tokens = splitCommandArgs(devCommand);
  const file = tokens[0];
  if (!file) {
    throw new Error(`Invalid devCommand "${devCommand}".`);
  }

  onStatus?.(`Starting app server (${devCommand}) and waiting for ${baseURL}...`);
  const child: ChildProcess = spawn(file, tokens.slice(1), {
    cwd: projectDir,
    shell: false,
    stdio: 'ignore',
    detached: process.platform !== 'win32',
  });

  const stop = async () => {
    if (child.killed || child.exitCode !== null) return;
    try {
      if (process.platform !== 'win32' && child.pid) {
        process.kill(-child.pid, 'SIGTERM');
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }
  };

  let exitedEarly = false;
  child.once('exit', () => {
    exitedEarly = true;
  });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exitedEarly) {
      await stop();
      throw new Error(`Dev server command "${devCommand}" exited before ${baseURL} became ready.`);
    }
    if (await isUrlReachable(baseURL, 1000)) {
      onStatus?.(`App server ready at ${baseURL}`);
      return { reused: false, stop };
    }
    await delay(500);
  }

  await stop();
  throw new Error(`Timed out waiting ${timeoutMs}ms for ${baseURL} to become reachable.`);
}
