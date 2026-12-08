"""单文件简易 TUI（支持流式输出、运行中 Steering/FollowUp 插话与多轮会话）。"""

from __future__ import annotations

import curses
import locale
import queue
import select
import sys
import threading
import unicodedata
from dataclasses import dataclass

from .loop import AgentLoop
from .permissions import ApprovalRequest
from .types import AgentEvent


def _char_width(ch: str) -> int:
    """估算单个字符在终端中的显示宽度（中文/全角占 2 列，ASCII 占 1 列）。"""
    if ch == "\t":
        return 4
    if unicodedata.combining(ch):
        return 0
    return 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1


def _display_width(text: str) -> int:
    return sum(_char_width(ch) for ch in text)


def _wrap_text(text: str, max_width: int) -> list[str]:
    """按终端显示列宽对包含中英文的文本进行安全折行。"""
    if max_width <= 2:
        return [text]

    wrapped: list[str] = []
    for raw_line in text.split("\n"):
        if not raw_line:
            wrapped.append("")
            continue
        current: list[str] = []
        width = 0
        for ch in raw_line:
            ch_w = _char_width(ch)
            if width + ch_w > max_width and current:
                wrapped.append("".join(current))
                current = [ch]
                width = ch_w
            else:
                current.append(ch)
                width += ch_w
        wrapped.append("".join(current))
    return wrapped


@dataclass
class DisplayBlock:
    """终端输出区中的一个展示块（如思考、正文、工具或用户消息）。"""

    kind: str  # "system" | "user" | "reasoning" | "assistant" | "tool" | "error"
    text: str


