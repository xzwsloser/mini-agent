/**
 * Append-only JSONL Session Tree (inspired by Pi's SessionManager):
 * - Every entry has { id, parentId, timestamp } forming an immutable history tree.
 * - Branching moves `leafId` to any ancestor without deleting alternative branches.
 * - Compaction appends a CompactionEntry checkpoint; raw entries stay intact for audit/forking.
 * - Projection repairs dangling `toolCalls` (missing `toolResult`) so API requests never 400.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { AgentMessage, LlmMessage, ToolCallRequest } from "./types.ts";

export type SessionEntry =
  | {
      id: string;
      parentId: string | null;
      timestamp: string;
      kind: "message";
      message: AgentMessage;
    }
  | {
      id: string;
      parentId: string | null;
      timestamp: string;
      kind: "compaction";
      summary: string;
      firstKeptEntryId: string;
      tokensBefore: number;
    };

export class SessionTree {
  readonly sessionId: string;
  readonly filePath: string | null;
  private entries: Map<string, SessionEntry>;
  private order: string[];
  private leafId: string | null;

  constructor(filePath: string | null = null, sessionId?: string) {
    this.sessionId = sessionId ?? crypto.randomUUID();
    this.filePath = filePath;
    this.entries = new Map();
    this.order = [];
    this.leafId = null;

    if (filePath && fs.existsSync(filePath)) {
      this.loadFromDisk(filePath);
    } else if (filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const header = JSON.stringify({ kind: "header", version: 1, sessionId: this.sessionId });
      fs.writeFileSync(filePath, header + "\n", "utf8");
    }
  }

  private loadFromDisk(filePath: string): void {
    const lines = fs.readFileSync(filePath, "utf8").split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        // Tolerate a torn last line from an abrupt crash instead of losing the whole session.
        continue;
      }
      if (parsed.kind === "message" || parsed.kind === "compaction") {
        const entry = parsed as unknown as SessionEntry;
        this.entries.set(entry.id, entry);
        this.order.push(entry.id);
        this.leafId = entry.id;
      }
    }
  }

  private persist(entry: SessionEntry): void {
    if (!this.filePath) return;
    fs.appendFileSync(this.filePath, JSON.stringify(entry) + "\n", "utf8");
  }

  getLeafId(): string | null {
    return this.leafId;
  }

  getEntry(id: string): SessionEntry | undefined {
    return this.entries.get(id);
  }

  appendMessage(message: AgentMessage): SessionEntry {
    const entry: SessionEntry = {
      id: "e" + (this.order.length + 1),
      parentId: this.leafId,
      timestamp: new Date().toISOString(),
      kind: "message",
      message,
    };
    this.entries.set(entry.id, entry);
    this.order.push(entry.id);
    this.leafId = entry.id;
    this.persist(entry);
    return entry;
  }

  appendCompaction(summary: string, firstKeptEntryId: string, tokensBefore: number): SessionEntry {
    const entry: SessionEntry = {
      id: "e" + (this.order.length + 1),
      parentId: this.leafId,
      timestamp: new Date().toISOString(),
      kind: "compaction",
      summary,
      firstKeptEntryId,
      tokensBefore,
    };
    this.entries.set(entry.id, entry);
    this.order.push(entry.id);
    this.leafId = entry.id;
    this.persist(entry);
    return entry;
  }

  /**
   * Move active leaf pointer to an earlier entry; subsequent appends create a new branch
   * inside the same JSONL file while preserving old branches untouched.
   */
  branch(targetEntryId: string): void {
    if (!this.entries.has(targetEntryId)) {
      throw new Error(`Unknown session entry: ${targetEntryId}`);
    }
    this.leafId = targetEntryId;
  }

  /** Reconstruct active path from root to leafId, guarding against parent cycles. */
  getActiveBranch(): SessionEntry[] {
    const pathEntries: SessionEntry[] = [];
    const visited = new Set<string>();
    let cur = this.leafId;
    while (cur) {
      if (visited.has(cur)) break;
      visited.add(cur);
      const entry = this.entries.get(cur);
      if (!entry) break;
      pathEntries.push(entry);
      cur = entry.parentId;
    }
    pathEntries.reverse();
    return pathEntries;
  }

  /**
   * Project active branch into model-ready LlmMessage[]:
   * 1. Apply the latest CompactionEntry checkpoint (summary + entries from firstKeptEntryId onward).
   * 2. Repair any assistant message whose toolCalls lack matching toolResult messages.
   */
  projectForLlm(): LlmMessage[] {
    const branch = this.getActiveBranch();
    let latestCompactionIdx = -1;
    for (let i = branch.length - 1; i >= 0; i--) {
      if (branch[i].kind === "compaction") {
        latestCompactionIdx = i;
        break;
      }
    }

    const activeMessages: AgentMessage[] = [];
    if (latestCompactionIdx >= 0) {
      const comp = branch[latestCompactionIdx];
      if (comp.kind === "compaction") {
        activeMessages.push({
          kind: "compactionSummary",
          summary: comp.summary,
          tokensBefore: comp.tokensBefore,
        });
        const keptIdx = branch.findIndex((e) => e.id === comp.firstKeptEntryId);
        const startTail = keptIdx >= 0 && keptIdx < latestCompactionIdx ? keptIdx : latestCompactionIdx + 1;
        for (let i = startTail; i < branch.length; i++) {
          const item = branch[i];
          if (item.kind === "message") activeMessages.push(item.message);
        }
      }
    } else {
      for (const item of branch) {
        if (item.kind === "message") activeMessages.push(item.message);
      }
    }

    return toRepairedLlmMessages(activeMessages);
  }
}

export function toRepairedLlmMessages(messages: AgentMessage[]): LlmMessage[] {
  const result: LlmMessage[] = [];
  let pendingCalls: ToolCallRequest[] = [];
  const answeredIds = new Set<string>();

  const flushDangling = () => {
    for (const call of pendingCalls) {
      if (!answeredIds.has(call.id)) {
        result.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.name,
          content: "[Interrupted] Tool execution did not complete before interruption or crash.",
        });
      }
    }
    pendingCalls = [];
    answeredIds.clear();
  };

  for (const msg of messages) {
    if (msg.kind === "toolResult") {
      answeredIds.add(msg.toolCallId);
      result.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        name: msg.toolName,
        content: msg.content,
      });
      continue;
    }

    // Any non-toolResult turn boundary requires pending toolCalls to be closed first.
    if (pendingCalls.length > 0) {
      flushDangling();
    }

    if (msg.kind === "system") {
      result.push({ role: "system", content: msg.content });
    } else if (msg.kind === "user") {
      result.push({ role: "user", content: msg.content });
    } else if (msg.kind === "compactionSummary") {
      result.push({
        role: "user",
        content: `<compaction_summary tokens_before="${msg.tokensBefore}">\n${msg.summary}\n</compaction_summary>`,
      });
    } else if (msg.kind === "assistant") {
      result.push({
        role: "assistant",
        content: msg.content,
        tool_calls: msg.toolCalls.length > 0 ? msg.toolCalls : undefined,
      });
      if (msg.toolCalls.length > 0) {
        pendingCalls = msg.toolCalls;
        answeredIds.clear();
      }
    }
  }

  if (pendingCalls.length > 0) {
    flushDangling();
  }
  return result;
}
