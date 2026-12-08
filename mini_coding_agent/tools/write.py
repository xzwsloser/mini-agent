"""write 工具：创建或整文件写入（按规范路径加文件锁，锁内自动建父目录）。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ..types import Tool, ToolResult
from .common import file_mutation_lock, resolve_path


def create_write_tool(workdir: str | Path | None = None) -> Tool:
    """创建 write 工具：在单文件锁保护下自动创建父目录并写入 UTF-8 文本。"""
    base_dir = Path(workdir).resolve() if workdir else Path.cwd()

    def run_write(args: dict[str, Any]) -> ToolResult:
        raw_path = str(args.get("path", "")).strip()
        if not raw_path:
            return ToolResult(content="错误：path 参数不能为空。", is_error=True)

        content = args.get("content")
        if not isinstance(content, str):
            return ToolResult(content="错误：content 必须为字符串。", is_error=True)

        target = resolve_path(raw_path, base_dir)

        try:
            # 在文件锁内统一完成：存在性检查 -> 创建父目录 -> 写文件 -> finally 自动放锁
            with file_mutation_lock(target):
                existed = target.exists()
                if existed and target.is_dir():
                    return ToolResult(content=f"错误：目标是目录无法写入：{raw_path}", is_error=True)
                if not existed:
                    target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
        except Exception as exc:
            return ToolResult(content=f"错误：写入文件失败：{exc}", is_error=True)

        byte_count = len(content.encode("utf-8"))
        action = "覆盖写入" if existed else "创建并写入"
        return ToolResult(
            content=f"已成功{action} {raw_path}（{byte_count} bytes）。",
            details={"path": str(target), "bytes": byte_count, "existed": existed},
        )

    return Tool(
        name="write",
        description="新建文件或完整覆写已有文件，父目录不存在时会自动递归创建。",
        parameters={
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "目标文件路径（相对当前工作目录或绝对路径）",
                },
                "content": {
                    "type": "string",
                    "description": "要写入的完整文件内容",
                },
            },
            "required": ["path", "content"],
        },
        handler=run_write,
        execution_mode="parallel",
        truncate_strategy="none",
        prompt_guideline="仅在新建文件或需要整文件重写时使用 write；局部修改请用 edit。",
    )
