/**
 * Core 4+1 Toolset + Adjacent Safe Batch Scheduler + PreToolUse Hook + Output Guard:
 * - Tools: read, write, edit, grep, bash
 * - Security: workspace-root path jail + PreToolUse interception hook
 * - Scheduling: Claude-style adjacent safe batching (parallel reads/greps, serial write/bash barriers)
 * - Output Guard: 2000 lines / 50 KiB UTF-8 cap with temp-file spill offload
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import type {
  AgentEvent,
  AgentMessage,
  PreToolUseHook,
  ToolCallRequest,
  ToolContext,
  ToolDef,
} from "./types.ts";

export const MAX_OUTPUT_LINES = 2000;
export const MAX_OUTPUT_BYTES = 50 * 1024;

export function assertInsideWorkspace(workspaceRoot: string, targetPath: string): string {
  const root = fs.realpathSync(path.resolve(workspaceRoot));
  const resolved = path.resolve(workspaceRoot, targetPath);
  const checkPath = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
  const rel = path.relative(root, checkPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Security boundary violation: "${targetPath}" escapes workspace "${root}"`);
  }
  return resolved;
}

export function guardOutput(raw: string, toolName: string, spillDir = os.tmpdir()): string {
  const byteLen = Buffer.byteLength(raw, "utf8");
  const lines = raw.split("\n");
  if (lines.length <= MAX_OUTPUT_LINES && byteLen <= MAX_OUTPUT_BYTES) {
    return raw;
  }

  const spillPath = path.join(
    spillDir,
    `mini-agent-${toolName}-${crypto.randomBytes(4).toString("hex")}.log`,
  );
  fs.writeFileSync(spillPath, raw, "utf8");

  const kept: string[] = [];
  let accBytes = 0;
  for (let i = 0; i < lines.length && kept.length < MAX_OUTPUT_LINES; i++) {
    const lineBytes = Buffer.byteLength(lines[i] + "\n", "utf8");
    if (accBytes + lineBytes > MAX_OUTPUT_BYTES - 512) break;
    kept.push(lines[i]);
    accBytes += lineBytes;
  }

  return (
    kept.join("\n") +
    `\n\n[Output truncated: ${lines.length} lines / ${byteLen} bytes -> kept ${kept.length} lines. ` +
    `Full output saved to ${spillPath}; use 'read' with offset/limit to inspect.]`
  );
}

/** Per-file serialization queue so overlapping writes never interleave on disk. */
const fileLocks = new Map<string, Promise<void>>();

async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(filePath);
  const prev = fileLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  fileLocks.set(key, prev.then(() => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (fileLocks.get(key) === current) {
      fileLocks.delete(key);
    }
  }
}

