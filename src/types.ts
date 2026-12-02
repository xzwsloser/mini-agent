/**
 * Core tagged-union contracts separating internal Agent/Session state from wire LLM messages.
 * Uses erasable TypeScript syntax so Node >= 22.19 executes .ts files natively with zero build step.
 */

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface UsageMetrics {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export type StopReason = "stop" | "tool_calls" | "length" | "aborted" | "error";

export type AgentMessage =
  | { kind: "system"; content: string }
  | { kind: "user"; content: string }
  | { kind: "assistant"; content: string; toolCalls: ToolCallRequest[]; stopReason: StopReason }
  | { kind: "toolResult"; toolCallId: string; toolName: string; content: string; isError: boolean }
  | { kind: "compactionSummary"; summary: string; tokensBefore: number };

export type LlmMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCallRequest[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ToolContext {
  cwd: string;
  signal: AbortSignal;
}

export interface ToolOutput {
  content: string;
  isError?: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  concurrencySafe: boolean;
  replaySafe: boolean;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>;
}

export type PreToolUseDecision =
  | { kind: "allow"; updatedArgs?: Record<string, unknown> }
  | { kind: "block"; reason: string };

export type PreToolUseHook = (
  call: ToolCallRequest,
  tool: ToolDef,
) => Promise<PreToolUseDecision> | PreToolUseDecision;

export type AgentEvent =
  | { kind: "agent_start"; sessionId: string }
  | { kind: "turn_start"; turn: number }
  | { kind: "text_delta"; delta: string }
  | { kind: "tool_batch_start"; batchIndex: number; parallel: boolean; tools: string[] }
  | { kind: "tool_start"; toolCallId: string; toolName: string }
  | { kind: "tool_end"; toolCallId: string; toolName: string; isError: boolean; durationMs: number }
  | { kind: "compaction"; summary: string; droppedCount: number }
  | { kind: "turn_end"; turn: number; stopReason: StopReason; usage: UsageMetrics }
  | { kind: "agent_end"; status: "completed" | "aborted" | "error"; totalUsage: UsageMetrics; error?: string };

export interface LlmRequest {
  systemPrompt: string;
  tools: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  messages: LlmMessage[];
  signal: AbortSignal;
}

export interface LlmResponse {
  content: string;
  toolCalls: ToolCallRequest[];
  stopReason: StopReason;
  usage: UsageMetrics;
}

export interface LlmProvider {
  readonly name: string;
  stream: (req: LlmRequest, onDelta: (text: string) => void) => Promise<LlmResponse>;
}
