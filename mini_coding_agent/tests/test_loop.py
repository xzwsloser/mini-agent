"""Mini Coding Agent 核心不变量单元测试（基于 Mock LLM，无需网络）。"""

from __future__ import annotations

import threading
import unittest
from typing import Any

from mini_coding_agent.llm import DeltaCallback
from mini_coding_agent.loop import AgentLoop, declare_tool_changes
from mini_coding_agent.tools import ToolRegistry, create_bash_tool
from mini_coding_agent.types import (
    AgentEvent,
    AIMessage,
    SessionContext,
    SystemMessage,
    Tool,
    ToolCall,
    ToolResult,
)


class MockLLMClient:
    """按预设剧本响应的 Mock LLM，并记录每轮实际发出的协议载荷。"""

    def __init__(self, script: list[AIMessage]) -> None:
        self.script = list(script)
        self.recorded_requests: list[tuple[list[dict[str, Any]], list[dict[str, Any]]]] = []

    def stream_chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_reasoning_delta: DeltaCallback | None = None,
        on_text_delta: DeltaCallback | None = None,
        abort_event: threading.Event | None = None,
    ) -> AIMessage:
        self.recorded_requests.append((messages, tools))
        if not self.script:
            return AIMessage(content="done", finish_reason="stop")
        response = self.script.pop(0)
        if response.reasoning_content and on_reasoning_delta:
            on_reasoning_delta(response.reasoning_content)
        if response.content and on_text_delta:
            on_text_delta(response.content)
        return response


