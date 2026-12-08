"""Mini Coding Agent 核心双层循环（支持工具增量声明与 Steering / FollowUp 双队列）。"""

from __future__ import annotations

import json
import logging
import threading
from collections import deque
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from .hooks import HookRegistry, Stop, StopStatus, UserPromptSubmit
from .llm import LLMClient
from .tools import ToolExecutor, ToolRegistry
from .types import (
    AgentEvent,
    AIMessage,
    SessionContext,
    SystemMessage,
    ToolCall,
    ToolMessage,
    UserMessage,
)

EventListener = Callable[[AgentEvent], None]
logger = logging.getLogger(__name__)

DEFAULT_SYSTEM_PROMPT = (
    "你是一个简洁、务实的 Coding Agent。\n"
    "当需要查看文件、目录或运行命令时，请主动调用可用工具获取真实结果，不要凭空猜测。\n"
    "拿到工具输出后，基于事实给出清晰简洁的中文回答。"
)


class PendingMessageQueue:
    """线程安全的消息队列，支持 one-at-a-time 或 all 两种排空模式。"""

    def __init__(self, mode: str = "one-at-a-time") -> None:
        self.mode = mode
        self._items: deque[UserMessage] = deque()
        self._lock = threading.Lock()

    def enqueue(self, message: UserMessage) -> None:
        with self._lock:
            self._items.append(message)

    def drain(self) -> list[UserMessage]:
        with self._lock:
            if not self._items:
                return []
            if self.mode == "all":
                items = list(self._items)
                self._items.clear()
                return items
            return [self._items.popleft()]

    def size(self) -> int:
        with self._lock:
            return len(self._items)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


def declare_tool_changes(
    context: SessionContext,
    tools: ToolRegistry,
) -> SystemMessage | None:
    """
    比对当前可执行工具集与历史已声明工具集的差异。
    若存在新增、移除或定义变更，向 SessionContext 追加一条增量 SystemMessage。
    """
    previous = context.get_declared_tool_schemas()
    current_list = tools.to_openai_schemas()
    current = {schema["function"]["name"]: schema for schema in current_list}

    tools_added: list[dict[str, Any]] = []
    tools_removed: list[str] = []

    for name, schema in current.items():
        prev_schema = previous.get(name)
        if prev_schema is None or json.dumps(prev_schema, sort_keys=True) != json.dumps(
            schema, sort_keys=True
        ):
            tools_added.append(schema)

    for name, prev_schema in previous.items():
        curr_schema = current.get(name)
        if curr_schema is None or json.dumps(prev_schema, sort_keys=True) != json.dumps(
            curr_schema, sort_keys=True
        ):
            tools_removed.append(name)

    if not tools_added and not tools_removed:
        return None

    delta_msg = SystemMessage(
        content="",
        tools_added=tools_added,
        tools_removed=tools_removed,
    )
    context.append(delta_msg)
    return delta_msg


