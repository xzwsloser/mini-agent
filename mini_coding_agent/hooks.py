"""Agent 生命周期的四组进程内回调。"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Generic, Literal, TypeVar

Callback = TypeVar("Callback", bound=Callable[..., object])
StopStatus = Literal["completed", "aborted", "error", "max_turns"]


class HookGroup(Generic[Callback]):
    """按注册顺序保存回调，派发时使用独立快照。"""

    def __init__(self) -> None:
        self._callbacks: dict[str, Callback] = {}
        self._lock = threading.Lock()

    def register(self, name: str, callback: Callback) -> None:
        if not name.strip() or not callable(callback):
            raise ValueError("Hook 需要名称和可调用的回调。")
        with self._lock:
            if name in self._callbacks:
                raise ValueError(f"Hook 已注册：{name}")
            self._callbacks[name] = callback

    def unregister(self, name: str) -> bool:
        with self._lock:
            return self._callbacks.pop(name, None) is not None

    def list_names(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(self._callbacks)

    def snapshot(self) -> tuple[tuple[str, Callback], ...]:
        with self._lock:
            return tuple(self._callbacks.items())


@dataclass(frozen=True)
class UserPromptSubmit:
    prompt: str
    source: str


@dataclass(frozen=True)
class PreToolUse:
    tool_call_id: str
    name: str
    args: dict[str, Any]


@dataclass(frozen=True)
class PostToolUse:
    tool_call_id: str
    name: str
    content: str
    is_error: bool


@dataclass(frozen=True)
class Stop:
    query: str
    turns: int
    status: StopStatus


class HookRegistry:
    def __init__(self) -> None:
        self.user_prompt_submit = HookGroup[Callable[[UserPromptSubmit], str | None]]()
        self.pre_tool_use = HookGroup[Callable[[PreToolUse], str | None]]()
        self.post_tool_use = HookGroup[Callable[[PostToolUse], str | None]]()
        self.stop = HookGroup[Callable[[Stop], None]]()
