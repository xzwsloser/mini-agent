"""Session-scoped bubblewrap filesystem and process isolation."""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
from dataclasses import asdict
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Self

from .types import ToolResult

_RUNTIME = Path("/_mini_agent_runtime")
_HOST_PATH = "/usr/local/bin:/usr/bin:/bin"
_SYSTEM_ROOTS = tuple(map(Path, ("/usr", "/etc", "/dev", "/proc", "/sys", "/run")))
_PRIVATE_HOME_PATHS = (".ssh", ".gnupg", ".aws", ".kube", ".config", ".codex", ".docker")


class SandboxManager:
    """Reuse one workspace profile and scratch directory across session tool calls."""

    def __init__(
        self, workdir: str | Path, readonly_dirs: list[str] | None = None,
        private_files: tuple[Path, ...] = (),
    ) -> None:
        self.workdir = Path(workdir).expanduser().resolve(strict=True)
        self.readonly_dirs = tuple(dict.fromkeys(
            Path(path).expanduser().resolve(strict=True) for path in readonly_dirs or []
        ))
        home = Path.home().resolve()
        private = [home / name for name in _PRIVATE_HOME_PATHS]
        for root in (self.workdir, *self.readonly_dirs):
            if not root.is_dir():
                raise ValueError(f"沙箱目录无效：{root}")
            if home.is_relative_to(root) or root == Path("/tmp") or any(
                root.is_relative_to(path) or path.is_relative_to(root)
                for path in (*_SYSTEM_ROOTS, *private, _RUNTIME)
            ):
                raise ValueError(f"沙箱目录范围涉及宿主系统或凭据：{root}")
        if any(self.workdir.is_relative_to(root) or root.is_relative_to(self.workdir)
               for root in self.readonly_dirs):
            raise ValueError("只读目录与工作区不能重叠")

        self._temp = TemporaryDirectory(prefix="mini-agent-", dir="/tmp")
        base = Path(self._temp.name)
        self.scratch = base / "scratch"
        self.scratch.mkdir()
        self._runtime = base / "runtime"
        package = self._runtime / "mini_coding_agent"
        source = Path(__file__).parent
        for subdir in (Path(), Path("tools")):
            destination = package / subdir
            destination.mkdir(parents=True, exist_ok=True)
            for module in (source / subdir).glob("*.py"):
                shutil.copyfile(module, destination / module.name)

        exposed = (self.workdir, *self.readonly_dirs)
        candidates = (*private_files, *(root / ".env" for root in exposed))
        self._masked_files = tuple(dict.fromkeys(
            target for candidate in candidates if (target := candidate.resolve()).is_file()
            and any(target.is_relative_to(root) for root in exposed)
        ))

    @property
    def writable(self) -> tuple[Path, ...]:
        return self.workdir, self.scratch

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> None:
        self._temp.cleanup()

    def _command(self, *, network: bool, file_tool: bool) -> list[str]:
        executable = shutil.which("bwrap", path=_HOST_PATH)
        if executable is None:
            raise RuntimeError("找不到 bubblewrap (bwrap)")
        command = [executable, "--unshare-all", "--unshare-user", "--disable-userns",
                   "--new-session", "--die-with-parent", "--clearenv",
                   "--ro-bind", "/usr", "/usr", "--dev", "/dev", "--proc", "/proc",
                   "--tmpfs", "/tmp"]
        if network:
            command.append("--share-net")
        for path in (Path("/bin"), Path("/sbin"), Path("/lib"), Path("/lib64")):
            if path.is_symlink():
                command.extend(("--symlink", os.readlink(path), str(path)))
            elif path.is_dir():
                command.extend(("--ro-bind", str(path), str(path)))
        for path in ("/etc/ld.so.cache", "/etc/localtime", "/etc/nsswitch.conf"):
            command.extend(("--ro-bind-try", path, path))
        if network:
            for path in ("/etc/resolv.conf", "/etc/hosts", "/etc/ssl/certs"):
                command.extend(("--ro-bind-try", path, path))
        for root in self.writable:
            command.extend(("--bind", str(root), str(root)))
        for root in self.readonly_dirs:
            command.extend(("--ro-bind", str(root), str(root)))
        for path in self._masked_files:
            command.extend(("--ro-bind", "/dev/null", str(path)))
        if file_tool:
            command.extend(("--ro-bind", str(self._runtime), str(_RUNTIME)))
        for name, value in {
            "PATH": _HOST_PATH, "HOME": str(self.scratch), "TMPDIR": str(self.scratch),
            "LANG": "C.UTF-8", "GIT_TERMINAL_PROMPT": "0",
        }.items():
            command.extend(("--setenv", name, value))
        command.extend(("--remount-ro", "/", "--chdir", str(self.workdir), "--"))
        return command

    def run_shell(self, command: str, timeout: int, *, network: bool) -> subprocess.CompletedProcess[str]:
        launcher = self._command(network=network, file_tool=False)
        return subprocess.run(
            [*launcher, "/bin/bash", "--noprofile", "--norc", "-c", command],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace",
            timeout=timeout, env={"PATH": _HOST_PATH}, check=False,
        )

    def file_target(self, name: str, raw_path: str) -> Path:
        allowed = (*self.writable, *self.readonly_dirs) if name == "read" else self.writable
        target = _resolve_file_target(raw_path, self.workdir, allowed)
        if target in self._masked_files:
            raise ValueError("目标是受保护的凭据文件")
        return target

    def run_file_tool(self, name: str, args: dict[str, Any]) -> ToolResult:
        launcher = self._command(network=False, file_tool=True)
        code = (
            f"import sys; sys.path.insert(0, {str(_RUNTIME)!r}); "
            "from mini_coding_agent.sandbox import run_file_worker; run_file_worker()"
        )
        payload = json.dumps({
            "name": name, "args": args, "workdir": str(self.workdir),
            "roots": list(map(str, (*self.writable, *self.readonly_dirs) if name == "read" else self.writable)),
        })
        completed = subprocess.run(
            [*launcher, "/usr/bin/python3", "-I", "-B", "-c", code],
            input=payload, capture_output=True, text=True, errors="replace",
            timeout=30, env={"PATH": _HOST_PATH}, check=False,
        )
        if completed.returncode:
            return ToolResult(content=f"沙箱文件工具失败：{completed.stderr.strip()}", is_error=True)
        return ToolResult(**json.loads(completed.stdout))


