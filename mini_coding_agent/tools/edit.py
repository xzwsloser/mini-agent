"""edit 工具：基于锚点文本的精准局部修改（文件锁 + 轻量模糊匹配 + 局部 Diff）。"""

from __future__ import annotations

import difflib
import unicodedata
from pathlib import Path
from typing import Any

from ..types import Tool, ToolResult
from .common import file_mutation_lock, resolve_path

_FUZZY_CHAR_MAP = str.maketrans(
    {
        "\u2018": "'",  # ‘
        "\u2019": "'",  # ’
        "\u201c": '"',  # “
        "\u201d": '"',  # ”
        "\u2013": "-",  # –
        "\u2014": "-",  # —
        "\u2212": "-",  # −
        "\u00a0": " ",  # NBSP
    }
)

MAX_DIFF_LINES = 40


def _normalize_fuzzy(text: str) -> str:
    """轻量模糊归一化：去行尾空白、智能引号与 Unicode 短横线/空格转 ASCII。"""
    normalized = unicodedata.normalize("NFKC", text).translate(_FUZZY_CHAR_MAP)
    return "\n".join(line.rstrip() for line in normalized.split("\n"))


def _detect_line_ending(text: str) -> str:
    return "\r\n" if "\r\n" in text else "\n"


def _find_all_positions(haystack: str, needle: str) -> list[int]:
    positions: list[int] = []
    start = 0
    while True:
        idx = haystack.find(needle, start)
        if idx == -1:
            break
        positions.append(idx)
        start = idx + 1
    return positions


def _find_fuzzy_line_span(lines: list[str], target_text: str) -> list[tuple[int, int]]:
    """
    当精确匹配失败时，按行做轻量模糊匹配，返回所有匹配的 (start_line_idx, end_line_idx)。
    """
    norm_lines = [_normalize_fuzzy(line) for line in lines]
    norm_target_lines = _normalize_fuzzy(target_text).split("\n")
    window = len(norm_target_lines)
    if window == 0 or window > len(norm_lines):
        return []

    matches: list[tuple[int, int]] = []
    for i in range(len(norm_lines) - window + 1):
        if norm_lines[i : i + window] == norm_target_lines:
            matches.append((i, i + window))
    return matches


def _apply_edits(content_lf: str, edits: list[dict[str, str]], display_path: str) -> str:
    """
    参考 Pi Agent 的四条编辑铁律执行批量不重叠替换：
    1. old_text 为空或未找到 -> 报错；
    2. 匹配到多于 1 处 -> 拒绝盲改；
    3. 多段编辑区域重叠 -> 报错要求合并；
    4. 替换后无任何变化 -> 报错。
    """
    replacements: list[tuple[int, int, str, int]] = []  # (start, end, new_text, edit_idx)
    lines = content_lf.split("\n")

    # 预先计算每行在 content_lf 中的字符起止下标，便于模糊匹配回写
    line_starts: list[int] = []
    pos = 0
    for line in lines:
        line_starts.append(pos)
        pos += len(line) + 1

    for idx, item in enumerate(edits):
        old_text = item["old_text"].replace("\r\n", "\n").replace("\r", "\n")
        new_text = item["new_text"].replace("\r\n", "\n").replace("\r", "\n")
        if not old_text:
            raise ValueError(f"edits[{idx}].old_text 不能为空。")

        # 优先精确匹配
        exact_hits = _find_all_positions(content_lf, old_text)
        if len(exact_hits) == 1:
            start = exact_hits[0]
            replacements.append((start, start + len(old_text), new_text, idx))
            continue
        if len(exact_hits) > 1:
            raise ValueError(
                f"edits[{idx}] 在 {display_path} 中匹配到 {len(exact_hits)} 处相同内容，"
                "拒绝盲改，请补充更多上下文使其唯一。"
            )

        # 精确匹配为 0 次，降级尝试行级轻量模糊匹配
        fuzzy_hits = _find_fuzzy_line_span(lines, old_text)
        if len(fuzzy_hits) == 0:
            raise ValueError(
                f"edits[{idx}] 未能在 {display_path} 中找到匹配的 old_text，请先使用 read 核对原文。"
            )
        if len(fuzzy_hits) > 1:
            raise ValueError(
                f"edits[{idx}] 在 {display_path} 中模糊匹配到 {len(fuzzy_hits)} 处，"
                "请补充更多上下文使其唯一。"
            )

        l_start, l_end = fuzzy_hits[0]
        char_start = line_starts[l_start]
        char_end = line_starts[l_end - 1] + len(lines[l_end - 1])
        replacements.append((char_start, char_end, new_text, idx))

    # 检查多段编辑是否存在区间重叠
    replacements.sort(key=lambda r: r[0])
    for i in range(1, len(replacements)):
        prev_start, prev_end, _, prev_idx = replacements[i - 1]
        curr_start, _, _, curr_idx = replacements[i]
        if prev_end > curr_start:
            raise ValueError(
                f"edits[{prev_idx}] 与 edits[{curr_idx}] 匹配区域存在重叠，请合并为单个 edit。"
            )

    # 从前到后拼接新文本
    out_parts: list[str] = []
    cursor = 0
    for start, end, new_text, _ in replacements:
        out_parts.append(content_lf[cursor:start])
        out_parts.append(new_text)
        cursor = end
    out_parts.append(content_lf[cursor:])
    updated = "".join(out_parts)

    if updated == content_lf:
        raise ValueError(f"编辑未对 {display_path} 产生任何实际变更。")

    return updated


