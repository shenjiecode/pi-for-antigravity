import { isAbsolute, relative } from "node:path";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";

export type ProgressSink = (message: string) => void | Promise<void>;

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

export interface SessionProgressTracker {
  readonly toolCalls: number;
  handleEvent(event: AgentSessionEvent): void;
}

export function createSessionProgressTracker(options: {
  cwd: string;
  emit?: ProgressSink;
  initialModel?: string;
}): SessionProgressTracker {
  let reportedModel = options.initialModel;
  let toolCalls = 0;

  const safeEmit = (message: string) => {
    if (!options.emit) return;
    const clean = compact(message, 180);
    if (!clean) return;
    try {
      void Promise.resolve(options.emit(clean)).catch(() => {});
    } catch {
      // Never let progress notification failures disrupt pi execution.
    }
  };

  return {
    get toolCalls() {
      return toolCalls;
    },
    handleEvent(event: AgentSessionEvent) {
      if (event.type === "entry_appended" && event.entry.type === "model_change") {
        const provider = typeof event.entry.provider === "string" ? event.entry.provider : "";
        const modelId = typeof event.entry.modelId === "string" ? event.entry.modelId : "";
        const label = provider && modelId ? `${provider}/${modelId}` : modelId;
        if (label && label !== reportedModel) {
          reportedModel = label;
          safeEmit(`Model: ${label}`);
        }
        return;
      }
      if (event.type === "tool_execution_start") {
        toolCalls += 1;
        safeEmit(formatToolCall(event.toolName, event.args, options.cwd));
        return;
      }
      if (event.type === "tool_execution_end" && event.isError) {
        const tool = typeof event.toolName === "string" && event.toolName.trim() ? event.toolName.trim() : "tool";
        const content = event.result && typeof event.result === "object" ? (event.result as { content?: unknown }).content : event.result;
        const snippet = compact(extractText(content), 120);
        safeEmit(snippet ? `Tool error (${tool}): ${snippet}` : `Tool error (${tool})`);
      }
    },
  };
}
