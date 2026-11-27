import { spawn, spawnSync } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface ProcessOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  stdout: string;
  stderr: string;
  signal?: AbortSignal;
}
export interface ProcessResult { code: number | null; signal: NodeJS.Signals | null; cancelled: boolean; error?: string }

function signalPid(pid: number, signal: NodeJS.Signals): void {
  try { process.kill(pid, signal); } catch { /* Already exited. */ }
}
function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
// Capture descendants before signalling the parent, since a child tool may start
// its own process group.
async function terminateTree(pid: number, isRootExited: () => boolean): Promise<void> {
  if (process.platform === "win32") {
    return new Promise(resolve => {
      const child = spawn(join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/F", "/T", "/PID", String(pid)], { stdio: "ignore" });
      child.once("error", () => resolve());
      child.once("exit", () => resolve());
    });
  }
  const ps = spawnSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 2000, maxBuffer: 8 * 1024 * 1024 });
  const rows = (ps.stdout || "").trim().split("\n").map(line => line.trim().split(/\s+/).map(Number));
  const children = new Set<number>([pid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [child, parent] of rows) {
      if (child && parent && children.has(parent) && !children.has(child)) { children.add(child); changed = true; }
    }
  }
  const targets = [...children].reverse();
  for (const target of targets) signalPid(target, "SIGTERM");
  signalPid(-pid, "SIGTERM");
  const deadline = Date.now() + 1000;
  const remaining = () => targets.filter(target => (target === pid ? !isRootExited() : isAlive(target)));
  while (Date.now() < deadline) {
    if (remaining().length === 0) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const target of remaining()) {
    signalPid(-target, "SIGKILL");
    signalPid(target, "SIGKILL");
  }
}

export class Processes {
  private readonly shutdown = new AbortController();
  private readonly active = new Set<Promise<ProcessResult>>();

  run(command: string, args: string[], options: ProcessOptions): Promise<ProcessResult> {
    const signal = options.signal ? AbortSignal.any([this.shutdown.signal, options.signal]) : this.shutdown.signal;
    const promise = this.launch(command, args, { ...options, signal });
    this.active.add(promise);
    void promise.then(() => this.active.delete(promise), () => this.active.delete(promise));
    return promise;
  }
  async close(): Promise<void> {
    this.shutdown.abort();
    await Promise.allSettled([...this.active]);
  }
  private async launch(command: string, args: string[], options: ProcessOptions): Promise<ProcessResult> {
    options.signal?.throwIfAborted();
    await mkdir(dirname(options.stdout), { recursive: true, mode: 0o700 });
    const stdout = await open(options.stdout, "w", 0o600);
    let stderr;
    try { stderr = await open(options.stderr, "w", 0o600); }
    catch (error) { await stdout.close(); throw error; }
    let cleanup: Promise<void> | undefined;
    try {
      options.signal?.throwIfAborted();
      const child = spawn(command, args, {
        cwd: options.cwd, env: options.env || process.env, shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", stdout.fd, stderr.fd], windowsHide: true,
      });
      let rootExited = false;
      const stop = () => { if (!cleanup && child.pid) cleanup = terminateTree(child.pid, () => rootExited); };
      options.signal?.addEventListener("abort", stop, { once: true });
      child.stdin?.on("error", () => {});
      child.stdin?.end(options.input || "");
      const result = await new Promise<ProcessResult>(resolve => {
        let error: string | undefined;
        let settled = false;
        const finish = (value: ProcessResult) => {
          if (settled) return;
          settled = true;
          rootExited = true;
          resolve(value);
        };
        child.once("error", err => {
          error = err.message;
          if (!child.pid) finish({ code: null, signal: null, cancelled: !!options.signal?.aborted, error });
        });
        child.once("close", (code, signal) => finish({ code, signal, cancelled: !!options.signal?.aborted, ...(error ? { error } : {}) }));
      });
      options.signal?.removeEventListener("abort", stop);
      await cleanup;
      return result;
    } finally {
      await Promise.all([stdout.close(), stderr.close()]);
    }
  }
}
