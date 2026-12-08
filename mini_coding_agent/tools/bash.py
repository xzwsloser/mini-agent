"""bash 工具：在工作目录执行 shell 命令（串行执行 + 尾部截断并落盘）。"""

from __future__ import annotations

import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..types import Tool, ToolResult

DEFAULT_TIMEOUT_SECONDS = 30


def run_bash_command(
    args: dict[str, Any], run: Callable[[str, int], subprocess.CompletedProcess[str]],
) -> ToolResult:
    command = str(args.get("command", ""))
    if not command.strip():
        return ToolResult(content="错误：command 参数不能为空。", is_error=True)

    timeout = int(args.get("timeout", DEFAULT_TIMEOUT_SECONDS))
    timeout = max(1, min(timeout, 120))

    try:
        completed = run(command, timeout)
    except subprocess.TimeoutExpired:
        return ToolResult(content=f"命令执行超时（>{timeout}s）: {command}", is_error=True)
    except (OSError, RuntimeError, ValueError) as exc:
        return ToolResult(content=f"命令执行异常: {exc}", is_error=True)

    parts: list[str] = []
    if completed.stdout:
        parts.append(completed.stdout.rstrip())
    if completed.stderr:
        parts.append(f"[stderr]\n{completed.stderr.rstrip()}")
    output = "\n".join(parts) if parts else "(无输出)"
    return ToolResult(
        content=f"exit_code={completed.returncode}\n{output}",
        is_error=completed.returncode != 0,
    )


def create_bash_tool(workdir: str | Path | None = None) -> Tool:
    """创建 bash 工具（长输出由 ToolExecutor 按尾部截断并转储临时文件）。"""
    cwd = str(Path(workdir).resolve()) if workdir else str(Path.cwd())

    def run_locally(command: str, timeout: int) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            command, shell=True, cwd=cwd, capture_output=True, text=True, timeout=timeout, check=False,
        )

    return Tool(
        name="bash",
        description="在当前工作目录执行 shell 命令（如运行测试、git、ls、python 等），返回退出码与输出。",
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
                "network": {
                    "type": "boolean",
                    "description": "申请临时网络访问，必须由用户批准。默认使用断网沙箱。",
                },
            },
            "required": ["command"],
        },
        handler=lambda args: run_bash_command(args, run_locally),
        execution_mode="sequential",
        truncate_strategy="tail",
        prompt_guideline="用于运行命令、测试或搜索；读/写/改文件请优先使用 read、write、edit。",
    )