export function createBuiltinTools(workspaceRoot: string, spillDir = os.tmpdir()): ToolDef[] {
  const readTool: ToolDef = {
    name: "read",
    description: "Read UTF-8 text file lines with 1-based offset and limit.",
    concurrencySafe: true,
    replaySafe: true,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        offset: { type: "number" },
        limit: { type: "number" },
      },
      required: ["path"],
    },
    async execute(args, ctx) {
      const full = assertInsideWorkspace(workspaceRoot, String(args.path ?? ""));
      if (ctx.signal.aborted) throw new Error("Aborted");
      if (!fs.existsSync(full)) return { content: `File not found: ${full}`, isError: true };
      const allLines = fs.readFileSync(full, "utf8").split("\n");
      const offset = Math.max(1, Number(args.offset ?? 1));
      const limit = Math.max(1, Number(args.limit ?? 400));
      const slice = allLines.slice(offset - 1, offset - 1 + limit);
      const numbered = slice.map((ln, idx) => `${offset + idx}: ${ln}`).join("\n");
      const hasMore = offset - 1 + slice.length < allLines.length;
      const suffix = hasMore ? `\n[More lines available: next offset = ${offset + slice.length}]` : "";
      return { content: guardOutput(numbered + suffix, "read", spillDir) };
    },
  };

  const writeTool: ToolDef = {
    name: "write",
    description: "Create or overwrite a file inside the workspace.",
    concurrencySafe: false,
    replaySafe: false,
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    },
    async execute(args, ctx) {
      const full = assertInsideWorkspace(workspaceRoot, String(args.path ?? ""));
      const content = String(args.content ?? "");
      return withFileLock(full, async () => {
        if (ctx.signal.aborted) throw new Error("Aborted");
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, "utf8");
        return { content: `Wrote ${Buffer.byteLength(content, "utf8")} bytes to ${args.path}` };
      });
    },
  };

  const editTool: ToolDef = {
    name: "edit",
    description: "Replace an exact unique string in an existing file.",
    concurrencySafe: false,
    replaySafe: false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        oldText: { type: "string" },
        newText: { type: "string" },
      },
      required: ["path", "oldText", "newText"],
    },
    async execute(args, ctx) {
      const full = assertInsideWorkspace(workspaceRoot, String(args.path ?? ""));
      const oldText = String(args.oldText ?? "");
      const newText = String(args.newText ?? "");
      return withFileLock(full, async () => {
        if (ctx.signal.aborted) throw new Error("Aborted");
        if (!fs.existsSync(full)) return { content: `File not found: ${args.path}`, isError: true };
        const raw = fs.readFileSync(full, "utf8");
        const firstIdx = raw.indexOf(oldText);
        if (firstIdx < 0) return { content: "Target text not found", isError: true };
        if (raw.indexOf(oldText, firstIdx + oldText.length) >= 0) {
          return { content: "Target text matches multiple locations; provide more context.", isError: true };
        }
        const updated = raw.slice(0, firstIdx) + newText + raw.slice(firstIdx + oldText.length);
        fs.writeFileSync(full, updated, "utf8");
        return { content: `Edited ${args.path} cleanly.` };
      });
    },
  };

  const grepTool: ToolDef = {
    name: "grep",
    description: "Search UTF-8 files under workspace for a pattern.",
    concurrencySafe: true,
    replaySafe: true,
    parameters: {
      type: "object",
      properties: { pattern: { type: "string" }, subdir: { type: "string" } },
      required: ["pattern"],
    },
    async execute(args, ctx) {
      const targetDir = assertInsideWorkspace(workspaceRoot, String(args.subdir ?? "."));
      const regex = new RegExp(String(args.pattern ?? ""));
      const matches: string[] = [];

      const walk = (dir: string) => {
        if (ctx.signal.aborted || matches.length >= 200) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name === "node_modules" || entry.name === ".git") continue;
          const p = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(p);
          else if (entry.isFile()) {
            const lines = fs.readFileSync(p, "utf8").split("\n");
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i])) {
                matches.push(`${path.relative(workspaceRoot, p)}:${i + 1}: ${lines[i]}`);
                if (matches.length >= 200) return;
              }
            }
          }
        }
      };
      walk(targetDir);
      return { content: guardOutput(matches.join("\n") || "(no matches)", "grep", spillDir) };
    },
  };

  const bashTool: ToolDef = {
    name: "bash",
    description: "Execute a shell command inside workspace with timeout and abort process-tree kill.",
    concurrencySafe: false,
    replaySafe: false,
    parameters: {
      type: "object",
      properties: { command: { type: "string" }, timeoutMs: { type: "number" } },
      required: ["command"],
    },
    async execute(args, ctx) {
      const command = String(args.command ?? "");
      const timeoutMs = Number(args.timeoutMs ?? 15_000);

      return await new Promise((resolve) => {
        const child = spawn("bash", ["-lc", command], {
          cwd: workspaceRoot,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        });

        let combined = "";
        child.stdout.on("data", (d: Buffer) => { combined += d.toString("utf8"); });
        child.stderr.on("data", (d: Buffer) => { combined += d.toString("utf8"); });

        const killTree = () => {
          try {
            if (child.pid) process.kill(-child.pid, "SIGKILL");
          } catch {
            // Process already exited.
          }
        };

        const timer = setTimeout(() => {
          combined += `\n[Timed out after ${timeoutMs}ms]`;
          killTree();
        }, timeoutMs);

        const onAbort = () => {
          combined += "\n[Aborted by user]";
          killTree();
        };
        ctx.signal.addEventListener("abort", onAbort, { once: true });

        child.on("close", (code) => {
          clearTimeout(timer);
          ctx.signal.removeEventListener("abort", onAbort);
          const body = guardOutput(combined.trim() || `(exit code ${code ?? -1})`, "bash", spillDir);
          resolve({ content: body, isError: code !== 0 });
        });
      });
    },
  };

  return [readTool, writeTool, editTool, grepTool, bashTool];
}

