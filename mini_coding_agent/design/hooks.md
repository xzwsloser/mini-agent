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