class AgentLoop:
    """
    Pi 风格双层 Agent Loop：
    - 内层循环：工具调用闭环 + 每个 Turn 边界高优先级拉取 Steering 队列
    - 外层循环：内层准备收工时拉取 FollowUp 队列续跑
    """

    def __init__(
        self,
        llm: LLMClient,
        tools: ToolRegistry,
        system_prompt: str = DEFAULT_SYSTEM_PROMPT,
        max_turns: int = 20,
        queue_mode: str = "one-at-a-time",
        executor: ToolExecutor | None = None,
        hooks: HookRegistry | None = None,
    ) -> None:
        self.llm = llm
        self.tools = tools
        if executor is not None and hooks is not None and executor.hooks is not hooks:
            raise ValueError("AgentLoop 和 ToolExecutor 必须共享同一个 HookRegistry。")
        self.executor = executor or ToolExecutor(tools, hooks=hooks)
        self.hooks = self.executor.hooks
        self.max_turns = max_turns
        self._base_system_prompt = system_prompt
        self.context = SessionContext(messages=self._build_initial_messages(system_prompt))
        self.steering_queue = PendingMessageQueue(mode=queue_mode)
        self.followup_queue = PendingMessageQueue(mode=queue_mode)
        self._listeners: list[EventListener] = []
        self._abort_event = threading.Event()
        self._running = False
        self._run_lock = threading.Lock()

    def _build_initial_messages(self, system_prompt: str) -> list[SystemMessage]:
        if not system_prompt:
            return []
        guidelines = self.tools.build_prompt_guidelines()
        full_prompt = f"{system_prompt}\n\n可用工具使用规范：\n{guidelines}" if guidelines else system_prompt
        return [SystemMessage(content=full_prompt)]

    @property
    def is_running(self) -> bool:
        return self._running

    def subscribe(self, listener: EventListener) -> None:
        self._listeners.append(listener)

    def _emit(self, event_type: str, **data: Any) -> None:
        event = AgentEvent(type=event_type, data=data)
        for listener in self._listeners:
            listener(event)

    def steer(self, text: str) -> None:
        """向高优先级 Steering 队列投递途中纠偏消息（下个 Turn 边界立刻注入）。"""
        self.steering_queue.enqueue(UserMessage(content=text, source="steering"))
        self._emit("steering_queued", text=text, pending=self.steering_queue.size())

    def follow_up(self, text: str) -> None:
        """向低优先级 FollowUp 队列投递后续任务（当前任务彻底收敛后执行）。"""
        self.followup_queue.enqueue(UserMessage(content=text, source="followup"))
        self._emit("followup_queued", text=text, pending=self.followup_queue.size())

    def abort(self) -> None:
        """请求中止当前正在执行的 LLM 流或后续工具执行。"""
        self._abort_event.set()

    def reset(self, system_prompt: str | None = None) -> None:
        """清空对话历史与队列（仅在空闲时调用）。"""
        self.steering_queue.clear()
        self.followup_queue.clear()
        prompt = self._base_system_prompt if system_prompt is None else system_prompt
        self.context = SessionContext(messages=self._build_initial_messages(prompt))

    def _with_prompt_context(self, message: UserMessage) -> UserMessage:
        event = UserPromptSubmit(prompt=message.content, source=message.source)
        additions: list[str] = []
        for name, callback in self.hooks.user_prompt_submit.snapshot():
            try:
                context = callback(event)
                if context is not None:
                    if not isinstance(context, str):
                        raise TypeError("UserPromptSubmit 应返回字符串或 None。")
                    if context.strip():
                        additions.append(context)
            except Exception:
                logger.exception("UserPromptSubmit hook '%s' failed", name)
        if not additions:
            return message
        content = "\n\n".join([message.content, "[附加上下文]\n" + "\n\n".join(additions)])
        return replace(message, content=content)

    def _run_stop_hooks(self, event: Stop) -> None:
        for name, callback in self.hooks.stop.snapshot():
            try:
                callback(event)
            except Exception:
                logger.exception("Stop hook '%s' failed", name)

    def run(self, user_query: str) -> list[AIMessage]:
        """执行一次完整的 Agent Loop（支持在运行期间动态插入 Steering / FollowUp）。"""
        with self._run_lock:
            if self._running:
                raise RuntimeError("AgentLoop 已在运行，请使用 steer() 或 follow_up() 投递消息。")
            self._running = True
            self._abort_event.clear()

        assistant_outputs: list[AIMessage] = []
        turns_executed = 0
        status: StopStatus = "error"

        try:
            self._emit("agent_start", query=user_query)

            # 将初始用户输入作为首批待注入消息，同时合并开跑前可能已排队的 Steering
            pending_messages: list[UserMessage] = [
                UserMessage(content=user_query, source="user"),
                *self.steering_queue.drain(),
            ]

            # ===== 外层循环：负责 FollowUp 战略续跑 =====
            while True:
                has_more_tool_calls = True

                # ===== 内层循环：负责工具调用闭环与 Steering 战术纠偏 =====
                while has_more_tool_calls or pending_messages:
                    if self._abort_event.is_set():
                        status = "aborted"
                        self._emit("aborted", reason="用户中止了当前运行")
                        return assistant_outputs

                    if turns_executed >= self.max_turns:
                        status = "max_turns"
                        msg = f"已达到最大迭代轮数上限（max_turns={self.max_turns}），自动终止。"
                        self._emit("error", message=msg)
                        return assistant_outputs

                    turns_executed += 1
                    self._emit("turn_start", turn=turns_executed)

                    # 1. 记录工具增量（Append-Only Tool Delta）
                    delta_msg = declare_tool_changes(self.context, self.tools)
                    if delta_msg is not None:
                        self._emit(
                            "tool_delta",
                            added=[s["function"]["name"] for s in delta_msg.tools_added],
                            removed=delta_msg.tools_removed,
                        )

                    # 2. 将本轮待处理的用户 / Steering / FollowUp 消息追加进上下文
                    for msg in pending_messages:
                        self.context.append(self._with_prompt_context(msg))
                        if msg.source == "steering":
                            self._emit("steering_injected", text=msg.content)
                        elif msg.source == "followup":
                            self._emit("followup_injected", text=msg.content)
                    pending_messages = []

                    if self._abort_event.is_set():
                        status = "aborted"
                        self._emit("aborted", reason="用户中止了当前运行")
                        return assistant_outputs

                    # 3. 构造 OpenAI 协议请求并流式调用 LLM
                    openai_messages = self.context.to_openai_messages()
                    openai_tools = self.tools.to_openai_schemas()

                    ai_msg = self.llm.stream_chat(
                        messages=openai_messages,
                        tools=openai_tools,
                        on_reasoning_delta=lambda delta: self._emit(
                            "reasoning_delta", delta=delta
                        ),
                        on_text_delta=lambda delta: self._emit("text_delta", delta=delta),
                        abort_event=self._abort_event,
                    )

                    # 4. 处理异常或用户中止
                    if ai_msg.finish_reason in ("error", "aborted"):
                        status = "aborted" if ai_msg.finish_reason == "aborted" else "error"
                        self._emit(
                            "error" if ai_msg.finish_reason == "error" else "aborted",
                            message=ai_msg.error or ai_msg.finish_reason,
                        )
                        self._emit("turn_end", turn=turns_executed, message=ai_msg, tool_messages=[])
                        return assistant_outputs

                    # 5. 保存本轮 AIMessage 到上下文
                    self.context.append(ai_msg)
                    assistant_outputs.append(ai_msg)

                    # 6. 检查并执行 tool_calls
                    tool_messages: list[ToolMessage] = []
                    has_more_tool_calls = False

                    if ai_msg.tool_calls:
                        if ai_msg.finish_reason == "length":
                            # 输出因达到 token 上限被截断，整批拒执残缺参数，让模型下轮重试
                            tool_messages = self._fail_truncated_tool_calls(ai_msg.tool_calls)
                            has_more_tool_calls = True
                        else:
                            tool_messages = self._execute_tool_calls(ai_msg.tool_calls)
                            # 只有整批工具都显式要求 terminate=True 时才提前结束内层循环
                            should_terminate = all(tm.terminate for tm in tool_messages)
                            has_more_tool_calls = not should_terminate

                        for tm in tool_messages:
                            self.context.append(tm)

                    self._emit(
                        "turn_end",
                        turn=turns_executed,
                        message=ai_msg,
                        tool_messages=tool_messages,
                    )

                    # 7. Turn 边界：高优先级拉取 Steering 队列
                    pending_messages = self.steering_queue.drain()

                # 内层循环收敛：检查低优先级 FollowUp 队列
                followup_messages = self.followup_queue.drain()
                if followup_messages:
                    pending_messages = followup_messages
                    continue

                break

            status = "aborted" if self._abort_event.is_set() else "completed"
            if status == "aborted":
                self._emit("aborted", reason="用户中止了当前运行")
            return assistant_outputs
        except KeyboardInterrupt:
            status = "aborted"
            raise
        finally:
            try:
                self._run_stop_hooks(Stop(query=user_query, turns=turns_executed, status=status))
            finally:
                with self._run_lock:
                    self._running = False
                self._emit("agent_end", turns=turns_executed)

    def _fail_truncated_tool_calls(self, tool_calls: list[ToolCall]) -> list[ToolMessage]:
        """当模型输出因 length 截断时，整批拒执并回填 1:1 配对的错误 ToolMessage。"""
        results: list[ToolMessage] = []
        for tc in tool_calls:
            self._emit("tool_start", tool_call_id=tc.id, name=tc.name, arguments=tc.arguments_raw)
            err = (
                f"工具 {tc.name} 未执行：模型输出达到长度上限（finish_reason=length），"
                "参数可能已被截断，请重新完整发起调用。"
            )
            tm = ToolMessage(tool_call_id=tc.id, name=tc.name, content=err, is_error=True)
            self._emit(
                "tool_end",
                tool_call_id=tc.id,
                name=tc.name,
                content=tm.content,
                is_error=True,
            )
            results.append(tm)
        return results

    def _execute_tool_calls(self, tool_calls: list[ToolCall]) -> list[ToolMessage]:
        """委托给 ToolExecutor 按串/并行规则执行整批调用并执行后处理截断。"""
        return self.executor.execute_batch(
            tool_calls=tool_calls,
            abort_event=self._abort_event,
            emit=self._emit,
        )
