/**
 * Wire protocol adapter + deterministic KV-Cache prefix builder + FauxProvider for unit tests.
 */

import type { LlmProvider, LlmRequest, LlmResponse, ToolDef } from "./types.ts";

/**
 * Assemble an immutable, byte-stable system prefix:
 * [Base Preamble] + [Project Instructions (AGENTS.md)] + [Skills Metadata Catalog]
 * Tool declarations are sorted deterministically by name to maximize KV-Cache prefix hits.
 */
export function buildStableSystemPrompt(
  basePreamble: string,
  projectInstructions: string,
  skillsCatalog: string,
): string {
  const parts = [basePreamble.trim()];
  if (projectInstructions.trim()) {
    parts.push("## Project Instructions\n\n" + projectInstructions.trim());
  }
  if (skillsCatalog.trim()) {
    parts.push("## Available Skills (Load full SKILL.md via read on demand)\n\n" + skillsCatalog.trim());
  }
  return parts.join("\n\n");
}

export function toSortedToolSpecs(tools: ToolDef[]): LlmRequest["tools"] {
  return [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}

export function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /context.?length|context.?overflow|maximum context|413|too many tokens/i.test(msg);
}

export class OpenAICompatibleProvider implements LlmProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;

  constructor(opts: { baseUrl: string; apiKey: string; model: string; name?: string }) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.name = opts.name ?? "openai-compatible";
  }

  async stream(req: LlmRequest, onDelta: (text: string) => void): Promise<LlmResponse> {
    const messages = [{ role: "system", content: req.systemPrompt }, ...req.messages];
    const tools = req.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        tools: tools.length > 0 ? tools : undefined,
        stream: false,
      }),
      signal: req.signal,
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LLM HTTP ${res.status}: ${body}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string;
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    };

    const choice = data.choices?.[0];
    const text = choice?.message?.content ?? "";
    if (text) onDelta(text);

    const toolCalls = (choice?.message?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>,
    }));

    const inputTokens = data.usage?.prompt_tokens ?? 0;
    const cachedTokens = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;

    return {
      content: text,
      toolCalls,
      stopReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      usage: {
        input: Math.max(0, inputTokens - cachedTokens),
        output: data.usage?.completion_tokens ?? 0,
        cacheRead: cachedTokens,
        cacheWrite: 0,
      },
    };
  }
}

export type FauxStep =
  | { kind: "response"; response: LlmResponse; delayMs?: number }
  | { kind: "error"; error: Error };

/** Deterministic scripted LLM provider for zero-cost unit tests (mirrors Pi's test/suite faux provider). */
export class FauxProvider implements LlmProvider {
  readonly name = "faux";
  readonly recordedRequests: LlmRequest[] = [];
  private readonly steps: FauxStep[];
  private cursor = 0;

  constructor(steps: FauxStep[]) {
    this.steps = steps;
  }

  async stream(req: LlmRequest, onDelta: (text: string) => void): Promise<LlmResponse> {
    this.recordedRequests.push(req);
    const step = this.steps[this.cursor++];
    if (!step) {
      return {
        content: "(faux stream exhausted)",
        toolCalls: [],
        stopReason: "stop",
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
      };
    }
    if (step.kind === "error") throw step.error;
    if (step.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, step.delayMs);
        req.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("Aborted during model stream"));
          },
          { once: true },
        );
      });
    }
    if (step.response.content) onDelta(step.response.content);
    return step.response;
  }
}
