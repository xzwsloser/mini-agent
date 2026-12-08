# Agent Loop Design
> Human
Mini Coding Agent Loop 目前需要实现如下部分:
- 支持 DeepSeek V4.1 Flash API Key ( API_KEY 写入环境变量 )，需要争取处理 通过 API 发送 Prompt -> LLM -> 流式返回 -> 结构收集解析的部分
- 上下文维护以及消息类型定义 ( 需要定义 SystemMessage、UserMessage、AIMessage 等类型的消息，同时在和 LLM 交互过程中可以正确组织上下文 )
- Agent Loop 需要支持 Steering / Follup 双队列形式
- 简易 TUI 设计 ( 可以放在单文件，例如 ui.py 中, 需要支持 LLM 流式输出显示，插话以及多轮会话 )
- 初版工具设计可以比较简易 ( 只需要一个工具作为验证即可, 例如 bash / ls 这类工具 )
- 会话管理暂时不用管( Session、Context 落盘暂时不需要管 )

Mini Coding Agent 整体架构图: 
![img1](../../images/img1.png)

---

> gemini
> 在正式编写代码之前，对照架构图与 DeepSeek OpenAI 兼容协议，梳理了以下可以优化与补充的设计点（保持 V1 极简、高可读性的前提下）：
>
> 1. **控制流与流程图补全**
>    - **补全“无 tool calls”分支**：图中 `<是否存在 tool calls?>` 为 `N` 时，应先检查 Steering 队列，再流向 `<FollowUp 队列是否为空?>`（两者皆空才进入 `Loop End`）。
>    - **明确 `<工具调用是否全部结束?>` 的语义**：对标 Pi，这里不是判断工具是否全部成功（单个工具失败也应把 `is_error=True` 的结果回填给 LLM 自我纠偏），而是判断是否整批工具都显式要求提前终止（`terminate=True`）；普通工具执行完走 `N` 分支，将 `ToolMessage` 追加进上下文并进入下一个 Turn。
>    - **增加安全熔断**：
>      - `finish_reason == "length"`：输出被 token 上限截断时，整批拒执残缺参数的 tool calls，并生成错误 `ToolMessage` 让模型重试；
>      - `max_turns` 硬上限（如默认 20 轮）：避免模型陷入工具报错死循环。
>
> 2. **消息模型与 DeepSeek 协议关键细节**
>    - **补齐工具闭环消息类型**：除 `SystemMessage`、`UserMessage`、`AIMessage` 外，还需定义 `ToolCall` 与 `ToolMessage`（保证每条 `tool_call` 1:1 匹配一条 `ToolMessage`，避免下次请求报 400）。
>    - **DeepSeek V4.1 Flash（`deepseek-flash`）协议适配**：
>      - Base URL 为 `https://api.deepseek.com`，模型参数为 `deepseek-flash`（通过环境变量可覆盖）。
>      - 支持流式 SSE 解析三类增量：`delta.reasoning_content`（思考流）、`delta.content`（正文流）、`delta.tool_calls`（按 `index` 逐片拼接 `id` / `name` / `arguments`）。
>      - **多轮关键约束**：当启用 `tools` 且开启思考模式（`thinking: {type: "enabled"}`）时，历史中的 `AIMessage` 必须完整保留并回传 `reasoning_content`，否则 DeepSeek API 会返回 `400 Bad Request`。
>
> 3. **工具增量记录（Tool Delta）的 V1 极简实现**
>    - 保留 `declare_tool_changes()` 独立步骤：比对当前可执行工具集与历史已声明集合，将 `tools_added / tools_removed` 增量记录到 `SessionContext` 中，保留学习价值与后续扩展点。
>    - 在发送给 OpenAI Chat Completions 协议时，由 LLM 适配层将当前生效工具集按名称确定性排序后写入请求体 `tools` 字段（等价于 Pi 的 `collapseSystemMessages` 兼容路径），同时保持系统提示词前缀固定以提升 KV-Cache 命中率。
>
> 4. **双队列（Steering / FollowUp）与并发交互**
>    - 底层使用线程安全队列（支持 `steer()` 轮间纠偏与 `follow_up()` 收尾续跑），并引入 `Event` 事件流（`text_delta` / `reasoning_delta` / `tool_start` / `tool_end` / `turn_end` / `agent_end` / `error`）彻底解耦 Agent Loop 内核与 `ui.py`。
>    - TUI 中建议约定交互指令：运行中直接输入（或 `/steer <内容>`）进入 Steering 队列；`/follow <内容>` 进入 FollowUp 队列；`/abort` 中止当前运行；空闲时直接输入启动新一轮对话。
>
> 5. **极简工程与安全边界**
>    - **零外部依赖优先**：当前环境为 Python 3.14，直接使用标准库（`urllib.request` 处理 OpenAI SSE 流、`dataclasses` 定义类型、`subprocess` 实现极简 `bash` 工具、`threading` + `queue` 管理双队列、`curses` 实现简易分屏 TUI + 纯文本 fallback）即可运行，代码短小透明，最利于看清 Agent Harness 底层机制。
>    - **工具基础护栏**：初版提供 1 个 `bash` 工具即可验证闭环，加上命令超时（如 30s）与输出截断（防撑爆上下文）。
>    - **密钥安全**：代码中绝不硬编码 API Key，仅从环境变量 `DEEPSEEK_API_KEY`（及被 `.gitignore` 忽略的本地 `.env`）读取。
