import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Processes } from "./process.js";

function parsePorcelainZ(raw: string): string[] {
  const records = raw.split("\0");
  const lines: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const entry = records[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    if (status.includes("R") || status.includes("C")) {
      const original = records[++i] || "";
      lines.push(`${status} ${original} -> ${path}`);
    } else {
      lines.push(`${status} ${path}`);
    }
  }
  return lines;
}

const LOCKFILE_BASENAMES: ReadonlySet<string> = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  "deno.lock", "cargo.lock", "poetry.lock", "uv.lock", "pipfile.lock", "pdm.lock", "gemfile.lock", "composer.lock",
  "go.sum", "flake.lock", "pubspec.lock", "packages.lock.json", "gradle.lockfile", "mix.lock",
  "podfile.lock", "package.resolved",
]);
function isLockfile(path: string): boolean {
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return LOCKFILE_BASENAMES.has(base);
}

export async function prepareReview(processes: Processes, cwd: string, directory: string, baseRef?: string, signal?: AbortSignal): Promise<string> {
  let sequence = 0;
  const git = async (args: string[], gitCwd = cwd) => {
    const stem = join(directory, "git-" + sequence++);
    const result = await processes.run("git", ["--no-pager", "-c", "core.fsmonitor=false", ...args], {
      cwd: gitCwd, stdout: stem + ".out", stderr: stem + ".err", signal,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    if (result.cancelled) throw new Error("Review preparation cancelled");
    return { ...result, text: await readFile(stem + ".out", "utf8"), stderr: await readFile(stem + ".err", "utf8"), path: stem + ".out" };
  };
  const probe = await git(["rev-parse", "--show-toplevel"]);
  const material = join(directory, "review.md");
  if (probe.code !== 0) {
    if (baseRef) throw new Error("Cannot resolve base_ref outside a Git worktree: " + (probe.error || probe.stderr));
    await writeFile(material, "# Review context\nNo Git diff is available. Review the files requested in the task.\n" + (probe.error || probe.stderr), { mode: 0o600 });
    return material;
  }
  const repoRoot = probe.text.trim();
  const base = await git(["rev-parse", "--verify", "--end-of-options", (baseRef || "HEAD") + "^{commit}"], repoRoot);
  if (base.code !== 0 && baseRef) throw new Error("Invalid base_ref: " + baseRef + "\n" + base.stderr);
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], repoRoot);
  if (status.code !== 0) throw new Error("Cannot collect Git status: " + status.stderr);
  const untracked = await git(["ls-files", "--others", "--exclude-standard", "-z", "--full-name"], repoRoot);
  if (untracked.code !== 0) throw new Error("Cannot list untracked files: " + untracked.stderr);
  const statusLines = parsePorcelainZ(status.text);
  const untrackedFiles = untracked.text.split("\0").filter(Boolean);
  let text = `# Review context\n\nRepository root: ${JSON.stringify(repoRoot)}\n`;
  if (repoRoot !== cwd) text += `Requested cwd: ${JSON.stringify(cwd)}\n`;
  text += "\n## File status\n" + (statusLines.length ? statusLines.join("\n") : "(clean)") + "\n";
  text += "\n## Untracked files (relative to repo root)\n" + (untrackedFiles.length ? untrackedFiles.join("\n") : "(none)") + "\n";
  if (base.code === 0) {
    const oid = base.text.trim();
    const stat = await git(["diff", "--stat", "--no-ext-diff", "--no-color", "--find-renames", oid, "--"], repoRoot);
    const changed = await git(["diff", "--name-only", "-z", "--no-ext-diff", "--no-renames", oid, "--"], repoRoot);
    const omittedLockfiles = changed.code === 0 ? changed.text.split("\0").filter(path => path && isLockfile(path)) : [];
    const diff = await git(
      omittedLockfiles.length
        ? ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames", oid, "--", ".", ...omittedLockfiles.map(p => ":(literal,exclude)" + p)]
        : ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames", oid, "--"],
      repoRoot,
    );
    if (diff.code !== 0) throw new Error("Cannot collect diff: " + diff.stderr);
    text += `\n## Baseline\n${oid}\n`;
    if (stat.code === 0 && stat.text.trim()) text += `\n## Diff summary\n${stat.text.trim()}\n`;
    if (omittedLockfiles.length) {
      text += `\n## Omitted lockfiles\n${omittedLockfiles.join("\n")}\nLockfile churn is excluded from the tracked-file diff below; read these files directly with the read tool if their contents are needed.\n`;
    }
    text += `\nTracked-file diff: ${JSON.stringify(diff.path)}\nRead the diff file as needed.\n`;
  } else {
    const tracked = await git(["ls-files", "-z", "--full-name"], repoRoot);
    if (tracked.code !== 0) throw new Error("Cannot list files in unborn repository: " + tracked.stderr);
    text += "\nHEAD is unavailable; no commit diff was produced. Inspect the requested files directly.\nTracked files:\n" + tracked.text.split("\0").filter(Boolean).join("\n") + "\n";
  }
  await writeFile(material, text, { mode: 0o600 });
  return material;
}
