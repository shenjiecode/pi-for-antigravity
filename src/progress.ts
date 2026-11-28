import { open, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { StringDecoder } from "node:string_decoder";

export type ProgressSink = (message: string) => void | Promise<void>;

export interface SessionProgressOptions {
  directory: string;
  cwd: string;
  emit: ProgressSink;
  initialModel?: string;
  pollMs?: number;
}

interface FileState {
  offset: number;
  decoder: StringDecoder;
  pending: string;
}

function compact(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  return normalized.slice(0, Math.max(0, max - 3)).trimEnd() + "...";
}

function firstNonEmptyLine(value: string): string {
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return value.trim();
}

function shortPath(raw: unknown, cwd: string): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const trimmed = raw.trim();
  if (!isAbsolute(trimmed)) return compact(trimmed, 100);
  const rel = relative(cwd, trimmed);
  if (!rel) return ".";
  if (!rel.startsWith("..") && !isAbsolute(rel)) return compact(rel.replace(/\\/g, "/"), 100);
  return compact(trimmed, 100);
}

export function formatToolCall(name: unknown, args: unknown, cwd: string): string {
  const tool = typeof name === "string" && name.trim() ? name.trim() : "tool";
  const record = args && typeof args === "object" ? args as Record<string, unknown> : {};
  switch (tool) {
    case "read": {
      const target = shortPath(record.path, cwd);
      const offset = typeof record.offset === "number" && record.offset > 1 ? `:${record.offset}` : "";
      return target ? `read ${target}${offset}` : "read";
    }
    case "edit":
    case "write": {
      const target = shortPath(record.path, cwd);
      return target ? `${tool} ${target}` : tool;
    }
    case "bash": {
      const cmd = typeof record.command === "string" ? compact(firstNonEmptyLine(record.command), 120) : "";
      return cmd ? `bash: ${cmd}` : "bash";
    }
    case "grep":
    case "find": {
      const pattern = typeof record.pattern === "string" ? compact(record.pattern, 60) : "";
      const target = shortPath(record.path, cwd);
      if (pattern && target) return `${tool} "${pattern}" in ${target}`;
      if (pattern) return `${tool} "${pattern}"`;
      return target ? `${tool} ${target}` : tool;
    }
    case "ls": {
      const target = shortPath(record.path, cwd) || ".";
      return `ls ${target}`;
    }
    default: {
      for (const key of ["path", "command", "pattern", "query", "url"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) {
          return `${tool}: ${compact(key === "path" ? shortPath(value, cwd) : value, 100)}`;
        }
      }
      return tool;
    }
  }
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === "object" && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string") {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join(" ");
}

export class SessionProgressTracker {
  private readonly files = new Map<string, FileState>();
  private readonly pollMs: number;
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;
  private stopped = false;
  private reportedModel: string | undefined;
  private _toolCalls = 0;

  constructor(private readonly options: SessionProgressOptions) {
    this.pollMs = options.pollMs ?? 250;
    this.reportedModel = options.initialModel;
  }

  get toolCalls(): number {
    return this._toolCalls;
  }

  async prepare(): Promise<void> {
    const names = (await readdir(this.options.directory).catch(() => [])).filter(name => name.endsWith(".jsonl"));
    for (const name of names) {
      const fullPath = join(this.options.directory, name);
      const info = await stat(fullPath).catch(() => undefined);
      if (info) {
        this.files.set(fullPath, { offset: info.size, decoder: new StringDecoder("utf8"), pending: "" });
      }
    }
  }

  start(): void {
    if (this.stopped) return;
    this.schedule();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.inflight) await this.inflight;
    await this.poll(true);
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.inflight = this.poll(false).finally(() => {
        this.inflight = undefined;
        this.schedule();
      });
    }, this.pollMs);
    this.timer.unref?.();
  }

  private async poll(flush: boolean): Promise<void> {
    const names = (await readdir(this.options.directory).catch(() => [])).filter(name => name.endsWith(".jsonl")).sort();
    for (const name of names) {
      const fullPath = join(this.options.directory, name);
      let state = this.files.get(fullPath);
      if (!state) {
        state = { offset: 0, decoder: new StringDecoder("utf8"), pending: "" };
        this.files.set(fullPath, state);
      }
      const info = await stat(fullPath).catch(() => undefined);
      if (info && info.size > state.offset) {
        await this.readRange(fullPath, state, info.size - state.offset);
      }
      if (flush) {
        state.pending += state.decoder.end();
        if (state.pending.trim()) {
          this.consumeLine(state.pending);
          state.pending = "";
        }
      }
    }
  }

  private async readRange(fullPath: string, state: FileState, length: number): Promise<void> {
    let handle;
    try {
      handle = await open(fullPath, "r");
      const buffer = Buffer.allocUnsafe(Math.min(length, 256 * 1024));
      let remaining = length;
      while (remaining > 0) {
        const chunkLength = Math.min(remaining, buffer.length);
        const { bytesRead } = await handle.read(buffer, 0, chunkLength, state.offset);
        if (bytesRead <= 0) break;
        state.offset += bytesRead;
        remaining -= bytesRead;
        state.pending += state.decoder.write(buffer.subarray(0, bytesRead));
        let newline;
        while ((newline = state.pending.indexOf("\n")) >= 0) {
          this.consumeLine(state.pending.slice(0, newline));
          state.pending = state.pending.slice(newline + 1);
        }
      }
    } catch {
      // Ignore transient read errors while pi is writing or pruning.
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  private consumeLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    if (entry.type === "model_change") {
      const provider = typeof entry.provider === "string" ? entry.provider : "";
      const modelId = typeof entry.modelId === "string" ? entry.modelId : "";
      const label = provider && modelId ? `${provider}/${modelId}` : modelId;
      if (label && label !== this.reportedModel) {
        this.reportedModel = label;
        this.safeEmit(`Model: ${label}`);
      }
      return;
    }
    if (entry.type !== "message" || !entry.message || typeof entry.message !== "object") return;
    const message = entry.message as Record<string, unknown>;
    if (message.role === "assistant" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as Record<string, unknown>;
        if (item.type === "toolCall") {
          this._toolCalls += 1;
          this.safeEmit(formatToolCall(item.name, item.arguments, this.options.cwd));
        }
      }
      return;
    }
    if (message.role === "toolResult" && message.isError === true) {
      const tool = typeof message.toolName === "string" && message.toolName.trim() ? message.toolName.trim() : "tool";
      const snippet = compact(extractText(message.content), 120);
      this.safeEmit(snippet ? `Tool error (${tool}): ${snippet}` : `Tool error (${tool})`);
    }
  }

  private safeEmit(message: string): void {
    const clean = compact(message, 180);
    if (!clean) return;
    try {
      void Promise.resolve(this.options.emit(clean)).catch(() => {});
    } catch {
      // Never let progress notification failures disrupt pi execution.
    }
  }
}
