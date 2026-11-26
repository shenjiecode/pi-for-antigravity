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
// A pi shell tool may start its own process group. Capture descendants before
// terminating the parent; group-only termination would miss those children.
function terminateTree(pid: number): Promise<void> {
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
  return new Promise(resolve => setTimeout(() => {
    for (const target of targets) {
      signalPid(-target, "SIGKILL");
      signalPid(target, "SIGKILL");
    }
    resolve();
  }, 1000));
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
      const stop = () => { if (!cleanup && child.pid) cleanup = terminateTree(child.pid); };
      options.signal?.addEventListener("abort", stop, { once: true });
      // EPIPE on startup failure is reported by the child result, not as an
      // unhandled stream error.
      child.stdin?.on("error", () => {});
      child.stdin?.end(options.input || "");
      const result = await new Promise<ProcessResult>(resolve => {
        let error: string | undefined;
        child.once("error", err => { error = err.message; });
        child.once("close", (code, signal) => resolve({ code, signal, cancelled: !!options.signal?.aborted, ...(error ? { error } : {}) }));
      });
      options.signal?.removeEventListener("abort", stop);
      await cleanup;
      return result;
    } finally {
      await Promise.all([stdout.close(), stderr.close()]);
    }
  }
}
