"""工具注册管理、轻量级参数校验与串/并行执行调度器。"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

from ..types import Tool, ToolCall, ToolMessage, ToolResult
from .common import (
    DEFAULT_MAX_BYTES,
    DEFAULT_MAX_LINES,
    format_size,
    truncate_head,
    truncate_tail,
)

EventEmitter = Callable[..., None]

_JSON_TYPE_MAP: dict[str, tuple[type, ...]] = {
    "string": (str,),
    "integer": (int,),
    "number": (int, float),
    "boolean": (bool,),
    "array": (list,),
    "object": (dict,),
}


def validate_tool_args(tool: Tool, args: dict[str, Any]) -> str | None:
    """
    轻量级 JSON Schema 参数校验（覆盖 required 必填字段与基础类型检查）。
    校验通过返回 None，失败返回清晰的可自愈错误提示。
    """
    schema = tool.parameters or {}
    required = schema.get("required", [])
    properties = schema.get("properties", {})

    for field_name in required:
        if field_name not in args or args[field_name] is None:
            return f"参数校验失败：工具 '{tool.name}' 缺少必填参数 '{field_name}'。"

    for field_name, value in args.items():
        if value is None or field_name not in properties:
            continue
        expected_type = properties[field_name].get("type")
        if expected_type not in _JSON_TYPE_MAP:
            continue
        # Python 中 bool 是 int 的子类，需单独排除避免 True 被当成 integer
        if expected_type in ("integer", "number") and isinstance(value, bool):
            return f"参数校验失败：'{field_name}' 期望类型为 {expected_type}，实际得到 boolean。"
        if not isinstance(value, _JSON_TYPE_MAP[expected_type]):
            return (
                f"参数校验失败：'{field_name}' 期望类型为 {expected_type}，"
                f"实际得到 {type(value).__name__}。"
            )

    return None


class ToolRegistry:
    """工具注册与管理中心：统一维护工具定义、确定性 Schema 导出与提示词指引。"""

    def __init__(self, tools: list[Tool] | None = None) -> None:
        self._tools: dict[str, Tool] = {}
        for tool in tools or []:
            self.register(tool)

    def register(self, tool: Tool) -> None:
        self._tools[tool.name] = tool

    def unregister(self, name: str) -> None:
        self._tools.pop(name, None)

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name)

    def list_tools(self) -> list[Tool]:
        """按名称确定性排序，保护 Prompt KV-Cache 前缀稳定。"""
        return [self._tools[name] for name in sorted(self._tools)]

    def to_openai_schemas(self) -> list[dict[str, Any]]:
        return [tool.to_openai_schema() for tool in self.list_tools()]

    def build_prompt_guidelines(self) -> str:
        """汇总所有已注册工具的使用指引，拼入系统提示词。"""
        lines = [
            f"- {tool.name}: {tool.prompt_guideline}"
            for tool in self.list_tools()
            if tool.prompt_guideline
        ]
        return "\n".join(lines)


class ToolExecutor:
    """
    工具执行调度器（对应 Tool Use 架构图左侧流程）：
    1. 判断本批 tool_calls 是否存在只能串行调用的工具 -> 决定串行或并行执行；
    2. 单工具管线：校验参数 -> 工具执行 -> 结果后处理（Pi 风格双上限截断）；
    3. 无论串行还是并行，最终严格按原始 tool_calls 顺序返回 1:1 配对的 ToolMessage。
    """

    def __init__(
        self,
        registry: ToolRegistry,
        max_lines: int = DEFAULT_MAX_LINES,
        max_bytes: int = DEFAULT_MAX_BYTES,
        max_workers: int = 4,
    ) -> None:
        self.registry = registry
        self.max_lines = max_lines
        self.max_bytes = max_bytes
        self.max_workers = max_workers

    def should_run_sequential(self, tool_calls: list[ToolCall]) -> bool:
        """本批存在任意 sequential 工具（或仅单个调用）时走串行路径。"""
        if len(tool_calls) <= 1:
            return True
        for tc in tool_calls:
            tool = self.registry.get(tc.name)
            if tool is None or tool.execution_mode == "sequential":
                return True
        return False

    def execute_batch(
        self,
        tool_calls: list[ToolCall],
        abort_event: threading.Event | None = None,
        emit: EventEmitter | None = None,
    ) -> list[ToolMessage]:
        if self.should_run_sequential(tool_calls):
            return self._execute_sequential(tool_calls, abort_event, emit)
        return self._execute_parallel(tool_calls, abort_event, emit)

    def _execute_sequential(
        self,
        tool_calls: list[ToolCall],
        abort_event: threading.Event | None,
        emit: EventEmitter | None,
    ) -> list[ToolMessage]:
        messages: list[ToolMessage] = []
        for tc in tool_calls:
            if emit:
                emit("tool_start", tool_call_id=tc.id, name=tc.name, arguments=tc.arguments_raw)
            tm = self._run_pipeline(tc, abort_event)
            if emit:
                emit(
                    "tool_end",
                    tool_call_id=tc.id,
                    name=tc.name,
                    content=tm.content,
                    is_error=tm.is_error,
                )
            messages.append(tm)
        return messages

    def _execute_parallel(
        self,
        tool_calls: list[ToolCall],
        abort_event: threading.Event | None,
        emit: EventEmitter | None,
    ) -> list[ToolMessage]:
        if emit:
            for tc in tool_calls:
                emit("tool_start", tool_call_id=tc.id, name=tc.name, arguments=tc.arguments_raw)

        workers = min(self.max_workers, len(tool_calls))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(self._run_pipeline, tc, abort_event) for tc in tool_calls]
            # 严格按原始 tool_calls 顺序收集结果
            messages = [future.result() for future in futures]

        if emit:
            for tm in messages:
                emit(
                    "tool_end",
                    tool_call_id=tm.tool_call_id,
                    name=tm.name,
                    content=tm.content,
                    is_error=tm.is_error,
                )
        return messages

    def _run_pipeline(
        self,
        tc: ToolCall,
        abort_event: threading.Event | None,
    ) -> ToolMessage:
        """单工具三段式管线：参数校验 -> 工具执行 -> 截断后处理。"""
        if abort_event and abort_event.is_set():
            return ToolMessage(
                tool_call_id=tc.id,
                name=tc.name,
                content="工具未执行：当前运行已被中止。",
                is_error=True,
            )

        tool = self.registry.get(tc.name)
        if tool is None:
            return ToolMessage(
                tool_call_id=tc.id,
                name=tc.name,
                content=f"错误：未找到名为 '{tc.name}' 的工具。",
                is_error=True,
            )

        # 1. 参数解析与校验
        try:
            args = tc.parse_arguments()
        except Exception as exc:
            return ToolMessage(
                tool_call_id=tc.id,
                name=tc.name,
                content=f"错误：解析工具参数 JSON 失败：{exc}",
                is_error=True,
            )

        validation_error = validate_tool_args(tool, args)
        if validation_error is not None:
            return ToolMessage(
                tool_call_id=tc.id,
                name=tc.name,
                content=validation_error,
                is_error=True,
            )

        # 2. 工具执行
        try:
            result = tool.handler(args)
        except Exception as exc:
            result = ToolResult(
                content=f"错误：工具 '{tc.name}' 执行异常：{exc}",
                is_error=True,
            )

        # 3. 结果后处理（按工具策略执行 Pi 风格双上限截断）
        result = self._post_process(tool, result)

        return ToolMessage(
            tool_call_id=tc.id,
            name=tc.name,
            content=result.content,
            is_error=result.is_error,
            terminate=result.terminate,
        )

    def _post_process(self, tool: Tool, result: ToolResult) -> ToolResult:
        """对工具输出执行统一截断保护（若工具内部已自行处理截断则跳过）。"""
        if tool.truncate_strategy == "none" or result.details.get("truncated"):
            return result

        if tool.truncate_strategy == "tail":
            tr = truncate_tail(
                result.content,
                max_lines=self.max_lines,
                max_bytes=self.max_bytes,
                spill_to_temp=True,
            )
            if not tr.truncated:
                return result
            note = (
                f"\n\n[输出已按尾部截断：展示末尾 {tr.output_lines}/{tr.total_lines} 行，"
                f"{format_size(tr.output_bytes)}/{format_size(tr.total_bytes)}，"
                f"触发阈值={tr.truncated_by}]"
            )
            if tr.spill_path:
                note += f"\n[完整输出已保存至: {tr.spill_path}，可使用 read 工具按需查看]"
            return ToolResult(
                content=tr.content + note,
                is_error=result.is_error,
                terminate=result.terminate,
                details={**result.details, "truncated": True, "spill_path": tr.spill_path},
            )

        # 默认 head 截断
        tr = truncate_head(
            result.content,
            max_lines=self.max_lines,
            max_bytes=self.max_bytes,
        )
        if not tr.truncated:
            return result
        note = (
            f"\n\n[输出已按头部截断：展示前 {tr.output_lines}/{tr.total_lines} 行，"
            f"{format_size(tr.output_bytes)}/{format_size(tr.total_bytes)}，"
            f"触发阈值={tr.truncated_by}]"
        )
        return ToolResult(
            content=tr.content + note,
            is_error=result.is_error,
            terminate=result.terminate,
            details={**result.details, "truncated": True},
        )