def _build_short_diff(old_lf: str, new_lf: str, display_path: str) -> str:
    diff_lines = list(
        difflib.unified_diff(
            old_lf.splitlines(),
            new_lf.splitlines(),
            fromfile=f"a/{display_path}",
            tofile=f"b/{display_path}",
            lineterm="",
            n=3,
        )
    )
    if len(diff_lines) > MAX_DIFF_LINES:
        omitted = len(diff_lines) - MAX_DIFF_LINES
        diff_lines = diff_lines[:MAX_DIFF_LINES] + [f"... [省略其余 {omitted} 行 diff]"]
    return "\n".join(diff_lines)


def _normalize_edits_input(args: dict[str, Any]) -> list[dict[str, str]]:
    """同时支持 edits 数组与单段 old_text/new_text 两种传参习惯。"""
    raw_edits = args.get("edits")
    normalized: list[dict[str, str]] = []

    if isinstance(raw_edits, list):
        for item in raw_edits:
            if not isinstance(item, dict):
                raise ValueError("edits 中的每一项都必须是包含 old_text 和 new_text 的对象。")
            old_text = item.get("old_text")
            new_text = item.get("new_text")
            if not isinstance(old_text, str) or not isinstance(new_text, str):
                raise ValueError("edits 中每项必须包含字符串类型的 old_text 和 new_text。")
            normalized.append({"old_text": old_text, "new_text": new_text})

    if isinstance(args.get("old_text"), str) and isinstance(args.get("new_text"), str):
        normalized.append({"old_text": args["old_text"], "new_text": args["new_text"]})

    if not normalized:
        raise ValueError("请提供 old_text/new_text 或非空 edits 列表。")
    return normalized


def create_edit_tool(workdir: str | Path | None = None) -> Tool:
    """创建 edit 工具：在文件锁保护下执行唯一锚点替换并返回局部 Diff。"""
    base_dir = Path(workdir).resolve() if workdir else Path.cwd()

    def run_edit(args: dict[str, Any]) -> ToolResult:
        raw_path = str(args.get("path", "")).strip()
        if not raw_path:
            return ToolResult(content="错误：path 参数不能为空。", is_error=True)

        try:
            edits = _normalize_edits_input(args)
        except ValueError as exc:
            return ToolResult(content=f"参数校验失败：{exc}", is_error=True)

        target = resolve_path(raw_path, base_dir)

        try:
            with file_mutation_lock(target):
                if not target.exists():
                    return ToolResult(content=f"错误：文件不存在，无法编辑：{raw_path}", is_error=True)
                if target.is_dir():
                    return ToolResult(content=f"错误：目标是目录，无法编辑：{raw_path}", is_error=True)

                raw_text = target.read_bytes().decode("utf-8")
                bom = "\ufeff" if raw_text.startswith("\ufeff") else ""
                body = raw_text[1:] if bom else raw_text
                line_ending = _detect_line_ending(body)
                content_lf = body.replace("\r\n", "\n").replace("\r", "\n")

                updated_lf = _apply_edits(content_lf, edits, raw_path)
                diff_text = _build_short_diff(content_lf, updated_lf, raw_path)

                restored = updated_lf.replace("\n", line_ending) if line_ending != "\n" else updated_lf
                target.write_bytes((bom + restored).encode("utf-8"))
        except ValueError as exc:
            return ToolResult(content=f"编辑失败：{exc}", is_error=True)
        except Exception as exc:
            return ToolResult(content=f"错误：编辑文件异常：{exc}", is_error=True)

        summary = f"已成功在 {raw_path} 中应用 {len(edits)} 处修改。\n{diff_text}"
        return ToolResult(
            content=summary,
            details={"path": str(target), "edit_count": len(edits), "diff": diff_text},
        )

    return Tool(
        name="edit",
        description=(
            "对已有文件做局部精确替换。支持单段 (old_text, new_text) 或多段不重叠 edits；"
            "每段 old_text 必须在文件中唯一匹配。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "待修改文件路径（相对当前工作目录或绝对路径）",
                },
                "old_text": {
                    "type": "string",
                    "description": "单段修改时：文件中需要被替换的原文片段（必须唯一匹配）",
                },
                "new_text": {
                    "type": "string",
                    "description": "单段修改时：替换后的新文本",
                },
                "edits": {
                    "type": "array",
                    "description": "多段不重叠修改列表，每项为 {old_text, new_text}",
                    "items": {
                        "type": "object",
                        "properties": {
                            "old_text": {"type": "string"},
                            "new_text": {"type": "string"},
                        },
                        "required": ["old_text", "new_text"],
                    },
                },
            },
            "required": ["path"],
        },
        handler=run_edit,
        execution_mode="parallel",
        truncate_strategy="none",
        prompt_guideline="修改已有文件请优先使用 edit（精准局部替换），避免整文件覆写。",
    )
