import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Processes } from "./process.js";

export async function prepareReview(processes: Processes, cwd: string, directory: string, baseRef?: string, signal?: AbortSignal): Promise<string> {
  let sequence = 0;
  const git = async (args: string[]) => {
    const stem = join(directory, "git-" + sequence++);
    const result = await processes.run("git", ["--no-pager", "-c", "core.fsmonitor=false", ...args], {
      cwd, stdout: stem + ".out", stderr: stem + ".err", signal,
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
  const base = await git(["rev-parse", "--verify", "--end-of-options", (baseRef || "HEAD") + "^{commit}"]);
  if (base.code !== 0 && baseRef) throw new Error("Invalid base_ref: " + baseRef + "\n" + base.stderr);
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (status.code !== 0) throw new Error("Cannot collect Git status: " + status.stderr);
  const untracked = await git(["ls-files", "--others", "--exclude-standard", "-z", "--full-name"]);
  if (untracked.code !== 0) throw new Error("Cannot list untracked files: " + untracked.stderr);
  let text = "# Review context\n\nRepository root: " + JSON.stringify(probe.text.trim()) + "\n";
  text += "Compare the current working tree (including staged/unstaged changes) against the baseline. This is not a frozen snapshot.\n";
  text += "\n## File status (JSON-escaped NUL-delimited records)\n" + JSON.stringify(status.text.split("\0").filter(Boolean), null, 2);
  text += "\n\n## Untracked files (relative to repository root; read as needed)\n" + JSON.stringify(untracked.text.split("\0").filter(Boolean), null, 2);
  if (base.code === 0) {
    const oid = base.text.trim();
    const diff = await git(["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames", oid, "--"]);
    if (diff.code !== 0) throw new Error("Cannot collect diff: " + diff.stderr);
    text += "\n\nBaseline: " + oid + "\nTracked-file diff: " + JSON.stringify(diff.path) + "\nRead that file. Binary changes may only have a summary.\n";
  } else {
    const tracked = await git(["ls-files", "-z", "--full-name"]);
    if (tracked.code !== 0) throw new Error("Cannot list files in unborn repository: " + tracked.stderr);
    text += "\n\nHEAD is unavailable; no commit diff was produced. Inspect the requested files directly.\nTracked files: " + JSON.stringify(tracked.text.split("\0").filter(Boolean));
  }
  await writeFile(material, text + "\n", { mode: 0o600 });
  return material;
}