class MiniTUI:
    """基于 Python 标准库 curses 的简易分屏终端界面。"""

    def __init__(self, agent: AgentLoop, model_name: str) -> None:
        self.agent = agent
        self.model_name = model_name
        self.blocks: list[DisplayBlock] = [
            DisplayBlock(
                "system",
                "Mini Coding Agent 已就绪。\n"
                "空闲时直接输入发起对话；运行中直接输入=Steering 途中纠偏；\n"
                "指令：/follow <内容> 加入 FollowUp 队列 | /abort 中止 | /clear 清空 | /exit 退出",
            )
        ]
        self.event_queue: queue.Queue[AgentEvent] = queue.Queue()
        self.input_buffer: list[str] = []
        self.scroll_offset = 0  # 0 表示自动贴底，>0 表示向上回滚行数
        self.worker_thread: threading.Thread | None = None
        self.running_ui = True
        self.approval: ApprovalRequest | None = None
        self.agent.subscribe(self.event_queue.put)
        self.agent.executor.on_approval = lambda request: self.event_queue.put(
            AgentEvent("approval_requested", {"request": request})
        )

    def _append_stream(self, kind: str, prefix: str, delta: str) -> None:
        if self.blocks and self.blocks[-1].kind == kind:
            self.blocks[-1].text += delta
        else:
            self.blocks.append(DisplayBlock(kind, f"{prefix}{delta}"))

    def _consume_events(self) -> bool:
        """从事件队列消费 AgentLoop 事件并更新显示块。返回是否有画面变化。"""
        changed = False
        while True:
            try:
                event = self.event_queue.get_nowait()
            except queue.Empty:
                break

            changed = True
            t = event.type
            d = event.data

            if t == "turn_start":
                self.blocks.append(DisplayBlock("system", f"--- Turn {d['turn']} ---"))
            elif t == "tool_delta":
                added = ", ".join(d.get("added", [])) or "-"
                removed = ", ".join(d.get("removed", [])) or "-"
                self.blocks.append(
                    DisplayBlock("system", f"[工具增量] added=[{added}] removed=[{removed}]")
                )
            elif t == "reasoning_delta":
                self._append_stream("reasoning", "[思考] ", d["delta"])
            elif t == "text_delta":
                self._append_stream("assistant", "[助手] ", d["delta"])
            elif t == "tool_start":
                self.blocks.append(
                    DisplayBlock("tool", f"[工具调用] {d['name']}({d['arguments']})")
                )
            elif t == "tool_end":
                status = "失败" if d.get("is_error") else "完成"
                preview = str(d.get("content", "")).strip()
                if len(preview) > 500:
                    preview = preview[:500] + "\n... [界面折叠，完整结果已回传模型]"
                self.blocks.append(
                    DisplayBlock("tool", f"[工具{status}] {d['name']}:\n{preview}")
                )
            elif t == "steering_queued":
                self.blocks.append(
                    DisplayBlock("user", f"[已入 Steering 队列] {d['text']}")
                )
            elif t == "followup_queued":
                self.blocks.append(
                    DisplayBlock("user", f"[已入 FollowUp 队列] {d['text']}")
                )
            elif t == "steering_injected":
                self.blocks.append(
                    DisplayBlock("system", f">>> Steering 已注入上下文: {d['text']}")
                )
            elif t == "followup_injected":
                self.blocks.append(
                    DisplayBlock("system", f">>> FollowUp 已启动续跑: {d['text']}")
                )
            elif t == "aborted":
                self.blocks.append(DisplayBlock("error", f"[已中止] {d.get('message') or d.get('reason', '')}"))
            elif t == "error":
                self.blocks.append(DisplayBlock("error", f"[错误] {d.get('message', '')}"))
            elif t == "agent_end":
                self.approval = None
                self.blocks.append(DisplayBlock("system", f"=== 本次运行结束（共 {d['turns']} 轮） ==="))
            elif t == "approval_requested":
                request = d["request"]
                self.approval = request
                self.scroll_offset = 0
                self.blocks.append(DisplayBlock(
                    "system", f"[工具审批 #{request.id}]\n{request.description}\n"
                    f"输入 /approve {request.id} 允许本次，或 /deny {request.id} 拒绝。",
                ))

        return changed

    def _start_worker(self, user_query: str) -> None:
        self.worker_thread = threading.Thread(
            target=self.agent.run,
            args=(user_query,),
            daemon=True,
        )
        self.worker_thread.start()

    def _handle_submit(self, raw_text: str) -> None:
        text = raw_text.strip()
        if not text:
            return

        if text in ("/exit", "/quit"):
            self.agent.abort()
            self.running_ui = False
            return

        if text == "/abort":
            self.agent.abort()
            self.blocks.append(DisplayBlock("error", "[指令] 已发送中止信号..."))
            return

        action, _, request_id = text.partition(" ")
        if action in ("/approve", "/deny"):
            request = self.approval
            if request and request_id.strip() == str(request.id):
                response = "approved" if action == "/approve" else "denied"
                if request.respond(response):
                    self.approval = None
                    self.blocks.append(DisplayBlock("system", f"[审批 #{request.id}] 已提交决定。"))
                    return
            self.blocks.append(DisplayBlock("error", "没有匹配的待审批请求。"))
            return

        if text == "/clear":
            if self.agent.is_running:
                self.blocks.append(DisplayBlock("error", "[提示] 运行中无法清空，请先 /abort"))
            else:
                self.agent.reset()
                self.blocks = [DisplayBlock("system", "上下文已清空，可以开始新的对话。")]
                self.scroll_offset = 0
            return

        if text.startswith("/follow "):
            content = text[len("/follow ") :].strip()
            if content:
                if self.agent.is_running:
                    self.agent.follow_up(content)
                else:
                    self.blocks.append(DisplayBlock("user", f"[你] {content}"))
                    self._start_worker(content)
            return

        if text.startswith("/steer "):
            content = text[len("/steer ") :].strip()
            if content:
                if self.agent.is_running:
                    self.agent.steer(content)
                else:
                    self.blocks.append(DisplayBlock("user", f"[你] {content}"))
                    self._start_worker(content)
            return

        # 默认行为：运行中直接输入进入 Steering 队列，空闲时启动新一轮对话
        if self.agent.is_running:
            self.agent.steer(text)
        else:
            self.scroll_offset = 0
            self.blocks.append(DisplayBlock("user", f"[你] {text}"))
            self._start_worker(text)

    def _init_colors(self) -> dict[str, int]:
        if not curses.has_colors():
            return {}
        curses.start_color()
        curses.use_default_colors()
        curses.init_pair(1, curses.COLOR_CYAN, -1)     # system / status
        curses.init_pair(2, curses.COLOR_GREEN, -1)    # user
        curses.init_pair(3, curses.COLOR_YELLOW, -1)   # tool
        curses.init_pair(4, curses.COLOR_RED, -1)      # error
        curses.init_pair(5, curses.COLOR_MAGENTA, -1)  # reasoning
        return {
            "system": curses.color_pair(1),
            "user": curses.color_pair(2) | curses.A_BOLD,
            "tool": curses.color_pair(3),
            "error": curses.color_pair(4) | curses.A_BOLD,
            "reasoning": curses.color_pair(5) | curses.A_DIM,
            "assistant": curses.A_NORMAL,
        }

    def _render(self, stdscr: curses.window, colors: dict[str, int]) -> None:
        stdscr.erase()
        height, width = stdscr.getmaxyx()
        if height < 5 or width < 20:
            stdscr.addstr(0, 0, "终端窗口过小")
            stdscr.refresh()
            return

        # 1. 顶部状态栏
        state_text = "运行中 (回车=Steering)" if self.agent.is_running else "空闲"
        status = (
            f" Mini Coding Agent | {self.model_name} | {state_text} | "
            f"Steering:{self.agent.steering_queue.size()} "
            f"FollowUp:{self.agent.followup_queue.size()} "
        )
        stdscr.attron(curses.A_REVERSE)
        stdscr.addnstr(0, 0, status.ljust(width - 1), width - 1)
        stdscr.attroff(curses.A_REVERSE)

        # 2. 中部消息滚动区
        body_height = height - 3
        render_lines: list[tuple[str, int]] = []
        for block in self.blocks:
            attr = colors.get(block.kind, curses.A_NORMAL)
            for line in _wrap_text(block.text, width - 2):
                render_lines.append((line, attr))
            render_lines.append(("", curses.A_NORMAL))

        total = len(render_lines)
        max_scroll = max(0, total - body_height)
        self.scroll_offset = min(self.scroll_offset, max_scroll)
        end_idx = total - self.scroll_offset
        start_idx = max(0, end_idx - body_height)

        for row, (line, attr) in enumerate(render_lines[start_idx:end_idx], start=1):
            try:
                stdscr.addstr(row, 1, line, attr)
            except curses.error:
                pass

        # 3. 分隔线与底部输入栏
        sep_row = height - 2
        stdscr.hline(sep_row, 0, curses.ACS_HLINE, width - 1)

        prompt = "steer> " if self.agent.is_running else "you> "
        input_str = "".join(self.input_buffer)
        max_input_w = max(1, width - len(prompt) - 2)

        # 如果输入超过一行，只显示末尾部分保持光标可见
        visible_chars: list[str] = []
        acc_w = 0
        for ch in reversed(input_str):
            cw = _char_width(ch)
            if acc_w + cw > max_input_w:
                break
            visible_chars.append(ch)
            acc_w += cw
        visible_input = "".join(reversed(visible_chars))

        input_row = height - 1
        try:
            stdscr.addstr(input_row, 0, prompt, colors.get("user", curses.A_BOLD))
            stdscr.addstr(input_row, len(prompt), visible_input)
            cursor_x = min(width - 1, len(prompt) + _display_width(visible_input))
            stdscr.move(input_row, cursor_x)
        except curses.error:
            pass

        stdscr.refresh()

    def run(self) -> None:
        locale.setlocale(locale.LC_ALL, "")

        def _main(stdscr: curses.window) -> None:
            curses.curs_set(1)
            stdscr.timeout(50)  # 50ms 轮询刷新流式输出，不阻塞用户输入
            colors = self._init_colors()
            self._render(stdscr, colors)

            while self.running_ui:
                dirty = self._consume_events()
                try:
                    key = stdscr.get_wch()
                except curses.error:
                    key = None

                if key is not None:
                    dirty = True
                    if key in ("\n", "\r", curses.KEY_ENTER):
                        line = "".join(self.input_buffer)
                        self.input_buffer.clear()
                        self._handle_submit(line)
                    elif key in ("\x7f", "\b", curses.KEY_BACKSPACE):
                        if self.input_buffer:
                            self.input_buffer.pop()
                    elif key == "\x1b":  # Esc 中止
                        self.agent.abort()
                    elif key == curses.KEY_PPAGE or key == curses.KEY_UP:
                        self.scroll_offset += 3
                    elif key == curses.KEY_NPAGE or key == curses.KEY_DOWN:
                        self.scroll_offset = max(0, self.scroll_offset - 3)
                    elif key == curses.KEY_RESIZE:
                        pass
                    elif isinstance(key, str) and key.isprintable():
                        self.input_buffer.append(key)

                if dirty:
                    self._render(stdscr, colors)

        curses.wrapper(_main)


