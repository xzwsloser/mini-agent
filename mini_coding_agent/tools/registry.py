"""工具注册管理、轻量级参数校验与串/并行执行调度器。"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from functools import partial
from pathlib import Path
from typing import Any

from ..hooks import HookRegistry, PostToolUse, PreToolUse
from ..permissions import ApprovalRequest, inspect_shell, request_approval
from ..sandbox import SandboxManager
from ..types import Tool, ToolCall, ToolMessage, ToolResult
from .bash import run_bash_command
from .common import (
    DEFAULT_MAX_BYTES,
    DEFAULT_MAX_LINES,
    file_mutation_lock,
    format_size,
    truncate_head,
    truncate_tail,
)

EventEmitter = Callable[..., None]
logger = logging.getLogger(__name__)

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
    2. 单工具管线：校验参数 -> 权限判定 -> 工具执行 -> 结果截断；
    3. 无论串行还是并行，最终严格按原始 tool_calls 顺序返回 1:1 配对的 ToolMessage。
    """

    def __init__(
        self,
        registry: ToolRegistry,
        max_lines: int = DEFAULT_MAX_LINES,
        max_bytes: int = DEFAULT_MAX_BYTES,
        max_workers: int = 4,
        sandbox: SandboxManager | None = None,
        hooks: HookRegistry | None = None,
    ) -> None:
        self.registry = registry
        self.max_lines = max_lines
        self.max_bytes = max_bytes
        self.max_workers = max_workers
        self.sandbox = sandbox
        self.hooks = hooks if hooks is not None else HookRegistry()
        self.on_approval: Callable[[ApprovalRequest], None] | None = None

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
        """参数校验、前置 hook、权限判定、执行、后置 hook 与截断。"""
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
        except ValueError as exc:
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

        try:
            rejection = self._run_pre_tool_hooks(tc, args)
            if rejection is not None:
                result = ToolResult(content=rejection, is_error=True)
            else:
                execution = self._prepare_execution(tool, args, abort_event)
                if isinstance(execution, ToolResult):
                    result = execution
                elif abort_event is not None and abort_event.is_set():
                    result = ToolResult(content="工具未执行：当前运行已被中止。", is_error=True)
                else:
                    result = self._run_tool(tc, execution)
            result = self._post_process(tool, result)
        except Exception as exc:  # noqa: BLE001 — preserve a result for every tool call.
            result = ToolResult(content=f"错误：工具 '{tc.name}' 执行异常：{exc}", is_error=True)

        return ToolMessage(
            tool_call_id=tc.id,
            name=tc.name,
            content=result.content,
            is_error=result.is_error,
            terminate=result.terminate,
        )

    def _run_pre_tool_hooks(self, tc: ToolCall, args: dict[str, Any]) -> str | None:
        for name, callback in self.hooks.pre_tool_use.snapshot():
            try:
                reason = callback(PreToolUse(tool_call_id=tc.id, name=tc.name, args=deepcopy(args)))
                if reason is not None:
                    if not isinstance(reason, str) or not reason.strip():
                        raise TypeError("PreToolUse 应返回非空拒绝原因或 None。")
                    return f"PreToolUse 拒绝执行：{reason}"
            except Exception:
                logger.exception("PreToolUse hook '%s' failed", name)
                return f"PreToolUse '{name}' 执行失败，工具未运行。"
        return None

    def _run_tool(self, tc: ToolCall, execute: Callable[[], ToolResult]) -> ToolResult:
        try:
            result = execute()
        except Exception as exc:  # noqa: BLE001 — tool exceptions are tool results.
            result = ToolResult(content=f"错误：工具 '{tc.name}' 执行异常：{exc}", is_error=True)

        content = result.content
        for name, callback in self.hooks.post_tool_use.snapshot():
            event = PostToolUse(tool_call_id=tc.id, name=tc.name, content=content, is_error=result.is_error)
            try:
                updated = callback(event)
                if updated is not None:
                    if not isinstance(updated, str):
                        raise TypeError("PostToolUse 应返回字符串或 None。")
                    content = updated
            except Exception:
                logger.exception("PostToolUse hook '%s' failed", name)
        if content == result.content:
            return result
        details = {key: value for key, value in result.details.items() if key != "truncated"}
        return replace(result, content=content, details=details)

    def _prepare_execution(
        self, tool: Tool, args: dict[str, Any], abort_event: threading.Event | None,
    ) -> Callable[[], ToolResult] | ToolResult:
        sandbox = self.sandbox
        if sandbox is None:
            return partial(tool.handler, args)
        if tool.name in {"read", "write", "edit"}:
            target = sandbox.file_target(tool.name, args["path"])
            file_args = {**args, "path": str(target)}
            if tool.name == "read":
                return partial(sandbox.run_file_tool, tool.name, file_args)
            return partial(self._mutate_file, sandbox, tool.name, file_args, target)
        if tool.name != "bash":
            return ToolResult(content="工具没有配置沙箱执行方式。", is_error=True)

        command = args["command"]
        decision = inspect_shell(command, sandbox.workdir, sandbox.writable, args.get("network") is True)
        if decision.action == "deny":
            return ToolResult(content=f"权限拒绝：{decision.reason}", is_error=True)
        if decision.action == "ask":
            if self.on_approval is None:
                return ToolResult(content="工具需要审批，当前没有交互式审批入口。", is_error=True)
            response = request_approval(command, sandbox.workdir, decision, self.on_approval, abort_event)
            if response != "approved":
                reason = {"cancelled": "已取消", "timeout": "等待超时", "denied": "用户拒绝"}
                return ToolResult(content=f"工具审批未通过：{reason.get(response, response)}。", is_error=True)
        return partial(
            run_bash_command, args,
            lambda value, timeout: sandbox.run_shell(value, timeout, network=decision.network),
        )

    @staticmethod
    def _mutate_file(sandbox: SandboxManager, name: str, args: dict[str, Any], target: Path) -> ToolResult:
        with file_mutation_lock(target):
            return sandbox.run_file_tool(name, args)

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
                spill_dir=self.sandbox.scratch if self.sandbox else None,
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
