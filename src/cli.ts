/**
 * Minimal CLI entry point supporting Interactive REPL and --json headless JSONL mode.
 * Mirrors Pi's output-guard discipline: in --json mode, stray stdout writes redirect to stderr.
 */

import path from "node:path";
import readline from "node:readline";
import { buildStableSystemPrompt, OpenAICompatibleProvider } from "./llm.ts";
import { MiniAgent } from "./loop.ts";
import { SessionTree } from "./session.ts";
import { discoverSkills, formatSkillsCatalog, loadProjectInstructions } from "./skills.ts";
import { createBuiltinTools } from "./tools.ts";

function installStdoutGuard(): (line: string) => void {
  const rawWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    return (process.stderr.write as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stdout.write;
  return (line: string) => {
    rawWrite(line + "\n");
  };
}

async function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes("--json");
  const promptArg = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  const cwd = process.cwd();

  const emitJsonLine = jsonMode ? installStdoutGuard() : null;
  const sessionPath = path.join(cwd, ".mini-agent", "session.jsonl");
  const session = new SessionTree(sessionPath);
  const instructions = loadProjectInstructions(cwd);
  const skills = discoverSkills([path.join(cwd, ".skills")]);
  const systemPrompt = buildStableSystemPrompt(
    "You are a disciplined coding assistant running inside mini-agent.",
    instructions,
    formatSkillsCatalog(skills),
  );

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error("Missing OPENAI_API_KEY. Set OPENAI_API_KEY (and optional OPENAI_BASE_URL / MINI_MODEL) or run `node --test`.");
    process.exit(1);
  }

  const provider = new OpenAICompatibleProvider({
    baseUrl: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
    apiKey,
    model: process.env.MINI_MODEL ?? "gpt-4.1-mini",
  });

  const agent = new MiniAgent({
    cwd,
    session,
    provider,
    systemPrompt,
    tools: createBuiltinTools(cwd),
  });

  agent.subscribe((ev) => {
    if (emitJsonLine) {
      emitJsonLine(JSON.stringify(ev));
      return;
    }
    if (ev.kind === "text_delta") process.stdout.write(ev.delta);
    else if (ev.kind === "tool_start") console.log(`\n[tool] -> ${ev.toolName}`);
    else if (ev.kind === "tool_end") console.log(`[tool] <- ${ev.toolName} (${ev.durationMs}ms${ev.isError ? ", error" : ""})`);
    else if (ev.kind === "agent_end") console.log(`\n[done: ${ev.status}]`);
  });

  if (promptArg) {
    await agent.run(promptArg);
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("mini-agent REPL ready. Type prompt and press Enter (Ctrl+C to exit):");
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    await agent.run(trimmed);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
