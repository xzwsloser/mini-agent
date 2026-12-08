import json
import os
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from mini_coding_agent.permissions import ApprovalRequest, inspect_shell
from mini_coding_agent.sandbox import SandboxManager
from mini_coding_agent.tools import ToolExecutor, ToolRegistry, create_default_tools
from mini_coding_agent.types import ToolCall


def call(name, **args):
    return ToolCall(id="call-1", name=name, arguments_raw=json.dumps(args))


class TestPermissionPipeline(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory(dir="/tmp"))
        self.workdir = Path(temp) / "workspace"
        self.workdir.mkdir()
        self.readonly = Path(temp) / "readonly"
        self.readonly.mkdir()
        self.sandbox = self.enterContext(SandboxManager(self.workdir, [str(self.readonly)]))
        self.executor = ToolExecutor(ToolRegistry(create_default_tools(self.workdir)), sandbox=self.sandbox)

    def test_deny_wins_over_approval_in_composite_command(self):
        with patch.object(self.sandbox, "run_shell") as run, patch.object(self.executor, "on_approval") as ask:
            result, = self.executor.execute_batch([call("bash", command="git push && rm -rf /", network=True)])
        self.assertTrue(result.is_error)
        self.assertEqual(result.tool_call_id, "call-1")
        self.assertIn("权限拒绝", result.content)
        ask.assert_not_called()
        run.assert_not_called()

    def test_network_grant_is_bound_to_one_call(self):
        requests = []

        def approve(request):
            requests.append(request)
            request.respond("approved")

        self.executor.on_approval = approve
        with patch.object(self.sandbox, "run_shell", return_value=subprocess.CompletedProcess([], 0, "ok", "")) as run:
            self.executor.execute_batch([call("bash", command="git push")])
            self.executor.execute_batch([call("bash", command="rg sudo README.md")])
            self.executor.execute_batch([call("bash", command="git status && git clean -fd")])
        self.assertEqual([entry.kwargs["network"] for entry in run.call_args_list], [True, False, False])
        self.assertEqual(len(requests), 2)
        self.assertIn("git status && git clean -fd", requests[1].description)
        self.assertFalse(requests[0].respond("approved"))

    def test_denied_or_cancelled_approval_does_not_run(self):
        command = call("bash", command="rm -rf build")
        abort = threading.Event()

        def cancel(request):
            abort.set()
            request.respond("approved")

        with patch.object(self.sandbox, "run_shell") as run:
            unavailable, = self.executor.execute_batch([command])
            self.executor.on_approval = lambda request: request.respond("denied")
            denied, = self.executor.execute_batch([command])
            self.executor.on_approval = cancel
            cancelled, = self.executor.execute_batch([command], abort_event=abort)
        self.assertIn("没有交互式审批入口", unavailable.content)
        self.assertIn("用户拒绝", denied.content)
        self.assertTrue(cancelled.is_error)
        run.assert_not_called()

    def test_outside_symlink_and_readonly_write_are_rejected(self):
        outside = self.workdir.parent / "outside.txt"
        outside.write_text("private")
        (self.workdir / "link.txt").symlink_to(outside)
        with patch.object(self.sandbox, "run_file_tool") as run:
            read, write = self.executor.execute_batch([
                call("read", path="link.txt"),
                call("write", path=str(self.readonly / "new.txt"), content="bad"),
            ])
        self.assertTrue(read.is_error)
        self.assertTrue(write.is_error)
        run.assert_not_called()

    def test_known_destructive_and_ordinary_forms(self):
        for command, action in (
            ("sudo id", "deny"), ("rm -rf .", "deny"), ("rm -rf ../outside", "deny"),
            ("git reset --hard HEAD", "ask"), ("rm -rf build", "ask"),
            ("python -c 'print(1)'", "ask"), ("rg sudo README.md", "allow"),
            ("echo ok | wc -c", "allow"), ("rg 'sudo; rm -rf /' README.md", "allow"),
            ('rg "$(date)" README.md', "ask"),
        ):
            with self.subTest(command=command):
                self.assertEqual(inspect_shell(command, self.workdir, self.sandbox.writable).action, action)
        self.assertEqual(ApprovalRequest("test", timeout=0).wait(None), "timeout")

    @unittest.skipUnless(os.environ.get("MINI_AGENT_TEST_BWRAP") == "1", "需要可用的 bubblewrap 命名空间")
    def test_real_sandbox_mounts_tools_and_network_namespace(self):
        outside = self.workdir.parent / "outside.txt"
        outside.write_text("host private")
        (self.readonly / "reference.txt").write_text("reference")
        (self.workdir / "inside-link").symlink_to(outside)

        write, = self.executor.execute_batch([call("write", path="note.txt", content="first\n")])
        edit, = self.executor.execute_batch([call("edit", path="note.txt", old_text="first", new_text="second")])
        read, = self.executor.execute_batch([call("read", path="note.txt")])
        for result in (write, edit, read):
            self.assertFalse(result.is_error, result.content)
        self.assertIn("second", read.content)

        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "host-only"}):
            check = self.sandbox.run_shell(
                f'test -z "$DEEPSEEK_API_KEY" && test ! -e inside-link && '
                f'test ! -w {self.readonly}/reference.txt && cat {self.readonly}/reference.txt',
                5, network=False,
            )
        self.assertEqual(check.returncode, 0, check.stderr)
        self.assertEqual(check.stdout, "reference")

        isolated = self.sandbox.run_shell("readlink /proc/self/ns/net", 5, network=False)
        shared = self.sandbox.run_shell("readlink /proc/self/ns/net", 5, network=True)
        self.assertEqual(isolated.returncode, 0, isolated.stderr)
        self.assertEqual(shared.returncode, 0, shared.stderr)
        self.assertNotEqual(isolated.stdout, shared.stdout)
