import fs from 'node:fs';
import path from 'node:path';

const PI_REPO = '/home/xzw/projects/pi/pi_code';
const PACKAGES_DIR = path.join(PI_REPO, 'packages');
const OUT_ROOT = '/home/xzw/projects/pi/mini-agent-repo/docs/pi-academy/data';
const SHARDS_DIR = path.join(OUT_ROOT, 'shards');

fs.mkdirSync(SHARDS_DIR, { recursive: true });

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-chrome', 'dist-firefox', 'coverage', '.git']);
const SKIP_FILES = new Set(['models.generated.ts', 'package-lock.json']);
const ALLOWED_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.json', '.md', '.css', '.html']);

// 40 核心必读源码文件（含行级批注元数据），直接内联在 pi-source-bundle.js 离线可用
const FEATURED_FILES = [
  {
    path: 'packages/agent/src/agent-loop.ts',
    pkg: 'agent',
    title: 'AgentLoop 双层控制流核心引擎',
    badge: 'Core Loop',
    summary: '实现 runLoop 外层 followUp 循环与内层 steering/toolCalls 循环、declareToolChanges 工具增量声明、length 截断拒执、保序并发/串行工具调度及 beforeToolCall/afterToolCall 钩子。',
    annotations: [
      { lines: [172, 227], title: '双层 Loop 与边界队列注入', body: '外层 while(true) 处理 followUpMessages 与 explicitContinuation；内层 while(hasMoreToolCalls || pendingMessages.length > 0) 在每轮开始前调用 prepareNextTurn 并把 preparedMessages + pendingMessages 经过 declareToolChanges 后追加进上下文。' },
      { lines: [254, 287], title: 'length 截断整批拒执防线', body: '当 message.stopReason === "length" 时不执行任何看似合法的工具调用（因为同批可能存在后续未写完的配套操作），直接调用 failToolCallsFromTruncatedMessage 返回错误结果让模型重新发起。' },
      { lines: [342, 384], title: 'declareToolChanges 增量声明', body: '对比当前可执行工具集 context.tools 与历史 transcript 声明的工具状态（getCurrentTools），仅把差值 toolsAdded / toolsRemoved 作为 SystemMessage 追加或更新到本轮待发送系统消息，尽量避免改写请求头部的 KV-Cache 前缀。' },
      { lines: [592, 660], title: '顺序 Preflight + 并发执行 + 源顺序归档', body: 'executeToolCallsParallel 先按顺序完成 Schema 校验与 beforeToolCall 检查，随后 Promise.all 并发执行工具（即时发送 tool_execution_end），最后严格按 assistant 原始声明顺序依次 emit 并 push toolResult 消息。' }
    ]
  },
  {
    path: 'packages/agent/src/agent.ts',
    pkg: 'agent',
    title: 'Agent 状态机与队列封装',
    badge: 'State Container',
    summary: '封装 AgentState、PendingMessageQueue（one-at-a-time vs all）、ActiveRun 生命周期锁、AbortSignal 传播以及按订阅顺序 await 的事件派发。',
    annotations: [
      { lines: [149, 180], title: 'PendingMessageQueue 双模式排空', body: '支持 "one-at-a-time"（每次边界只弹出最早一条，默认）与 "all"（一次弹出全部排队消息）。' },
      { lines: [393, 420], title: 'continue() 与 skipInitialSteeringPoll', body: '当最后一条消息是 assistant 时，若 steeringQueue 非空则立刻将其作为本轮驱动消息启动，并通过 skipInitialSteeringPoll: true 防止进入 runLoop 首轮时重复拉取。' },
      { lines: [575, 622], title: 'processEvents 先同步归约后异步 await', body: '先同步更新 _state（如替换 pendingToolCalls Set、更新 streamingMessage），再按订阅顺序逐一 await listener，确保 waitForIdle() 直到所有前端/持久化监听器结算后才 resolve。' }
    ]
  },
  {
    path: 'packages/agent/src/types.ts',
    pkg: 'agent',
    title: 'Agent 核心类型契约与钩子接口',
    badge: 'Contracts',
    summary: '定义 StreamFn、AgentLoopConfig、AgentMessage（含声明合并扩展点）、PrepareRequest、FinishTurn 与 ToolCallHooks 契约。',
    annotations: [
      { lines: [19, 38], title: 'StreamFn 不抛异常契约', body: '强制要求 StreamFn 只接收归一化后的 TranscriptContext（系统提示和工具声明全在 SystemMessage 内），且所有请求失败都必须编码为事件流与 stopReason: "error"|"aborted"，禁止直接抛异常打断事件序列。' },
      { lines: [351, 375], title: 'CustomAgentMessages 声明合并', body: '通过 TypeScript Declaration Merging 允许上层应用注入自定义消息类型（如 BashExecutionMessage、CustomMessage），并在 convertToLlm 边界统一翻译或过滤。' }
    ]
  },
  {
    path: 'packages/agent/src/stream-fn.ts',
    pkg: 'agent',
    title: '默认流式桥接入口',
    badge: 'Stream Bridge',
    summary: '将 AgentLoop 与 @earendil-works/pi-ai 的流式推理层衔接起来。',
    annotations: []
  },
  {
    path: 'packages/ai/src/utils/transcript.ts',
    pkg: 'ai',
    title: 'TranscriptContext 增量重放与 KV-Cache 保护',
    badge: 'KV-Cache Engine',
    summary: '通过追加式 SystemMessage（toolsAdded / toolsRemoved / sections patch）保持对话前缀不可变以命中 KV-Cache，并在不原生支持中段系统消息的 Provider 上 via collapseSystemMessages 折叠重放。',
    annotations: [
      { lines: [25, 34], title: 'normalizeContext 唯一准入闸口', body: '将外部传入的 Context.systemPrompt 与 Context.tools 折叠进前导 SystemMessage，返回品牌类型 TranscriptContext，从编译期杜绝 Provider 适配器直接读取散落字段。' },
      { lines: [57, 102], title: 'getCurrentTools & getCurrentSystemMessage 确定性重放', body: '按时序重放全部 SystemMessage：顺序应用 toolsRemoved / toolsAdded，追加普通文本并按名覆盖或置 null 删除 sections，随时还原任意时刻的完整状态。' },
      { lines: [108, 120], title: 'resolveTranscript 跨 Provider 适配分流', body: '支持对话中段 SystemMessage 的模型保留原位增量以锁定 KV-Cache 前缀；不支持的模型自动调用 collapseSystemMessages() 将状态折叠回开头。' }
    ]
  },
  {
    path: 'packages/ai/src/utils/streaming-json.ts',
    pkg: 'ai',
    title: '流式不完整 JSON 抢救解析器',
    badge: 'Streaming Parser',
    summary: '流式接收工具调用参数时用于 UI 预览；采用 Credit 摊还机制保证拷贝复杂度为 O(N)，结束时交回完整校验而非拿残缺预览当参数。',
    annotations: [
      { lines: [89, 155], title: 'Credit 摊还 O(N) 快照机制', body: '每次 append() 积累 CREDIT_PER_APPEND(256) + 8 * len 信用；snapshot() 仅当开放路径浅拷贝成本 pathCost <= credit 时才重建开放路径，防止高频流式推送大型 JSON 时退化为 O(N^2)。' },
      { lines: [452, 500], title: 'ToolCallArgumentsStream 预览与权威校验分离', body: '流式期间用增量 parser 给 UI 提供实时预览；finish() 时用完整原始文本调用 parseToolCallArguments()，无法解析则标记 argumentsError，绝不拿半截抢救对象喂给工具执行。' }
    ]
  },
  {
    path: 'packages/ai/src/utils/overflow.ts',
    pkg: 'ai',
    title: '跨 Provider 上下文溢出模式识别',
    badge: 'Overflow Guard',
    summary: '统一识别 Anthropic/OpenAI/Google/Bedrock 等各厂商异构的 Context Window 溢出报错并触发自动压缩。',
    annotations: [
      { lines: [147, 191], title: '三重溢出检测策略', body: '1) stopReason==="error" 且排除限流(429)后匹配多厂商溢出正则；2) z.ai 风格静默溢出（stop 但 input+cacheRead > contextWindow）；3) MiMo 风格零输出截断溢出（length 且 output===0 且逼近 99% 窗口）。' }
    ]
  },
  {
    path: 'packages/ai/src/utils/retry.ts',
    pkg: 'ai',
    title: '指数退避与限流重试引擎',
    badge: 'Resilience',
    summary: '区分不可重试的配额/账单错误与瞬态网络/429/5xx 错误，并在退避睡眠期间正确响应 AbortSignal。',
    annotations: [
      { lines: [261, 327], title: 'retryAssistantCall 与 Abort 状态归一化', body: '先排除 quota/billing 等不可重试限制错误，再做指数退避；若睡眠中途被 abort，将上次错误响应剥离 errorMessage 并转为 stopReason: "aborted"。' }
    ]
  },
  {
    path: 'packages/ai/src/cache-warming.ts',
    pkg: 'ai',
    title: 'Prompt Cache 预热与保活原语',
    badge: 'Cache Warming',
    summary: '基于经济学期望收益公式控制大上下文提示词前缀的缓存保温刷新，降低首 Token 延迟（TTFT）。',
    annotations: [
      { lines: [46, 107], title: '保温时机与经济学决策公式', body: '在 TTL 的 90% 或 TTL-10s 触发评估；若为非 adaptive thinking 的 Anthropic 请求则返回 false 避免 maxTokens:1 破坏 cache key；仅当 expectedSavings = continuationProb * missCost - warmCost >= 0.05 时才执行保温。' }
    ]
  },
  {
    path: 'packages/ai/src/types.ts',
    pkg: 'ai',
    title: 'pi-ai 统一消息与多模态协议模型',
    badge: 'LLM Wire Types',
    summary: '定义 SystemMessage、UserMessage、AssistantMessage、ToolResultMessage、Usage 与 TranscriptContext 品牌类型。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/agent-session.ts',
    pkg: 'coding-agent',
    title: 'AgentSession 运行时核心（交互/Print/RPC 共享）',
    badge: 'Session Core',
    summary: '串联 Agent、SessionManager、Compaction、ModelRegistry、ExtensionRunner 与自动重试，是三种 I/O 模式的唯一业务内核。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/session-manager.ts',
    pkg: 'coding-agent',
    title: 'JSONL v3 树状会话 DAG 与投影引擎',
    badge: 'Memory DAG',
    summary: '使用 id/parentId 构建不可变追加式会话树，支持无损分支切换、buildSessionProjection 上下文投影与 CompactionEntry 边界重放。',
    annotations: [
      { lines: [43, 180], title: 'SessionEntry 磁盘条目联邦模型', body: '包含 message、thinking_level_change、model_change、usage（仅统计不进上下文）、compaction、branch_summary、context_edit 等多种类型，全部以 id/parentId 串成树状历史。' },
      { lines: [476, 576], title: 'buildSessionProjection 视图投影', body: '从 leafId 回溯主路径，定位最后一个 compaction 检查点，收集分支局部的 context_edit，并置空被新检查点覆盖的旧 compaction 条目，生成模型当轮真正看到的线性上下文。' },
      { lines: [1194, 1235], title: '延迟落盘与异常回滚不变量', body: '新会话直到首条真实对话出现前不建 .jsonl 文件；_appendEntry() 在写盘失败时回滚内存数组、byId 索引与 leafId，杜绝内存与磁盘分叉。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/compaction/compaction.ts',
    pkg: 'coding-agent',
    title: '结构化上下文压缩与 FileOps 跨代记忆',
    badge: 'Compaction',
    summary: '实现 reserveTokens/keepRecentTokens 切点定位、结构化摘要生成以及跨多次压缩持久化 readFiles/modifiedFiles 防止 Agent 失忆。',
    annotations: [
      { lines: [60, 88], title: 'extractFileOperations 跨代文件账本', body: '不仅从待压缩消息提取 read/edit/write 路径，还继承上一轮 CompactionEntry.details 中的 readFiles/modifiedFiles，避免长对话多轮压缩后丢失早期改过的文件名。' },
      { lines: [227, 270], title: 'estimateProjectedContextTokens 失效保护', body: '检查最后一条带 usage 的消息是否落在最新 context_edit 或 compaction 之后；若旧 usage 已过时，强制按投影后文本重算 token，防止误触发或漏触发压缩。' },
      { lines: [448, 503], title: 'findCutPoint 严禁在 toolResult 处切割', body: '从尾端倒数累加 token 到达 keepRecentTokens，仅允许落在 user/assistant/summary 等合法边界，绝不拆散 toolCall 与 toolResult 配对；若落在 Turn 中间则标记 isSplitTurn 分别摘要前缀与历史。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/compaction/branch-summarization.ts',
    pkg: 'coding-agent',
    title: '树状分支切换摘要生成',
    badge: 'Branch Summary',
    summary: '当用户在会话树中跳转到另一条分支时，通过 LCA 公共祖先回溯生成放弃分支的探索结论，避免知识断层。',
    annotations: [
      { lines: [115, 154], title: 'collectEntriesForBranchSummary LCA 差集回溯', body: '寻找 oldLeafId 与 newLeafId 的最近公共祖先，仅收集从分叉点到 oldLeafId 的独占探索路径并生成结构化摘要，写入新分支的 BranchSummaryEntry。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/compaction/utils.ts',
    pkg: 'coding-agent',
    title: '压缩序列化与文件操作轨迹提取',
    badge: 'FileOps Tracker',
    summary: '从 ToolCall（含 codemode 嵌套调用）中提取 read/edit/write 操作轨迹并序列化会话供摘要模型消费。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/system-prompt.ts',
    pkg: 'coding-agent',
    title: '结构化 System Prompt 段落装配与 Diff',
    badge: 'Prompt Builder',
    summary: '将 System Prompt 拆分为具名 XML sections 与规则去重集合，支持 diffSystemPromptSections 增量补丁更新。',
    annotations: [
      { lines: [128, 192], title: 'buildSystemPromptSections 具名标签化', body: '将 preamble、tools、rules、docs、addendum、project_context、skills、cwd 拆为独立 section（自动过滤 hiddenTools），便于后续精确增量修补而非整段重写。' },
      { lines: [216, 228], title: 'diffSystemPromptSections 最小补丁计算', body: '对比当前与上一状态的 sections 键值，仅输出变更项与置 null 删除项。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/skills.ts',
    pkg: 'coding-agent',
    title: 'Agent Skills 规范校验与渐进式披露',
    badge: 'Progressive Skills',
    summary: '扫描 SKILL.md、校验 Frontmatter 元数据并将轻量摘要注入 system prompt，正文由 Agent 按需读取。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/extensions/runner.ts',
    pkg: 'coding-agent',
    title: 'Extensions 生命周期拦截器调度引擎',
    badge: 'Extension Bus',
    summary: '管理 context、tool_call、tool_result、session_before_compact 等插件 Hook 的优先级与句柄失效隔离。',
    annotations: [
      { lines: [734, 747], title: 'invalidate() 陈旧上下文句柄拦截', body: '会话切换/重载后立即使旧扩展上下文失效，后续任何属性访问都会调用 assertActive() 抛出清晰错误，防止跨会话串台污染。' },
      { lines: [1317, 1378], title: 'emitContext 两阶段系统前缀保护', body: '第一阶段 context 仅向插件暴露非 system 消息并由 restoreSystemMessages() 还原头部以保护 KV-Cache；第二阶段 context_with_system 才开放完整 transcript 修改权。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/extensions/wrapper.ts',
    pkg: 'coding-agent',
    title: '注册工具与 ToolLoadout 包装层',
    badge: 'Tool Wrapper',
    summary: '将扩展自定义工具与动态暴露策略包装成标准 AgentTool。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/tools/file-mutation-queue.ts',
    pkg: 'coding-agent',
    title: '单文件级 Promise 链互斥锁',
    badge: 'Concurrency Lock',
    summary: '按 realpath 维度串行化同一文件的写/改操作，同时保持不同文件间的并行执行能力。',
    annotations: [
      { lines: [32, 61], title: 'realpath 分桶锁 + 串行注册门控', body: '通过全局 registrationQueue 保护 Map 查找与替换的原子性；不同 realpath 完全并发，同一 realpath 严格排队，并在 finally 中精确清理尾部链条。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/tools/truncate.ts',
    pkg: 'coding-agent',
    title: 'ACI 工具输出双上限截断引擎',
    badge: 'Output Guard',
    summary: '严格执行 2000 行 / 50KB 完整行头尾截断，防止单次工具输出撑爆上下文窗口。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/tools/read.ts',
    pkg: 'coding-agent',
    title: 'Read 工具（流式行分页与图片自适应）',
    badge: 'ACI Tool',
    summary: '常规范围走 selectLinesFromStream 流式读取避免大文件 OOM，并结合 processImage 做图片缩放适配。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/tools/edit.ts',
    pkg: 'coding-agent',
    title: 'Edit 工具与并发文件锁集成',
    badge: 'ACI Tool',
    summary: '结合 withFileMutationQueue 与模糊/精确 diff 替换；在 await 边界检查 abort 而非监听事件提前释放锁。',
    annotations: [
      { lines: [158, 175], title: '不提前释放写锁的 Abort 安全策略', body: '注释点明关键工程不变量：绝不用 abort 事件立刻 reject Promise，否则底层 fs 写入还在飞时队列锁就已释放给下一个写者；改为在各个 await 边界通过 throwIfAborted() 检查。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/core/tools/edit-diff.ts',
    pkg: 'coding-agent',
    title: '智能 Diff 匹配与空白容错引擎',
    badge: 'Diff Engine',
    summary: '处理模型常见智能引号/尾空格差异，校验唯一性与区间互斥后仅改写受影响字节并保留原始行尾，且仅在 32 行窗口内计算 Diff。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/tools/write.ts',
    pkg: 'coding-agent',
    title: 'Write 工具（父目录自动创建与写锁）',
    badge: 'ACI Tool',
    summary: '通过文件修改队列安全写入文件。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/core/tools/bash.ts',
    pkg: 'coding-agent',
    title: 'Bash 工具（进程树清理与临时溢出转储）',
    badge: 'Shell ACI',
    summary: 'detached 进程树管理，超截断上限时自动落盘临时文件并返回路径，实践外部记忆卸载原则。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/extensions/codemode/tool.ts',
    pkg: 'coding-agent',
    title: 'CodeMode 扩展入口工具（CodeAct 落地）',
    badge: 'CodeAct',
    summary: '将多步工具调用编排收敛为单次 TypeScript/JS 脚本执行，把当前工具声明动态生成为沙箱全局 API。',
    annotations: [
      { lines: [370, 440], title: 'prepareCodemodeLoadout 与 Lark 语法约束', body: '标记 codemode 自身 exposure: "model-only" 防止无限套娃，按 inlineBudget 轮询各命名空间生成精简 API 描述，并用 CODEMODE_SOURCE_GRAMMAR 约束采样直接输出可执行 JS。' }
    ]
  },
  {
    path: 'packages/coding-agent/src/extensions/codemode/execute.ts',
    pkg: 'coding-agent',
    title: 'CodeMode 宿主工具桥接与 Worker 限流',
    badge: 'Sandbox Bridge',
    summary: '限制并发 QuickJS Worker 与 256MB 内存上限，脚本调用宿主工具时完整走 ctx.executeTool 鉴权与钩子管线。',
    annotations: []
  },
  {
    path: 'packages/codemode/src/declarations.ts',
    pkg: 'codemode',
    title: 'JSON Schema 到 TypeScript `.d.ts` 编译器',
    badge: 'Schema -> TS',
    summary: '把工具参数 JSON Schema 渲染成模型最擅长阅读的 TypeScript 类型签名与示例。',
    annotations: []
  },
  {
    path: 'packages/codemode/src/runtime/execution.ts',
    pkg: 'codemode',
    title: 'QuickJS-WASM 沙箱执行器与确定性重放',
    badge: 'WASM Isolation',
    summary: '防御脚本篡改原型污染桥接报文（BridgeError），并支持基于单调序号 seq 与外部时钟的确定性重放。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/extensions/tool-search/tool.ts',
    pkg: 'coding-agent',
    title: '海量工具按需检索与动态挂载（Tool Search）',
    badge: 'Dynamic Loadout',
    summary: '使用 BM25 多字段加权排序检索延迟工具并动态调用 setActiveTools 激活，避免初始 Context 膨胀。',
    annotations: [
      { lines: [213, 314], title: 'Bm25Ranker 与 searchAndLoad', body: '名称字段 3x 权重、纯 ASCII 跳过 Intl.Segmenter 提速 15 倍、精确名匹配优先；命中后通过 setActiveTools 激活供下一轮模型调用并持久化入会话树。' }
    ]
  },
  {
    path: 'packages/mcp/src/client.ts',
    pkg: 'mcp',
    title: 'MCP (Model Context Protocol) 客户端内核',
    badge: 'MCP Client',
    summary: '支持经典有状态与 2026-07-28 无状态协议自动降级、Mcp-Param-* 头绑定自愈与多轮 inputRequests。',
    annotations: []
  },
  {
    path: 'packages/durable/src/harness/harness.ts',
    pkg: 'durable',
    title: 'pi-durable 持久化 Harness 门面与会话协调',
    badge: 'Durable Harness',
    summary: '构建在事务型 Storage 之上的多对话/子任务编排运行时，支持提交队列、崩溃恢复与父子 Fork。',
    annotations: []
  },
  {
    path: 'packages/durable/src/harness/scheduler.ts',
    pkg: 'durable',
    title: 'Durable TaskScheduler 确定性任务调度器',
    badge: 'Task Scheduler',
    summary: '通过 Group Commit Decision Region、completing 两阶段终结与无环等待图检验实现崩溃安全的多任务编排。',
    annotations: [
      { lines: [1431, 1457], title: '#region 乐观读集门控（Decision Region）', body: '在 Group Commit 并发写盘模型下，任何决策同步记录读取 key 集合；若存在未发布写入者则丢弃决策待 gate 释放后重算，杜绝脏读幻读。' },
      { lines: [2432, 2560], title: '6 条调度优先级规则与两阶段 completing', body: '有活跃子任务的父任务先进入 completing 等待后代全部终结，再自底向上执行清理；每次 checkpoint 必须有状态推进否则主动 fault 防止死循环。' }
    ]
  },
  {
    path: 'packages/durable/src/harness/parks.ts',
    pkg: 'durable',
    title: 'Durable Parks：长时任务挂起与防伪造保护',
    badge: 'Suspend / Resume',
    summary: '允许工具返回 sleep/wait Park 释放内存；用 WeakSet + Symbol 验证复合工具只能转发底层合法 Park。',
    annotations: []
  },
  {
    path: 'packages/durable/src/harness/inbox.ts',
    pkg: 'durable',
    title: 'Durable InboxDoc 事务级收件箱',
    badge: 'Inbox Queue',
    summary: '持久化 steer/followUp/write 队列，包含 reset 边界升级与过期输入自动标记 stale。',
    annotations: []
  },
  {
    path: 'packages/coding-agent/src/modes/rpc/rpc-mode.ts',
    pkg: 'coding-agent',
    title: 'JSONL Headless RPC 模式适配器',
    badge: 'IPC / RPC',
    summary: '接管 stdout 专供 JSONL 输出并等待背压，支持扩展 UI 弹窗异步桥接与双阶段 SIGTERM 优雅关机。',
    annotations: []
  },
  {
    path: 'packages/tui/src/tui.ts',
    pkg: 'tui',
    title: 'pi-tui 终端差分渲染引擎',
    badge: 'Differential TUI',
    summary: '子树引用复用、16ms 节流 + nextTick 立即通道、Overlay 遮罩清除 Kitty 图像与 CURSOR_MARKER 分离。',
    annotations: []
  },
  {
    path: 'packages/telemetry/src/index.ts',
    pkg: 'telemetry',
    title: 'pi-telemetry 零开销编译期 Schema 遥测',
    badge: 'Observability',
    summary: '利用 TS 条件类型在编译期杜绝 Span 重名与属性误传，运行时透传零额外校验开销。',
    annotations: []
  },
  {
    path: 'packages/evals/src/harness.ts',
    pkg: 'evals',
    title: 'pi-evals POSIX 降权安全评测闭环',
    badge: 'Eval Harness',
    summary: '剥离隔离环境凭证并用 setuid/setgid 降权运行 Agent 工具，防止模型越权偷看测试数据或密钥。',
    annotations: []
  }
];

function extractOutline(content) {
  const outline = [];
  const lines = content.split('\n');
  const re = /^(?:export\s+(?:async\s+)?(?:function|class|interface|type|const)|(?:async\s+)?function|class)\s+([A-Za-z0-9_]+)/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      outline.push({
        name: m[1],
        line: i + 1,
        kind: lines[i].includes('interface') || lines[i].includes('type ') ? 'type' : lines[i].includes('class ') ? 'class' : 'fn'
      });
    }
  }
  return outline.slice(0, 80);
}

const packageNames = fs.readdirSync(PACKAGES_DIR).filter((name) => {
  const p = path.join(PACKAGES_DIR, name);
  return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'src'));
}).sort();

const shardContents = new Map();
for (const pkg of packageNames) {
  shardContents.set(pkg, {});
}

function walkDir(dir, baseRel, pkg) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const nodes = [];
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name) || SKIP_FILES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const children = walkDir(full, rel, pkg);
      if (children.length > 0) {
        nodes.push({ name: entry.name, path: rel, type: 'dir', children });
      }
    } else {
      const ext = path.extname(entry.name);
      if (!ALLOWED_EXTS.has(ext)) continue;
      const stat = fs.statSync(full);
      if (stat.size > 250_000) continue; // skip huge data artifacts for GitHub Pages friendliness
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split('\n').length;
      nodes.push({ name: entry.name, path: rel, type: 'file', lines, bytes: stat.size });
      // Pack src/ files into package shard for pure-static GitHub Pages full reading & search
      if (rel.startsWith(`packages/${pkg}/src/`)) {
        shardContents.get(pkg)[rel] = {
          path: rel,
          pkg,
          lines,
          outline: extractOutline(content),
          content
        };
      }
    }
  }
  return nodes;
}

const tree = packageNames.map((pkg) => ({
  name: pkg,
  path: `packages/${pkg}`,
  type: 'dir',
  children: walkDir(path.join(PACKAGES_DIR, pkg), `packages/${pkg}`, pkg)
}));

const files = {};
const featuredList = [];
for (const item of FEATURED_FILES) {
  const abs = path.join(PI_REPO, item.path);
  if (!fs.existsSync(abs)) {
    console.warn('Missing featured file:', item.path);
    continue;
  }
  const content = fs.readFileSync(abs, 'utf8');
  const lines = content.split('\n').length;
  const outline = extractOutline(content);
  files[item.path] = {
    path: item.path,
    pkg: item.pkg,
    lines,
    outline,
    annotations: item.annotations || [],
    content
  };
  featuredList.push({
    ...item,
    lines,
    outline
  });
}

let totalFiles = 0;
let totalLines = 0;
function countTree(nodes) {
  for (const n of nodes) {
    if (n.type === 'file') {
      totalFiles++;
      totalLines += n.lines || 0;
    } else if (n.children) {
      countTree(n.children);
    }
  }
}
countTree(tree);

// Write per-package shards
const shardMeta = {};
for (const pkg of packageNames) {
  const obj = shardContents.get(pkg);
  const shardPath = path.join(SHARDS_DIR, `pkg-${pkg}.json`);
  const jsonText = JSON.stringify({ pkg, files: obj });
  fs.writeFileSync(shardPath, jsonText, 'utf8');
  shardMeta[pkg] = {
    fileCount: Object.keys(obj).length,
    bytes: Buffer.byteLength(jsonText),
    url: `data/shards/pkg-${pkg}.json`
  };
}

// 5 条端到端真实执行流追踪数据
const callFlows = [
  {
    id: 'flow-turn-steering',
    title: '01 · 用户提问 → 流式响应 → 并行工具调用 → Steering 边界插队',
    badge: 'AgentLoop 核心链路',
    summary: '追踪一条用户指令如何经 Agent.prompt() 进入 runLoop 双层状态机、触发并行工具执行（带 beforeToolCall / 文件锁）以及用户在途 Steering 如何在 Turn 边界平滑接管。',
    steps: [
      {
        step: 1,
        actor: 'Agent (状态壳)',
        action: '入口加锁与队列初始化',
        file: 'packages/agent/src/agent.ts',
        startLine: 382,
        endLine: 455,
        detail: '校验 activeRun 防止重入，通过 normalizePromptInput() 封装用户文本/图片为 UserMessage，创建 AbortController 栅栏后调用 runAgentLoop()。'
      },
      {
        step: 2,
        actor: 'runLoop (外/内循环)',
        action: 'declareToolChanges 工具增量宣布',
        file: 'packages/agent/src/agent-loop.ts',
        startLine: 188,
        endLine: 227,
        detail: '拉取 getSteeringMessages()，通过 declareToolChanges() 对比 context.tools 与历史 SystemMessage，仅追加变更 delta（toolsAdded/toolsRemoved）并触发 message_start/end。'
      },
      {
        step: 3,
        actor: 'streamAssistantResponse',
        action: 'transformContext → convertToLlm → normalizeContext',
        file: 'packages/agent/src/agent-loop.ts',
        startLine: 390,
        endLine: 431,
        detail: '依次经过 AgentMessage 裁剪与转译，在调用边界组装出品牌类型 TranscriptContext，再经 resolveTranscript() 适配不同 Provider 对中段系统消息的支持。'
      },
      {
        step: 4,
        actor: 'StreamingJsonParser',
        action: '增量 JSON 解析与 Credit 摊还快照',
        file: 'packages/ai/src/utils/streaming-json.ts',
        startLine: 127,
        endLine: 155,
        detail: '随着模型吐出工具调用参数碎片，StreamingJsonParser 用线性状态机维护增量结构并用 Credit 预算控制 UI 预览快照拷贝复杂度为 O(N)。'
      },
      {
        step: 5,
        actor: '截断安全守卫',
        action: 'stopReason === "length" 整批拒执',
        file: 'packages/agent/src/agent-loop.ts',
        startLine: 272,
        endLine: 287,
        detail: '如果助手回复因 token 上限被截断，即使前几个工具调用 JSON 完整也全部拒执（failToolCallsFromTruncatedMessage），防止残缺意图带来不可逆副作用。'
      },
      {
        step: 6,
        actor: 'executeToolCallsParallel',
        action: '顺序 Preflight → 并发执行 → 同文件写锁 → 源顺序归档',
        file: 'packages/agent/src/agent-loop.ts',
        startLine: 592,
        endLine: 660,
        detail: '逐个完成 Schema 校验与 beforeToolCall 拦截；随后 Promise.all 并发执行（edit/write 内部在 withFileMutationQueue 按 realpath 串行）；最终按助手声明顺序写入 toolResult 并检查新到达的 steering。'
      }
    ]
  },
  {
    id: 'flow-compaction',
    title: '02 · 上下文溢出检测 → 切点定位 → Split-Turn 摘要 → FileOps 记忆延续',
    badge: 'Memory & Compaction',
    summary: '展示长对话触及窗口上限时，overflow.ts 如何识别跨厂商报错、compaction.ts 如何安全寻找不拆散 toolCall/toolResult 的切点并跨代继承文件操作账本。',
    steps: [
      {
        step: 1,
        actor: 'overflow.ts',
        action: '三重上下文溢出识别',
        file: 'packages/ai/src/utils/overflow.ts',
        startLine: 147,
        endLine: 191,
        detail: '区分限流(429)与真正窗口溢出，覆盖显式报错、静默超限（input+cacheRead > window）与零输出 length 截断。'
      },
      {
        step: 2,
        actor: 'compaction.ts',
        action: 'estimateProjectedContextTokens 失效保护',
        file: 'packages/coding-agent/src/core/compaction/compaction.ts',
        startLine: 227,
        endLine: 270,
        detail: '校验上一条 AssistantMessage.usage 是否已被后续 context_edit/compaction 使其失效，避免用陈旧数字误判。'
      },
      {
        step: 3,
        actor: 'findCutPoint',
        action: '逆向累加 keepRecentTokens 并保护 toolResult',
        file: 'packages/coding-agent/src/core/compaction/compaction.ts',
        startLine: 448,
        endLine: 503,
        detail: '保留最近 ~20k tokens，且强制切点只能落在合法入口边界；若落在回合中间则标记 isSplitTurn = true。'
      },
      {
        step: 4,
        actor: 'extractFileOperations',
        action: '合并历史 CompactionDetails 读写路径账本',
        file: 'packages/coding-agent/src/core/compaction/compaction.ts',
        startLine: 60,
        endLine: 88,
        detail: '继承上一轮已压缩条目的 readFiles/modifiedFiles，再扫一遍本次待压缩工具调用，防止多轮压缩后模型忘记先前改过哪几个文件。'
      },
      {
        step: 5,
        actor: 'SessionManager',
        action: '追加 CompactionEntry 并记录 systemMessage 快照',
        file: 'packages/coding-agent/src/core/session-manager.ts',
        startLine: 546,
        endLine: 576,
        detail: '原始记录完整留在 JSONL 树上，通过 buildSessionProjection 将 CompactionEntry + firstKeptEntryId 之后的消息投影为新工作集。'
      }
    ]
  },
  {
    id: 'flow-tool-search',
    title: '03 · 海量 MCP 工具 → BM25 按需检索 → 动态激活 → KV-Cache 增量声明',
    badge: 'Tool Governance',
    summary: '当挂载上百个外部工具时，Pi 如何避免把全部 Schema 塞进首轮 Prompt，而是通过 tool_search 按需挂载并用增量 SystemMessage 保护缓存。',
    steps: [
      {
        step: 1,
        actor: 'system-prompt.ts',
        action: '隐藏 deferred / hiddenTools 保持初始前缀干净',
        file: 'packages/coding-agent/src/core/system-prompt.ts',
        startLine: 150,
        endLine: 192,
        detail: '仅将核心可见工具写入 <tools> 段落，未激活的庞大工具集不进入初始系统提示词，确保 KV-Cache 基准前缀稳定且轻巧。'
      },
      {
        step: 2,
        actor: 'Bm25Ranker',
        action: '多字段加权搜索候选工具',
        file: 'packages/coding-agent/src/extensions/tool-search/tool.ts',
        startLine: 213,
        endLine: 262,
        detail: '拆解驼峰命名、名称权重 3x、精确名优先，纯 ASCII 跳过重分词，快速召回目标工具。'
      },
      {
        step: 3,
        actor: 'searchAndLoad',
        action: '调用 setActiveTools() 激活并持久化工具选装',
        file: 'packages/coding-agent/src/extensions/tool-search/tool.ts',
        startLine: 300,
        endLine: 325,
        detail: '把命中工具加入活跃工具集合，使下一轮请求开始前可执行工具列表发生变化。'
      },
      {
        step: 4,
        actor: 'declareToolChanges + transcript.ts',
        action: '生成 toolsAdded 增量 SystemMessage',
        file: 'packages/ai/src/utils/transcript.ts',
        startLine: 149,
        endLine: 185,
        detail: '计算新旧工具差异并追加增量 SystemMessage；支持原生增量的 Provider（如 Anthropic tool_addition）可直接锁定先前历史缓存。'
      }
    ]
  },
  {
    id: 'flow-codemode',
    title: '04 · CodeMode：JSON Schema 转 TS 声明 → QuickJS-WASM 沙箱 → 宿主 RPC 鉴权',
    badge: 'CodeAct Sandbox',
    summary: '多步批量查询/聚合场景下，如何把多次 LLM 往返压缩为一次沙箱 JS 执行，同时不绕过宿主的权限拦截与输出截断。',
    steps: [
      {
        step: 1,
        actor: 'declarations.ts',
        action: '将 JSON Schema 编译为紧凑 TypeScript 签名',
        file: 'packages/codemode/src/declarations.ts',
        startLine: 45,
        endLine: 145,
        detail: '展开本地 $ref（限制 MAX_REF_EXPANSIONS=32），渲染 @default/@minimum JSDoc 标签，超 16KB 自动降级保护上下文。'
      },
      {
        step: 2,
        actor: 'codemode/tool.ts',
        action: 'Lark 文法约束采样与自调用拦截',
        file: 'packages/coding-agent/src/extensions/codemode/tool.ts',
        startLine: 370,
        endLine: 445,
        detail: '设置 exposure: "model-only" 禁止递归调用 codemode，可选注入 CODEMODE_SOURCE_GRAMMAR 让模型直接吐出干净 JS 代码。'
      },
      {
        step: 3,
        actor: 'runtime/execution.ts',
        action: 'QuickJS-WASM 隔离、防原型篡改与确定性控制',
        file: 'packages/codemode/src/runtime/execution.ts',
        startLine: 188,
        endLine: 298,
        detail: '256MB 内存上限与中断预算隔离无网络/FS 沙箱；parseBridgeJson 防御脚本污染内置原型；支持按单调 seq 重放外部调用。'
      },
      {
        step: 4,
        actor: 'codemode/execute.ts',
        action: '经 ctx.executeTool() 回归宿主 Hook 管线',
        file: 'packages/coding-agent/src/extensions/codemode/execute.ts',
        startLine: 550,
        endLine: 670,
        detail: '沙箱内每次 tools.xxx() 都会桥接回宿主 runToolCall，严格经过 beforeToolCall 权限检查；仅当整段脚本 ok 才提交 codemode-store 状态写入。'
      }
    ]
  },
  {
    id: 'flow-durable',
    title: '05 · pi-durable：Group Commit 乐观读集门控 → Park 挂起 → 两阶段完成与恢复',
    badge: 'Durable Execution',
    summary: '揭秘生产级持久化 Agent 如何在高并发 Group Commit、等待外部人工审批/定时唤醒以及进程崩溃后保持状态绝对一致。',
    steps: [
      {
        step: 1,
        actor: 'HarnessImpl',
        action: 'Conversation 提交与分支 Fork',
        file: 'packages/durable/src/harness/harness.ts',
        startLine: 116,
        endLine: 210,
        detail: '通过 ConversationImpl.submit() 与 fork() 将用户提交与分支创建化为事务性日志条目。'
      },
      {
        step: 2,
        actor: 'TaskScheduler (#region)',
        action: 'Decision Region 乐观读集冲突检测',
        file: 'packages/durable/src/harness/scheduler.ts',
        startLine: 1431,
        endLine: 1457,
        detail: '记录决策期间读取的所有状态 key；若发现任何 key 有尚未落盘发布（inflight）的写提交，立刻丢弃决策并等 gate 释放后重跑，实现高吞吐下的零幻读。'
      },
      {
        step: 3,
        actor: 'parks.ts',
        action: '返回 ToolPark 挂起释放内存与防伪造校验',
        file: 'packages/durable/src/harness/parks.ts',
        startLine: 1,
        endLine: 60,
        detail: '工具返回 { kind: "sleep" | "wait" } 释放运行栈；通过 WeakSet + Symbol 验证复合包装工具不会伪造或吞掉底层 Park。'
      },
      {
        step: 4,
        actor: 'TaskScheduler (#finalize)',
        action: 'completing 两阶段终结与崩溃重启恢复',
        file: 'packages/durable/src/harness/scheduler.ts',
        startLine: 1210,
        endLine: 1275,
        detail: '父任务等待所有非后台子任务终结才从 completing 落为 terminal；进程重启 open() 时自动把残留 running 任务重置为 pending 重新调度。'
      }
    ]
  }
];

const bundle = {
  generatedAt: new Date().toISOString(),
  stats: {
    packages: packageNames.length,
    totalFiles,
    totalLines,
    featuredFiles: featuredList.length
  },
  tree,
  featured: featuredList,
  shards: shardMeta,
  callFlows,
  files
};

const jsOutput = `window.__PI_SOURCE_BUNDLE__ = ${JSON.stringify(bundle)};\n`;
fs.writeFileSync(path.join(OUT_ROOT, 'pi-source-bundle.js'), jsOutput, 'utf8');

const totalShardMB = Object.values(shardMeta).reduce((acc, s) => acc + s.bytes, 0) / (1024 * 1024);
console.log(`Built GitHub-Pages static bundle: ${packageNames.length} packages, ${totalFiles} files (${totalLines} lines), ${featuredList.length} featured (${(Buffer.byteLength(jsOutput) / 1024 / 1024).toFixed(2)} MB), 12 src shards (${totalShardMB.toFixed(2)} MB).`);
