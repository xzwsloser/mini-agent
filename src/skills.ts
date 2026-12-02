/**
 * Context Discovery & Progressive Disclosure (Skills):
 * - Discovers AGENTS.md / CLAUDE.md from workspace root down to cwd.
 * - Parses SKILL.md YAML frontmatter into a tiny <available_skills> catalog (~40 tokens/skill),
 *   deferring full body loading until the model reads the referenced SKILL.md on demand.
 */

import fs from "node:fs";
import path from "node:path";

export interface SkillMetadata {
  name: string;
  description: string;
  filePath: string;
}

export function loadProjectInstructions(workspaceRoot: string, cwd: string = workspaceRoot): string {
  const root = path.resolve(workspaceRoot);
  const current = path.resolve(cwd);
  const rel = path.relative(root, current);
  if (rel.startsWith("..")) {
    throw new Error(`cwd (${current}) must be inside workspaceRoot (${root})`);
  }

  const dirs: string[] = [root];
  if (rel && rel !== ".") {
    let acc = root;
    for (const seg of rel.split(path.sep)) {
      acc = path.join(acc, seg);
      dirs.push(acc);
    }
  }

  const sections: string[] = [];
  const candidates = ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md"];
  for (const dir of dirs) {
    for (const filename of candidates) {
      const full = path.join(dir, filename);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const text = fs.readFileSync(full, "utf8").trim();
        if (text) {
          sections.push(`<!-- ${path.relative(root, full) || filename} -->\n${text}`);
        }
        break;
      }
    }
  }
  return sections.join("\n\n");
}

function parseFrontmatter(markdown: string): { name?: string; description?: string; body: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { body: markdown };
  const yaml = match[1];
  const body = match[2];
  let name: string | undefined;
  let description: string | undefined;
  for (const line of yaml.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.+)$/);
    if (!kv) continue;
    const val = kv[2].trim().replace(/^["']|["']$/g, "");
    if (kv[1] === "name") name = val;
    if (kv[1] === "description") description = val;
  }
  return { name, description, body };
}

export function discoverSkills(skillRoots: string[]): SkillMetadata[] {
  const seen = new Set<string>();
  const skills: SkillMetadata[] = [];

  for (const root of skillRoots) {
    if (!fs.existsSync(root)) continue;
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(root, entry.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) continue;
      const raw = fs.readFileSync(skillFile, "utf8");
      const parsed = parseFrontmatter(raw);
      const name = parsed.name ?? entry.name;
      if (seen.has(name)) continue;
      seen.add(name);
      skills.push({
        name,
        description: parsed.description ?? "(no description)",
        filePath: skillFile,
      });
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function formatSkillsCatalog(skills: SkillMetadata[]): string {
  if (skills.length === 0) return "";
  const lines = ["<available_skills>"];
  for (const s of skills) {
    lines.push(
      `  <skill name="${escapeXml(s.name)}" location="${escapeXml(s.filePath)}">${escapeXml(s.description)}</skill>`,
    );
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

export function readSkillBody(skillFilePath: string): string {
  const raw = fs.readFileSync(skillFilePath, "utf8");
  return parseFrontmatter(raw).body.trim();
}
