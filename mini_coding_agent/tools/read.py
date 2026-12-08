"""read 工具：按行分页读取文件内容（支持并行 + Pi 风格头部双上限截断）。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ..types import Tool, ToolResult
from .common import DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, format_size, resolve_path


def create_read_tool(
    workdir: str | Path | None = None,
    max_lines: int = DEFAULT_MAX_LINES,
    max_bytes: int = DEFAULT_MAX_BYTES,
) -> Tool:
    """创建 read 工具：支持 1-indexed offset/limit 分页，超限时按头部截断并提示下一页。"""
    base_dir = Path(workdir).resolve() if workdir else Path.cwd()

    def run_read(args: dict[str, Any]) -> ToolResult:
        raw_path = str(args.get("path", "")).strip()
        if not raw_path:
            return ToolResult(content="错误：path 参数不能为空。", is_error=True)

        offset = int(args.get("offset", 1))
        if offset < 1:
            return ToolResult(content="错误：offset 必须 >= 1（1-indexed 行号）。", is_error=True)

        requested_limit = args.get("limit")
        line_limit = max_lines if requested_limit is None else min(max(1, int(requested_limit)), max_lines)

        target = resolve_path(raw_path, base_dir)
        if not target.exists():
            return ToolResult(content=f"错误：文件不存在：{raw_path}", is_error=True)
        if target.is_dir():
            return ToolResult(content=f"错误：路径是目录而非文件：{raw_path}", is_error=True)

        selected: list[str] = []
        acc_bytes = 0
        total_lines = 0
        truncated_by: str | None = None

        try:
            with target.open("r", encoding="utf-8", errors="replace") as fp:
                for line_no, raw_line in enumerate(fp, start=1):
                    total_lines = line_no
                    if line_no < offset:
                        continue
                    if truncated_by is not None:
                        continue

                    text_line = raw_line.rstrip("\r\n")
                    formatted = f"{line_no}| {text_line}"

                    if len(selected) >= line_limit:
                        truncated_by = "lines"
                        continue

                    line_bytes = len(formatted.encode("utf-8")) + (1 if selected else 0)
                    if acc_bytes + line_bytes > max_bytes:
                        if not selected:
                            clipped = formatted.encode("utf-8")[:max_bytes].decode(
                                "utf-8", errors="ignore"
                            )
                            selected.append(clipped)
                            acc_bytes = len(clipped.encode("utf-8"))
                        truncated_by = "bytes"
                        continue

                    selected.append(formatted)
                    acc_bytes += line_bytes
        except Exception as exc:
            return ToolResult(content=f"错误：读取文件失败：{exc}", is_error=True)

        if total_lines == 0:
            return ToolResult(content=f"(空文件: {raw_path})", details={"truncated": False})

        if offset > total_lines:
            return ToolResult(
                content=f"错误：offset={offset} 超出文件总行数（共 {total_lines} 行）。",
                is_error=True,
            )

        body = "\n".join(selected)
        end_line = offset + len(selected) - 1
        truncated = end_line < total_lines

        if truncated:
            next_offset = end_line + 1
            reason = truncated_by or "lines"
            body += (
                f"\n\n[已按头部截断：显示第 {offset}-{end_line} 行 / 共 {total_lines} 行，"
                f"本次 {format_size(acc_bytes)}，触发={reason}；"
                f"继续读取请传 offset={next_offset}]"
            )

        return ToolResult(
            content=body,
            details={
                "truncated": truncated,
                "total_lines": total_lines,
                "start_line": offset,
                "end_line": end_line,
            },
        )

    return Tool(
        name="read",
        description="按行读取文本文件内容（带行号），支持通过 offset 和 limit 分页查看大文件。",
        parameters={
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "文件路径（相对当前工作目录或绝对路径）",
                },
                "offset": {
                    "type": "integer",
                    "description": "可选，起始行号（从 1 开始），默认 1",
                },
                "limit": {
                    "type": "integer",
                    "description": "可选，本次最多读取的行数",
                },
            },
            "required": ["path"],
        },
        handler=run_read,
        execution_mode="parallel",
        truncate_strategy="head",
        prompt_guideline="查看文件内容请优先使用 read（支持 offset/limit 分页），替代 cat/sed。",
    )
