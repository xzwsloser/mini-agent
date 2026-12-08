"""工具层对外统一出口（导出注册表、调度器与 Pi 经典四件套工具）。"""

from __future__ import annotations

from pathlib import Path

from ..types import Tool
from .bash import create_bash_tool
from .common import DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, file_mutation_lock, truncate_head, truncate_tail
from .edit import create_edit_tool
from .read import create_read_tool
from .registry import ToolExecutor, ToolRegistry, validate_tool_args
from .write import create_write_tool


def create_default_tools(workdir: str | Path | None = None) -> list[Tool]:
    """创建 Mini Coding Agent 默认四件套工具：bash / read / write / edit。"""
    return [
        create_bash_tool(workdir=workdir),
        create_read_tool(workdir=workdir),
        create_write_tool(workdir=workdir),
        create_edit_tool(workdir=workdir),
    ]


__all__ = [
    "DEFAULT_MAX_BYTES",
    "DEFAULT_MAX_LINES",
    "ToolExecutor",
    "ToolRegistry",
    "create_bash_tool",
    "create_default_tools",
    "create_edit_tool",
    "create_read_tool",
    "create_write_tool",
    "file_mutation_lock",
    "truncate_head",
    "truncate_tail",
    "validate_tool_args",
]
