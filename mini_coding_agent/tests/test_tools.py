"""Tool Use 层单元测试：串并行调度、参数校验、双上限截断、read/write/edit/bash。"""

from __future__ import annotations

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from typing import Any

from mini_coding_agent.tools import (
    ToolExecutor,
    ToolRegistry,
    create_bash_tool,
    create_default_tools,
    create_edit_tool,
    create_read_tool,
    create_write_tool,
    validate_tool_args,
)
from mini_coding_agent.types import Tool, ToolCall, ToolResult


class TestToolExecutionAndTruncation(unittest.TestCase):
    def test_parallel_execution_preserves_order(self) -> None:
        """验证：纯 parallel 工具并发执行，但结果严格按原始 tool_calls 顺序返回。"""
        barrier = threading.Barrier(2, timeout=2.0)

        def slow_parallel(args: dict[str, Any]) -> ToolResult:
            barrier.wait()  # 只有真正并行执行才会同时到达此处
            if args["name"] == "first":
                time.sleep(0.05)
            return ToolResult(content=f"ok:{args['name']}")

        tool = Tool(
            name="p_tool",
            description="并行测试工具",
            parameters={
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
            handler=slow_parallel,
            execution_mode="parallel",
        )
        executor = ToolExecutor(ToolRegistry([tool]))
        calls = [
            ToolCall(id="c1", name="p_tool", arguments_raw='{"name": "first"}'),
            ToolCall(id="c2", name="p_tool", arguments_raw='{"name": "second"}'),
        ]
        results = executor.execute_batch(calls)

        self.assertEqual([r.tool_call_id for r in results], ["c1", "c2"])
        self.assertEqual([r.content for r in results], ["ok:first", "ok:second"])

    def test_sequential_tool_forces_serial_batch(self) -> None:
        """验证：一批调用只要含有一个 sequential 工具，整批按顺序串行执行。"""
        timeline: list[str] = []

        def make_handler(tag: str):
            def _run(_args: dict[str, Any]) -> ToolResult:
                timeline.append(f"start:{tag}")
                time.sleep(0.02)
                timeline.append(f"end:{tag}")
                return ToolResult(content=tag)

            return _run

        reg = ToolRegistry(
            [
                Tool(name="p", description="p", parameters={}, handler=make_handler("p"), execution_mode="parallel"),
                Tool(name="s", description="s", parameters={}, handler=make_handler("s"), execution_mode="sequential"),
            ]
        )
        executor = ToolExecutor(reg)
        calls = [
            ToolCall(id="1", name="p", arguments_raw="{}"),
            ToolCall(id="2", name="s", arguments_raw="{}"),
        ]
        self.assertTrue(executor.should_run_sequential(calls))
        executor.execute_batch(calls)
        self.assertEqual(timeline, ["start:p", "end:p", "start:s", "end:s"])

    def test_validate_tool_args_catches_missing_and_bad_types(self) -> None:
        """验证：必填参数缺失与类型错误（含 bool 误传给 integer）都会被拦截。"""
        read_tool = create_read_tool()
        self.assertIsNotNone(validate_tool_args(read_tool, {}))
        self.assertIsNotNone(validate_tool_args(read_tool, {"path": "a.txt", "offset": True}))
        self.assertIsNotNone(validate_tool_args(read_tool, {"path": "a.txt", "offset": "1"}))
        self.assertIsNone(validate_tool_args(read_tool, {"path": "a.txt", "offset": 1, "limit": 10}))

    def test_bash_tail_truncation_and_spill_file(self) -> None:
        """验证：bash 超限输出按尾部截断并落盘临时文件，完整内容可读回。"""
        with tempfile.TemporaryDirectory() as tmp:
            reg = ToolRegistry([create_bash_tool(workdir=tmp)])
            executor = ToolExecutor(reg, max_lines=5, max_bytes=1024)
            tc = ToolCall(
                id="b1",
                name="bash",
                arguments_raw='{"command": "python3 -c \\"for i in range(1, 21): print(f\'line-{i}\')\\""}',
            )
            results = executor.execute_batch([tc])
            content = results[0].content
            self.assertIn("line-20", content)
            self.assertNotIn("line-1\n", content)
            self.assertIn("输出已按尾部截断", content)
            self.assertIn("完整输出已保存至:", content)

            # 提取并校验临时文件存在完整 20 行内容，然后清理临时文件
            marker = "完整输出已保存至: "
            spill_path = content.split(marker, 1)[1].split("，", 1)[0].strip()
            try:
                full = Path(spill_path).read_text(encoding="utf-8")
                self.assertIn("line-1", full)
                self.assertIn("line-20", full)
            finally:
                if os.path.exists(spill_path):
                    os.unlink(spill_path)


class TestFileTools(unittest.TestCase):
    def test_write_creates_parents_and_read_paginates(self) -> None:
        """验证：write 自动建父目录；read 支持头部截断与 offset/limit 翻页。"""
        with tempfile.TemporaryDirectory() as tmp:
            write_tool = create_write_tool(workdir=tmp)
            read_tool = create_read_tool(workdir=tmp, max_lines=3, max_bytes=4096)

            lines_text = "\n".join(f"row-{i}" for i in range(1, 8))
            res = write_tool.handler({"path": "nested/dir/demo.txt", "content": lines_text})
            self.assertFalse(res.is_error)
            self.assertTrue((Path(tmp) / "nested/dir/demo.txt").exists())

            page1 = read_tool.handler({"path": "nested/dir/demo.txt"})
            self.assertFalse(page1.is_error)
            self.assertIn("1| row-1", page1.content)
            self.assertIn("3| row-3", page1.content)
            self.assertNotIn("4| row-4", page1.content)
            self.assertIn("offset=4", page1.content)

            page2 = read_tool.handler({"path": "nested/dir/demo.txt", "offset": 4, "limit": 2})
            self.assertIn("4| row-4", page2.content)
            self.assertIn("5| row-5", page2.content)
            self.assertIn("offset=6", page2.content)

    def test_edit_exact_fuzzy_batch_and_guardrails(self) -> None:
        """验证：edit 精确/模糊/多段修改、四条护栏以及 BOM/CRLF 保留。"""
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "sample.py"
            # 带 UTF-8 BOM 与 CRLF，以及行尾多余空格
            target.write_bytes("\ufeffalpha = 1  \r\nbeta = 2\r\ngamma = 3\r\nbeta = 2\r\n".encode("utf-8"))

            edit_tool = create_edit_tool(workdir=tmp)

            # 1. 多处匹配拒绝盲改
            dup = edit_tool.handler({"path": "sample.py", "old_text": "beta = 2", "new_text": "beta = 9"})
            self.assertTrue(dup.is_error)
            self.assertIn("匹配到 2 处", dup.content)

            # 2. 0 匹配报错
            missing = edit_tool.handler({"path": "sample.py", "old_text": "not_exist", "new_text": "x"})
            self.assertTrue(missing.is_error)
            self.assertIn("未能", missing.content)

            # 3. 轻量模糊匹配（忽略行尾空格，且跨行触发模糊分支）并保留 BOM 与 CRLF
            fuzzy = edit_tool.handler(
                {"path": "sample.py", "old_text": "alpha = 1\nbeta = 2", "new_text": "alpha = 10\nbeta = 2"}
            )
            self.assertFalse(fuzzy.is_error)
            self.assertIn("-alpha = 1", fuzzy.content)
            self.assertIn("+alpha = 10", fuzzy.content)

            raw_after = target.read_bytes().decode("utf-8")
            self.assertTrue(raw_after.startswith("\ufeff"))
            self.assertIn("\r\n", raw_after)
            self.assertIn("alpha = 10\r\n", raw_after)

            # 4. 多段重叠报错
            overlap = edit_tool.handler(
                {
                    "path": "sample.py",
                    "edits": [
                        {"old_text": "alpha = 10\nbeta = 2", "new_text": "a"},
                        {"old_text": "beta = 2\ngamma = 3", "new_text": "b"},
                    ],
                }
            )
            self.assertTrue(overlap.is_error)
            self.assertIn("重叠", overlap.content)

            # 5. 多段不重叠成功
            batch = edit_tool.handler(
                {
                    "path": "sample.py",
                    "edits": [
                        {"old_text": "alpha = 10", "new_text": "alpha = 100"},
                        {"old_text": "gamma = 3", "new_text": "gamma = 300"},
                    ],
                }
            )
            self.assertFalse(batch.is_error)
            final_text = target.read_text(encoding="utf-8")
            self.assertIn("alpha = 100", final_text)
            self.assertIn("gamma = 300", final_text)

    def test_default_tools_registry_contains_four_tools(self) -> None:
        """验证：默认工具集包含 bash/edit/read/write 且排序确定。"""
        reg = ToolRegistry(create_default_tools())
        self.assertEqual([t.name for t in reg.list_tools()], ["bash", "edit", "read", "write"])
        self.assertIn("read", reg.build_prompt_guidelines())


if __name__ == "__main__":
    unittest.main()
