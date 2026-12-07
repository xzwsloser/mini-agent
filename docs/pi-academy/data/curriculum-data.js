window.__CURRICULUM_DATA__ = {
  studyPlan: [
    {
      phase: '上午 · 建立第一性原理与控制流心智',
      time: '09:00 – 12:00',
      focus: '经典文献 01–06 + 架构精讲第 01–03 讲 + AgentLoop 仿真器',
      goals: [
        '理解 Agent = LLM CPU + Context RAM + ACI Syscall + Harness OS Kernel 的本质映射；',
        '彻底区分 Workflow（代码硬编排）与 Agent（模型自主定下一步）的边界；',
        '跑通 AgentLoop 仿真器并对照 packages/agent/src/agent-loop.ts 读懂双层循环与 stopReason==="length" 整批拒执；',
        '读懂 transcript.ts 如何用追加式 SystemMessage Delta 同时保住 KV-Cache 前缀与动态工具切换。'
      ]
    },
    {
      phase: '下午 · 吃透记忆投影、ACI 工具护栏与 CodeMode',
      time: '14:00 – 17:30',
      focus: '经典文献 07–10 + 架构精讲第 04–07 讲 + 会话 DAG 沙盘',
      goals: [
        '对比 MemGPT 虚拟内存与 Pi 的 JSONL v3 单父树 + buildSessionProjection + FileOps 跨代账本；',
        '实操会话 DAG 沙盘，观察 Compaction 如何保护 toolResult 不被劈开及 isSplitTurn 双段摘要；',
        '深入 edit-diff.ts 模糊匹配、withFileMutationQueue 为什么不能在 abort 时提前放锁；',
        '掌握 CodeAct (QuickJS-WASM) 与 BM25 tool-search 如何共同解决多轮往返与工具爆炸。'
      ]
    },
    {
      phase: '晚上 · 持久执行、多 Agent 辩证法与评测闭环',
      time: '19:30 – 21:30',
      focus: 'Codex 深度圆桌 + 架构精讲第 08–10 讲 + 5 条全链路源码追踪',
      goals: [
        '用 Cognition《Don\'t Build Multi-Agents》与 Anthropic 多子代理研究系统对照 pi-durable 的 TaskScheduler；',
        '理解 Group Commit 下的 Decision Region 乐观读集门控与 Park 挂起防伪造保护；',
        '通过源码阅读器完整跟读 5 条端到端调用链，并自测 15 条生产级 Agent 设计铁律。'
      ]
    }
  ],

  literature: [
    {
      id: 'lit-weng',
      year: '2023.06',
      tag: '奠基综述',
      title: 'LLM Powered Autonomous Agents',
      authors: 'Lilian Weng (OpenAI)',
      coreQuestion: '如何把无状态自回归语言模型系统性地抽象为可自主解决复杂任务的智能体？',
      mechanism: '首次提出行业经典三支柱公式：Agent = LLM (Brain) + Planning (CoT/ToT 子目标分解与自我反思) + Memory (短期上下文窗口 + 长期向量外存) + Tool Use (外部 API 扩展参数空间边界)。',
      limitation: '早期把重心放在纯提示词分解（如 ToT 搜索）和通用向量记忆（Vector RAG），低估了真实工程中上下文腐化（Context Rot）、工具接口设计（ACI）和 KV-Cache 成本的主导地位。',
      piMapping: 'Pi 继承了“LLM 为核、外围构建记忆与工具系统”的骨架，但用工程化确定性（JSONL DAG + 50KB 截断 + FileOps 账本）替代了脆弱的 ToT 与盲目向量记忆。',
      sources: [
        { file: 'packages/agent/src/agent.ts', lines: [194, 263], label: 'Agent 状态壳三要素整合' }
      ]
    },
    {
      id: 'lit-react',
      year: '2022 / 2023',
      tag: '控制流原语',
      title: 'ReAct & Reflexion: 推理与行动交织及语言强化反思',
      authors: 'Shunyu Yao et al. (ICLR 2023) / Noah Shinn et al. (NeurIPS 2023)',
      coreQuestion: '为什么不能让模型一次性规划完所有步骤（Open-Loop），而必须交替产生 Thought → Action → Observation？',
      mechanism: 'ReAct 将内部推理轨迹（Thought）与外部环境交互（Action/Observation）交织进同一上下文流，使模型能基于实时观察纠偏（Grounded Reasoning）；Reflexion 进一步在任务失败后生成语言级自我批评（Verbal Reinforcement）存入片段记忆用于下次尝试。',
      limitation: '原始 ReAct 用正则解析文本前缀 Thought:/Action:，格式脆弱且无法并发执行多个工具；Reflexion 依赖显式多轮重跑，成本高昂。',
      piMapping: 'Pi 用结构化 ToolCall + Thinking 块取代脆弱文本正则，在 runLoop() 内层循环实现多工具并发（executeToolCallsParallel）并将错误工具输出保留在轨迹中形成在线微反思。',
      sources: [
        { file: 'packages/agent/src/agent-loop.ts', lines: [267, 296], label: 'ToolCall -> Execute -> ToolResult 闭环' }
      ]
    },
    {
      id: 'lit-coala',
      year: '2024',
      tag: '认知架构',
      title: 'CoALA: Cognitive Architectures for Language Agents',
      authors: 'Theodore R. Sumers, Shunyu Yao, Karthik Narasimhan, Thomas L. Griffiths (TMLR 2024)',
      coreQuestion: '如何用认知科学统一“工作记忆、长期记忆、外部工具和内部推理”的术语混乱？',
      mechanism: '将 Agent 记忆严格划分为四大类：① Working Memory（当前 Prompt 上下文窗口）；② Episodic Memory（过往交互轨迹/经验）；③ Semantic Memory（外部结构化事实/项目知识）；④ Procedural Memory（内化在权重或系统提示/代码技能中的操作规程）。同时将动作空间分为 External Actions（改变环境）与 Internal Actions（检索/推理/学习）。',
      limitation: '属于描述性宏观分类框架，未规定具体如何解决内存换入时的缓存失效与并发安全边界。',
      piMapping: 'Pi 给出了 CoALA 的最简工程对应：Working = SessionProjection，Episodic = JSONL v3 会话树 + BranchSummary，Semantic = 文件系统 + FileOps 账本 + AGENTS.md，Procedural = SystemPromptSections + SKILL.md。',
      sources: [
        { file: 'packages/coding-agent/src/core/session-manager.ts', lines: [546, 576], label: 'buildSessionProjection 工作记忆投影' },
        { file: 'packages/coding-agent/src/core/skills.ts', lines: [67, 119], label: 'Procedural 技能规范' }
      ]
    },
    {
      id: 'lit-memgpt',
      year: '2023.10',
      tag: 'OS 虚拟内存',
      title: 'MemGPT: Towards LLMs as Operating Systems',
      authors: 'Charles Packer et al. (UC Berkeley)',
      coreQuestion: '当对话长度突破固定 Context Window 上限时，能否像操作系统管理物理内存一样实现“虚拟上下文分页”？',
      mechanism: '把 Context Window 比作受限 RAM，外部向量/关系数据库比作 Disk；设计 Heartbeat 机制与专用内存函数（core_memory_replace / archival_memory_search），允许 LLM 自主把不常用记忆页“换出（Page Out）”并在需要时“换入（Page In）”。',
      limitation: '正如 Codex 评审指出的本质边界：文本语义检索不像硬件页表那样具备精确地址映射（Page Fault 极易漏召回关键变量名或拉回过期文件），且模型频繁自发调用内存管理函数会打断任务主线并不断改写系统区破坏 KV-Cache。',
      piMapping: 'Pi 刻意舍弃“不透明向量换页”，采用确定性“只追加 JSONL 日志 + 阈值触发结构化 Compaction + 跨代 FileOperations 路径账本 + 文件系统按需重读”，让工作集完全可审计。',
      sources: [
        { file: 'packages/coding-agent/src/core/compaction/compaction.ts', lines: [60, 88], label: 'extractFileOperations 跨代路径记忆' }
      ]
    },
    {
      id: 'lit-swe-agent',
      year: '2024.05',
      tag: 'ACI 接口工程',
      title: 'SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering',
      authors: 'John Yang et al. (Princeton, NeurIPS 2024)',
      coreQuestion: '为什么直接给 LLM 扔一个原始 Linux Bash Shell 效果往往不如预期？',
      mechanism: '正式提出 ACI（Agent-Computer Interface，类比 HCI 人机交互）：为模型量身定做“容错、低噪音、信息密度高”的计算机交互界面——例如带行号分页的文件视图、带语法校验的编辑反馈、自动折叠冗长栈跟踪，实验证明好 ACI 带来的解决率提升甚至超越换模型本身。',
      limitation: '过度定制专用编辑命令有时会与模型在预训练阶段熟悉的通用 Shell/Diff 习惯冲突。',
      piMapping: 'Pi 的 tools/ 是极致的 ACI 典范：read.ts 流式行分页、truncate.ts 双上限（2000行/50KB）保护、edit-diff.ts 容忍空白/智能引号偏差且只回传 32 行局部 Diff、bash.ts 溢出自动转储临时文件。',
      sources: [
        { file: 'packages/coding-agent/src/core/tools/edit-diff.ts', lines: [343, 406], label: '模糊匹配与统一 Diff 反馈' },
        { file: 'packages/coding-agent/src/core/tools/truncate.ts', lines: [11, 105], label: '2000行/50KB 双上限截断' }
      ]
    },
    {
      id: 'lit-codeact',
      year: '2024.02',
      tag: '动作空间演化',
      title: 'CodeAct: Executable Code Actions Elicit Better LLM Agents',
      authors: 'Xingyao Wang et al. (ICML 2024)',
      coreQuestion: '面对需要循环、条件分支、中间数据过滤与多工具组合的任务，单步 JSON Tool Calling 为何效率极低？',
      mechanism: '证明让 LLM 直接输出可执行代码（Code as Action）可以利用语言原生的控制流、变量暂存与异常处理，将 N 次串行往返压缩为 1 次执行，且仅把最终聚合结果回传给上下文，大幅提高复杂任务成功率（最高提升 >20%）。',
      limitation: '若直接在宿主环境 exec 代码存在严重安全沙箱与原型污染风险，且海量内部工具缺乏类型引导时模型容易幻觉 API 名称。',
      piMapping: 'Pi 通过 packages/codemode 与 extensions/codemode 将 CodeAct 工程化落地：先将工具 JSON Schema 编译为紧凑 TypeScript 声明，再在 256MB 隔离的 QuickJS-WASM 沙箱执行，并让沙箱内的每次调用强制通过宿主 ctx.executeTool() 权限闸门。',
      sources: [
        { file: 'packages/codemode/src/declarations.ts', lines: [45, 145], label: 'JSON Schema 编译为 TS .d.ts' },
        { file: 'packages/coding-agent/src/extensions/codemode/execute.ts', lines: [559, 586], label: '沙箱回调宿主鉴权桥接' }
      ]
    },
    {
      id: 'lit-anthropic-effective',
      year: '2024.12',
      tag: '生产圣经',
      title: 'Building Effective Agents',
      authors: 'Erik Schluntz & Barry Zhang (Anthropic)',
      coreQuestion: '在真实生产环境中，为什么“越复杂的 Agent 框架反而越容易失控”？',
      mechanism: '划定 Workflows（由确定性代码路径编排 LLM）与 Agents（由 LLM 动态掌控循环与工具使用）的清晰界限；提炼五大可组合原语：Prompt Chaining、Routing、Parallelization、Orchestrator-Workers、Evaluator-Optimizer；并强调不要堆砌重型黑盒抽象，要像打磨用户界面一样打磨工具文档（ACI）。',
      limitation: '偏向架构选型指导原则，未展开超长回合下的 KV-Cache 失效与崩溃持久化细节。',
      piMapping: 'Pi 直接奉行“透明原语，不做黑盒框架”原则：核心 agent-loop.ts 仅几百行纯函数控制流，任何额外编排都由极薄钩子（beforeToolCall / finishTurn / Extension）组合出来。',
      sources: [
        { file: 'packages/agent/src/agent-loop.ts', lines: [172, 330], label: '极简透明的 runLoop 控制面' }
      ]
    },
    {
      id: 'lit-anthropic-context',
      year: '2025.06–09',
      tag: '上下文与多代理',
      title: 'Effective Context Engineering & How We Built Our Multi-Agent Research System',
      authors: 'Anthropic Engineering Team',
      coreQuestion: '为什么上下文塞满后模型注意力会衰减（Context Rot）？多 Agent 究竟什么时候能带来 90% 收益？',
      mechanism: '① 定义 Context Engineering 为“跨多回合动态筛选最高信噪比最小 Token 集”；② 揭示开放式信息检索（如 Deep Research）高度路径依赖且中间网页噪音极大，Lead Agent + 并行 Subagents 本质上是“并行上下文压缩器”（每个子代理在隔离窗口消耗海量检索 Token，仅向主代理汇报提纯结论），但多智能体总 Token 消耗可达单对话的 15 倍！',
      limitation: '仅适用于“高度可分解的只读探索”，一旦涉及强耦合共享修改，15 倍成本与上下文割裂会迅速反噬。',
      piMapping: 'Pi 在 coding-agent 保持单主线、以 Compaction 和 bash 溢出转储文件对抗 Context Rot；而将多任务/子对话树与压缩汇总能力抽离进 pi-durable。',
      sources: [
        { file: 'packages/durable/src/harness/harness.ts', lines: [116, 210], label: 'Conversation 分叉与子任务调度' }
      ]
    },
    {
      id: 'lit-manus',
      year: '2025.07',
      tag: 'KV-Cache 第一定律',
      title: 'Context Engineering for AI Agents: Lessons from Building Manus',
      authors: 'Yichao "Peak" Ji (Manus)',
      coreQuestion: '对于动辄 50+ 步工具调用的生产级通用 Agent，决定成本与延迟生死存亡的第一指标是什么？',
      mechanism: '提出工程界流传最广的五大实战法则：① **KV-Cache 命中率是第一指标**（缓存命中与否相差 10 倍成本，必须保持 Prompt 前缀绝对稳定、历史 Append-only 不可变）；② **Mask, Don\'t Remove Tools**（不要删改前排工具定义，用状态机掩码约束动作空间）；③ **Filesystem as Ultimate Memory**（大输出落盘只传路径，保证可逆恢复）；④ **Keep the Wrong Stuff In**（保留失败调用与报错在上下文中让模型纠偏）；⑤ **Recitation**（在上下文末尾持续重写 todo 锚定注意力对抗迷失）。',
      limitation: '不同 LLM Provider 对中段系统消息与工具增删的缓存协议差异巨大，单纯掩码难以兼容所有厂商。',
      piMapping: 'Pi 几乎逐条给出了优雅的源码实现：transcript.ts 的追加式 SystemMessage Delta 保护前缀、tools/bash.ts 溢出落盘、agent-loop.ts 保留所有 isError toolResult 供模型自愈、tool-search 配合 declareToolChanges 避免初始工具爆炸。',
      sources: [
        { file: 'packages/ai/src/utils/transcript.ts', lines: [57, 185], label: '增量 SystemMessage 锁死 KV-Cache 前缀' },
        { file: 'packages/ai/src/cache-warming.ts', lines: [46, 107], label: 'Prompt Cache 经济学保温公式' }
      ]
    },
    {
      id: 'lit-cognition-pi',
      year: '2025–2026',
      tag: '极简主义与统一论',
      title: "Don't Build Multi-Agents & Minimal Coding Agent Philosophy (Pi)",
      authors: 'Walden Yan (Cognition / Devin) · Mario Zechner · Armin Ronacher',
      coreQuestion: '为什么大多数自研 Multi-Agent Coding 系统反而比单 Agent 更容易写出前后矛盾的灾难代码？',
      mechanism: 'Cognition 提出两条反直觉原则：① **Share Context, and Share Full Agent Traces**（若子代理彼此看不见决策推理理由，隐式假设必然打架）；② **Actions Carry Implicit Decisions**（代码修改不是纯独立任务）。Mario Zechner 与 Armin Ronacher 在构建 Pi 时将此哲学推向极致：“Primitives, not features”——拒绝在核心层内置死板的 Plan Mode 或 Subagent 群聊，只提供极致可靠的单脊柱 Loop、树状会话、Compaction 与热加载扩展接口。',
      limitation: '单脊柱无法独自应对跨越数小时、需等待外部审批或跨主机重启的任务。',
      piMapping: 'Pi 用双层架构给出最终答案：交互式本地编码用 pi-coding-agent（单脊柱连续决策）；异步长任务、阻塞等待（Parks）与崩溃恢复用 pi-durable（事务状态机）。',
      sources: [
        { file: 'packages/coding-agent/src/core/agent-session.ts', lines: [1, 120], label: '单一连续决策核 AgentSession' },
        { file: 'packages/durable/src/harness/scheduler.ts', lines: [1431, 1457], label: 'Durable 事务调度补充面' }
      ]
    }
  ],

  modules: [
    {
      id: 'm01',
      num: '01',
      title: 'Agent 本质与分层架构哲学',
      subtitle: '为什么 Agent = LLM CPU + Context RAM + ACI Syscall + Harness OS',
      readingTime: '18 min',
      keyFiles: ['packages/ai/src/types.ts', 'packages/agent/src/agent.ts', 'packages/coding-agent/src/core/agent-session.ts', 'packages/durable/src/harness/harness.ts'],
      visuals: [
        { type: 'image', src: 'assets/images/gpt/gpt-01-harness-os.png', engine: 'GPT Image (Codex)', caption: '操作系统隐喻：无状态 LLM 只是 CPU，Harness 才决定了进程调度、内存管理、系统调用与持久化边界' }
      ],
      mermaid: `flowchart TB
  subgraph L4["Layer 4 · 应用交互面与持久化运行时 (Apps / Durable / Surfaces)"]
    TUI["pi-tui<br/>差分终端渲染"]
    RPC["rpc-mode<br/>JSONL Headless IPC"]
    DUR["pi-durable<br/>TaskScheduler + Parks + SQLite"]
    EVAL["pi-evals & pi-telemetry<br/>POSIX降权沙箱评测"]
  end
  subgraph L3["Layer 3 · 领域编码驾驭层 (@earendil-works/pi-coding-agent)"]
    SESS["AgentSession<br/>模式无关核心会话"]
    SM["SessionManager<br/>JSONL v3 DAG + Projection"]
    COMP["Compaction<br/>切点 + FileOps账本"]
    ACI["ACI Tools & Extensions<br/>read/edit/bash/codemode/tool-search"]
  end
  subgraph L2["Layer 2 · 通用控制流循环 (@earendil-works/pi-agent-core)"]
    AG["Agent<br/>ActiveRun + Steering/FollowUp队列"]
    LOOP["runLoop<br/>双层状态机 + 并行/串行工具调度"]
  end
  subgraph L1["Layer 1 · 统一模型协议与缓存层 (@earendil-works/pi-ai)"]
    TRANS["TranscriptContext<br/>增量SystemMessage重放"]
    PARSE["StreamingJsonParser<br/>Credit摊还 + Overflow/Retry + CacheWarm"]
    PROV["Multi-Provider Wire Adapters<br/>Anthropic / OpenAI / Google / Bedrock"]
  end
  L4 --> L3
  L3 --> L2
  L2 --> L1`,
      sections: [
        {
          heading: '1.1 破除迷思：LLM 永远只是无状态的函数调用',
          body: `很多人初学 Agent 时误以为“给模型套一个 while 循环 + 几个 Function Calling”就是 Agent。事实上，LLM 本质是一个**无状态的条件概率预测器** <code>P(token_t | context_prefix)</code>：它既不记得上一轮发生了什么，也无法保证跨供应商协议一致，更不懂并发文件竞争和上下文窗口物理上限。<br><br>
          真正决定工程可用性上限的，是包裹在模型外部的 <strong>Harness（驾驭框架）</strong>。把操作系统架构映射到 Agent：<br>
          <ul>
            <li><strong>CPU</strong> = 推理模型（只做下一 token 计算，随时可替换）；</li>
            <li><strong>RAM</strong> = 有限且昂贵的 Context Window（越满越慢、注意力越稀疏）；</li>
            <li><strong>MMU / 虚拟内存</strong> = <code>SessionProjection</code> 与 <code>Compaction</code>（决定哪部分历史投影进工作集）；</li>
            <li><strong>Syscall 门控</strong> = ACI 工具层、Schema 校验、<code>beforeToolCall</code> 与 <code>QuickJS-WASM</code> 沙箱；</li>
            <li><strong>Disk / 调度器</strong> = JSONL v3 树状持久化与 <code>pi-durable</code> 事务型任务图。</li>
          </ul>`
        },
        {
          heading: '1.2 Pi 源码的四层正交解耦与编译期信任边界',
          body: `审阅 <code>pi_code/packages/</code> 12 个包，最令人惊叹的工程纪律是<strong>内部零防御性废话、边界死守契约</strong>：<br>
          <ul>
            <li><strong>品牌类型隔离（Branded Type）</strong>：在 <code>packages/ai/src/types.ts</code> 中，所有 Provider 适配器只接受 <code>TranscriptContext</code>，而不接受裸 <code>Context</code>。唯一生产 <code>TranscriptContext</code> 的入口是 <code>normalizeContext()</code>——这意味着系统提示词和工具声明必定已经被折叠进前导 <code>SystemMessage</code>，编译期即消灭“漏传系统指令”整类 Bug。</li>
            <li><strong>信任边界外置</strong>：内部模块之间绝不写满屏 <code>typeof x === 'string'</code>，仅在真正的不可信边界做严格检查——流式未闭合 JSON（<code>StreamingJsonParser</code>）、沙箱桥接报文（<code>parseBridgeJson</code>）、挂起对象防伪造（<code>parks.ts</code>）、磁盘 JSONL 解析（<code>session-manager.ts</code>）。</li>
            <li><strong>I/O 表面与业务核分离</strong>：TUI 交互、Print 批处理、Headless JSONL RPC 共享同一个 <code>AgentSession</code> 内核，彻底杜绝同一套 Agent 逻辑在多端分叉漂移。</li>
          </ul>`,
          sources: [
            { file: 'packages/ai/src/types.ts', lines: [821, 838], label: 'TranscriptContext 品牌类型契约' },
            { file: 'packages/ai/src/utils/transcript.ts', lines: [25, 34], label: 'normalizeContext 唯一准入闸口' }
          ]
        }
      ],
      takeaway: '架构师自检：如果把你当前 Agent 项目的 LLM 引擎换掉或把终端换成 Web RPC，有多少控制流代码需要重写？Pi 的四层解耦让每一层都可以独立测试与替换。'
    },

    {
      id: 'm02',
      num: '02',
      title: 'AgentLoop 控制流与双队列状态机',
      subtitle: '深入 runLoop() 外/内双循环、Steering 边界抢占、事件归约与失败安全',
      readingTime: '22 min',
      keyFiles: ['packages/agent/src/agent-loop.ts', 'packages/agent/src/agent.ts', 'packages/agent/src/types.ts'],
      visuals: [
        { type: 'image', src: 'assets/images/gpt/gpt-05-dual-loop.png', engine: 'GPT Image (Codex)', caption: 'Pi AgentLoop 双层循环状态机：外层 followUpQueue 与内层 pendingSteering/toolCalls 边界全貌' }
      ],
      simulator: 'agent-loop',
      mermaid: `stateDiagram-v2
  [*] --> OuterLoop: prompt() / continue()
  state OuterLoop {
    [*] --> InnerLoop
    state InnerLoop {
      CheckNext: prepareNextTurn() + getSteeringMessages()
      PrepReq: declareToolChanges() + prepareRequest()
      StreamLLM: streamAssistantResponse()
      LengthGuard: stopReason == "length"?
      FailTrunc: failToolCallsFromTruncatedMessage()
      ExecTools: executeToolCalls (Parallel / Sequential)
      FinishTurn: finishTurn() hook -> end / continue?

      CheckNext --> PrepReq
      PrepReq --> StreamLLM
      StreamLLM --> LengthGuard: has toolCalls
      StreamLLM --> FinishTurn: no toolCalls
      LengthGuard --> FailTrunc: Yes (全批拒执)
      LengthGuard --> ExecTools: No
      FailTrunc --> FinishTurn
      ExecTools --> FinishTurn
      FinishTurn --> CheckNext: hasMoreToolCalls || pendingSteering
    }
    CheckFollowUp: getFollowUpMessages() / explicitContinuation
    InnerLoop --> CheckFollowUp: Inner exit
    CheckFollowUp --> InnerLoop: followUp != empty or continue
    CheckFollowUp --> [*]: Both empty -> agent_end
  }`,
      sections: [
        {
          heading: '2.1 为什么是一重又一重的“双层循环”？',
          body: `新手写的 Agent 往往只有一个 <code>while (hasToolCalls)</code>。但真实人机协作存在两种截然不同优先级的用户插话，这正是 <code>packages/agent/src/agent-loop.ts</code> L188–L327 设计双层 <code>while</code> 循环的根本原因：<br>
          <ul>
            <li><strong>内层循环（战术纠偏层）：<code>while (hasMoreToolCalls || pendingMessages.length > 0)</code></strong><br>
            每当助手刚完成一批工具调用，在准备发起下一轮 LLM 请求之前，<code>runLoop()</code> 会立即调用 <code>getSteeringMessages()</code>。如果用户刚刚敲入一句“别改那个测试文件了，直接修源码”（通过 <code>Agent.steer()</code> 入队），它会在当前工具批次结束后<strong>立刻插队进入上下文</strong>，阻止模型沿着错误方向继续空转。</li>
            <li><strong>外层循环（战略续跑层）：<code>while (true)</code></strong><br>
            只有当模型不再请求任何工具（<code>hasMoreToolCalls === false</code>）且没有 Steering 消息时，Agent 才会准备收工；此时外层循环检查 <code>getFollowUpMessages()</code>（用户预先排队的下一个独立任务，例如“修完 Bug 后顺便把文档更新了”）。若队列非空，则重置 <code>pendingMessages</code> 并重新激活内层循环！</li>
          </ul>`,
          sources: [
            { file: 'packages/agent/src/agent-loop.ts', lines: [188, 327], label: 'runLoop 外层与内层循环骨架' },
            { file: 'packages/agent/src/agent.ts', lines: [149, 180], label: 'PendingMessageQueue 双模式排空' }
          ]
        },
        {
          heading: '2.2 三个极易写错的精妙边界细节',
          body: `<ol>
            <li><strong>Steering 不是任意时刻抢占，而是“Turn 边界注入”</strong>：如 Codex 评审特别强调的，当模型正在流式吐字或某个 bash 工具正在执行时，调用 <code>steer()</code> 只是入队，不会打断飞行中的 I/O；若需硬中断，必须触发 <code>Agent.abort()</code> 传播 <code>AbortSignal</code>。</li>
            <li><strong><code>continue()</code> 防重消费陷阱（<code>skipInitialSteeringPoll</code>）</strong>：如果当前历史末尾恰好是一条 <code>assistant</code> 消息，且用户在空闲时压入了一条 <code>steer</code> 消息后调用 <code>agent.continue()</code>，<code>agent.ts</code> L404–408 会立刻排空 <code>steeringQueue</code> 并作为首轮提示启动 <code>runAgentLoop</code>，同时把 <code>skipInitialSteeringPoll</code> 设为 <code>true</code>——否则 L185 的首次 poll 会导致错误或丢失顺序。</li>
            <li><strong>崩溃也必须保底发出完整事件四元组</strong>：<code>Agent.runWithLifecycle()</code> (L517–558) 承诺任何未捕获异常都不会让 UI 悬空在 <code>isStreaming = true</code>；<code>handleRunFailure()</code> 会人工合成一条带错误原因的 <code>AssistantMessage</code>，按序触发 <code>message_start → message_end → turn_end → agent_end</code>，且 <code>waitForIdle()</code> 会一直等到所有 <code>agent_end</code> 异步监听器结算完毕才 resolve。</li>
          </ol>`,
          sources: [
            { file: 'packages/agent/src/agent.ts', lines: [393, 420], label: 'continue() 与 skipInitialSteeringPoll' },
            { file: 'packages/agent/src/agent.ts', lines: [517, 622], label: 'runWithLifecycle 与 processEvents' }
          ]
        },
        {
          heading: '2.3 生命周期钩子执行时序表',
          body: `一个完整的 Turn 在 Pi 中严格按以下顺序流转：<br>
          <code>prepareNextTurn(lastCompletedTurn)</code>（可在此完成异步 Compaction 并切换模型）→ 再次补偿轮询 <code>getSteeringMessages()</code> → <code>declareToolChanges()</code> → <code>prepareRequest()</code> → <code>transformContext()</code> → <code>convertToLlm()</code> → <code>normalizeContext()</code> → <code>streamAssistantResponse()</code> → <code>executeToolCalls()</code> → <code>finishTurn()</code>（可返回 <code>{action:"continue"|"end"}</code> 覆盖默认退出决策）。`
        }
      ],
      takeaway: '用下方交互式仿真器亲自测试：在执行工具期间插入一条 Steering 与一条 FollowUp，观察为何 Steering 立刻抢在 FollowUp 之前注入，而 stopReason==="length" 如何熔断整批工具。'
    },

    {
      id: 'm03',
      num: '03',
      title: 'LLM 协议抽象、流式状态机与 KV-Cache 经济学',
      subtitle: 'TranscriptContext 增量重放、Credit 摊还 O(N) 解析、三重溢出探测与缓存保温公式',
      readingTime: '25 min',
      keyFiles: ['packages/ai/src/utils/transcript.ts', 'packages/ai/src/utils/streaming-json.ts', 'packages/ai/src/utils/overflow.ts', 'packages/ai/src/utils/retry.ts', 'packages/ai/src/cache-warming.ts'],
      visuals: [
        { type: 'image', src: 'assets/images/gpt/gpt-02-context-iceberg.png', engine: 'GPT Image (Codex)', caption: 'Context Engineering 冰山模型：90% 成本节约源自水面之上锁死的不可变 KV-Cache 前缀' },
        { type: 'image', src: 'assets/images/nanobanana/nb-02-transcript-delta.jpg', engine: 'Nano Banana (AI Blueprint)', caption: 'Transcript Delta 重放机制：中段 SystemMessage 增量保留 vs 不支持厂商的折叠回退' }
      ],
      mermaid: `sequenceDiagram
  autonumber
  participant AL as AgentLoop
  participant TR as transcript.ts
  participant SJ as StreamingJsonParser
  participant VAL as validateToolArguments
  participant API as Provider Adapter

  AL->>TR: declareToolChanges(context, pending)
  TR-->>AL: 追加增量 SystemMessage { toolsAdded / toolsRemoved }
  AL->>TR: normalizeContext(llmMessages)
  TR-->>AL: 品牌对象 TranscriptContext
  AL->>API: streamFunction(model, TranscriptContext)
  API->>TR: resolveTranscript(ctx, supportsMidConvoSystem)
  alt 支持中段增量 (e.g. Anthropic tool_addition)
    TR-->>API: 保持原位增量 -> 锁定前缀 KV-Cache
  else 不支持中段 System
    TR-->>API: collapseSystemMessages() 折叠回消息头
  end
  loop SSE 流式片段到达
    API->>SJ: append(chunk) [Credit += 256 + 8*len]
    SJ-->>AL: snapshot() [仅当 pathCost <= credit 才复制开放路径]
  end
  API-->>AL: finish() -> parseToolCallArguments(rawText)
  alt assistant.stopReason == "length"
    AL-->>AL: failToolCallsFromTruncatedMessage() 整批拒执
  else 正常结束
    AL->>VAL: validateToolArguments(tool, call)
  end`,
      sections: [
        {
          heading: '3.1 破解 Manus KV-Cache 悖论：Append-Only SystemMessage Delta',
          body: `Manus 在工程复盘中指出了一个几乎无解的矛盾：<strong>KV-Cache 要求从第 0 个 Token 到历史记录的字节前缀 100% 不可变</strong>；但 Coding Agent 运行中经常要通过 <code>tool-search</code> 挂载新工具或更新项目提示词段落。如果每次都修改请求头部的工具列表或 System Prompt，整段动辄几万 Token 的对话前缀缓存瞬间作废（首字延迟飙升、价格暴涨 10 倍）。<br><br>
          Pi 在 <code>packages/ai/src/utils/transcript.ts</code> 中给出的解法极具启发意义：<strong>把“系统指令与工具集变更”也视作不可变日志中的 Append-Only 事件！</strong><br>
          <ul>
            <li><code>SystemMessage</code> 不只有 <code>content</code>，还拥有 <code>sections?: Record&lt;string, string | null&gt;</code>、<code>toolsAdded</code> 与 <code>toolsRemoved</code>；</li>
            <li>每轮发送前，<code>declareToolChanges()</code> 计算当前可执行工具与历史 Transcript 重放结果（<code>getCurrentTools()</code>）的差集，只在队列尾部插入增量 <code>SystemMessage</code>；</li>
            <li>到了真正发往底层 Provider 的适配器边界，<code>resolveTranscript()</code> 与 <code>resolveTranscriptTools()</code> 检查模型能力标志：能原地消费增量的（如 Anthropic 开启兼容路径转译成 <code>tool_addition / tool_removal</code>）就锁死前面全部历史缓存；不支持的则通过 <code>collapseSystemMessages()</code> 干净折叠回开头，确保逻辑永远正确。</li>
          </ul>`,
          sources: [
            { file: 'packages/ai/src/utils/transcript.ts', lines: [57, 167], label: 'getCurrentTools / collapseSystemMessages / getToolStateChanges' },
            { file: 'packages/agent/src/agent-loop.ts', lines: [342, 384], label: 'declareToolChanges 差异宣布' }
          ]
        },
        {
          heading: '3.2 StreamingJsonParser：用 Credit 经济学避免 O(N²) 流式快照退化',
          body: `在 UI 上实时展示模型正在生成的大块代码参数（比如 <code>write</code> 工具正在写入 50KB 文件内容），如果每收到 4 个字节就做一次全对象深拷贝并触发 React/TUI 渲染，总拷贝量将退化为平方级 <code>O(N²)</code>！<br>
          <code>packages/ai/src/utils/streaming-json.ts</code> 使用了一个优雅的<strong>信用摊还机制（Amortized Credit Budgeting）</strong>：<br>
          <ol>
            <li>单遍线性状态机扫描文本流，维护当前开放容器栈与 <code>#pathCost</code>（开放路径各层节点规模之和）；</li>
            <li>每次 <code>append(text)</code> 积攒 <code>CREDIT_PER_APPEND (256) + CREDIT_PER_CHARACTER (8) * text.length</code> 点信用；</li>
            <li>调用 <code>snapshot()</code> 时检查：只有当 <code>#pathCost &lt;= #credit</code> 才扣费并沿开放路径浅拷贝、共享已闭合子对象；若信用不足则直接返回上一次不可变快照。于是总拷贝工作严格受限于 <code>O(N)</code>！</li>
            <li><strong>安全物理隔离</strong>：流结束时，<code>ToolCallArgumentsStream.finish()</code> 抛弃增量预览对象，使用完整原始字符串调用 <code>parseToolCallArguments()</code>；若结合 <code>stopReason === "length"</code>，外层循环直接整批拒执，绝不拿半成品参数冒险。</li>
          </ol>`,
          sources: [
            { file: 'packages/ai/src/utils/streaming-json.ts', lines: [89, 155], label: 'Credit 摊还复杂度控制' },
            { file: 'packages/ai/src/utils/streaming-json.ts', lines: [452, 500], label: 'ToolCallArgumentsStream.finish() 权威解析' }
          ]
        },
        {
          heading: '3.3 三重上下文溢出识别 & Cache Warming 期望收益模型',
          body: `<ul>
            <li><strong>跨厂商溢出探测（<code>overflow.ts</code>）</strong>：各家 API 报错千奇百怪——不仅有显式 413/context_length_exceeded 正则（排除 429 限流干扰），还有 <strong>z.ai 静默溢出</strong>（返回 <code>stop</code> 但实际 <code>input + cacheRead &gt; contextWindow</code>）以及 <strong>MiMo 零输出截断</strong>（<code>stopReason === "length"</code> 且 <code>output === 0</code> 且输入达窗口 99%）。精准识别后才能无缝触发自动 Compaction 重试。</li>
            <li><strong>Prompt Cache 经济保温（<code>cache-warming.ts</code>）</strong>：当用户停下来思考或阅读代码快要超过服务端缓存 TTL（在 <code>min(0.9 * TTL, TTL - 10s)</code> 节点）时，是否值得发一次 <code>maxTokens: 1</code> 的极轻量保温请求？Pi 用明确公式计算：<code>expectedSavings = continuationProbability * missCost - warmCost</code>（流式态概率=1，空闲态=0.15），仅当净收益 <code>&gt;= 0.05</code> 且不是会改变 <code>budget_tokens</code> cache key 的非自适应 Anthropic thinking 请求时，才触发保温！</li>
          </ul>`,
          sources: [
            { file: 'packages/ai/src/utils/overflow.ts', lines: [147, 191], label: '三重溢出检测逻辑' },
            { file: 'packages/ai/src/cache-warming.ts', lines: [46, 107], label: 'evaluateCacheWarming 收益模型' }
          ]
        }
      ],
      takeaway: '永远不要把“UI 实时预览”和“工具授权执行”耦合到同一个 JSON 解析状态上；也不要用“大约能命中缓存”代替对 Provider 传输能力的显式分支检测。'
    },

    {
      id: 'm04',
      num: '04',
      title: 'Memory 认知架构、树状会话 DAG 与 Compaction 投影',
      subtitle: 'JSONL v3 不可变历史树、不拆分 toolResult 的切点算法、isSplitTurn 与跨代 FileOps 账本',
      readingTime: '26 min',
      keyFiles: ['packages/coding-agent/src/core/session-manager.ts', 'packages/coding-agent/src/core/compaction/compaction.ts', 'packages/coding-agent/src/core/compaction/branch-summarization.ts'],
      simulator: 'session-dag',
      visuals: [
        { type: 'image', src: 'assets/images/nanobanana/nb-04-session-dag.jpg', engine: 'Nano Banana (AI Blueprint)', caption: 'JSONL v3 会话树与投影视图：磁盘只增不改保存全部探索分支，内存仅按 leafId + 最新 CompactionEntry 投影当前上下文' }
      ],
      mermaid: `flowchart LR
  subgraph Disk["Append-Only JSONL v3 磁盘日志 (id / parentId)"]
    E1["e1: User (重构认证)"] --> E2["e2: Assistant + ToolCall(read)"]
    E2 --> E3["e3: ToolResult (auth.ts)"]
    E3 --> E4["e4: Branch A (试错方案)"]
    E3 --> E5["e5: User (换方案B)"]
    E5 --> E6["e6: BranchSummary (LCA摘要A)"]
    E6 --> E7["e7: Assistant + ToolCall(edit)"]
    E7 --> E8["e8: ToolResult"]
    E8 --> C1["c1: CompactionEntry<br/>firstKeptEntryId=e7<br/>FileOps: read+modified<br/>systemMessage快照"]
    C1 --> E9["e9: User (继续)"]
  end
  subgraph Mem["buildSessionProjection() 投影到 LLM 工作集"]
    P0["最新 SystemMessage 快照"] --> P1["Compaction 摘要 + FileOps清单"] --> P2["e7..e8 (firstKept之后)"] --> P3["e9 (当前输入)"]
  end
  C1 -.->|"投影"| Mem`,
      sections: [
        {
          heading: '4.1 为什么说“持久化历史”与“模型上下文”必须是两个分离概念？',
          body: `如果直接在内存数组里删掉旧消息做压缩，用户一旦发现 Agent 走错了路，历史就永远丢失了。Pi 在 <code>session-manager.ts</code> 实现了一个极其优雅的<strong>Git 式单父指针追加日志（JSONL v3）</strong>：<br>
          <ul>
            <li>每条 <code>SessionEntry</code> 带有唯一 <code>id</code> 与指向父节点的 <code>parentId</code>；</li>
            <li><code>branch(entryId)</code> 只需把内存指针 <code>leafId</code> 移回历史某节点即可开启全新分支，旧分支原封不动留在磁盘；</li>
            <li><code>buildSessionPath()</code> 从当前 <code>leafId</code> 反向爬回根节点形成线性分支，再经 <code>buildSessionProjection()</code> 过滤掉不进 LLM 的统计条目（<code>UsageEntry</code> / <code>CustomEntry</code>）、应用局部 <code>ContextEditEntry</code>，并定位最新一条 <code>CompactionEntry</code> 进行裁剪；</li>
            <li><strong>原子性保障</strong>：新会话在首条真实对话出现前不落地文件（<code>_hasConversation()</code>）；首次落盘用 <code>openSync(..., 'wx')</code> 防止覆盖，且任何写盘失败都在 <code>_appendEntry()</code> 立刻回滚内存数组与 <code>leafId</code>。</li>
          </ul>`,
          sources: [
            { file: 'packages/coding-agent/src/core/session-manager.ts', lines: [476, 576], label: 'buildSessionProjection 视图投影' },
            { file: 'packages/coding-agent/src/core/session-manager.ts', lines: [1194, 1235], label: '延迟落盘与异常回滚' }
          ]
        },
        {
          heading: '4.2 Compaction 核心难点：切点保护、Split-Turn 与失效 Usage 守卫',
          body: `写一个“总结前 N 条消息”的 Demo 只需要 20 行代码，但生产级 Compaction 有四个隐蔽天坑，<code>compaction.ts</code> 全部给出了教科书级处理：<br>
          <ol>
            <li><strong>绝对禁止在 <code>toolResult</code> 处劈开（L448–503）</strong>：LLM API（尤其 Anthropic/OpenAI）严格要求每个 <code>assistant.toolCall</code> 后面必须紧跟对应的 <code>toolResult</code>。若按 <code>keepRecentTokens: 20000</code> 倒推正好切到工具结果前面，发给模型必报 HTTP 400！因此 <code>findCutPoint()</code> 只允许停在 <code>user</code> / <code>assistant</code> / <code>summary</code> 边界。</li>
            <li><strong>回合腰斩处理（<code>isSplitTurn</code>）</strong>：如果单个超长探索回合本身就超过 20k tokens，切点落在了回合内部的某条 assistant 消息上怎么办？Pi 将该回合前缀单独摘要（<code>generateTurnPrefixSummary</code>），与早先历史摘要（或上轮摘要走增量 <code>UPDATE_SUMMARIZATION_PROMPT</code>）拼接合并。</li>
            <li><strong>旧 <code>usage</code> 失效保护（<code>estimateProjectedContextTokens</code>, L227–262）</strong>：假如用户用 <code>context_edit</code> 删掉了大段冗余输出，此时最后一条 <code>AssistantMessage.usage</code> 记录的仍是裁剪前的旧数字！Pi 校验最后带 usage 的消息是否晚于最新编辑/压缩节点，若已过时则强制按实际投影字符数重算。</li>
            <li><strong>跨代 <code>FileOperations</code> 路径账本（L60–88）</strong>：经历 3 次以上压缩后，摘要模型很容易遗忘第 1 轮修改过哪个文件。<code>extractFileOperations()</code> 会从上一轮 <code>CompactionEntry.details</code> 继承历史集合并叠加本轮扫描，把 <code>readFiles</code> 与 <code>modifiedFiles</code> 持续附在摘要尾部。</li>
          </ol>`,
          sources: [
            { file: 'packages/coding-agent/src/core/compaction/compaction.ts', lines: [60, 88], label: 'extractFileOperations 跨代账本' },
            { file: 'packages/coding-agent/src/core/compaction/compaction.ts', lines: [227, 270], label: '旧 usage 失效保护' },
            { file: 'packages/coding-agent/src/core/compaction/compaction.ts', lines: [448, 503], label: 'findCutPoint 安全切点算法' }
          ]
        },
        {
          heading: '4.3 树状分支切换的知识无缝继承（Branch Summarization）',
          body: `当你从“方案 A”分叉回到“节点 e3”尝试“方案 B”时，如何在不把 A 的 5 万 Token 垃圾轨迹带入 B 的前提下，让模型知道“刚才已经试过方案 A 为什么行不通”？<br>
          <code>branch-summarization.ts</code> 的 <code>collectEntriesForBranchSummary()</code> 计算 <code>oldLeafId</code> 与 <code>newLeafId</code> 的<strong>最近公共祖先（LCA）</strong>，仅抽取被放弃分支独有的探索历史，在 Token 预算内生成结构化总结并写入新分支起点的 <code>BranchSummaryEntry</code>，真正做到“分支试错零包袱”。`,
          sources: [
            { file: 'packages/coding-agent/src/core/compaction/branch-summarization.ts', lines: [115, 154], label: 'LCA 公共祖先差集收集' }
          ]
        }
      ],
      takeaway: '请在下方沙盘亲手尝试追加回合、从中间分叉并点击 Compaction，亲眼观察物理日志树与模型实际看到的投影窗口如何分离演化！'
    },

    {
      id: 'm05',
      num: '05',
      title: 'ACI 工程学与并发工具执行引擎',
      subtitle: '保序并发调度、realpath 单文件 Promise 链锁、模糊 Diff 容错与 50KB 截断漏斗',
      readingTime: '20 min',
      keyFiles: ['packages/agent/src/agent-loop.ts', 'packages/coding-agent/src/core/tools/file-mutation-queue.ts', 'packages/coding-agent/src/core/tools/edit.ts', 'packages/coding-agent/src/core/tools/edit-diff.ts', 'packages/coding-agent/src/core/tools/truncate.ts', 'packages/coding-agent/src/core/tools/bash.ts'],
      visuals: [
        { type: 'image', src: 'assets/images/nanobanana/nb-03-aci-codemode.jpg', engine: 'Nano Banana (AI Blueprint)', caption: 'ACI 安全漏斗与 CodeMode：从 Schema 校验、beforeToolCall 拦截到单文件互斥锁与截断保护' }
      ],
      mermaid: `sequenceDiagram
  participant M as AssistantMessage (calls: [edit A, edit A, read B])
  participant AL as executeToolCallsParallel
  participant Q as withFileMutationQueue
  participant FS as Disk / Shell
  AL->>AL: 1. 顺序 Preflight (TypeBox校验 + beforeToolCall Hook)
  par 2. Promise.all 并发执行
    AL->>Q: edit A (#1) -> key=realpath(A)
    Q->>FS: 执行写入 A#1
    AL->>Q: edit A (#2) -> 排队等待 A#1 Promise!
    AL->>FS: read B (#3) -> 无锁直接并发读取!
  end
  FS-->>Q: A#1 完成 -> finally 释放 A#2
  Q->>FS: 执行写入 A#2
  Note over AL: 3. 尽管 #3 最先完成, toolResult 仍严格按 [#1, #2, #3] 源顺序写入 Context!`,
      sections: [
        {
          heading: '5.1 并发执行的“三段式优雅”与文件互斥锁陷阱',
          body: `如果模型一口气请求并发修改 <code>A.ts</code> 两次并同时读取 <code>B.ts</code>，彻底串行太慢，彻底无锁并行会把 <code>A.ts</code> 写花。Pi 结合了两层机制完美解决：<br>
          <ul>
            <li><strong>AgentLoop 层面（<code>executeToolCallsParallel</code>）</strong>：① 先<strong>顺序 Preflight</strong>（跑完每个调用的 <code>prepareToolCall</code> + TypeBox 校验 + <code>beforeToolCall</code> 鉴权，确保权限弹框或钩子不会并发打架）；② 再 <code>Promise.all</code> 并发执行，每完成一个就实时发 <code>tool_execution_end</code> 给 UI 刷新进度；③ 全部结算后<strong>按模型声明的原始顺序</strong>写入 <code>toolResult</code> 消息，保持 Transcript 确定性。</li>
            <li><strong>文件系统层面（<code>withFileMutationQueue</code>）</strong>：按 <code>realpath</code> 分桶维护一条 Promise 链！于是改 <code>A.ts</code> 和改 <code>B.ts</code> 完全并行，而同文件两次修改严格串行。</li>
            <li><strong>工程细节神来之笔（<code>edit.ts</code> L163）</strong>：为什么队列内部<strong>绝不用 abort 事件监听器立刻 reject Promise</strong>？因为如果底层 <code>fs.writeFile</code> 还在异步写入中，提前 reject 会让 <code>finally</code> 提早释放队列锁，导致下一个写者与还在飞的旧 I/O 同时写同一个文件！Pi 选择仅在各 <code>await</code> 边界主动检查 <code>throwIfAborted()</code>，确保锁与磁盘 I/O 同生死。</li>
          </ul>`,
          sources: [
            { file: 'packages/agent/src/agent-loop.ts', lines: [592, 660], label: 'executeToolCallsParallel 三段式调度' },
            { file: 'packages/coding-agent/src/core/tools/file-mutation-queue.ts', lines: [32, 61], label: 'realpath 级文件互斥队列' },
            { file: 'packages/coding-agent/src/core/tools/edit.ts', lines: [158, 175], label: '安全 Abort 边界守卫' }
          ]
        },
        {
          heading: '5.2 ACI 细节打磨：模糊 Diff、32 行局部窗口与溢出转储',
          body: `<ul>
            <li><strong><code>edit-diff.ts</code> 容错与大文件性能</strong>：先统一面向原始文本（剥离 BOM、LF 化）一次性校验所有 edit 块的唯一性与无重叠性，精确匹配失败时退化到 <code>normalizeForFuzzyMatch()</code>（NFKC 规范化、抹平中文/弯引号与行尾空格），只改写受影响行而保留其余行原始 CRLF 行尾；计算预览 Diff 时只抽取变更前后 <code>32</code> 行窗口，彻底避免几万行大文件拖垮 Diff 算法。</li>
            <li><strong><code>truncate.ts</code> & <code>bash.ts</code></strong>：全工具统一强制 <code>2000 行 / 50KB</code> 双上限，不切破完整行；Bash 超限时把完整输出转储到临时文件并把路径提示放进截断末尾（完美呼应 Manus 的“文件系统外部记忆卸载”）；Unix 下 <code>detached: true</code> 追踪进程组并在超时时 <code>killProcessTree()</code> 防止僵尸子进程一直占住 stdout 管道。</li>
          </ul>`,
          sources: [
            { file: 'packages/coding-agent/src/core/tools/edit-diff.ts', lines: [343, 406], label: '模糊匹配与统一替换引擎' },
            { file: 'packages/coding-agent/src/core/tools/truncate.ts', lines: [11, 105], label: '2000行/50KB 头尾完整行截断' }
          ]
        }
      ],
      takeaway: '真正好的 ACI 不是堆更多工具，而是消除模型最容易犯错的边界（弯引号、行尾空格、并发写竞争、巨量日志冲垮窗口）。'
    },

    {
      id: 'm06',
      num: '06',
      title: 'CodeAct 沙箱与大规模工具治理：CodeMode & Tool-Search & MCP',
      subtitle: 'Schema 编译 TS 声明、QuickJS-WASM 隔离、BM25 按需加载与无状态 MCP 自愈',
      readingTime: '22 min',
      keyFiles: ['packages/codemode/src/declarations.ts', 'packages/codemode/src/runtime/execution.ts', 'packages/coding-agent/src/extensions/codemode/tool.ts', 'packages/coding-agent/src/extensions/codemode/execute.ts', 'packages/coding-agent/src/extensions/tool-search/tool.ts', 'packages/mcp/src/client.ts'],
      mermaid: `flowchart LR
  M["LLM (生成 JS 脚本或搜索词)"] -->|"大批查询/聚合"| CM["codemode (exposure: model-only)"]
  M -->|"海量陌生工具"| TS["tool_search (BM25 词法排序)"]
  TS -->|"setActiveTools()"| DT["declareToolChanges() 下轮注入"]
  CM -->|"Lark文法 + JSON Schema->TS .d.ts"| QJS["QuickJS-WASM Sandbox<br/>256MB堆 / Worker信号量 / 无FS网络"]
  QJS -->|"bridge RPC + parseBridgeJson"| HOST["宿主 ctx.executeTool()"]
  HOST -->|"必经 beforeToolCall 鉴权"| REAL["真实工具 / MCP Server (无状态降级+头自愈)"]`,
      sections: [
        {
          heading: '6.1 三足鼎立：何时用 JSON Calling / Tool Search / CodeMode？',
          body: `许多开发者把这三者混为一谈，实际上它们解决的是三个正交维度的问题：<br>
          <ol>
            <li><strong>直接 JSON Calling</strong>：适合少量、独立、每步依赖人工审批或模型观察的原子修改；边界清晰但多步循环往返慢。</li>
            <li><strong><code>tool-search</code>（BM25 工具发现）</strong>：当挂载了上百个 MCP 工具时，全量 Schema 会吞噬掉几万 Token 并严重稀释注意力。<code>tool-search/tool.ts</code> 使用优化后的 <code>Bm25Ranker</code>（名称字段 <code>3x</code> 权重、拆分 camelCase、纯 ASCII 跳过 <code>Intl.Segmenter</code> 提速 15 倍）检索并调用 <code>setActiveTools()</code> 动态激活，把“工具目录”压缩到几行提示。</li>
            <li><strong><code>codemode</code>（QuickJS-WASM CodeAct）</strong>：当模型需要查 20 个接口再做过滤统计时，用 JS 一次写完循环和并发聚合，只把最终浓缩摘要返回上下文。</li>
          </ol>`,
          sources: [
            { file: 'packages/coding-agent/src/extensions/tool-search/tool.ts', lines: [213, 314], label: 'Bm25Ranker 与按需激活' },
            { file: 'packages/coding-agent/src/extensions/codemode/tool.ts', lines: [370, 440], label: 'prepareCodemodeLoadout 与约束采样' }
          ]
        },
        {
          heading: '6.2 深入 CodeMode 沙箱与宿主安全边界',
          body: `<ul>
            <li><strong>Schema → TS 类型编译器（<code>declarations.ts</code>）</strong>：模型在预训练中看过海量 TypeScript <code>.d.ts</code> 而非冗长 JSON Schema。Pi 自动展开 <code>$ref</code>（限制 <code>MAX_REF_EXPANSIONS=32</code> 防递归炸弹）、渲染 JSDoc 约束并在超 16KB 时自动降级保护预算；甚至可选注入 <code>CODEMODE_SOURCE_GRAMMAR</code> 让模型直接生成裸 JS 省去 JSON 转义损耗。</li>
            <li><strong>WASM 沙箱 ≠ 业务免检通行证</strong>：虽然 QuickJS-WASM 剥夺了 Node/FS/网络并限制 256MB 堆与并发 Worker 数（默认 2），且 <code>parseBridgeJson()</code> 防御了沙箱内部篡改 <code>Array.prototype.toJSON</code> 污染宿主报文，但脚本仍可通过 <code>tools.bash(...)</code> 调宿主工具产生副作用！因此 Pi 强制所有沙箱内发起的工具调用通过 <code>ctx.executeTool()</code> 回归宿主完整 Hook 鉴权链。</li>
            <li><strong>MCP 双协议自愈（<code>packages/mcp/src/client.ts</code>）</strong>：支持有状态 <code>initialize</code> 与无状态规范（<code>2026-07-28</code> <code>server/discover</code>）自动回退；若服务端返回 <code>HEADER_MISMATCH_ERROR_CODE</code>，自动刷新工具头绑定并重放一次，支持长达 16 轮服务端反问交互与进度续期。</li>
          </ul>`,
          sources: [
            { file: 'packages/codemode/src/declarations.ts', lines: [45, 145], label: 'JSON Schema 编译为 TS 类型' },
            { file: 'packages/codemode/src/runtime/execution.ts', lines: [104, 298], label: '防原型污染与 seq 确定性重放' },
            { file: 'packages/mcp/src/client.ts', lines: [371, 440], label: 'MCP 双协议自适应降级' }
          ]
        }
      ],
      takeaway: '安全铁律：沙箱只隔离“计算本身”；只要脚本能回调宿主工具，每一次工具桥接调用都必须经过完整的 beforeToolCall 与权限校验。'
    },

    {
      id: 'm07',
      num: '07',
      title: 'System Prompt 动态装配、Skills 渐进式披露与 Extensions 插件体系',
      subtitle: '具名 XML 段落补丁、SKILL.md 三层加载协议与两阶段上下文防护插件总线',
      readingTime: '18 min',
      keyFiles: ['packages/coding-agent/src/core/system-prompt.ts', 'packages/coding-agent/src/core/skills.ts', 'packages/coding-agent/src/core/extensions/runner.ts', 'packages/coding-agent/src/core/extensions/wrapper.ts'],
      mermaid: `flowchart TB
  subgraph Prompt["System Prompt 结构化段落"]
    S1["preamble (不可变核心角色)"]
    S2["tools (仅列非 hiddenTools 简述)"]
    S3["rules (去重合并工具指南)"]
    S4["project_context (AGENTS.md)"]
    S5["skills (仅注 name + description + filePath)"]
  end
  SK["SKILL.md 正文 (数千行操作手册)"] -.->|"渐进式披露: 触发任务后才 read()"| S5
  subgraph Ext["ExtensionRunner 安全隔离"]
    P1["Phase 1: emit('context') - 仅暴露非 system 消息"]
    RS["restoreSystemMessages() 锁死前导系统状态"]
    P2["Phase 2: emit('context_with_system') - 显式完整权限"]
    INV["invalidate() 切换会话即作废旧扩展 ctx"]
  end
  Prompt --> P1 --> RS --> P2`,
      sections: [
        {
          heading: '7.1 System Prompt 段落化与 Skills 渐进式披露',
          body: `把 System Prompt 写成一大坨拼接字符串极难演进和局部更新。<code>system-prompt.ts</code> 的 <code>buildSystemPromptSections()</code> 将指令拆解为有序具名段落（<code>preamble</code>、<code>tools</code>、<code>rules</code>、<code>docs</code>、<code>project_context</code>、<code>skills</code>、<code>cwd</code>），除前导语外统一包在 <code>&lt;name&gt;...&lt;/name&gt;</code> 标签内，并通过 <code>diffSystemPromptSections()</code> 计算最小补丁。<br><br>
          而对于几十个动辄上千行的领域 SOP（如 <code>archify</code> / <code>cuda-skill</code>），<code>skills.ts</code> 采用工业界通行的<strong>渐进式披露（Progressive Disclosure）</strong>：<br>
          <ul>
            <li><strong>第 1 层（常驻内存）</strong>：启动时只解析所有 <code>SKILL.md</code> 的 YAML Frontmatter（严格校验长度与 kebab-case 命名），把 <code>name + description + filePath</code> 注入 <code>&lt;skills&gt;</code>；</li>
            <li><strong>第 2 层（按需读取）</strong>：只有当用户任务命中某技能描述时，Agent 才主动调用 <code>read</code> 读取 <code>SKILL.md</code> 完整规程；</li>
            <li><strong>第 3 层（按需引用）</strong>：技能附带的 <code>scripts/</code> 与 <code>references/</code> 仅在执行细节时按需加载，让基础 Prompt 永远精炼稳定。</li>
          </ul>`,
          sources: [
            { file: 'packages/coding-agent/src/core/system-prompt.ts', lines: [128, 228], label: 'buildSystemPromptSections 与 diff' },
            { file: 'packages/coding-agent/src/core/skills.ts', lines: [67, 130], label: 'SKILL.md Frontmatter 规范校验' }
          ]
        },
        {
          heading: '7.2 ExtensionRunner：为什么插件是最容易把 Agent 搞崩的危险源？',
          body: `允许第三方用 TypeScript 写 Hook 拦截消息流与工具调用，必须解决两大隐患：<strong>误删系统前缀</strong>与<strong>异步句柄跨会话串台</strong>：<br>
          <ul>
            <li><strong>两阶段 Context 拦截（<code>emitContext</code>, L1317–1378）</strong>：普通 <code>context</code> Hook 只能看到过滤掉 <code>system</code> 的对话消息，返回后由 <code>restoreSystemMessages()</code> 自动把系统消息与工具增量原封不动拼回，防止粗心插件把工具声明抹掉或破坏缓存；只有高阶 <code>context_with_system</code> 才允许修改完整 Transcript。</li>
            <li><strong>陈旧上下文立即失效（<code>invalidate()</code>, L734–747）</strong>：如果插件持有一个旧会话的 <code>ctx</code> 做异步请求，期间用户执行了 <code>/new</code> 或 <code>/fork</code>，<code>runner.ts</code> 立刻把旧句柄标为失效，任何属性访问调用 <code>assertActive()</code> 都会直接抛出异常，阻止“上一局会话的回调写进新会话”。</li>
          </ul>`,
          sources: [
            { file: 'packages/coding-agent/src/core/extensions/runner.ts', lines: [734, 747], label: 'invalidate() 句柄失效保护' },
            { file: 'packages/coding-agent/src/core/extensions/runner.ts', lines: [1317, 1378], label: 'emitContext 两阶段系统前缀守卫' }
          ]
        }
      ],
      takeaway: '渐进式披露是控制 Prompt 体积的通用范式；而对插件生态而言，隔离会话生命周期边界（invalidate）与保护系统前缀比提供更多 Hook 更重要。'
    },

    {
      id: 'm08',
      num: '08',
      title: '多 Agent 架构辩证法与持久化执行运行时 (pi-durable)',
      subtitle: 'Single-Spine vs Multi-Agent 统一准则、Decision Region 乐观读集、Park 挂起与崩溃恢复',
      readingTime: '26 min',
      keyFiles: ['packages/durable/src/harness/harness.ts', 'packages/durable/src/harness/scheduler.ts', 'packages/durable/src/harness/inbox.ts', 'packages/durable/src/harness/parks.ts', 'packages/durable/src/harness/live.ts', 'packages/durable/src/harness/compaction.ts'],
      visuals: [
        { type: 'image', src: 'assets/images/gpt/gpt-03-single-vs-multi.png', engine: 'GPT Image (Codex)', caption: '单脊柱连续决策 vs Durable 事务子任务树：何时保持共享上下文，何时安全拆分子会话' },
        { type: 'image', src: 'assets/images/gpt/gpt-04-durable-timeline.png', engine: 'GPT Image (Codex)', caption: 'pi-durable 持久化时空模型：Commit Log、Decision Region、Park 休眠唤醒与崩溃重放' }
      ],
      mermaid: `stateDiagram-v2
  [*] --> pending: admit / open()重启恢复running
  pending --> running: #region(读集无未发布写冲突)
  running --> sleeping: Park(kind='sleep', until)
  running --> waiting: Park(kind='wait', 无环等待校验)
  sleeping --> pending: 定时器触发
  waiting --> pending: 目标任务终结 / 外部唤醒
  running --> completing: 提交终结但仍有活跃普通子任务
  completing --> terminal: 自底向上所有子任务结算 (#finalize)
  running --> terminal: 无子任务直接完成`,
      sections: [
        {
          heading: '8.1 架构辩证法：Cognition vs Anthropic 如何达成工程统一？',
          body: `业界争论最激烈的问题莫过于：到底该坚持单 Agent（Cognition《Don't Build Multi-Agents》），还是采用 Orchestrator + 并行 Subagents（Anthropic Research System）？<br><br>
          整合 Pi 双层源码与 Codex 深度思辨，本质准则非常清晰：<strong>“决策连续性优先；仅当任务间可明确剥离共享状态、且结果契约自包含时才扇出子任务。”</strong><br>
          <ul>
            <li><strong>代码协同编辑 → 单脊柱主线（<code>pi-coding-agent</code>）</strong>：修改函数签名、同步更新调用方与测试高度依赖连续隐式决策；多代理各自为政极易冲突且 <code>Conversation.fork()</code> 并不自动隔离磁盘文件。</li>
            <li><strong>异步等待 / 独立只读调研 / 长周期工程 → 持久化任务图（<code>pi-durable</code>）</strong>：把每个子任务变成带所有权树（Ownership Tree）、事务存储（SQLite/JSONL）、收件箱与阻塞挂起的持久化状态机。</li>
          </ul>`
        },
        {
          heading: '8.2 揭秘 pi-durable 四大核心黑科技',
          body: `<ol>
            <li><strong>Group Commit 下的 <code>#region</code> 乐观读集门控（<code>scheduler.ts</code> L1431–1457）</strong>：为了极致吞吐，Storage 支持并发 Group Commit 写盘；这意味着一条决策提交已经发出但尚未发布到内存镜像。调度器在 <code>#region(decide, refresh)</code> 内同步记录每次读取的 Key 集合，若发现任一 Key 存在未发布写入者（<code>touch(key)</code> 返回 gate），立刻丢弃本次决策等 gate 落地后重算，<strong>零锁实现强一致调度</strong>！</li>
            <li><strong><code>completing</code> 两阶段终结与无环等待检查（L1210–1275, L2614–2729）</strong>：父任务请求退出或被上游取消时，只要名下还有活跃普通（非 <code>background</code>）子任务，就先进入 <code>completing</code> 状态持有结果，等待所有后代终结后由 <code>#finalize()</code> 自底向上收尾，彻底消灭孤儿进程。</li>
            <li><strong>防伪造 <code>parks.ts</code> 挂起机制</strong>：工具可以返回 <code>{ kind: 'sleep' | 'wait' }</code> 让任务释放全部内存并等待几天后唤醒；为防止外层复合工具胡乱伪造或吞并内部 Park，<code>parks.ts</code> 用不可伪造的私有 <code>Symbol (BASE_PARKS)</code> + <code>WeakSet</code> 验证每个复合工具返还的 Park 必须真实源自其底层工具。</li>
            <li><strong><code>InboxDoc</code> 边界升级 & <code>LiveDoc</code> 槽位二分查找</strong>：当收到重置请求（<code>head: 'self'</code>）时，<code>applyBoundary()</code> 强制将 <code>postTools</code> 边界升级为 <code>final</code>，确保在重置前排队的输入恰好落入重置后的新上下文；<code>LiveDoc</code> 对严格递增的 <code>nestedTools</code> 采用二分查找并仅在无活动槽位时打完整快照，防止 Delta 追踪器爆炸。</li>
          </ol>`,
          sources: [
            { file: 'packages/durable/src/harness/scheduler.ts', lines: [1431, 1457], label: '#region 乐观读集门控' },
            { file: 'packages/durable/src/harness/scheduler.ts', lines: [2432, 2560], label: '6条调度规则与 completing 终结' },
            { file: 'packages/durable/src/harness/parks.ts', lines: [1, 60], label: 'WeakSet + Symbol 防伪造挂起' },
            { file: 'packages/durable/src/harness/inbox.ts', lines: [80, 123], label: 'InboxDoc 边界放置与 stale 清理' }
          ]
        }
      ],
      takeaway: '记住 Codex 的重要忠告：TaskScheduler.open() 恢复 running -> pending 保证了“控制面不丢”，但外部 API 副作用仍需要业务层的幂等键（Idempotency Key）来守住最后一道防线。'
    },

    {
      id: 'm09',
      num: '09',
      title: '多模态交互表面：终端差分渲染 (pi-tui) 与 Headless RPC',
      subtitle: '16ms 节流 + nextTick 双通道、子树复用、Kitty 图像遮罩消除与 JSONL 背压控制',
      readingTime: '16 min',
      keyFiles: ['packages/tui/src/tui.ts', 'packages/coding-agent/src/modes/rpc/rpc-mode.ts'],
      mermaid: `flowchart LR
  CORE["AgentSession (唯一内核)"] -->|"Interactive"| TUI["pi-tui (differential render)<br/>子树复用 + 16ms节流/nextTick<br/>CURSOR_MARKER + Kitty遮罩清除"]
  CORE -->|"Headless IPC"| RPC["rpc-mode.ts<br/>takeOverStdout() 独占JSONL<br/>杂散日志转stderr + 写背压等待<br/>异步UI弹窗桥接 (UUID请求表)"]
  CORE -->|"Batch / CI"| PRT["print-mode.ts<br/>单次输出与退出码"]`,
      sections: [
        {
          heading: '9.1 pi-tui：如何在高频流式吐字下做到终端零闪烁？',
          body: `长会话下终端高度动辄上千行，如果每次 LLM 吐出一个字都全屏重算重绘，CPU 瞬间飙高且肉眼疯狂闪烁。<code>packages/tui/src/tui.ts</code> 实现了媲美现代前端 Virtual DOM 的终端渲染器：<br>
          <ul>
            <li><strong>子树引用复用（<code>renderChildLines</code>, L393–413）</strong>：缓存每个组件上次的宽度、子组件引用与输出行数组，历史气泡未变时直接 <code>O(1)</code> 复用行数组零拷贝。</li>
            <li><strong>双通道调度</strong>：模型流式更新走 <code>16ms</code>（60fps）节流；用户敲键盘立即触发 <code>process.nextTick</code> 重绘并取消节流定时器，保证打字跟手零延迟。</li>
            <li><strong>Overlay 叠加层与 Kitty 图像冲突</strong>：由于终端高分辨率图片层（Kitty/iTerm2）优先级高于文本，弹出模态框时 <code>hideImagesUnderOverlay()</code> 会精确剔除被遮挡列区间内的图像转义序列，并用私有 <code>CURSOR_MARKER</code> 定位硬件光标位置，退出时靠 <code>process.on('exit')</code> 兜底恢复终端状态。</li>
          </ul>`,
          sources: [
            { file: 'packages/tui/src/tui.ts', lines: [393, 413], label: 'renderChildLines 子树引用复用' },
            { file: 'packages/tui/src/tui.ts', lines: [1163, 1211], label: '16ms 节流与 nextTick 立即渲染' }
          ]
        },
        {
          heading: '9.2 rpc-mode：守住机器可读的 JSONL 线缆边界',
          body: `将 CLI Agent 嵌入 IDE（如 VS Code）或 Web 后端时，最怕某个第三方扩展顺手写了一句 <code>console.log('debug')</code> 把结构化 JSONL 协议流污染崩坏。<br>
          <code>rpc-mode.ts</code> 调用 <code>takeOverStdout()</code> 把标准输出独占给 JSONL，其余杂散诊断全数重路由到 <code>stderr</code>，每次写事件流都会等待 <code>waitForRawStdoutBackpressure()</code> 防止高速输出撑爆管道缓冲区；同时把 <code>select/confirm/input</code> 扩展弹窗通过 UUID 挂起表桥接到远端宿主 UI，实现了“核心无界面、交互全可插拔”。`,
          sources: [
            { file: 'packages/coding-agent/src/modes/rpc/rpc-mode.ts', lines: [56, 340], label: 'takeOverStdout 背压与扩展 UI 桥接' }
          ]
        }
      ],
      takeaway: '协议洁癖决定了集成生态的上限：只要 stdout 永远保持纯净的 JSONL 与背压感知，任何 GUI/IDE/Web 服务都能零侵入托管你的 Agent。'
    },

    {
      id: 'm10',
      num: '10',
      title: '可观测性、防作弊评测闭环与生产级设计 Checklist',
      subtitle: '零运行时开销编译期 Span Schema、POSIX 降权 Eval 沙箱与 15 条黄金工程铁律',
      readingTime: '18 min',
      keyFiles: ['packages/telemetry/src/index.ts', 'packages/evals/src/harness.ts'],
      mermaid: `flowchart LR
  TEL["pi-telemetry<br/>编译期校验 Span 名称/层级/属性<br/>运行时零校验开销透传"] --> REC["记录 Token / Cost / SystemPrompt SHA256 / JSONL快照"]
  EVAL["pi-evals 隔离准备"] --> STRIP["剥离宿主机 env & auth.json -> 仅注入单目标内存凭证"]
  STRIP --> CACHE["Vitest 编译缓存 chmod 0o600"]
  CACHE --> DROP["POSIX setgroups([]) + setgid + setuid 降权运行工具"]
  DROP --> ASSERT["确定性结果断言 + 文档变体对比"]`,
      sections: [
        {
          heading: '10.1 编译期类型安全的遥测（pi-telemetry）',
          body: `在大型 Agent 系统中，Span 名称拼写错误或遗漏必填统计属性往往在线上跑了几周才被发现。<code>packages/telemetry/src/index.ts</code> 运用 TypeScript 高级条件类型映射构建了 <code>defineTelemetrySchema()</code> 与 <code>createTypedSpanStarter()</code>：<strong>在编译期强校验 Span 父子嵌套关系、必填开始/结束属性及跨模块 Span 重名冲突</strong>，而运行时的 <code>bindTypedSpanStarter()</code> 仅是一层零校验透传，不花一毫额外 CPU。`,
          sources: [
            { file: 'packages/telemetry/src/index.ts', lines: [179, 246], label: '编译期强类型 Span Schema' }
          ]
        },
        {
          heading: '10.2 防作弊评测沙箱（pi-evals）：怎样防止被测 Agent 越权偷看答案或密钥？',
          body: `如果评测基准直接以当前开发者权限运行被测 Coding Agent，模型只需跑一条 <code>bash</code> 命令就能读出环境变量里的 API Key、宿主机其他目录下的缓存甚至评测测试脚本本身！<br>
          <code>packages/evals/src/harness.ts</code> 展示了严谨的<strong>防御性评测基建</strong>：先在临时目录构造隔离 <code>HOME</code> 与 <code>InMemoryCredentialStore</code>；删除 <code>auth.json</code> 与所有 <code>PI_EVAL_*</code> 环境变量；将 Vitest 编译缓存锁死为 <code>0o600</code>（并校验确实不可读）；随后通过 POSIX <code>setgroups([]) / setgid / setuid</code> 彻底降权启动工具，保证客观、不可作弊的 Benchmark 结果。`,
          sources: [
            { file: 'packages/evals/src/harness.ts', lines: [82, 188], label: '环境变量清理、0o600 缓存锁定与 POSIX 降权' }
          ]
        },
        {
          heading: '10.3 生产级 Agent 架构师 15 条黄金自检清单',
          body: `<ol>
            <li><strong>控制权归位</strong>：确定性流水线优先用代码 Workflow；开放探索才用 Loop，并确保 Loop 具备硬边界与双队列（Steering / FollowUp）。</li>
            <li><strong>前缀锁死</strong>：一切 System Prompt / 工具集变更优先设计为 Append-Only 增量，用实测 <code>cache_read_tokens</code> 验证而非盲猜。</li>
            <li><strong>预览与执行隔离</strong>：流式 JSON 解析用 Credit 摊还防止 <code>O(N²)</code>，最终执行前必须重新做权威解析 + Schema 校验。</li>
            <li><strong>截断整批拒执</strong>：<code>stopReason === 'length'</code> 时绝不执行该条消息中的任何工具调用。</li>
            <li><strong>不劈开 Tool 配对</strong>：Compaction 切点必须避开 <code>toolResult</code>，宁可触发 Split-Turn 双段摘要也不产生悬空工具结果。</li>
            <li><strong>跨代记忆账本</strong>：持久化 <code>readFiles / modifiedFiles</code> 与决策证据锚点，防止长会话多次压缩后失忆。</li>
            <li><strong>日志即分支树</strong>：原始轨迹 Append-Only 上链（<code>id/parentId</code>），工作集由 Projection 动态生成，支持随时回滚分叉。</li>
            <li><strong>保序并行与同文件锁</strong>：工具并发执行但按源顺序落账；写/改工具必须在 <code>realpath</code> 粒度串行排队且不在 <code>abort</code> 时提前放锁。</li>
            <li><strong>ACI 容错与截断</strong>：模糊匹配宽容弯引号/空格差异，所有工具输出强制行/字节双上限，超大日志落盘传路径。</li>
            <li><strong>失败轨迹保留</strong>：错误结果保留在历史中是最好的在线反面教材，不要人为洗白错误栈。</li>
            <li><strong>按需披露工具与技能</strong>：庞大工具集走 <code>tool-search</code>，领域长手册走 <code>SKILL.md</code> 三层渐进式披露。</li>
            <li><strong>沙箱必过宿主门禁</strong>：CodeAct (WASM) 屏蔽了原生 FS/网络，但回调宿主工具时必须逐次经过 <code>beforeToolCall</code>。</li>
            <li><strong>单脊柱优先</strong>：共享状态编辑坚守单主线上下文；只有边界清晰、可独立压缩汇总的任务才拆子代理。</li>
            <li><strong>持久不等于幂等</strong>：崩溃重启恢复状态机后，外部副作用仍需幂等键或外部状态核验。</li>
            <li><strong>降权独立评测</strong>：用 POSIX 降权与 <code>systemPromptSha256</code> 锁定可复现评测基线。</li>
          </ol>`
        }
      ],
      takeaway: '恭喜你走完 Agent 架构十大核心模块！现在可以打开「Pi 源码阅读器」用 5 条端到端调用链逐行印证今天学到的每一条设计原理。'
    }
  ]
};
