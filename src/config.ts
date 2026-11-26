import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

export const thinkingSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const roleSchema = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  thinking: thinkingSchema,
  prompt: z.string().default(""),
}).strict();
export const configSchema = z.object({
  pi: z.object({ command: z.string().min(1).default("pi"), agentDir: z.string().min(1).optional() }).strict().default({ command: "pi" }),
  stateDir: z.string().min(1).optional(),
  roles: z.object({
    executor: roleSchema,
    reviewer: z.union([
      z.object({ enabled: z.literal(false) }).strict(),
      roleSchema.extend({ enabled: z.literal(true).default(true) }),
    ]).default({ enabled: false }),
  }).strict(),
}).strict();
export type RoleConfig = z.infer<typeof roleSchema>;
export type Config = z.infer<typeof configSchema> & { stateDir: string };

export function expandPath(value: string, base = process.cwd()): string {
  const expanded = value === "~" ? homedir() : value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
  return isAbsolute(expanded) ? expanded : resolve(base, expanded);
}
export function defaultConfigPath(): string {
  return process.env.PI_AGENTS_CONFIG
    ? expandPath(process.env.PI_AGENTS_CONFIG)
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "pi-agents-mcp", "config.json");
}
export async function loadConfig(path: string): Promise<Config> {
  let raw: string;
  try { raw = await readFile(path, "utf8"); }
  catch { throw new Error("Cannot read config: " + path + ". Create it from examples/config.json or run npm run install:agy."); }
  const parsed = configSchema.parse(JSON.parse(raw));
  const base = dirname(resolve(path));
  if (parsed.pi.command.includes("/") || parsed.pi.command.includes("\\")) parsed.pi.command = expandPath(parsed.pi.command, base);
  if (parsed.pi.agentDir) parsed.pi.agentDir = expandPath(parsed.pi.agentDir, base);
  return { ...parsed, stateDir: parsed.stateDir
    ? expandPath(parsed.stateDir, base)
    : join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "pi-agents-mcp") };
}
