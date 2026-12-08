"""核心数据类型、消息模型与上下文管理。"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Union


@dataclass
class ToolCall:
    """模型发起的单次工具调用请求。"""

    id: str
    name: str
    arguments_raw: str = ""

    def parse_arguments(self) -> dict[str, Any]:
        """解析工具参数的 JSON 字符串。"""
        raw = self.arguments_raw.strip()
        if not raw:
            return {}
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError(f"工具参数必须为 JSON 对象，实际得到: {type(data).__name__}")
        return data

    def to_openai_dict(self) -> dict[str, Any]:
        """转换为 OpenAI Chat Completions 协议中的 tool_call 格式。"""
        return {
            "id": self.id,
            "type": "function",
            "function": {
                "name": self.name,
                "arguments": self.arguments_raw or "{}",
            },
        }


@dataclass
class SystemMessage:
    """系统消息：既可承载初始系统提示词，也可承载工具增量声明（Append-Only Delta）。"""

    content: str = ""
    tools_added: list[dict[str, Any]] = field(default_factory=list)
    tools_removed: list[str] = field(default_factory=list)
    timestamp: float = field(default_factory=time.time)
    role: str = "system"


@dataclass
class UserMessage:
    """用户消息（包括普通输入、Steering 纠偏消息和 FollowUp 续跑消息）。"""

    content: str
    source: str = "user"  # "user" | "steering" | "followup"
    timestamp: float = field(default_factory=time.time)
    role: str = "user"


@dataclass
class AIMessage:
    """大模型返回消息，完整保留思考过程（reasoning_content）与工具调用列表。"""

    content: str = ""
    reasoning_content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    finish_reason: str = "stop"  # "stop" | "tool_calls" | "length" | "aborted" | "error"
    error: str | None = None
    timestamp: float = field(default_factory=time.time)
    role: str = "assistant"


@dataclass
class ToolMessage:
    """工具执行结果消息，与 AIMessage 中的 ToolCall 一一配对。"""

    tool_call_id: str
    name: str
    content: str
    is_error: bool = False
    terminate: bool = False
    timestamp: float = field(default_factory=time.time)
    role: str = "tool"


Message = Union[SystemMessage, UserMessage, AIMessage, ToolMessage]


@dataclass
class ToolResult:
    """单个工具执行函数的返回值。"""

    content: str
    is_error: bool = False
    terminate: bool = False
    details: dict[str, Any] = field(default_factory=dict)


@dataclass
class Tool:
    """工具定义：声明给模型的 JSON Schema、执行属性与本地处理函数。"""

    name: str
    description: str
    parameters: dict[str, Any]
    handler: Callable[[dict[str, Any]], ToolResult]
    execution_mode: str = "parallel"  # "parallel" | "sequential"
    truncate_strategy: str = "head"  # "head" | "tail" | "none"
    prompt_guideline: str = ""

    def to_openai_schema(self) -> dict[str, Any]:
        """导出为标准 OpenAI Function Tool Schema。"""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


@dataclass
class AgentEvent:
    """Agent Loop 向外（如 TUI 或日志）发射的细粒度事件。"""

    type: str
    data: dict[str, Any] = field(default_factory=dict)


@dataclass
class SessionContext:
    """会话上下文：维护内存中的消息历史，并负责组织发给 LLM 的协议消息。"""

    messages: list[Message] = field(default_factory=list)

    def append(self, message: Message) -> None:
        self.messages.append(message)

    def get_declared_tool_schemas(self) -> dict[str, dict[str, Any]]:
        """重放历史 SystemMessage，还原当前已经向模型声明过的工具 Schema 集合。"""
        declared: dict[str, dict[str, Any]] = {}
        for msg in self.messages:
            if not isinstance(msg, SystemMessage):
                continue
            for name in msg.tools_removed:
                declared.pop(name, None)
            for schema in msg.tools_added:
                tool_name = schema["function"]["name"]
                declared[tool_name] = schema
        return declared

    def to_openai_messages(self) -> list[dict[str, Any]]:
        """
        将内部消息列表转换为 OpenAI Chat Completions 兼容格式：
        1. 将所有 SystemMessage 文本合并到首条 system 消息（兼容不支持中段 system 的协议）；
        2. 完整透传 AIMessage 的 reasoning_content（满足 DeepSeek 思考模式 + 工具调用约束）；
        3. 保持 UserMessage / AIMessage / ToolMessage 的严格顺序。
        """
        system_parts: list[str] = []
        body_messages: list[dict[str, Any]] = []

        for msg in self.messages:
            if isinstance(msg, SystemMessage):
                if msg.content.strip():
                    system_parts.append(msg.content.strip())
            elif isinstance(msg, UserMessage):
                body_messages.append({"role": "user", "content": msg.content})
            elif isinstance(msg, AIMessage):
                payload: dict[str, Any] = {
                    "role": "assistant",
                    "content": msg.content or "",
                }
                # DeepSeek 要求：开启 thinking + tools 时，多轮历史必须完整回传 reasoning_content
                if msg.reasoning_content:
                    payload["reasoning_content"] = msg.reasoning_content
                if msg.tool_calls:
                    payload["tool_calls"] = [tc.to_openai_dict() for tc in msg.tool_calls]
                body_messages.append(payload)
            elif isinstance(msg, ToolMessage):
                body_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": msg.tool_call_id,
                        "content": msg.content,
                    }
                )

        result: list[dict[str, Any]] = []
        if system_parts:
            result.append({"role": "system", "content": "\n\n".join(system_parts)})
        result.extend(body_messages)
        return result
