Hooks Design
> Human
Mini Coding Agent Hooks 只需要实现四个 Hooks 简单覆盖 Agent Loop 全流程
Mini Coding Agent Hooks 需要实现:
- UserPromptSubmit: 用户输入 Prompt 之后，调用 LLM 之前，用于上下文信息注入
- PreToolUse: Tool Call 之前，用于校验工具权限等操作
- PostToolUse: Tool Call 之后，用于处理 Tool Call 返回信息
- Stop: 用于本轮会话结束时
- Hooks 注册、管理函数等

Mini Coding Agent Hooks 设计:
![img4](../images/img4.png)

> gpt
>
> V1 用进程内的 Python 回调。四组回调通过 `agent.hooks` 注册、列举和注销，按注册顺序执行。同组名称唯一，派发读取注册快照。工具并行时，不同调用的 hook 可以并发，同一调用的 hook 保持顺序。
>
> | Hook | 执行边界与返回值 |
> | --- | --- |
> | `UserPromptSubmit` | 普通用户输入、Steering 和 FollowUp 各自在首次交给模型前触发一次。返回的补充文本以用户角色附在该条消息后，随历史保留，工具续轮复用已有上下文。 |
> | `PreToolUse` | 工具存在、参数校验通过后执行。收到工具名称、调用 ID 和独立的参数副本，返回拒绝原因即可阻止调用。拒绝结果与原调用 ID 配对，并回传给模型。其后的内置权限、审批和沙箱仍决定可用能力。 |
> | `PostToolUse` | 已通过权限判定并交给执行器的工具返回或抛出执行错误后触发。后一个回调收到前一个回调处理过的文本，最终结果再走统一截断。调用 ID、错误标记和终止标记由工具管线维护。 |
> | `Stop` | 每次 `AgentLoop.run()` 结束时触发一次，收到原始查询、执行轮数和终止状态。普通结束会等 FollowUp 消费完毕，主动中止、达到轮数上限和异常退出也进入 `Stop`。 |
>
> `PreToolUse` 回调抛出异常时阻止该次工具调用。其余三个 hook 的回调异常记录日志，保留已有数据并继续执行后续回调。
>
> 例如，在创建 `agent` 后登记一个只为普通用户输入补充上下文的回调：
>
> ```python
> def project_context(event):
>     if event.source == "user":
>         return "变更后运行 Python 单元测试。"
>     return None
>
> agent.hooks.user_prompt_submit.register("project-context", project_context)
> agent.hooks.user_prompt_submit.list_names()
> agent.hooks.user_prompt_submit.unregister("project-context")
> ```
