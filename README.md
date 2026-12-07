# mini-agent & Agent Harness 架构深潜手册

零外部依赖的 **Coding Agent Harness 教学实现（~700 行 TypeScript）** 与配套的 **11 章 Agent 架构深潜中文学习手册（GitHub Pages）**。

- **全新交互式学院 & Pi 源码阅读器**：<https://xzwsloser.github.io/mini-agent/pi-academy/>
- **在线阅读架构手册（11 章）**：<https://xzwsloser.github.io/mini-agent/>
- **核心实战章（第 11 章）**：<https://xzwsloser.github.io/mini-agent/chapters/11-build-your-own-coding-agent.html>

## 为什么构建 `mini-agent`

`Agent = Model + Harness`。大语言模型本身是无状态的条件概率预测器，真正决定 Coding Agent 稳定性、成本与安全边界的是外层的 Harness 运行时底座。本项目综合了 **Pi**、**OpenAI Codex**、**DeepSeek Harness**、**Claude Code** 与 **OpenCode** 五大系统的核心工程不变量，用零第三方依赖的可运行 TypeScript（Node >= 22.19 原生 strip-only 模式）呈现完整的最小闭环：

| 模块 | 文件 | 核心架构不变量 |
| --- | --- | --- |
| 类型契约 | [`src/types.ts`](src/types.ts) | `Tagged Union` 消息/事件流、`concurrencySafe` 工具标志 |
| 树状会话与断链修复 | [`src/session.ts`](src/session.ts) | Append-only JSONL 历史树、按分支投影、`[Interrupted]` 悬空 `toolCall` 自动修补 |
| 工具调度与工作区隔离 | [`src/tools.ts`](src/tools.ts) | 只读并发 + 写工具串行屏障、规范路径锁、`realpathSync` 逃逸拦截、`head+tail` 输出截断 |
| 渐进式披露与记忆 | [`src/skills.ts`](src/skills.ts) | 仅将 `name + description` 注入初始 Prompt；Skill 正文按需读取以保住 KV-Cache 前缀 |
| LLM 适配与 Cache 稳定性 | [`src/llm.ts`](src/llm.ts) | 工具表按名称确定性排序、OpenAI Compatible 流式解析与本地 `MockLlmClient` |
| 核心状态机与双队列 | [`src/loop.ts`](src/loop.ts) | Steering（轮间插话优先）与 Follow-up（收尾续跑）双队列、硬迭代上限、周期 Compaction 检查点 |
| 交互协议入口 | [`src/cli.ts`](src/cli.ts) | `--json` 模式劫持意外 `stdout` 杂散输出到 `stderr`，守住 JSONL Wire 协议线缆 |

## 快速开始

### 1. 运行确定性架构单元测试（无需 API Key）

需要 **Node.js >= 22.19**（推荐 Node 24 LTS）：

```bash
git clone git@github.com:xzwsloser/mini-agent.git
cd mini-agent
npm test
# 等价于: node --test test/mini-agent.test.ts
```

测试覆盖 5 项核心不变量：
1. 悬空 `toolCalls` 断链自动修补（防止恢复会话时 HTTP 400）
2. 并发只读合批与写/未知工具串行屏障 + 跨批竞态隔离
3. `realpath` 符号链接逃逸拦截与大输出截断
4. Steering / Follow-up 双队列抢占与 `CompactionEntry` 无损检查点
5. `AGENTS.md` 加载与 Skills 渐进式披露

### 2. 接入 OpenAI / DeepSeek 兼容模型运行

```bash
export OPENAI_API_KEY="your-api-key"
# 可选：接入 DeepSeek 或其他 OpenAI Compatible 端点
export OPENAI_BASE_URL="https://api.deepseek.com/v1"
export MINI_MODEL="deepseek-chat"

# REPL / 单次任务模式
node src/cli.ts "先阅读 src/loop.ts 并总结其状态机，不要修改文件"

# 协议化 JSONL 事件流模式
node src/cli.ts --json "列出当前目录结构"
```

## 文档站点与 CI/CD

- `./docs/` 包含静态 HTML 手册、15 张架构图（含五大系统单体 SVG 架构图）、49 幅 Mermaid 流程图及 `.nojekyll`（不依赖 Jekyll 或前端打包器）。
- `.github/workflows/ci.yml`：在每次 `push` / `pull_request` 时运行 `node --test test/mini-agent.test.ts`、语法检查以及 `node scripts/verify-docs.mjs`。
- `.github/workflows/pages.yml`：校验文档并通过 `actions/deploy-pages@v4` 自动将 `./docs` 发布到 GitHub Pages。

> **首次部署提示**：Push 到 GitHub 后，请在仓库 **Settings → Pages → Build and deployment → Source** 中选择 **GitHub Actions**，随后等待 Pages 工作流完成即可通过 <https://xzwsloser.github.io/mini-agent/> 访问。

## License

[MIT](LICENSE)
