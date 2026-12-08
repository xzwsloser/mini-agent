"""Verify hook dispatch through the normal loop and tool executor."""

from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import Mock

from mini_coding_agent.hooks import HookRegistry, Stop
from mini_coding_agent.loop import AgentLoop
from mini_coding_agent.sandbox import SandboxManager
from mini_coding_agent.tests.test_loop import MockLLMClient
from mini_coding_agent.tools import ToolExecutor, ToolRegistry, create_bash_tool
from mini_coding_agent.types import AIMessage, Tool, ToolCall, ToolResult


class TestHooks(unittest.TestCase):
    def test_prompt_hooks_follow_user_inputs_and_stop_waits_for_followup(self):
        call = ToolCall(id="c1", name="step", arguments_raw="{}")
        llm = MockLLMClient([AIMessage(tool_calls=[call]), AIMessage(), AIMessage()])
        prompts = []
        stops = []

        def run_step(_args):
            agent.steer("steer")
            agent.follow_up("follow")
            return ToolResult("ok")

        agent = AgentLoop(llm, ToolRegistry([Tool("step", "step", {}, run_step)]))

        def record_prompt(event):
            prompts.append(event.source)
            return f"context for {event.prompt}"

        agent.hooks.user_prompt_submit.register("context", record_prompt)
        agent.hooks.user_prompt_submit.register("suffix", lambda _event: "extra")
        agent.hooks.stop.register("record", stops.append)
        agent.run("initial")

        self.assertEqual(prompts, ["user", "steering", "followup"])
        user_messages = [m["content"] for m in llm.recorded_requests[-1][0] if m["role"] == "user"]
        self.assertEqual(user_messages, [
            f"{text}\n\n[附加上下文]\ncontext for {text}\n\nextra"
            for text in ("initial", "steer", "follow")
        ])
        self.assertEqual(stops, [Stop("initial", 3, "completed")])

    def test_tool_hooks_wrap_validated_execution_and_preserve_message_flags(self):
        handler = Mock(return_value=ToolResult("original", is_error=True, terminate=True, details={"truncated": True}))
        tools = ToolRegistry([Tool("step", "step", {"required": ["nested"]}, handler)])
        executor = ToolExecutor(tools, max_lines=1)
        pre_events = []
        post_events = []

        def modify_copy(event):
            event.args["nested"][0] = "mutated"

        def add_line(event):
            post_events.append((event.content, event.is_error))
            return event.content + "\nextra line"

        executor.hooks.pre_tool_use.register("copy", modify_copy)
        executor.hooks.pre_tool_use.register("inspect", lambda event: pre_events.append(event.args))
        executor.hooks.post_tool_use.register("prefix", lambda event: f"prefix {event.content}")
        executor.hooks.post_tool_use.register("next", add_line)
        invalid, valid = executor.execute_batch([
            ToolCall(id="missing", name="step", arguments_raw="{}"),
            ToolCall(id="valid", name="step", arguments_raw='{"nested":["input"]}'),
        ])

        handler.assert_called_once_with({"nested": ["input"]})
        self.assertEqual(pre_events, [{"nested": ["input"]}])
        self.assertEqual(post_events, [("prefix original", True)])
        self.assertTrue(invalid.is_error)
        self.assertTrue(valid.is_error and valid.terminate)
        self.assertEqual(valid.tool_call_id, "valid")
        self.assertIn("prefix original", valid.content)
        self.assertNotIn("extra line", valid.content)

    def test_blocked_and_unapproved_calls_keep_their_tool_call_ids(self):
        tools = ToolRegistry([create_bash_tool()])
        sandbox = Mock(spec=SandboxManager)
        sandbox.workdir = Path("/workspace")
        sandbox.scratch = Path("/scratch")
        sandbox.writable = (sandbox.workdir,)
        executor = ToolExecutor(tools, sandbox=sandbox)
        post = Mock()
        executor.hooks.post_tool_use.register("record", post)
        executor.hooks.pre_tool_use.register(
            "block-push", lambda event: "project policy" if event.args["command"] == "git push" else None,
        )
        blocked, unapproved = executor.execute_batch([
            ToolCall(id="blocked", name="bash", arguments_raw='{"command":"git push"}'),
            ToolCall(id="unapproved", name="bash", arguments_raw='{"command":"git fetch"}'),
        ])
        self.assertEqual([blocked.tool_call_id, unapproved.tool_call_id], ["blocked", "unapproved"])
        self.assertIn("project policy", blocked.content)
        self.assertIn("审批", unapproved.content)
        post.assert_not_called()
        sandbox.run_shell.assert_not_called()

    def test_hook_failures_fail_closed_before_tools_and_keep_other_callbacks(self):
        def fail(_event):
            raise RuntimeError("broken callback")

        handler = Mock(side_effect=RuntimeError("tool crashed"))
        tool = Tool("step", "step", {}, handler)
        call = ToolCall(id="c1", name="step", arguments_raw="{}")
        llm = MockLLMClient([AIMessage(tool_calls=[call]), AIMessage()])
        agent = AgentLoop(llm, ToolRegistry([tool]))
        agent.hooks.user_prompt_submit.register("broken", fail)
        agent.hooks.pre_tool_use.register("broken", fail)
        agent.hooks.stop.register("broken", fail)
        stops = []
        agent.hooks.stop.register("record", stops.append)

        with self.assertLogs(level="ERROR"):
            agent.run("initial")
        handler.assert_not_called()
        self.assertIn("工具未运行", llm.recorded_requests[1][0][-1]["content"])
        self.assertEqual(stops, [Stop("initial", 2, "completed")])

        agent.hooks.pre_tool_use.unregister("broken")
        agent.hooks.post_tool_use.register("broken", fail)
        agent.hooks.post_tool_use.register("suffix", lambda event: event.content + " [handled]")
        with self.assertLogs(level="ERROR"):
            result, = agent.executor.execute_batch([call])
        self.assertTrue(result.is_error)
        self.assertIn("tool crashed [handled]", result.content)

    def test_stop_reports_abort_error_and_max_turns(self):
        for status, response, max_turns, turns in (
            ("aborted", AIMessage(finish_reason="aborted"), 5, 1),
            ("error", AIMessage(finish_reason="error"), 5, 1),
            ("max_turns", AIMessage(), 0, 0),
        ):
            with self.subTest(status=status):
                stops = []
                agent = AgentLoop(MockLLMClient([response]), ToolRegistry(), max_turns=max_turns)
                agent.hooks.stop.register("record", stops.append)
                agent.run("prompt")
                self.assertEqual(stops, [Stop("prompt", turns, status)])
                self.assertFalse(agent.is_running)

        llm = Mock(spec=MockLLMClient)
        llm.stream_chat.side_effect = RuntimeError("LLM failure")
        agent = AgentLoop(llm, ToolRegistry())
        stops = []
        agent.hooks.stop.register("record", stops.append)
        with self.assertRaisesRegex(RuntimeError, "LLM failure"):
            agent.run("prompt")
        self.assertEqual(stops, [Stop("prompt", 1, "error")])
        self.assertFalse(agent.is_running)

    def test_hook_registration_order_and_snapshot(self):
        hooks = HookRegistry().stop
        hooks.register("first", Mock())
        hooks.register("second", Mock())
        snapshot = hooks.snapshot()
        with self.assertRaises(ValueError):
            hooks.register("first", Mock())
        self.assertTrue(hooks.unregister("first"))
        self.assertFalse(hooks.unregister("missing"))
        self.assertEqual(hooks.list_names(), ("second",))
        self.assertEqual(tuple(name for name, _ in snapshot), ("first", "second"))
