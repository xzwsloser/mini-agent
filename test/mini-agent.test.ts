import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildStableSystemPrompt, FauxProvider } from "../src/llm.ts";
import { MiniAgent } from "../src/loop.ts";
import { SessionTree } from "../src/session.ts";
import { discoverSkills, formatSkillsCatalog, loadProjectInstructions, readSkillBody } from "../src/skills.ts";
import { createBuiltinTools, executeToolBatch, guardOutput } from "../src/tools.ts";
import type { AgentEvent, ToolDef } from "../src/types.ts";

function makeTempWorkspace(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mini-agent-test-"));
}

test("Adjacent safe batching overlaps read-only tools and serializes write barriers", async () => {
  const cwd = makeTempWorkspace();
  const timeline: string[] = [];

  const delayRead: ToolDef = {
    name: "slow_read",
    description: "read",
    parameters: {},
    concurrencySafe: true,
    replaySafe: true,
    async execute(args) {
      timeline.push(`start:${args.id}`);
      await new Promise((r) => setTimeout(r, 40));
      timeline.push(`end:${args.id}`);
      return { content: `read:${args.id}` };
    },
  };

  const serialWrite: ToolDef = {
    name: "write_barrier",
    description: "write",
    parameters: {},
    concurrencySafe: false,
    replaySafe: false,
    async execute(args) {
      timeline.push(`start:${args.id}`);
      await new Promise((r) => setTimeout(r, 15));
      timeline.push(`end:${args.id}`);
      return { content: `write:${args.id}` };
    },
  };

  const registry = new Map<string, ToolDef>([
    [delayRead.name, delayRead],
    [serialWrite.name, serialWrite],
  ]);

  const events: AgentEvent[] = [];
  const results = await executeToolBatch(
    [
      { id: "1", name: "slow_read", arguments: { id: "r1" } },
      { id: "2", name: "slow_read", arguments: { id: "r2" } },
      { id: "3", name: "write_barrier", arguments: { id: "w1" } },
      { id: "4", name: "slow_read", arguments: { id: "r3" } },
    ],
    registry,
    { cwd, signal: new AbortController().signal },
    (e) => events.push(e),
  );

  // r1 and r2 must both start before either ends (parallel batch 0)
  assert.equal(timeline.slice(0, 2).join(","), "start:r1,start:r2");
  // w1 cannot start until both r1 and r2 finished
  assert.equal(timeline[4], "start:w1");
  assert.equal(timeline[5], "end:w1");
  // r3 starts only after w1 barrier completes
  assert.equal(timeline[6], "start:r3");
  // Result order strictly preserves model call order [r1, r2, w1, r3]
  assert.deepEqual(
    results.map((r) => r.content),
    ["read:r1", "read:r2", "write:w1", "read:r3"],
  );
  fs.rmSync(cwd, { recursive: true, force: true });
});

test("JSONL SessionTree supports branching, non-destructive compaction, and dangling toolCall repair", () => {
  const cwd = makeTempWorkspace();
  const sessionFile = path.join(cwd, "session.jsonl");
  const tree = new SessionTree(sessionFile);

  const e1 = tree.appendMessage({ kind: "user", content: "step 1" });
  const e2 = tree.appendMessage({
    kind: "assistant",
    content: "calling read",
    toolCalls: [{ id: "tc_1", name: "read", arguments: { path: "a.txt" } }],
    stopReason: "tool_calls",
  });
  // Simulate crash before toolResult arrived -> projection must synthesize interrupted tool result
  const repaired = tree.projectForLlm();
  assert.equal(repaired.length, 3);
  assert.equal(repaired[2].role, "tool");
  assert.match(repaired[2].content, /Interrupted/);

  // Continue normally, compact, then branch back to e1
  tree.appendMessage({ kind: "toolResult", toolCallId: "tc_1", toolName: "read", content: "ok", isError: false });
  tree.appendCompaction("User asked step 1", e2.id, 500);
  const compactedView = tree.projectForLlm();
  assert.equal(compactedView[0].role, "user");
  assert.match(compactedView[0].content, /compaction_summary/);

  tree.branch(e1.id);
  tree.appendMessage({ kind: "user", content: "alt branch" });
  const altView = tree.projectForLlm();
  assert.deepEqual(
    altView.map((m) => m.content),
    ["step 1", "alt branch"],
  );

  // Reopen from disk and confirm JSONL persisted all branches
  const reloaded = new SessionTree(sessionFile);
  assert.ok(reloaded.getEntry(e2.id));
  fs.rmSync(cwd, { recursive: true, force: true });
});

