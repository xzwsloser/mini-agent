"""工具权限决策，以及终端与执行线程之间的单次审批。"""

from __future__ import annotations

import itertools
import json
import re
import shlex
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal


@dataclass(frozen=True)
class Decision:
    action: Literal["allow", "ask", "deny"]
    reason: str = ""
    network: bool = False


_DENIED_COMMANDS = {
    "sudo", "su", "doas", "pkexec", "runuser", "passwd", "useradd", "usermod",
    "userdel", "visudo", "reboot", "shutdown", "poweroff", "halt", "mkfs",
    "mount", "umount", "nsenter", "unshare", "chroot", "iptables", "nft",
    "systemctl", "bwrap", "fdisk", "parted", "wipefs",
}
_NETWORK_COMMANDS = {"curl", "wget", "ssh", "scp", "sftp"}
_LOCAL_COMMANDS = {
    "ls", "pwd", "rg", "grep", "cat", "head", "tail", "wc", "diff", "stat",
    "echo", "printf", "pytest", "make", "ctest", "ruff", "tsc", "true", "false",
}
_SHELL_FRAGMENT = re.compile(r"'[^']*'|\"(?:[^\"\\]|\\[\s\S])*\"|\\[\s\S]|[;&|()\n]+|[^'\"\\;&|()\n]+")
_SHELL_EXPANSION = re.compile(r"[`$*?\[\]{}~<>#\\]")


def _inspectable_segments(command: str) -> tuple[list[list[str]], bool]:
    """Collect visible command segments while keeping quoted separators as arguments."""
    segments: list[list[str]] = []
    segment: list[str] = []
    needs_review = False
    position = 0
    for match in _SHELL_FRAGMENT.finditer(command):
        if match.start() != position:
            raise ValueError("引号或转义符未闭合")
        position = match.end()
        fragment = match.group()
        if fragment[0] in ";&|()\n":
            if segment:
                segments.append(shlex.split("".join(segment), comments=True))
                segment.clear()
            if fragment not in {";", "&&", "||", "|", "\n"}:
                needs_review = True
        else:
            segment.append(fragment)
            if fragment.startswith("'"):
                continue
            expansion = re.search(r"[`$]", fragment) if fragment.startswith('"') else _SHELL_EXPANSION.search(fragment)
            needs_review |= expansion is not None
    if position != len(command):
        raise ValueError("引号或转义符未闭合")
    if segment:
        segments.append(shlex.split("".join(segment), comments=True))
    return [words for words in segments if words], needs_review


def _inspect_segment(words: list[str], workdir: Path, writable: tuple[Path, ...]) -> Decision:
    while words and (
        re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*=.*", words[0])
        or words[0] in {"command", "exec", "env", "if", "then", "elif", "else", "do", "!"}
        or words[0] == "--"
    ):
        words = words[1:]
    if not words:
        return Decision("ask", "命令结构需要确认")

    name = Path(words[0]).name
    args = words[1:]
    if name in _DENIED_COMMANDS or name.startswith("mkfs."):
        return Decision("deny", f"禁止执行系统管理或提权命令 {name}")
    if name in {"rm", "rmdir", "unlink"}:
        for arg in args:
            if arg.startswith("-") or _SHELL_EXPANSION.search(arg):
                continue
            target = (workdir / arg).resolve()
            if target in writable or not any(target.is_relative_to(root) for root in writable):
                return Decision("deny", "删除目标位于可写目录根部或越过可写边界")
        return Decision("ask", "删除文件或目录")
    if name == "git":
        verb = args[0] if args else ""
        if verb in {"push", "pull", "fetch", "clone", "ls-remote"}:
            return Decision("ask", f"git {verb} 需要网络审批", network=True)
        if verb in {"status", "diff", "log", "show", "rev-parse", "ls-files", "grep"}:
            return Decision("allow")
        return Decision("ask", f"git 操作需要确认 ({verb or '未识别子命令'})")
    if name in _NETWORK_COMMANDS or (
        name in {"npm", "pnpm", "yarn", "pip", "pip3", "uv"}
        and any(arg in {"install", "add", "sync", "ci", "publish", "download"} for arg in args)
    ):
        return Decision("ask", "网络访问或依赖安装需要确认", network=True)
    if name in _LOCAL_COMMANDS or (
        name in {"npm", "pnpm", "yarn"} and args[:1] in (["test"], ["run"])
    ) or (name in {"python", "python3"} and args[:2] in (["-m", "unittest"], ["-m", "pytest"])):
        return Decision("allow")
    return Decision("ask", f"需要确认命令 {name}")


def inspect_shell(
    command: str, workdir: Path, writable: tuple[Path, ...], network: bool = False,
) -> Decision:
    """Identify common operations. Approval cannot grant capabilities outside the sandbox."""
    if not command.strip() or "\x00" in command:
        return Decision("deny", "命令为空或包含 NUL 字符")
    try:
        segments, needs_review = _inspectable_segments(command)
        decisions = [_inspect_segment(segment, workdir, writable) for segment in segments]
    except (ValueError, OSError, RuntimeError) as exc:
        return Decision("deny", f"命令无法解析或校验：{exc}")

    blocked = next((decision for decision in decisions if decision.action == "deny"), None)
    if blocked is not None:
        return blocked
    network = network or any(decision.network for decision in decisions)
    reasons = [decision.reason for decision in decisions if decision.action == "ask"]
    if needs_review or not segments:
        reasons.append("包含需要确认的 shell 语法")
    if network:
        reasons.append("本次 Bash 调用将共享主机网络")
    if reasons:
        return Decision("ask", "；".join(dict.fromkeys(reasons)), network=network)
    return Decision("allow")


_REQUEST_IDS = itertools.count(1)


@dataclass
class ApprovalRequest:
    description: str
    timeout: float = 120
    id: int = field(default_factory=lambda: next(_REQUEST_IDS), init=False)
    _deadline: float = field(init=False)
    _signal: threading.Event = field(default_factory=threading.Event, init=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False)
    _response: str | None = field(default=None, init=False)

    def __post_init__(self) -> None:
        self._deadline = time.monotonic() + self.timeout

    @property
    def remaining(self) -> float:
        return max(0.0, self._deadline - time.monotonic())

    def respond(self, response: str) -> bool:
        with self._lock:
            if self._response is not None or self.remaining <= 0:
                return False
            self._response = response
            self._signal.set()
            return True

    def wait(self, abort_event: threading.Event | None) -> str:
        while self.remaining > 0:
            if abort_event is not None and abort_event.is_set():
                self.respond("cancelled")
                return "cancelled"
            if self._signal.wait(min(self.remaining, 0.05)):
                return self._response or "denied"
        return "timeout"


def request_approval(
    command: str,
    workdir: Path,
    decision: Decision,
    publish: Callable[[ApprovalRequest], None],
    abort_event: threading.Event | None,
) -> str:
    # Preserve the full command and escape terminal control characters.
    request = ApprovalRequest(
        f"命令：{json.dumps(command, ensure_ascii=True)}\n"
        f"工作目录：{json.dumps(str(workdir), ensure_ascii=True)}\n原因：{decision.reason}"
    )
    publish(request)
    return request.wait(abort_event)
