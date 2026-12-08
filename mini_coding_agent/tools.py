"""极简工具注册表与初版验证工具（bash）。"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from .types import Tool, ToolResult

MAX_OUTPUT_CHARS = 12_000
DEFAULT_TIMEOUT_SECONDS = 30


def _truncate_output(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    """对过长的命令行输出做头尾截断，避免撑爆模型上下文。"""
    if len(text) <= limit:
        return text
    head_len = limit // 2
    tail_len = limit - head_len
    omitted = len(text) - limit
    return f"{text[:head_len]}\n\n... [已截断 {omitted} 个字符] ...\n\n{text[-tail_len:]}"


def create_bash_tool(workdir: str | Path | None = None) -> Tool:
    """创建一个简易 bash 工具，用于验证 Agent Loop 的完整工具闭环。"""
    cwd = str(Path(workdir).resolve()) if workdir else str(Path.cwd())

    def run_bash(args: dict[str, Any]) -> ToolResult:
        command = str(args.get("command", "")).strip()
        if not command:
            return ToolResult(content="错误：command 参数不能为空。", is_error=True)

        timeout = int(args.get("timeout", DEFAULT_TIMEOUT_SECONDS))
        timeout = max(1, min(timeout, 120))

        try:
            completed = subprocess.run(
                command,
                shell=True,
                cwd=cwd,
                capture_output=True,
                text=True,
                timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            return ToolResult(
                content=f"命令执行超时（>{timeout}s）: {command}",
                is_error=True,
            )
        except Exception as exc:
            return ToolResult(content=f"命令执行异常: {exc}", is_error=True)

        parts: list[str] = []
        if completed.stdout:
            parts.append(completed.stdout.rstrip())
        if completed.stderr:
            parts.append(f"[stderr]\n{completed.stderr.rstrip()}")

        output = "\n".join(parts) if parts else "(无输出)"
        output = _truncate_output(output)
        header = f"exit_code={completed.returncode}"
        return ToolResult(
            content=f"{header}\n{output}",
            is_error=completed.returncode != 0,
        )

    return Tool(
        name="bash",
        description="在当前工作目录执行 shell 命令（例如 ls、cat、pwd、python 等），返回退出码与输出。",
        parameters={
            "type": "object",
            "properties": {
                "command": {
                    "type": "string",
                    "description": "要执行的 shell 命令字符串",
                },
                "timeout": {
                    "type": "integer",
                    "description": "可选超时时间（秒），默认 30，最大 120",
                },
            },
            "required": ["command"],
        },
        handler=run_bash,
    )


class ToolRegistry:
    """工具注册表：按名称确定性排序导出 Schema，保护 KV-Cache 前缀稳定。"""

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
        return [self._tools[name] for name in sorted(self._tools)]

    def to_openai_schemas(self) -> list[dict[str, Any]]:
        return [tool.to_openai_schema() for tool in self.list_tools()]
