"""Mini Coding Agent 启动入口。"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from .llm import OpenAILLMClient
from .loop import AgentLoop
from .sandbox import SandboxManager
from .tools import ToolExecutor, ToolRegistry, create_default_tools
from .ui import run_ui


def load_dotenv(env_path: Path) -> None:
    """轻量读取本地 .env 文件到环境变量（不覆盖外部已显式设置的环境变量）。"""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Mini Coding Agent (Pi-inspired Agent Loop)")
    parser.add_argument("--model", default=None, help="覆盖模型名称（默认读取 DEEPSEEK_MODEL 或 deepseek-flash）")
    parser.add_argument("--base-url", default=None, help="覆盖 OpenAI 兼容端点")
    parser.add_argument("--no-thinking", action="store_true", help="关闭 DeepSeek 思考模式")
    parser.add_argument("--plain", action="store_true", help="使用纯终端模式（不启动 curses TUI）")
    parser.add_argument("--prompt", default=None, help="单次执行模式：直接运行一条指令后退出")
    parser.add_argument("--workdir", default=None, help="工具沙箱的可读写工作目录（默认当前目录）")
    parser.add_argument("--read-only", action="append", default=[], help="为工具沙箱增加只读目录，可重复")
    parser.add_argument("--max-turns", type=int, default=20, help="单次运行最大迭代轮数（默认 20）")
    return parser.parse_args()


def main() -> None:
    # 优先尝试加载 mini_coding_agent/.env，再兼容仓库根目录 .env
    pkg_dir = Path(__file__).resolve().parent
    load_dotenv(pkg_dir / ".env")
    load_dotenv(pkg_dir.parent / ".env")

    args = parse_args()
    api_key = os.environ.get("DEEPSEEK_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not api_key:
        print(
            "错误：未找到环境变量 DEEPSEEK_API_KEY（或 OPENAI_API_KEY）。\n"
            "请先 export DEEPSEEK_API_KEY=... 或在 mini_coding_agent/.env 中配置。",
            file=sys.stderr,
        )
        sys.exit(1)

    base_url = args.base_url or os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
    model = args.model or os.environ.get("DEEPSEEK_MODEL", "deepseek-flash")
    env_thinking = os.environ.get("DEEPSEEK_THINKING", "true").lower() not in ("0", "false", "no")
    enable_thinking = False if args.no_thinking else env_thinking

    llm = OpenAILLMClient(
        api_key=api_key,
        base_url=base_url,
        model=model,
        enable_thinking=enable_thinking,
    )
    try:
        sandbox = SandboxManager(
            args.workdir or Path.cwd(), args.read_only,
            private_files=(pkg_dir / ".env", pkg_dir.parent / ".env"),
        )
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"无法配置工具沙箱：{exc}", file=sys.stderr)
        sys.exit(1)

    with sandbox:
        tools = ToolRegistry(create_default_tools(workdir=sandbox.workdir))
        executor = ToolExecutor(tools, sandbox=sandbox)
        agent = AgentLoop(llm=llm, tools=tools, executor=executor, max_turns=args.max_turns)
        run_ui(agent, model_name=model, plain=args.plain, prompt=args.prompt)


if __name__ == "__main__":
    main()
