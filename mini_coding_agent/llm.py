"""基于 OpenAI 协议的流式 LLM 客户端（适配 DeepSeek V4.1 Flash 思考模式）。"""

from __future__ import annotations

import threading
from typing import Any, Callable, Protocol

from openai import DefaultHttpxClient, OpenAI

from .types import AIMessage, ToolCall

DeltaCallback = Callable[[str], None]


def _build_openai_client(api_key: str, base_url: str) -> OpenAI:
    """创建 OpenAI 客户端；若宿主机配置了 SOCKS 代理但未装 socksio，则回退为直连。"""
    try:
        return OpenAI(api_key=api_key, base_url=base_url)
    except ImportError as exc:
        if "socksio" not in str(exc):
            raise
        return OpenAI(
            api_key=api_key,
            base_url=base_url,
            http_client=DefaultHttpxClient(trust_env=False),
        )


class LLMClient(Protocol):
    """LLM 客户端接口协议，便于单元测试替换 Mock 实现。"""

    def stream_chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_reasoning_delta: DeltaCallback | None = None,
        on_text_delta: DeltaCallback | None = None,
        abort_event: threading.Event | None = None,
    ) -> AIMessage: ...


class OpenAILLMClient:
    """使用官方 openai SDK 调用 OpenAI / DeepSeek 兼容流式接口。"""

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.deepseek.com",
        model: str = "deepseek-flash",
        enable_thinking: bool = True,
    ) -> None:
        self.model = model
        self.enable_thinking = enable_thinking
        self.client = _build_openai_client(api_key=api_key, base_url=base_url)

    def stream_chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_reasoning_delta: DeltaCallback | None = None,
        on_text_delta: DeltaCallback | None = None,
        abort_event: threading.Event | None = None,
    ) -> AIMessage:
        """发起流式请求，实时分发思考/正文增量，并完整聚合 tool_calls。"""
        request_kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": True,
        }
        if tools:
            request_kwargs["tools"] = tools
        if self.enable_thinking:
            request_kwargs["extra_body"] = {"thinking": {"type": "enabled"}}

        reasoning_parts: list[str] = []
        content_parts: list[str] = []
        # 按 OpenAI 流式协议的 tool_call.index 累加分片
        tool_call_buffers: dict[int, dict[str, str]] = {}
        finish_reason = "stop"

        try:
            stream = self.client.chat.completions.create(**request_kwargs)
            try:
                for chunk in stream:
                    if abort_event and abort_event.is_set():
                        return AIMessage(
                            content="".join(content_parts),
                            reasoning_content="".join(reasoning_parts),
                            finish_reason="aborted",
                            error="请求已被用户中止",
                        )

                    if not chunk.choices:
                        continue

                    choice = chunk.choices[0]
                    if choice.finish_reason:
                        finish_reason = choice.finish_reason

                    delta = choice.delta
                    if delta is None:
                        continue

                    # 1. 思考流（DeepSeek 扩展字段 reasoning_content）
                    reasoning_piece = getattr(delta, "reasoning_content", None)
                    if reasoning_piece:
                        reasoning_parts.append(reasoning_piece)
                        if on_reasoning_delta:
                            on_reasoning_delta(reasoning_piece)

                    # 2. 正文流
                    if delta.content:
                        content_parts.append(delta.content)
                        if on_text_delta:
                            on_text_delta(delta.content)

                    # 3. 工具调用分片聚合
                    if delta.tool_calls:
                        for tc_delta in delta.tool_calls:
                            idx = tc_delta.index if tc_delta.index is not None else 0
                            buf = tool_call_buffers.setdefault(
                                idx, {"id": "", "name": "", "arguments": ""}
                            )
                            if tc_delta.id:
                                buf["id"] += tc_delta.id
                            if tc_delta.function:
                                if tc_delta.function.name:
                                    buf["name"] += tc_delta.function.name
                                if tc_delta.function.arguments:
                                    buf["arguments"] += tc_delta.function.arguments
            finally:
                close_fn = getattr(stream, "close", None)
                if callable(close_fn):
                    close_fn()
        except Exception as exc:
            return AIMessage(
                content="".join(content_parts),
                reasoning_content="".join(reasoning_parts),
                finish_reason="error",
                error=str(exc),
            )

        tool_calls = [
            ToolCall(
                id=buf["id"] or f"call_{idx}",
                name=buf["name"],
                arguments_raw=buf["arguments"],
            )
            for idx, buf in sorted(tool_call_buffers.items())
            if buf["name"]
        ]

        return AIMessage(
            content="".join(content_parts),
            reasoning_content="".join(reasoning_parts),
            tool_calls=tool_calls,
            finish_reason=finish_reason,
        )
