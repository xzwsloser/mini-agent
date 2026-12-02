import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const docsRoot = path.join(repoRoot, "docs");

const errors = [];

function assertFile(relPath) {
  const full = path.join(docsRoot, relPath);
  if (!fs.existsSync(full)) {
    errors.push(`Missing required file: docs/${relPath}`);
  }
}

// 1. Core static site markers & assets
assertFile(".nojekyll");
assertFile("index.html");
assertFile("assets/styles.css");
assertFile("assets/app.js");
assertFile("assets/mermaid.min.js");

const expectedChapters = [
  "chapters/01-philosophy-and-architecture.html",
  "chapters/02-agent-loop.html",
  "chapters/03-tools-and-execution.html",
  "chapters/04-context-memory-sessions.html",
  "chapters/05-skills-and-plugins.html",
  "chapters/06-protocols.html",
  "chapters/07-security-and-sandboxing.html",
  "chapters/08-multi-agent-and-durability.html",
  "chapters/09-tui-telemetry-evals.html",
  "chapters/10-engineering-playbook.html",
  "chapters/11-build-your-own-coding-agent.html",
];

for (const ch of expectedChapters) {
  assertFile(ch);
}

const htmlFiles = ["index.html", ...expectedChapters];
const validMermaidHeaders = [
  "flowchart ",
  "flowchart\n",
  "graph ",
  "graph\n",
  "sequenceDiagram",
  "stateDiagram",
  "classDiagram",
  "erDiagram",
  "gantt",
];

let totalMermaid = 0;
let totalLocalAssetsChecked = 0;

for (const rel of htmlFiles) {
  const full = path.join(docsRoot, rel);
  if (!fs.existsSync(full)) continue;
  const html = fs.readFileSync(full, "utf8");
  const dir = path.dirname(full);

  // 2. Forbid local filesystem path leaks
  if (/file:\/\/\/(home|Users|tmp|etc|var)\//.test(html)) {
    errors.push(`${rel}: contains local file:/// path leak`);
  }

  // 3. Check sidebar structure & active nav state
  const navMatch = html.match(/<ol id="chapter-list">([\s\S]*?)<\/ol>/);
  if (!navMatch) {
    errors.push(`${rel}: missing <ol id="chapter-list">`);
  } else {
    const navLinks = (navMatch[1].match(/class="nav-link/g) ?? []).length;
    if (navLinks !== 12) {
      errors.push(`${rel}: expected 12 sidebar nav links, found ${navLinks}`);
    }
    const activeCount = (navMatch[1].match(/aria-current="page"/g) ?? []).length;
    if (activeCount !== 1) {
      errors.push(`${rel}: expected exactly 1 aria-current="page", found ${activeCount}`);
    }
  }

  if (!html.includes('class="sidebar-repo-link"')) {
    errors.push(`${rel}: missing sidebar GitHub repo link`);
  }

  // 4. Verify all relative href / src references resolve inside docs/
  const attrRegex = /\b(?:href|src)="([^"]+)"/g;
  for (const match of html.matchAll(attrRegex)) {
    const rawTarget = match[1];
    if (
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("#") ||
      rawTarget.startsWith("mailto:") ||
      rawTarget.startsWith("data:")
    ) {
      continue;
    }

    const cleanTarget = rawTarget.split("#")[0].split("?")[0];
    if (!cleanTarget) continue;

    const resolved = path.resolve(dir, cleanTarget);
    if (!resolved.startsWith(docsRoot + path.sep) && resolved !== docsRoot) {
      errors.push(`${rel}: relative path escapes docs/: ${rawTarget}`);
      continue;
    }
    if (!fs.existsSync(resolved)) {
      errors.push(`${rel}: broken relative link/asset "${rawTarget}"`);
    } else {
      totalLocalAssetsChecked += 1;
    }
  }

  // 5. Verify Mermaid blocks start with recognized diagram headers and avoid reserved sequence IDs
  const reservedSequenceIds = new Set([
    "loop",
    "alt",
    "opt",
    "par",
    "and",
    "else",
    "end",
    "rect",
    "note",
    "box",
    "critical",
    "break",
    "option",
  ]);
  const mermaidRegex = /<pre class="mermaid-source">([\s\S]*?)<\/pre>/g;
  for (const match of html.matchAll(mermaidRegex)) {
    totalMermaid += 1;
    const body = match[1].trimStart();
    if (!body) {
      errors.push(`${rel}: empty mermaid-source block`);
      continue;
    }
    if (!validMermaidHeaders.some((hdr) => body.startsWith(hdr))) {
      const firstLine = body.split("\n", 1)[0];
      errors.push(`${rel}: invalid Mermaid header "${firstLine}"`);
    }
    if (body.startsWith("sequenceDiagram")) {
      for (const pMatch of body.matchAll(/^\s*(?:participant|actor)\s+([A-Za-z0-9_-]+)/gm)) {
        const id = pMatch[1];
        if (reservedSequenceIds.has(id.toLowerCase())) {
          errors.push(`${rel}: reserved Mermaid sequence participant id "${id}"`);
        }
      }
    }
  }
}

const imagesDir = path.join(docsRoot, "assets/images");
const imageCount = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir).length : 0;
if (imageCount === 0) {
  errors.push("docs/assets/images is empty or missing");
}

if (errors.length > 0) {
  console.error("Docs verification failed:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Verified ${htmlFiles.length} HTML pages, ${imageCount} diagrams, ${totalMermaid} Mermaid blocks, ${totalLocalAssetsChecked} relative references.`,
);
