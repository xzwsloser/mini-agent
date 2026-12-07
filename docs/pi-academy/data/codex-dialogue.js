window.__CODEX_DIALOGUE__ = {
  meta: {
    model: 'OpenAI Codex CLI (gpt-6.1-terra, high reasoning)',
    baselineCommit: 'c61040c273f36951e1df3fdd4338d6fc41239427',
    scope: '只读深度审计 12 个核心源码模块，与 Antigravity 联合架构思辨',
    imagesGeneratedByCodex: [
      { file: 'assets/images/gpt/gpt-01-harness-os.png', title: 'Agent = LLM CPU + Context RAM + Harness OS Kernel' },
      { file: 'assets/images/gpt/gpt-02-context-iceberg.png', title: 'Context Engineering & KV-Cache Iceberg' },
      { file: 'assets/images/gpt/gpt-03-single-vs-multi.png', title: 'Single-Spine Shared Context vs Isolated Subagent Compression' },
      { file: 'assets/images/gpt/gpt-04-durable-timeline.png', title: 'Durable Execution: Checkpoints, Parks & Forked Timelines' },
      { file: 'assets/images/gpt/gpt-05-dual-loop.png', title: 'Pi AgentLoop Dual-Cycle State Machine' }
    ],
    imagesGeneratedByNanoBanana: [
      { file: 'assets/images/nanobanana/nb-02-transcript-delta.jpg', title: 'Transcript Delta Replay & KV-Cache Preservation' },
      { file: 'assets/images/nanobanana/nb-03-aci-codemode.jpg', title: 'ACI Safety Funnel & QuickJS-WASM CodeMode Sandbox' },
      { file: 'assets/images/nanobanana/nb-04-session-dag.jpg', title: 'JSONL v3 Tree DAG & Compaction Projection' }
    ]
  },
  collaborationSplit: [
    {
      role: 'Antigravity (总架构师 & 平台构建者)',
      color: 'cyan',
      responsibilities: [
        '精读 10 篇经典论文与前沿工程博客（Lilian Weng / CoALA / MemGPT / SWE-agent / CodeAct / Anthropic / Manus / Cognition / Pi），提炼第一性原理谱系；',
        '全量拆解 Pi 12 个 Package（3,446 文件）的跨层依赖与核心不变量，构建纯静态可离线源码分片索引；',
        '设计交互式 SVG / Mermaid 状态机与 2 个可单步运行的仿真器（AgentLoop 双队列调试器 + JSONL DAG 压缩投影沙盘）；',
        '调用 Nano Banana (image-generator) 绘制 3 张技术机制蓝图，并统筹前端 Web 工作台与 GitHub Pages 交付。'
      ]
    },
    {
      role: 'OpenAI Codex (独立架构评审员 & GPT Image 生图引擎)',
      color: 'amber',
      responsibilities: [
        '在只读沙箱中独立审计 Pi 核心源码（agent-loop.ts, transcript.ts, streaming-json.ts, session-manager.ts, compaction.ts, codemode, tool-search, durable/scheduler.ts），输出 426 行批判性架构讨论报告；',
        '专门纠偏工程中常见的三大过度解读：① LangGraph 同样支持有环状态图而非纯 DAG；② JSONL 会话是单 parentId 树而非任意多父合并图；③ Durable 恢复不等于外部副作用恰好一次执行；',
        '调用内置 image_gen (GPT Image) 生成 4 张高审美黑曜石蓝图概念海报；',
        '提出 P0–P2 五项可量化对比实验方案，用于后续验证 KV-Cache 命中率、length 拒执与持久崩溃恢复。'
      ]
    }
  ],
  antiMyths: [
    {
      myth: '误区 1：LangGraph 只能编排无环 DAG，不如 Loop 灵活',
      truth: 'LangGraph 原生支持带环状态图（Cyclic StateGraph）。真正的架构分水岭不是“有环 vs 无环”，而是控制权归属：隐式循环（控制流围绕 Turn 与队列演化，适合开放式代码探索） vs 显式状态图（节点、边、审批与等待边界集中静态可见）。',
      source: { file: 'packages/agent/src/agent-loop.ts', lines: [172, 330] }
    },
    {
      myth: '误区 2：SystemMessage 增量记录 = 线上 KV-Cache 必定 100% 命中',
      truth: '逻辑可重放不等于线上服务端缓存必命中。resolveTranscriptTools() 区分 none / additions / changes 三种传输能力：仅当 Provider 原生支持对话中段 tool_addition/removal（如 Anthropic 特定路径）时才保住前缀；不支持的 Provider 必须 collapseSystemMessages() 回开头。',
      source: { file: 'packages/ai/src/utils/transcript.ts', lines: [108, 120] }
    },
    {
      myth: '误区 3：StreamingJsonParser 抢救出来的半成品对象会直接用来执行工具',
      truth: 'StreamingJsonParser 仅用于 UI 增量预览（带 Credit 摊还控制拷贝成本）；最终执行前 ToolCallArgumentsStream.finish() 会用完整原始文本重新走 parseToolCallArguments()，无法解析则标记 argumentsError 并被 validateToolArguments() 拦截，且 stopReason==="length" 时整批拒执。',
      source: { file: 'packages/ai/src/utils/streaming-json.ts', lines: [452, 500] }
    },
    {
      myth: '误区 4：pi-durable 崩溃恢复 = 外部 API / 文件系统具备 Exactly-Once 语义',
      truth: 'TaskScheduler.open() 重启时把残留 running 任务重置为 pending 重新调度，只保证了控制面状态不丢失。外部副作用（发 HTTP 请求、写磁盘）如果在“调用成功但尚未提交状态”之间崩溃，重跑仍会重复触发，必须配合幂等键或外部状态核验。',
      source: { file: 'packages/durable/src/harness/scheduler.ts', lines: [1431, 1457] }
    }
  ],
  topics: [
    {
      id: 'topic-1',
      title: '议题一 · 双层 Loop 控制流 vs 显式状态图（LangGraph）的本质权衡',
      question: '为什么 Coding Agent 更偏好 Pi 这种“followUp 外循环 + steering/toolCalls 内循环”，而不是把一切拆成显式状态机节点？',
      antigravityView: 'Coding 任务本质上是高度路径依赖的开放式探索：下一秒要读哪个文件、跑哪条测试、是否回退，完全取决于刚返回的 ToolResult。如果强行用静态节点预建模，最终图会退化成一个“万能 Agent 节点 + 自环边”，反而白白承担图版本迁移与节点状态序列化成本。Pi 把控制流收口在 runLoop() 与几个清晰边界钩子（prepareNextTurn / prepareRequest / finishTurn），让上下文连续性天然成立。',
      codexView: '同意局部探索用 Loop，但必须指出两个关键边界：① Steering 是“回合边界介入”，不是任意时刻抢占（飞行中的模型流或工具调用需要独立 AbortSignal 才能取消）；② 模型一次发出两个工具调用不代表它们真正无数据竞争，executionMode 与 withFileMutationQueue 只是局部约束，对于“并行检查三子系统、任一失败即全部取消”的硬编排逻辑，仍需类似 pi-durable TaskScheduler 的显式任务图。',
      consensus: '局部探索走隐式 Loop（保留连续上下文），长时等待/扇出扇入/失败级联走显式任务状态（pi-durable）。两者分层正交，而非互相取代。',
      evidence: [
        { file: 'packages/agent/src/agent-loop.ts', lines: [172, 330], label: 'runLoop 双层循环与边界' },
        { file: 'packages/agent/src/agent.ts', lines: [307, 420], label: 'steer / followUp / continue' }
      ]
    },
    {
      id: 'topic-2',
      title: '议题二 · SystemMessage 增量重放如何破解 KV-Cache 悖论',
      question: 'Manus 强调“绝对不要修改 Prompt 头部哪怕一个 Token”，那工具动态加载（tool-search）与状态更新如何不击穿缓存？',
      antigravityView: 'Pi 的设计非常精妙：transcript.ts 把系统指令和工具集变成了 Append-Only 日志里的事件！每次 tool-search 激活新工具或系统段落变更时，declareToolChanges() 不去篡改第 0 条 SystemMessage，而是在当前消息尾部追加一条增量 SystemMessage（只写 toolsAdded / toolsRemoved / sections patch）。只要底层模型或适配器能原地消费（如 Anthropic 的 tool_addition），前面所有对话历史 KV-Cache 100% 锁死复用。',
      codexView: '工程上极其优雅，但阅读源码时要警惕“逻辑可重放 ≠ 线上缓存必命中”：① resolveTranscript() 遇到不支持中段 SystemMessage 的 Provider 时会调用 collapseSystemMessages() 把变化折叠回消息头部，立刻重算前缀；② declarationsEqual() 通过 JSON.stringify 对比工具声明，工具集极大且高频切换时有序列化开销；③ 每次 Compaction 本身就会建立新边界，压缩后不能指望旧前缀继续复用。',
      consensus: 'Pi 用统一的数据模型同时表达了“理想增量路径”与“向下兼容折叠路径”，把决定权干净地交给 Provider 能力矩阵（resolveTranscriptTools）。',
      evidence: [
        { file: 'packages/ai/src/utils/transcript.ts', lines: [57, 120], label: 'getCurrentTools & resolveTranscript' },
        { file: 'packages/agent/src/agent-loop.ts', lines: [342, 384], label: 'declareToolChanges' }
      ]
    },
    {
      id: 'topic-3',
      title: '议题三 · JSONL v3 会话树 + FileOps 账本 vs MemGPT 虚拟内存',
      question: '为什么现代 Coding Agent（Pi / Claude Code）大多放弃了 MemGPT 式向量库自动换页，转而采用树状日志 + 结构化压缩？',
      antigravityView: 'MemGPT 借用 OS 虚拟内存隐喻，但在文本世界存在“页错误（Page Fault）语义不可靠”的致命伤——向量检索常漏召回精准符号名或拉回过期文件内容。Pi 的 session-manager.ts 把所有事件写成只追加的 JSONL v3 单父节点树（id/parentId），随时可无损 branch()；真正塞进窗口的只是 buildSessionProjection() 的投影视图。同时 extractFileOperations() 跨多轮压缩持久化 readFiles/modifiedFiles，确保模型永远记得“自己曾经看过、改过哪些文件”。',
      codexView: '切中要害，但要清醒认识 Pi 当前方案的局限：它是“事件历史 + 有损工作集投影”，不是透明分页。FileOperations 账本从 assistant 调用参数提取，无法证明写入成功，也不覆盖任意 bash 脚本或外部进程改写的文件。如果以后要增强超长任务记忆，优先方向不是上盲目自动向量记忆，而是“可验证证据索引”（记录 entry ID、文件版本/哈希，区分事实与假设）。',
      consensus: '工作集靠确定性投影 + 跨代 FileOps 账本，冷记忆靠文件系统按需重读与分支摘要（BranchSummaryEntry），比不透明的向量换页更适合严谨的代码工程。',
      evidence: [
        { file: 'packages/coding-agent/src/core/session-manager.ts', lines: [476, 576], label: 'buildSessionProjection 投影视图' },
        { file: 'packages/coding-agent/src/core/compaction/compaction.ts', lines: [60, 88], label: 'extractFileOperations 跨代账本' }
      ]
    },
    {
      id: 'topic-4',
      title: '议题四 · 流式 JSON 抢救与 stopReason==="length" 整批拒执的安全耦合',
      question: '流式输出工具参数时既想让 UI 实时渲染进度，又怕残缺参数引发灾难性误删改，Pi 是如何拆解这两者边界的？',
      antigravityView: 'Pi 严格划分了“预览态”和“执行态”：streaming-json.ts 的 StreamingJsonParser 通过单遍状态机与 Credit 摊还机制（O(N) 复杂度）给 TUI/Web 提供流畅的半成品对象预览；一旦流结束，ToolCallArgumentsStream.finish() 抛弃预览状态，重新对原始文本做权威 JSON 解析，并交由 TypeBox 做 Schema 校验。最绝的是 agent-loop.ts L276：只要 assistant 回复以 stopReason === "length" 结束，哪怕前面几个工具调用 JSON 语法完美，也全部走 failToolCallsFromTruncatedMessage() 拒执。',
      codexView: '为什么不能放行“前几个合法工具”？因为模型原本可能计划输出两个配套动作（例如先备份再覆写，或成对修改接口与调用方），token 在半途截断意味着整批意图的完整性无法被局部语法闭合所证明。这里也提醒一个安全细节：这套防线依赖服务端正确上报 length 原因；同时若 agent-loop.ts 注释里还残留“best-effort salvage”旧表述，读代码时务必以实际调用链 finish() -> parseToolCallArguments() 为准。',
      consensus: '预览宽容（O(N) 增量展示）与执行严苛（完整解析 + Schema 校验 + length 整批熔断）必须物理隔离，绝不能共用同一份半成品状态。',
      evidence: [
        { file: 'packages/ai/src/utils/streaming-json.ts', lines: [127, 155], label: 'Credit 摊还快照' },
        { file: 'packages/agent/src/agent-loop.ts', lines: [272, 287], label: 'length 截断整批拒执' }
      ]
    },
    {
      id: 'topic-5',
      title: '议题五 · JSON Tool Calling vs QuickJS-WASM CodeMode vs Tool Search',
      question: '什么时候该用传统 JSON 工具调用，什么时候切到 CodeAct (codemode)，tool-search 又解决什么维度的问题？',
      antigravityView: '三者解决的不是同一个维度的痛点：JSON Tool Calling 是标准原子交互；tool-search 解决的是“工具目录爆炸（几百个 MCP 工具撑爆初始上下文与稀释注意力）”，用 BM25 按需激活再靠 declareToolChanges 增量宣布；而 codemode 解决的是“多步数据过滤/聚合引发的频繁 LLM 往返与中间结果污染上下文”，把工具 Schema 编译成 TS 声明让模型写一段 JS 在 QuickJS-WASM 里一次跑完。',
      codexView: '非常赞同正交分层，并补充一条核心安全铁律：codemode 运行在无 FS/网络的 QuickJS-WASM 沙箱中，并不意味着它没有副作用！因为沙箱内的 tools.xxx() 会通过 ctx.executeTool() 回调宿主真实工具（如 bash/edit）。因此权限门禁（beforeToolCall）必须死守在每一次宿主嵌套调用的入口，而不能因为外层包了 WASM 就放松检查；此外脚本中途超时无法自动回滚已发出的并行写操作。',
      consensus: '默认原子操作走 JSON Calling；工具超过几十个且稀疏使用时加 tool-search；批量查询/循环聚合且中间结果无需模型逐条判断时上 codemode，且宿主入口必须逐次鉴权。',
      evidence: [
        { file: 'packages/coding-agent/src/extensions/codemode/tool.ts', lines: [370, 440], label: 'codemode 暴露与约束文法' },
        { file: 'packages/coding-agent/src/extensions/tool-search/tool.ts', lines: [213, 314], label: 'BM25 检索与动态激活' }
      ]
    },
    {
      id: 'topic-6',
      title: '议题六 · Cognition《Don\'t Build Multi-Agents》vs Anthropic 多子代理研究系统',
      question: '业界两大顶尖团队给出截然相反的建议，Pi 源码是如何把单主线与多任务协作统一起来的？',
      antigravityView: '关键在于“任务是否共享可变工作区与强隐式上下文”。编码改代码任务高度耦合，强行拆给多个互相看不见历史决策的子代理必定冲突——所以 pi-coding-agent 坚持极简的单主线 AgentSession + Steering/FollowUp。而当面对长时异步等待（如审批、定时）、崩溃恢复或真正独立的研究子任务时，Pi 把重型多任务能力抽离到独立包 pi-durable：用 TaskScheduler 所有权树、Group Commit Decision Region 乐观锁、Park 挂起与 Fork 会话分支来提供工业级控制面。',
      codexView: '我总结成一句话准则：“决策连续性优先；只有当任务边界、输入契约、结果汇聚成本足够清晰时，才引入并行子代理。”同时提醒 pi-durable 用户不要被“持久化”误导：Conversation.fork() 分叉的是对话历史而不是文件系统（沙箱隔离另算）；进程内 withFileMutationQueue 锁不住跨进程或任意 bash 写入；主 Agent 仍然必须对子任务结论的冲突整合与最终正确性负全责。',
      consensus: '研究型扇出（只读检索 + 结构化压缩汇总）适合子代理/并行任务；共享状态修改（多文件协同重构）坚守单主线决策脊柱或严格隔离工作区。',
      evidence: [
        { file: 'packages/durable/src/harness/scheduler.ts', lines: [1431, 1457], label: 'Decision Region 读集校验' },
        { file: 'packages/durable/src/harness/parks.ts', lines: [1, 60], label: 'Park 挂起与防伪造保护' }
      ]
    }
  ],
  experiments: [
    { priority: 'P0', name: '多 Provider 动态工具增删与同名重定义', target: '对比请求头字节差异、服务端 cache_read_input_tokens 与折叠前后语义一致性' },
    { priority: 'P0', name: 'stopReason==="length" 与非法 JSON 参数混合批次测试', target: '断言底层工具真实执行次数严格为 0，绝不因局部闭合引发副作用' },
    { priority: 'P1', name: '超长会话连续 3 轮 Compaction + 分支切换召回评测', target: '衡量关键文件路径、用户约束与历史决策的保留率及二次压缩漂移' },
    { priority: 'P1', name: 'pi-durable 外部调用前后注入进程崩溃（SIGKILL）', target: '验证 open() 重置 running -> pending 后的幂等键防护与重复副作用边界' },
    { priority: 'P2', name: 'JSON Tool Calling vs CodeMode vs Tool-Search 同任务基准', target: '定量对比模型往返轮数、总耗时、Token 消耗与部分失败恢复难度' }
  ]
};
