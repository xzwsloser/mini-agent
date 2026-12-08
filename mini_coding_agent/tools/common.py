"""工具共享基础设施：路径解析、按规范路径加锁、Pi 风格双上限截断器。"""

from __future__ import annotations

import os
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

# 参考 Pi Agent 默认双上限：2000 行 / 50KB，先触发哪条按哪条截断
DEFAULT_MAX_LINES = 2000
DEFAULT_MAX_BYTES = 50 * 1024

_LOCKS_GUARD = threading.Lock()
_FILE_LOCKS: dict[str, threading.Lock] = {}


def resolve_path(path: str, workdir: Path) -> Path:
    """将用户/模型传入的相对或绝对路径解析为绝对路径（支持 ~ 展开）。"""
    raw = Path(path).expanduser()
    if raw.is_absolute():
        return raw.resolve(strict=False)
    return (workdir / raw).resolve(strict=False)


def _canonical_lock_key(path: Path) -> str:
    """使用 realpath 归一化锁 Key，避免符号链接绕过同一文件写锁。"""
    return os.path.realpath(str(path))


@contextmanager
def file_mutation_lock(path: Path) -> Iterator[None]:
    """
    按规范文件路径加互斥锁：
    - 不同文件可以并发写入；
    - 同一文件严格串行，在 finally 中安全释放锁。
    """
    key = _canonical_lock_key(path)
    with _LOCKS_GUARD:
        lock = _FILE_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _FILE_LOCKS[key] = lock
    lock.acquire()
    try:
        yield
    finally:
        lock.release()


def format_size(num_bytes: int) -> str:
    """将字节数格式化为人类可读字符串。"""
    if num_bytes < 1024:
        return f"{num_bytes}B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f}KB"
    return f"{num_bytes / (1024 * 1024):.1f}MB"


@dataclass
class TruncationResult:
    """截断结果元数据。"""

    content: str
    truncated: bool
    truncated_by: str | None  # "lines" | "bytes" | None
    total_lines: int
    total_bytes: int
    output_lines: int
    output_bytes: int
    spill_path: str | None = None


def _utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def truncate_head(
    text: str,
    max_lines: int = DEFAULT_MAX_LINES,
    max_bytes: int = DEFAULT_MAX_BYTES,
) -> TruncationResult:
    """
    头部截断（保留开头 N 行/字节，适用于 read 工具）：
    绝不从行中间截断；若首行自身就超过字节上限，则安全切分首行避免空输出。
    """
    total_bytes = _utf8_len(text)
    lines = text.splitlines()
    total_lines = len(lines)

    if total_lines <= max_lines and total_bytes <= max_bytes:
        return TruncationResult(
            content=text,
            truncated=False,
            truncated_by=None,
            total_lines=total_lines,
            total_bytes=total_bytes,
            output_lines=total_lines,
            output_bytes=total_bytes,
        )

    kept: list[str] = []
    acc_bytes = 0
    truncated_by: str | None = None

    for line in lines:
        if len(kept) >= max_lines:
            truncated_by = "lines"
            break
        sep = 1 if kept else 0
        line_bytes = _utf8_len(line) + sep
        if acc_bytes + line_bytes > max_bytes:
            if not kept:
                # 极端情况：单行超长，按字节安全截断首行
                kept.append(line.encode("utf-8")[:max_bytes].decode("utf-8", errors="ignore"))
                acc_bytes = _utf8_len(kept[0])
            truncated_by = "bytes"
            break
        kept.append(line)
        acc_bytes += line_bytes

    content = "\n".join(kept)
    return TruncationResult(
        content=content,
        truncated=True,
        truncated_by=truncated_by or "lines",
        total_lines=total_lines,
        total_bytes=total_bytes,
        output_lines=len(kept),
        output_bytes=_utf8_len(content),
    )


def truncate_tail(
    text: str,
    max_lines: int = DEFAULT_MAX_LINES,
    max_bytes: int = DEFAULT_MAX_BYTES,
    spill_to_temp: bool = True,
    spill_dir: Path | None = None,
) -> TruncationResult:
    """
    尾部截断（保留末尾 N 行/字节，适用于 bash 等命令日志）：
    超限时默认将完整输出转储到临时文件，方便模型按需用 read 回看完整日志。
    """
    total_bytes = _utf8_len(text)
    lines = text.splitlines()
    total_lines = len(lines)

    if total_lines <= max_lines and total_bytes <= max_bytes:
        return TruncationResult(
            content=text,
            truncated=False,
            truncated_by=None,
            total_lines=total_lines,
            total_bytes=total_bytes,
            output_lines=total_lines,
            output_bytes=total_bytes,
        )

    kept_rev: list[str] = []
    acc_bytes = 0
    truncated_by: str | None = None

    for line in reversed(lines):
        if len(kept_rev) >= max_lines:
            truncated_by = "lines"
            break
        sep = 1 if kept_rev else 0
        line_bytes = _utf8_len(line) + sep
        if acc_bytes + line_bytes > max_bytes:
            if not kept_rev:
                # 极端情况：最后一行本身超长，保留末尾 max_bytes 字节
                raw = line.encode("utf-8")[-max_bytes:]
                kept_rev.append(raw.decode("utf-8", errors="ignore"))
                acc_bytes = _utf8_len(kept_rev[0])
            truncated_by = "bytes"
            break
        kept_rev.append(line)
        acc_bytes += line_bytes

    kept = list(reversed(kept_rev))
    content = "\n".join(kept)

    spill_path: str | None = None
    if spill_to_temp:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            prefix="mini-agent-tool-",
            suffix=".log",
            dir=spill_dir,
            delete=False,
        ) as fp:
            fp.write(text)
            spill_path = fp.name

    return TruncationResult(
        content=content,
        truncated=True,
        truncated_by=truncated_by or "lines",
        total_lines=total_lines,
        total_bytes=total_bytes,
        output_lines=len(kept),
        output_bytes=_utf8_len(content),
        spill_path=spill_path,
    )