test("MiniAgent executes tools, handles Steering & FollowUp queues, and respects PreToolUse & workspace jail", async () => {
  const cwd = makeTempWorkspace();
  fs.writeFileSync(path.join(cwd, "hello.txt"), "hello world\n", "utf8");

  const provider = new FauxProvider([
    {
      kind: "response",
      response: {
        content: "",
        toolCalls: [
          { id: "c1", name: "read", arguments: { path: "hello.txt" } },
          { id: "c2", name: "read", arguments: { path: "/etc/passwd" } },
          { id: "c3", name: "bash", arguments: { command: "rm -rf /tmp/fake" } },
        ],
        stopReason: "tool_calls",
        usage: { input: 100, output: 20, cacheRead: 80, cacheWrite: 20 },
      },
    },
    {
      kind: "response",
      response: {
        content: "Turn 1 done",
        toolCalls: [],
        stopReason: "stop",
        usage: { input: 120, output: 15, cacheRead: 100, cacheWrite: 0 },
      },
    },
    {
      kind: "response",
      response: {
        content: "FollowUp completed",
        toolCalls: [],
        stopReason: "stop",
        usage: { input: 140, output: 10, cacheRead: 120, cacheWrite: 0 },
      },
    },
  ]);

  const session = new SessionTree(null);
  const agent = new MiniAgent({
    cwd,
    session,
    provider,
    systemPrompt: "test",
    tools: createBuiltinTools(cwd, cwd),
    preToolUse: (call) =>
      call.name === "bash" && String(call.arguments.command).includes("rm -rf")
        ? { kind: "block", reason: "destructive command forbidden" }
        : { kind: "allow" },
  });

  agent.followUp("Please run follow-up");
  agent.subscribe((ev) => {
    if (ev.kind === "tool_start" && ev.toolCallId === "c1") {
      agent.steer("focus on hello.txt");
    }
  });

  const out = await agent.run("inspect hello.txt");
  assert.equal(out.status, "completed");
  assert.equal(out.totalUsage.cacheRead, 300);

  // Confirm c2 hit workspace jail, c3 hit PreToolUse, and steering + followUp were injected
  const llmMsgs = session.projectForLlm();
  assert.ok(llmMsgs.some((m) => m.role === "tool" && m.content.includes("Security boundary violation")));
  assert.ok(llmMsgs.some((m) => m.role === "tool" && m.content.includes("Blocked by PreToolUse")));
  assert.ok(llmMsgs.some((m) => m.role === "user" && m.content.includes("[Steering] focus on hello.txt")));
  assert.ok(llmMsgs.some((m) => m.role === "user" && m.content === "Please run follow-up"));

  fs.rmSync(cwd, { recursive: true, force: true });
});

test("Context overflow triggers bounded Auto-Compact circuit breaker (max 3 attempts)", async () => {
  const cwd = makeTempWorkspace();
  const session = new SessionTree(null);
  session.appendMessage({ kind: "user", content: "old 1" });
  session.appendMessage({ kind: "assistant", content: "old a1", toolCalls: [], stopReason: "stop" });
  session.appendMessage({ kind: "user", content: "old 2" });
  session.appendMessage({ kind: "assistant", content: "old a2", toolCalls: [], stopReason: "stop" });

  const provider = new FauxProvider([
    { kind: "error", error: new Error("413 context_length_exceeded") },
    {
      kind: "response",
      response: {
        content: "Recovered after compaction!",
        toolCalls: [],
        stopReason: "stop",
        usage: { input: 50, output: 10, cacheRead: 0, cacheWrite: 50 },
      },
    },
  ]);

  const events: AgentEvent[] = [];
  const agent = new MiniAgent({
    cwd,
    session,
    provider,
    systemPrompt: "sys",
    tools: [],
    keepTailEntries: 2,
  });
  agent.subscribe((e) => events.push(e));

  const res = await agent.run("trigger overflow");
  assert.equal(res.status, "completed");
  assert.ok(events.some((e) => e.kind === "compaction"));
  fs.rmSync(cwd, { recursive: true, force: true });
});

test("Output guard spills oversized payloads and Skills load metadata progressively", () => {
  const cwd = makeTempWorkspace();
  const huge = Array.from({ length: 2500 }, (_, i) => `line-${i}: ${"x".repeat(30)}`).join("\n");
  const guarded = guardOutput(huge, "grep", cwd);
  assert.match(guarded, /Output truncated: 2500 lines/);
  assert.match(guarded, /Full output saved to/);

  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "Always run tests before commit.", "utf8");
  const skillDir = path.join(cwd, ".skills", "deploy-check");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, "SKILL.md"),
    "---\nname: deploy-check\ndescription: Verify release readiness\n---\n\n# Secret Long Instructions\nStep 1: check build.",
    "utf8",
  );

  const instr = loadProjectInstructions(cwd);
  const skills = discoverSkills([path.join(cwd, ".skills")]);
  const prompt = buildStableSystemPrompt("Base", instr, formatSkillsCatalog(skills));

  assert.ok(prompt.includes("Always run tests before commit."));
  assert.ok(prompt.includes("<skill name=\"deploy-check\""));
  // Body must NOT enter initial system prompt (progressive disclosure!)
  assert.equal(prompt.includes("Secret Long Instructions"), false);
  assert.match(readSkillBody(skills[0].filePath), /Secret Long Instructions/);

  fs.rmSync(cwd, { recursive: true, force: true });
});