export interface BatchPartition {
  parallel: boolean;
  calls: Array<{ index: number; call: ToolCallRequest; tool?: ToolDef }>;
}

/**
 * Partition tool calls into adjacent concurrent-safe batches and exclusive barriers:
 * Example: [Read, Grep, Edit, Read] -> [Parallel(Read, Grep), Serial(Edit), Parallel(Read)].
 */
export function partitionToolCalls(
  calls: ToolCallRequest[],
  registry: Map<string, ToolDef>,
): BatchPartition[] {
  const partitions: BatchPartition[] = [];
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i];
    const tool = registry.get(call.name);
    const isSafe = Boolean(tool?.concurrencySafe);
    const last = partitions[partitions.length - 1];
    if (isSafe && last && last.parallel) {
      last.calls.push({ index: i, call, tool });
    } else {
      partitions.push({ parallel: isSafe, calls: [{ index: i, call, tool }] });
    }
  }
  return partitions;
}

export async function executeToolBatch(
  calls: ToolCallRequest[],
  registry: Map<string, ToolDef>,
  ctx: ToolContext,
  emit: (event: AgentEvent) => void,
  preHook?: PreToolUseHook,
): Promise<Array<Extract<AgentMessage, { kind: "toolResult" }>>> {
  const results: Array<Extract<AgentMessage, { kind: "toolResult" }>> = new Array(calls.length);
  const partitions = partitionToolCalls(calls, registry);

  const runOne = async (index: number, call: ToolCallRequest, tool?: ToolDef) => {
    const t0 = Date.now();
    emit({ kind: "tool_start", toolCallId: call.id, toolName: call.name });

    if (ctx.signal.aborted) {
      results[index] = {
        kind: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: "[Aborted] Cancelled before execution.",
        isError: true,
      };
      emit({ kind: "tool_end", toolCallId: call.id, toolName: call.name, isError: true, durationMs: 0 });
      return;
    }

    if (!tool) {
      results[index] = {
        kind: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: `Unknown tool: ${call.name}`,
        isError: true,
      };
      emit({ kind: "tool_end", toolCallId: call.id, toolName: call.name, isError: true, durationMs: 0 });
      return;
    }

    let effectiveArgs = { ...call.arguments };
    if (preHook) {
      const verdict = await preHook(call, tool);
      if (verdict.kind === "block") {
        results[index] = {
          kind: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: `[Blocked by PreToolUse] ${verdict.reason}`,
          isError: true,
        };
        emit({
          kind: "tool_end",
          toolCallId: call.id,
          toolName: call.name,
          isError: true,
          durationMs: Date.now() - t0,
        });
        return;
      }
      if (verdict.updatedArgs) effectiveArgs = { ...verdict.updatedArgs };
    }

    try {
      const out = await tool.execute(effectiveArgs, ctx);
      results[index] = {
        kind: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: out.content,
        isError: Boolean(out.isError),
      };
    } catch (err) {
      results[index] = {
        kind: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: err instanceof Error ? err.message : String(err),
        isError: true,
      };
    }

    emit({
      kind: "tool_end",
      toolCallId: call.id,
      toolName: call.name,
      isError: results[index].isError,
      durationMs: Date.now() - t0,
    });
  };

  for (let b = 0; b < partitions.length; b++) {
    const part = partitions[b];
    emit({
      kind: "tool_batch_start",
      batchIndex: b,
      parallel: part.parallel,
      tools: part.calls.map((c) => c.call.name),
    });
    if (part.parallel && part.calls.length > 1) {
      await Promise.all(part.calls.map((c) => runOne(c.index, c.call, c.tool)));
    } else {
      for (const c of part.calls) {
        await runOne(c.index, c.call, c.tool);
      }
    }
  }

  return results;
}