def run_plain(agent: AgentLoop, single_prompt: str | None = None) -> None:
    """纯标准输入输出模式：便于单次测试、管道运行或不支持 curses 的终端调试。"""
    current_stream = {"kind": None}

    def approve_in_terminal(request: ApprovalRequest) -> None:
        print(f"\n[工具审批 #{request.id}]\n{request.description}\n允许本次？[y/N] ", end="", flush=True)
        try:
            ready, _, _ = select.select([sys.stdin], [], [], request.remaining)
            if ready:
                answer = sys.stdin.readline().strip().lower()
                request.respond("approved" if answer in {"y", "yes"} else "denied")
            else:
                print("\n[审批超时]", flush=True)
        except (KeyboardInterrupt, OSError, ValueError):
            request.respond("cancelled")
            agent.abort()

    if sys.stdin.isatty() and sys.stdout.isatty():
        agent.executor.on_approval = approve_in_terminal

    def on_event(event: AgentEvent) -> None:
        t = event.type
        d = event.data

        def _finish_stream() -> None:
            if current_stream["kind"] is not None:
                print(flush=True)
                current_stream["kind"] = None

        if t == "reasoning_delta":
            if current_stream["kind"] != "reasoning":
                _finish_stream()
                print("\n[思考] ", end="", flush=True)
                current_stream["kind"] = "reasoning"
            print(d["delta"], end="", flush=True)
        elif t == "text_delta":
            if current_stream["kind"] != "text":
                _finish_stream()
                print("\n[助手] ", end="", flush=True)
                current_stream["kind"] = "text"
            print(d["delta"], end="", flush=True)
        elif t == "tool_delta":
            _finish_stream()
            print(
                f"[工具增量] added={d['added']} removed={d['removed']}",
                flush=True,
            )
        elif t == "tool_start":
            _finish_stream()
            print(f"\n[工具调用] {d['name']}({d['arguments']})", flush=True)
        elif t == "tool_end":
            status = "失败" if d.get("is_error") else "完成"
            print(f"[工具{status}] {d['name']}:\n{d['content']}", flush=True)
        elif t in ("error", "aborted"):
            _finish_stream()
            print(f"\n[{t}] {d.get('message') or d.get('reason', '')}", flush=True)
        elif t == "agent_end":
            _finish_stream()

    agent.subscribe(on_event)

    if single_prompt is not None:
        agent.run(single_prompt)
        return

    print("Mini Coding Agent (--plain 模式，输入 /exit 退出)", flush=True)
    while True:
        try:
            user_input = input("\nyou> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n已退出。")
            break
        if not user_input:
            continue
        if user_input in ("/exit", "/quit"):
            break
        if user_input == "/clear":
            agent.reset()
            print("上下文已清空。")
            continue
        agent.run(user_input)


def run_ui(agent: AgentLoop, model_name: str, plain: bool = False, prompt: str | None = None) -> None:
    """根据运行环境与参数选择 curses TUI 或纯文本模式。"""
    if plain or prompt is not None or not (sys.stdin.isatty() and sys.stdout.isatty()):
        run_plain(agent, single_prompt=prompt)
    else:
        MiniTUI(agent, model_name=model_name).run()