def _resolve_file_target(raw_path: str, workdir: Path, roots: tuple[Path, ...]) -> Path:
    if not raw_path.strip():
        raise ValueError("path 参数不能为空")
    target = (workdir / Path(raw_path.strip()).expanduser()).resolve()
    if not any(target.is_relative_to(root) for root in roots):
        raise ValueError("文件路径超出允许的访问范围")
    if target.exists() and not stat.S_ISREG(target.stat().st_mode):
        raise ValueError("文件工具只接受常规文件")
    return target


def run_file_worker() -> None:
    """Run the existing file handlers inside the same mounts as Bash."""
    import sys

    from .tools import create_edit_tool, create_read_tool, create_write_tool

    payload = json.load(sys.stdin)
    name, args = payload["name"], payload["args"]
    workdir = Path(payload["workdir"])
    roots = tuple(map(Path, payload["roots"]))
    try:
        args["path"] = str(_resolve_file_target(args["path"], workdir, roots))
        factory = {"read": create_read_tool, "write": create_write_tool, "edit": create_edit_tool}[name]
        result = factory(workdir=workdir).handler(args)
    except (OSError, ValueError, RuntimeError) as exc:
        result = ToolResult(content=f"文件工具失败：{exc}", is_error=True)
    print(json.dumps(asdict(result)))
