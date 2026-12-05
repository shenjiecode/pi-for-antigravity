// Verify repository documentation links, language switches, frontmatter, and absence of stale CLI references.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ACTIVE_DOCS = [
  "README.md",
  "zh.md",
  "docs/design.md",
  "docs/releasing.md",
  "docs/verification.md",
  "CONTRIBUTING.md",
  "rules/pi-delegation.md",
  "skills/pi-delegation/SKILL.md",
];

// Stale patterns from pre-SDK architecture that should not linger in current user-facing docs.
const STALE_DOC_GUARD_PAGES = new Set([
  "README.md",
  "zh.md",
  "docs/design.md",
  "CONTRIBUTING.md",
  "rules/pi-delegation.md",
  "skills/pi-delegation/SKILL.md",
]);
const STALE_PATTERNS = [
  { re: /\bserver\.cjs\b/, reason: "bundle moved from server.cjs to server.mjs" },
  { re: /\bcheck-pi\.mjs\b/, reason: "external pi CLI check was removed" },
  { re: /\bpi\.command\b/, reason: "external pi.command config field was removed" },
  { re: /\bPI_CODING_AGENT_DIR\b/, reason: "external PI_CODING_AGENT_DIR override was removed" },
];

function extractMarkdownLinks(content) {
  // Strip fenced code blocks before scanning links.
  const withoutFences = content.replace(/```[\s\S]*?```/g, "");
  const links = [];
  const mdRe = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of withoutFences.matchAll(mdRe)) links.push(match[1]);
  const hrefRe = /href="([^"]+)"/g;
  for (const match of withoutFences.matchAll(hrefRe)) links.push(match[1]);
  return links;
}

export async function runDocsCheck(root = fileURLToPath(new URL("../", import.meta.url))) {
  const rootResolved = path.resolve(root);
  let checkedLinks = 0;

  for (const page of ACTIVE_DOCS) {
    const fullPath = path.join(rootResolved, page);
    assert(existsSync(fullPath), `Missing documentation file: ${page}`);
    const content = await readFile(fullPath, "utf8");

    for (const rawLink of extractMarkdownLinks(content)) {
      if (rawLink.startsWith("#") || /^https?:\/\//.test(rawLink) || rawLink.startsWith("mailto:")) continue;
      const cleanTarget = rawLink.split("#")[0].split("?")[0];
      if (!cleanTarget) continue;
      const resolved = path.resolve(path.dirname(fullPath), cleanTarget);
      assert(
        resolved === rootResolved || resolved.startsWith(rootResolved + path.sep),
        `${page}: link escapes repository root: ${rawLink}`,
      );
      assert(existsSync(resolved), `${page}: broken repository link: ${rawLink}`);
      checkedLinks += 1;
    }

    if (STALE_DOC_GUARD_PAGES.has(page)) {
      for (const { re, reason } of STALE_PATTERNS) {
        assert(!re.test(content), `${page}: contains stale reference ${re} (${reason})`);
      }
    }
  }

  const readme = await readFile(path.join(rootResolved, "README.md"), "utf8");
  const zh = await readFile(path.join(rootResolved, "zh.md"), "utf8");
  assert(readme.includes('href="zh.md"') || readme.includes("](zh.md)"), "README.md: missing link to zh.md");
  assert(zh.includes('href="README.md"') || zh.includes("](README.md)"), "zh.md: missing link to README.md");

  const rule = await readFile(path.join(rootResolved, "rules/pi-delegation.md"), "utf8");
  assert(/^---\r?\ntrigger:\s*always_on\r?\n/.test(rule), "rules/pi-delegation.md: missing always_on frontmatter");

  const skill = await readFile(path.join(rootResolved, "skills/pi-delegation/SKILL.md"), "utf8");
  assert(/^---\r?\nname:\s*pi-delegation\r?\ndescription:/.test(skill), "skills/pi-delegation/SKILL.md: invalid frontmatter");

  return { pages: ACTIVE_DOCS.length, links: checkedLinks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { pages, links } = await runDocsCheck();
  console.log(`Documentation verified: ${pages} pages, ${links} local links, valid rule/skill frontmatter, no stale references.`);
}
