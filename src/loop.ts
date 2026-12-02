/**
 * Production Agent Loop synthesizing the four studied harnesses:
 * - Steering queue (checked before sampling & after every tool batch, never mid-tool)
 * - Follow-up queue (checked only when the loop would otherwise settle)
 * - Cooperative AbortController + dangling tool-call repair via SessionTree
 * - Context overflow detection + 3-attempt Auto-Compact circuit breaker
 * - 4-counter UsageMetrics (input, output, cacheRead, cacheWrite)
 */

import { isContextOverflowError, toSortedToolSpecs } from "./llm.ts";
import { SessionTree } from "./session.ts";
import { executeToolBatch } from "./tools.ts";
import type {
  AgentEvent,
  LlmProvider,
  PreToolUseHook,
  ToolDef,
  UsageMetrics,
} from "./types.ts";

export interface MiniAgentOptions {
  cwd: string;
  session: SessionTree;
  provider: LlmProvider;
  systemPrompt: string;
  tools: ToolDef[];
  preToolUse?: PreToolUseHook;
  maxTurns?: number;
  maxCompactAttempts?: number;
  keepTailEntries?: number;
}

export class MiniAgent {
  private readonly cwd: string;
  readonly session: SessionTree;
  private readonly provider: LlmProvider;
  private readonly systemPrompt: string;
  private readonly tools: Map<string, ToolDef>;
  private readonly preToolUse?: PreToolUseHook;
  private readonly maxTurns: number;
  private readonly maxCompactAttempts: number;
  private readonly keepTailEntries: number;

  private steeringQueue: string[] = [];
  private followUpQueue: string[] = [];
  private listeners: Array<(event: AgentEvent) => void> = [];
  private activeController: AbortController | null = null;

  constructor(opts: MiniAgentOptions) {
    this.cwd = opts.cwd;
    this.session = opts.session;
    this.provider = opts.provider;
    this.systemPrompt = opts.systemPrompt;
    this.tools = new Map(opts.tools.map((t) => [t.name, t]));
    this.preToolUse = opts.preToolUse;
    this.maxTurns = opts.maxTurns ?? 20;
    this.maxCompactAttempts = opts.maxCompactAttempts ?? 3;
    this.keepTailEntries = opts.keepTailEntries ?? 2;
  }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private emit(event: AgentEvent): void {
    for (const l of this.listeners) l(event);
  }

  steer(message: string): void {
    this.steeringQueue.push(message);
  }

  followUp(message: string): void {
    this.followUpQueue.push(message);
  }

  abort(): void {
    this.activeController?.abort();
  }

  /** Non-destructive compaction: summarizes prefix into a CompactionEntry while keeping tail entries. */
  compactHistory(): { compacted: boolean; droppedCount: number } {
    const branch = this.session.getActiveBranch();
    if (branch.length <= this.keepTailEntries + 1) {
      return { compacted: false, droppedCount: 0 };
    }
    const cutIdx = branch.length - this.keepTailEntries;
    const prefix = branch.slice(0, cutIdx);
    const firstKept = branch[cutIdx];
    const summaryLines: string[] = [];
    for (const e of prefix) {
      if (e.kind === "message") {
        if (e.message.kind === "user") summaryLines.push(`User: ${e.message.content.slice(0, 140)}`);
        else if (e.message.kind === "assistant" && e.message.content) {
          summaryLines.push(`Assistant: ${e.message.content.slice(0, 140)}`);
        }
      } else if (e.kind === "compaction") {
        summaryLines.push(`Prior summary: ${e.summary.slice(0, 140)}`);
      }
    }
    const summary = summaryLines.join("\n") || "Earlier conversation compacted.";
    this.session.appendCompaction(summary, firstKept.id, prefix.length * 100);
    this.emit({ kind: "compaction", summary, droppedCount: prefix.length });
    return { compacted: true, droppedCount: prefix.length };
  }

  async run(initialPrompt: string): Promise<{ status: "completed" | "aborted" | "error"; totalUsage: UsageMetrics }> {
    const totalUsage: UsageMetrics = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const controller = new AbortController();
    this.activeController = controller;
    this.emit({ kind: "agent_start", sessionId: this.session.sessionId });
    this.session.appendMessage({ kind: "user", content: initialPrompt });

    let turn = 0;
    let compactAttempts = 0;

    try {
      while (turn < this.maxTurns) {
        if (controller.signal.aborted) {
          this.emit({ kind: "agent_end", status: "aborted", totalUsage });
          return { status: "aborted", totalUsage };
        }

        // Poll Steering queue at safe turn boundary before sampling
        while (this.steeringQueue.length > 0) {
          const msg = this.steeringQueue.shift()!;
          this.session.appendMessage({ kind: "user", content: `[Steering] ${msg}` });
        }

        turn += 1;
        this.emit({ kind: "turn_start", turn });

        let response;
        try {
          response = await this.provider.stream(
            {
              systemPrompt: this.systemPrompt,
              tools: toSortedToolSpecs([...this.tools.values()]),
              messages: this.session.projectForLlm(),
              signal: controller.signal,
            },
            (delta) => this.emit({ kind: "text_delta", delta }),
          );
          compactAttempts = 0; // Reset circuit breaker after a healthy response
        } catch (err) {
          if (controller.signal.aborted) {
            this.emit({ kind: "agent_end", status: "aborted", totalUsage });
            return { status: "aborted", totalUsage };
          }
          if (isContextOverflowError(err) && compactAttempts < this.maxCompactAttempts) {
            compactAttempts += 1;
            const res = this.compactHistory();
            if (res.compacted) {
              turn -= 1; // Do not charge turn budget for overflow recovery retry
              continue;
            }
          }
          const errMsg = err instanceof Error ? err.message : String(err);
          this.emit({ kind: "agent_end", status: "error", totalUsage, error: errMsg });
          return { status: "error", totalUsage };
        }

        totalUsage.input += response.usage.input;
        totalUsage.output += response.usage.output;
        totalUsage.cacheRead += response.usage.cacheRead;
        totalUsage.cacheWrite += response.usage.cacheWrite;

        this.session.appendMessage({
          kind: "assistant",
          content: response.content,
          toolCalls: response.toolCalls,
          stopReason: response.stopReason,
        });

        // Do not execute tool calls if output was truncated at length limit
        if (response.toolCalls.length > 0 && response.stopReason !== "length") {
          const results = await executeToolBatch(
            response.toolCalls,
            this.tools,
            { cwd: this.cwd, signal: controller.signal },
            (ev) => this.emit(ev),
            this.preToolUse,
          );
          for (const res of results) {
            this.session.appendMessage(res);
          }
          this.emit({ kind: "turn_end", turn, stopReason: response.stopReason, usage: response.usage });
          continue;
        }

        this.emit({ kind: "turn_end", turn, stopReason: response.stopReason, usage: response.usage });

        // Drain any steering queued while model streamed final text
        if (this.steeringQueue.length > 0) {
          continue;
        }
        // Only poll follow-up queue once the loop would otherwise go idle
        if (this.followUpQueue.length > 0) {
          const nextTask = this.followUpQueue.shift()!;
          this.session.appendMessage({ kind: "user", content: nextTask });
          continue;
        }
        break;
      }

      this.emit({ kind: "agent_end", status: "completed", totalUsage });
      return { status: "completed", totalUsage };
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }
}