class TestAgentLoop(unittest.TestCase):
    def test_tool_call_cycle_and_reasoning_preservation(self) -> None:
        """验证：工具闭环 + DeepSeek 多轮上下文完整回传 reasoning_content。"""
        llm = MockLLMClient(
            [
                AIMessage(
                    reasoning_content="先用 bash 查看输出",
                    content="",
                    tool_calls=[
                        ToolCall(id="call_1", name="bash", arguments_raw='{"command": "echo hello-mini"}')
                    ],
                    finish_reason="tool_calls",
                ),
                AIMessage(
                    reasoning_content="已拿到结果",
                    content="命令输出为 hello-mini。",
                    finish_reason="stop",
                ),
            ]
        )
        agent = AgentLoop(llm=llm, tools=ToolRegistry([create_bash_tool()]))
        outputs = agent.run("打印 hello-mini")

        self.assertEqual(len(outputs), 2)
        self.assertEqual(outputs[-1].content, "命令输出为 hello-mini。")

        # 第 2 轮发往 LLM 的历史中必须包含第 1 轮 assistant 的 reasoning_content、tool_calls 以及配对 tool 消息
        second_req_messages, _ = llm.recorded_requests[1]
        assistant_msg = next(m for m in second_req_messages if m["role"] == "assistant")
        tool_msg = next(m for m in second_req_messages if m["role"] == "tool")
        self.assertEqual(assistant_msg["reasoning_content"], "先用 bash 查看输出")
        self.assertEqual(assistant_msg["tool_calls"][0]["id"], "call_1")
        self.assertEqual(tool_msg["tool_call_id"], "call_1")
        self.assertIn("hello-mini", tool_msg["content"])

    def test_tool_delta_records_added_and_removed_tools(self) -> None:
        """验证：declare_tool_changes 正确记录初始新增与后续移除的工具增量。"""
        ctx = SessionContext(messages=[SystemMessage(content="sys")])
        registry = ToolRegistry([create_bash_tool()])

        first_delta = declare_tool_changes(ctx, registry)
        self.assertIsNotNone(first_delta)
        assert first_delta is not None
        self.assertEqual([s["function"]["name"] for s in first_delta.tools_added], ["bash"])
        self.assertEqual(first_delta.tools_removed, [])

        # 工具未变化时不产生重复增量
        self.assertIsNone(declare_tool_changes(ctx, registry))

        # 动态卸载工具后应记录 tools_removed
        registry.unregister("bash")
        second_delta = declare_tool_changes(ctx, registry)
        self.assertIsNotNone(second_delta)
        assert second_delta is not None
        self.assertEqual(second_delta.tools_removed, ["bash"])

    def test_steering_preempts_followup(self) -> None:
        """验证：Steering 在内层 Turn 边界抢占，FollowUp 在内层收敛后才激活。"""
        events: list[AgentEvent] = []

        def fake_tool(_args: dict[str, Any]) -> ToolResult:
            # 模拟工具执行期间用户同时塞入 FollowUp 与 Steering
            agent.follow_up("收尾后写总结")
            agent.steer("途中纠偏：改查另一个文件")
            return ToolResult(content="step1 ok")

        registry = ToolRegistry(
            [
                Tool(
                    name="step",
                    description="测试步骤工具",
                    parameters={"type": "object", "properties": {}},
                    handler=fake_tool,
                )
            ]
        )
        llm = MockLLMClient(
            [
                AIMessage(
                    tool_calls=[ToolCall(id="c1", name="step", arguments_raw="{}")],
                    finish_reason="tool_calls",
                ),
                AIMessage(content="收到纠偏，已完成。", finish_reason="stop"),
                AIMessage(content="总结已完成。", finish_reason="stop"),
            ]
        )
        agent = AgentLoop(llm=llm, tools=registry)
        agent.subscribe(events.append)

        outputs = agent.run("开始任务")
        self.assertEqual(len(outputs), 3)

        injected_order = [
            e.type for e in events if e.type in ("steering_injected", "followup_injected")
        ]
        self.assertEqual(injected_order, ["steering_injected", "followup_injected"])

        # 第 2 轮请求应包含 steering，尚未包含 followup
        req2_texts = [m["content"] for m in llm.recorded_requests[1][0] if m["role"] == "user"]
        self.assertIn("途中纠偏：改查另一个文件", req2_texts)
        self.assertNotIn("收尾后写总结", req2_texts)

        # 第 3 轮请求才注入 followup
        req3_texts = [m["content"] for m in llm.recorded_requests[2][0] if m["role"] == "user"]
        self.assertIn("收尾后写总结", req3_texts)

    def test_length_truncated_tool_calls_are_rejected_safely(self) -> None:
        """验证：finish_reason == 'length' 时整批拒执工具，但继续下一轮让模型重试。"""
        called = {"count": 0}

        def guarded(_args: dict[str, Any]) -> ToolResult:
            called["count"] += 1
            return ToolResult(content="should not run")

        registry = ToolRegistry(
            [
                Tool(
                    name="danger",
                    description="不应在截断时执行",
                    parameters={"type": "object", "properties": {}},
                    handler=guarded,
                )
            ]
        )
        llm = MockLLMClient(
            [
                AIMessage(
                    tool_calls=[ToolCall(id="trunc_1", name="danger", arguments_raw='{"a": ')],
                    finish_reason="length",
                ),
                AIMessage(content="已重新整理并完成。", finish_reason="stop"),
            ]
        )
        agent = AgentLoop(llm=llm, tools=registry)
        outputs = agent.run("测试截断")

        self.assertEqual(called["count"], 0)
        self.assertEqual(len(outputs), 2)
        tool_msg = next(m for m in llm.recorded_requests[1][0] if m["role"] == "tool")
        self.assertEqual(tool_msg["tool_call_id"], "trunc_1")
        self.assertIn("finish_reason=length", tool_msg["content"])

    def test_tool_error_feeds_back_for_self_recovery(self) -> None:
        """验证：工具执行报错不终止循环，而是回传错误信息供模型自愈。"""
        llm = MockLLMClient(
            [
                AIMessage(
                    tool_calls=[
                        ToolCall(id="bad_1", name="nonexistent_tool", arguments_raw="{}")
                    ],
                    finish_reason="tool_calls",
                ),
                AIMessage(content="我注意到该工具不存在，改为直接回答。", finish_reason="stop"),
            ]
        )
        agent = AgentLoop(llm=llm, tools=ToolRegistry([create_bash_tool()]))
        outputs = agent.run("试试不存在的工具")
        self.assertEqual(len(outputs), 2)
        tool_msg = next(m for m in llm.recorded_requests[1][0] if m["role"] == "tool")
        self.assertIn("未找到名为 'nonexistent_tool' 的工具", tool_msg["content"])


if __name__ == "__main__":
    unittest.main()
