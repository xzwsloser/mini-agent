(() => {
  'use strict';

  const BUNDLE = window.__PI_SOURCE_BUNDLE__ || { stats: {}, tree: [], featured: [], shards: {}, callFlows: [], files: {} };
  const CODEX = window.__CODEX_DIALOGUE__ || { meta: {}, collaborationSplit: [], antiMyths: [], topics: [], experiments: [] };
  const CURRICULUM = window.__CURRICULUM_DATA__ || { studyPlan: [], literature: [], modules: [] };

  const state = {
    view: 'overview',
    moduleId: CURRICULUM.modules[0]?.id || 'm01',
    activeFile: 'packages/agent/src/agent-loop.ts',
    highlightLines: [172, 227],
    activeFlowId: BUNDLE.callFlows[0]?.id || 'flow-turn-steering',
    activeFlowStep: 0,
    shardCache: {},
    theme: localStorage.getItem('pi-academy-theme') || 'dark',
    // Simulator 1: AgentLoop
    simLoop: {
      stage: 0,
      turn: 1,
      steering: [],
      followUp: [],
      truncateNext: false,
      events: ['[Ready] 点击「单步执行」或随时插入 Steering / FollowUp 队列消息']
    },
    // Simulator 2: Session DAG & Compaction
    simDag: {
      nodes: [
        { id: 'e1', parentId: null, role: 'user', tokens: 1200, text: '重构 auth 模块并补齐单测', branch: 'main' },
        { id: 'e2', parentId: 'e1', role: 'assistant', tokens: 2400, text: 'toolCall: read(src/auth.ts)', branch: 'main' },
        { id: 'e3', parentId: 'e2', role: 'toolResult', tokens: 6800, text: 'read result: auth.ts (240 lines)', branch: 'main' },
        { id: 'e4', parentId: 'e3', role: 'assistant', tokens: 3200, text: 'toolCall: edit(src/auth.ts)', branch: 'main' },
        { id: 'e5', parentId: 'e4', role: 'toolResult', tokens: 2900, text: 'edit ok: src/auth.ts', branch: 'main' },
        { id: 'e6', parentId: 'e5', role: 'user', tokens: 900, text: '顺便修复 session-manager 缓存', branch: 'main' }
      ],
      leafId: 'e6',
      compaction: null,
      fileOps: { read: ['src/auth.ts'], modified: ['src/auth.ts'] },
      nextSeq: 7
    }
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.classList.toggle('light', theme === 'light');
    localStorage.setItem('pi-academy-theme', theme);
    const btn = document.getElementById('btn-toggle-theme');
    if (btn) btn.textContent = theme === 'light' ? '☾ 深色' : '☀ 浅色';
    renderMermaidDiagrams();
  }

  let mermaidRenderId = 0;
  async function renderMermaidDiagrams() {
    if (!window.mermaid) return;
    window.mermaid.initialize({
      startOnLoad: false,
      theme: state.theme === 'light' ? 'default' : 'dark',
      securityLevel: 'loose',
      flowchart: { htmlLabels: true, curve: 'basis' }
    });
    const containers = document.querySelectorAll('.mermaid-render[data-rendered="false"]');
    for (const el of containers) {
      const code = el.getAttribute('data-source') || '';
      if (!code.trim()) continue;
      try {
        mermaidRenderId += 1;
        const { svg } = await window.mermaid.render(`mmd-${mermaidRenderId}`, code);
        el.innerHTML = svg;
        el.setAttribute('data-rendered', 'true');
      } catch (err) {
        el.innerHTML = `<pre style="color:var(--rose);font-size:12px;">Mermaid 渲染提示: ${esc(err.message || err)}\n${esc(code)}</pre>`;
        el.setAttribute('data-rendered', 'true');
      }
    }
  }

  function rerenderVisibleMermaid() {
    document.querySelectorAll('.mermaid-render').forEach((el) => el.setAttribute('data-rendered', 'false'));
    renderMermaidDiagrams();
  }

  async function loadFileRecord(filePath) {
    if (BUNDLE.files && BUNDLE.files[filePath]) {
      return BUNDLE.files[filePath];
    }
    const pkgMatch = filePath.match(/^packages\/([^/]+)\//);
    if (pkgMatch) {
      const pkg = pkgMatch[1];
      if (!state.shardCache[pkg] && BUNDLE.shards?.[pkg]) {
        const res = await fetch(BUNDLE.shards[pkg].url);
        if (res.ok) {
          state.shardCache[pkg] = await res.json();
        }
      }
      const shard = state.shardCache[pkg];
      if (shard?.files?.[filePath]) {
        return shard.files[filePath];
      }
    }
    // Optional local dev server fallback if running server.mjs
    try {
      const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`);
      if (res.ok) return await res.json();
    } catch (_) {}
    return null;
  }

  function renderCodeHtml(record, highlightRange) {
    if (!record) {
      return '<div style="padding:24px;color:#94a3b8;">未能加载该文件（可能为非 src 文档或大于 250KB 的数据文件）。请点击左侧「40 核心必读文件」或 packages/*/src/*.ts 源码。</div>';
    }
    const raw = record.content || '';
    let highlightedLines;
    try {
      if (window.hljs && record.path.endsWith('.ts')) {
        const html = window.hljs.highlight(raw, { language: 'typescript', ignoreIllegals: true }).value;
        highlightedLines = html.split('\n');
      } else {
        highlightedLines = raw.split('\n').map((l) => esc(l));
      }
    } catch (_) {
      highlightedLines = raw.split('\n').map((l) => esc(l));
    }

    const annos = record.annotations || [];
    const annoByEndLine = new Map();
    for (const a of annos) {
      const endL = a.lines?.[1] || a.lines?.[0];
      if (endL) {
        if (!annoByEndLine.has(endL)) annoByEndLine.set(endL, []);
        annoByEndLine.get(endL).push(a);
      }
    }

    const [hStart, hEnd] = highlightRange || [0, 0];
    const parts = [];
    for (let i = 0; i < highlightedLines.length; i++) {
      const ln = i + 1;
      const isHl = hStart > 0 && ln >= hStart && ln <= (hEnd || hStart);
      parts.push(
        `<div class="code-line${isHl ? ' highlight' : ''}" data-line="${ln}"><span class="line-no">${ln}</span><span class="line-code">${highlightedLines[i] || ' '}</span></div>`
      );
      if (annoByEndLine.has(ln)) {
        for (const a of annoByEndLine.get(ln)) {
          parts.push(`<div class="anno-card"><strong>[L${a.lines[0]}–L${a.lines[1]}] ${esc(a.title)}</strong><div style="margin-top:4px;">${esc(a.body)}</div></div>`);
        }
      }
    }
    return parts.join('');
  }

  async function openSourceDrawer(filePath, lines) {
    const drawer = document.getElementById('code-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    const titleEl = document.getElementById('drawer-title');
    const metaEl = document.getElementById('drawer-meta');
    const bodyEl = document.getElementById('drawer-code');

    state.activeFile = filePath;
    state.highlightLines = lines || [1, 1];
    titleEl.textContent = `${filePath}${lines ? `#L${lines[0]}-L${lines[1] || lines[0]}` : ''}`;
    metaEl.textContent = '正在加载源码与架构批注...';
    bodyEl.innerHTML = '<div style="padding:20px;color:#94a3b8;">加载中...</div>';
    drawer.classList.add('open');
    backdrop.classList.add('open');

    const record = await loadFileRecord(filePath);
    metaEl.textContent = record ? `${record.pkg} · ${record.lines} 行 · 点击右上角可在完整 IDE 浏览上下文` : '只读预览';
    bodyEl.innerHTML = renderCodeHtml(record, lines);
    if (lines?.[0]) {
      const target = bodyEl.querySelector(`.code-line[data-line="${lines[0]}"]`);
      if (target) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function closeSourceDrawer() {
    document.getElementById('code-drawer').classList.remove('open');
    document.getElementById('drawer-backdrop').classList.remove('open');
  }

  function sourceChipsHtml(sources) {
    if (!sources || !sources.length) return '';
    return `<div class="source-chips">${sources
      .map(
        (s) =>
          `<button class="source-chip" type="button" data-open-source="${esc(s.file)}" data-lines="${s.lines?.[0] || 1}-${s.lines?.[1] || s.lines?.[0] || 1}"><span>📄 ${esc(s.file)}:${s.lines?.[0] || 1}–${s.lines?.[1] || s.lines?.[0] || 1}</span><span style="opacity:.8;">· ${esc(s.label || '看源码')}</span></button>`
      )
      .join('')}</div>`;
  }

  function renderOverview() {
    const el = document.getElementById('view-overview');
    const stats = BUNDLE.stats || {};
    const allGallery = [
      ...(CODEX.meta?.imagesGeneratedByCodex || []).map((img) => ({ ...img, engine: 'GPT Image (Codex)' })),
      ...(CODEX.meta?.imagesGeneratedByNanoBanana || []).map((img) => ({ ...img, engine: 'Nano Banana (AI Blueprint)' }))
    ];

    el.innerHTML = `
      <div class="hero">
        <span class="hero-kicker">Agent Architecture Masterclass · 经典理论 × Pi 源码全量实证 × Antigravity × Codex</span>
        <h1>Agent 架构设计深度精讲与 Pi 源码工作台</h1>
        <p class="hero-lead">
          这不是一份浮于表面的框架介绍，而是一套直击 Agent 本质的系统工程教程：从 Lilian Weng / ReAct / CoALA / MemGPT / SWE-agent / CodeAct 到 Anthropic / Manus / Cognition 最新生产实战，逐行映射到 <code>pi_code</code> 仓库 12 个 Package 的真实 TypeScript 源码与双引擎可视化蓝图。
        </p>
        <div class="formula-bar">
          <span style="color:var(--cyan);font-weight:700;">Agent</span>
          <span>=</span>
          <span class="badge badge-cyan">Model (无状态 CPU)</span>
          <span>+</span>
          <span class="badge badge-amber">Context RAM &amp; KV-Cache</span>
          <span>+</span>
          <span class="badge badge-emerald">ACI Syscall &amp; Sandbox</span>
          <span>+</span>
          <span class="badge">Harness OS Kernel (Loop / DAG / Durable)</span>
        </div>
        <div class="stat-grid">
          <div class="stat-card"><div class="stat-num">10 篇</div><div class="stat-label">经典论文与工程博客拆解</div></div>
          <div class="stat-card"><div class="stat-num">10 讲</div><div class="stat-label">源码级模块精讲 + 2 个交互沙盘</div></div>
          <div class="stat-card"><div class="stat-num">${stats.packages || 12} 包 / ${stats.featuredFiles || 40} 核</div><div class="stat-label">共索引 ${(stats.totalFiles || 3446).toLocaleString()} 文件 · ${(stats.totalLines || 799946).toLocaleString()} 行</div></div>
          <div class="stat-card"><div class="stat-num">5 条</div><div class="stat-label">端到端调用链点击跳源码</div></div>
        </div>
        <div style="margin-top:20px;display:flex;flex-wrap:wrap;gap:10px;">
          <button class="btn btn-primary" type="button" data-goto-view="course">开始第 01 讲：架构本质 →</button>
          <button class="btn" type="button" data-goto-view="literature">阅读 10 大经典文献矩阵</button>
          <button class="btn" type="button" data-goto-view="explorer">直接打开 Pi IDE 源码阅读器</button>
        </div>
      </div>

      <h2 class="section-heading">📅 明日学习推荐路线图 <span class="badge badge-emerald">One-Day Mastery Plan</span></h2>
      <div class="grid-3">
        ${CURRICULUM.studyPlan
          .map(
            (p) => `
          <div class="card">
            <div class="badge badge-cyan" style="margin-bottom:8px;">${esc(p.time)}</div>
            <h3 class="card-title">${esc(p.phase)}</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 10px;"><strong>主线：</strong>${esc(p.focus)}</p>
            <ul style="margin:0;padding-left:18px;font-size:13.5px;color:var(--text-muted);">
              ${p.goals.map((g) => `<li style="margin-bottom:4px;">${esc(g)}</li>`).join('')}
            </ul>
          </div>`
          )
          .join('')}
      </div>

      <h2 class="section-heading">🤝 Antigravity × OpenAI Codex 协同分工机制 <span class="badge badge-amber">Dual-Agent Engineering</span></h2>
      <div class="grid-2">
        ${CODEX.collaborationSplit
          .map(
            (c) => `
          <div class="card" style="border-top:3px solid var(--${c.color});">
            <h3 class="card-title">${esc(c.role)}</h3>
            <ul style="margin:8px 0 0;padding-left:18px;font-size:13.5px;color:var(--text-muted);">
              ${c.responsibilities.map((r) => `<li style="margin-bottom:6px;">${esc(r)}</li>`).join('')}
            </ul>
          </div>`
          )
          .join('')}
      </div>

      <h2 class="section-heading">⚠️ Codex 架构评审重点纠偏：打破 4 个常见误解</h2>
      <div class="grid-2">
        ${CODEX.antiMyths
          .map(
            (m) => `
          <div class="card">
            <div style="color:var(--rose);font-weight:700;font-size:14px;margin-bottom:6px;">${esc(m.myth)}</div>
            <p style="margin:0;font-size:13.5px;color:var(--text-muted);">${esc(m.truth)}</p>
            ${m.source ? sourceChipsHtml([{ ...m.source, label: '源码证据' }]) : ''}
          </div>`
          )
          .join('')}
      </div>

      <h2 class="section-heading">💬 Antigravity × Codex 六大架构深水区圆桌对谈</h2>
      ${CODEX.topics
        .map(
          (t) => `
        <div class="dialogue-card">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center;">
            <h3 style="margin:0;font-size:16.5px;">${esc(t.title)}</h3>
            <span class="badge badge-cyan">源码思辨</span>
          </div>
          <p style="margin:8px 0 0;color:var(--text-muted);font-size:13.5px;"><strong>核心追问：</strong>${esc(t.question)}</p>
          <div class="dialogue-cols">
            <div class="voice-box antigravity">
              <span class="voice-label" style="color:var(--cyan);">Antigravity 架构拆解</span>
              <div>${esc(t.antigravityView)}</div>
            </div>
            <div class="voice-box codex">
              <span class="voice-label" style="color:var(--amber);">Codex 独立批判性审视</span>
              <div>${esc(t.codexView)}</div>
            </div>
          </div>
          <div class="consensus-box"><strong>联合工程共识：</strong>${esc(t.consensus)}</div>
          ${sourceChipsHtml(t.evidence)}
        </div>`
        )
        .join('')}

      <h2 class="section-heading">🎨 双引擎架构视觉图库 (GPT Image × Nano Banana)</h2>
      <div class="visual-gallery">
        ${allGallery
          .map(
            (img) => `
          <figure class="visual-figure" data-lightbox="${esc(img.file)}" data-caption="${esc(img.title)}">
            <img src="${esc(img.file)}" alt="${esc(img.title)}" loading="lazy" />
            <figcaption class="visual-caption">
              <span>${esc(img.title)}</span>
              <span class="badge badge-cyan">${esc(img.engine)}</span>
            </figcaption>
          </figure>`
          )
          .join('')}
      </div>

      <h2 class="section-heading">🧪 Codex 推荐优先验证的 5 项定量实验</h2>
      <div class="card" style="overflow-x:auto;">
        <table class="data-table">
          <thead><tr><th>优先级</th><th>实验主题</th><th>关键观测与验收标准</th></tr></thead>
          <tbody>
            ${CODEX.experiments
              .map(
                (e) =>
                  `<tr><td><span class="badge ${e.priority === 'P0' ? 'badge-amber' : 'badge-cyan'}">${esc(e.priority)}</span></td><td><strong>${esc(e.name)}</strong></td><td>${esc(e.target)}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderLiterature() {
    const el = document.getElementById('view-literature');
    el.innerHTML = `
      <div class="hero" style="padding:26px 30px;">
        <span class="hero-kicker">First-Principles Lineage · 2022 → 2026</span>
        <h1>Agent 架构十大经典论文与前沿工程博客精读矩阵</h1>
        <p class="hero-lead">每篇文献均按「核心痛点 → 架构机制 → 工程局限 → 在 Pi 源码中的真实落地或刻意取舍」四步拆解，帮你建立完整的 Agent 演进坐标。</p>
      </div>
      <div class="mermaid-card">
        <div class="mermaid-card-head"><span>Agent 思想演进时间轴（点击下方卡片阅读详细映射）</span><span>Mermaid Timeline</span></div>
        <div class="mermaid-render" data-rendered="false" data-source="flowchart LR
  A[&quot;2022-23 ReAct &amp; Reflexion<br/>Thought-Action-Obs 交织&quot;] --> B[&quot;2023 Lilian Weng<br/>Plan + Memory + Tools&quot;]
  B --> C[&quot;2023-24 MemGPT &amp; CoALA<br/>四维记忆 &amp; 虚拟内存&quot;]
  C --> D[&quot;2024 SWE-agent &amp; CodeAct<br/>ACI 接口 &amp; 代码动作空间&quot;]
  D --> E[&quot;2024.12 Anthropic<br/>Workflows vs Agents 边界&quot;]
  E --> F[&quot;2025 Manus &amp; Anthropic<br/>KV-Cache &amp; Context Engineering&quot;]
  F --> G[&quot;2025-26 Cognition &amp; Pi<br/>单脊柱连续性 &amp; Durable运行面&quot;]"></div>
      </div>
      <div class="grid-2">
        ${CURRICULUM.literature
          .map(
            (lit) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
              <span class="badge badge-cyan">${esc(lit.year)}</span>
              <span class="badge badge-amber">${esc(lit.tag)}</span>
            </div>
            <h3 class="card-title">${esc(lit.title)}</h3>
            <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:10px;">${esc(lit.authors)}</div>
            <p style="font-size:13.5px;margin:6px 0;"><strong>本质问题：</strong>${esc(lit.coreQuestion)}</p>
            <p style="font-size:13.5px;margin:6px 0;color:var(--text-muted);"><strong>核心机制：</strong>${esc(lit.mechanism)}</p>
            <p style="font-size:13.5px;margin:6px 0;color:var(--rose);"><strong>工程局限：</strong>${esc(lit.limitation)}</p>
            <div class="consensus-box" style="margin-top:10px;"><strong>Pi 源码映射：</strong>${esc(lit.piMapping)}</div>
            ${sourceChipsHtml(lit.sources)}
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  function renderAgentLoopSimulatorHtml() {
    const s = state.simLoop;
    const stages = [
      '0. Idle / Prompt',
      '1. prepareNextTurn & Steering Poll',
      '2. declareToolChanges & Request',
      '3. streamAssistantResponse',
      '4. Tool Execution / Length Guard',
      '5. finishTurn & FollowUp Check'
    ];
    return `
      <div class="sim-panel">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center;">
          <h3 style="margin:0;color:var(--cyan);">交互式仿真器 1 · AgentLoop 双队列与 Turn 边界单步调试器</h3>
          <span class="badge badge-amber">Turn #${s.turn}</span>
        </div>
        <p style="font-size:13px;color:var(--text-muted);margin:6px 0 0;">模拟 <code>packages/agent/src/agent-loop.ts</code> 的内/外双循环：体验 Steering 如何抢在 FollowUp 之前于 Turn 边界注入，以及 <code>stopReason==="length"</code> 如何全批熔断工具。</p>
        <div class="sim-controls">
          <button class="btn btn-primary btn-sm" type="button" data-sim-loop="step">▶ 单步推进 (Step)</button>
          <button class="btn btn-sm" type="button" data-sim-loop="steer">⚡ 插入 Steering 纠偏</button>
          <button class="btn btn-sm" type="button" data-sim-loop="followup">📥 插入 FollowUp 续跑</button>
          <button class="btn btn-sm" type="button" data-sim-loop="toggle-length" style="color:${s.truncateNext ? 'var(--rose)' : 'var(--text)'};">✂ 模拟 length 截断: ${s.truncateNext ? '开启' : '关闭'}</button>
          <button class="btn btn-sm" type="button" data-sim-loop="reset">↺ 重置</button>
        </div>
        <div class="sim-stages">
          ${stages.map((st, idx) => `<div class="sim-stage${s.stage === idx ? ' active' : ''}">${esc(st)}</div>`).join('')}
        </div>
        <div class="sim-grid">
          <div class="sim-box">
            <div style="color:var(--amber);font-weight:700;margin-bottom:6px;">队列状态 (PendingMessageQueue)</div>
            <div>Steering Queue (${s.steering.length}): ${s.steering.length ? s.steering.map(esc).join(' | ') : '(空)'}</div>
            <div style="margin-top:6px;">FollowUp Queue (${s.followUp.length}): ${s.followUp.length ? s.followUp.map(esc).join(' | ') : '(空)'}</div>
          </div>
          <div class="sim-box">
            <div style="color:var(--emerald);font-weight:700;margin-bottom:6px;">AgentEvent 实时轨迹</div>
            ${s.events.slice(-8).map((ev) => `<div>${esc(ev)}</div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  function stepAgentLoopSim() {
    const s = state.simLoop;
    if (s.stage === 0) {
      s.stage = 1;
      s.events.push(`[agent_start] Turn #${s.turn} 开始，轮询 getSteeringMessages()`);
    } else if (s.stage === 1) {
      if (s.steering.length > 0) {
        const msg = s.steering.shift();
        s.events.push(`[steering_injected] 消费 1 条纠偏: "${msg}"`);
      } else {
        s.events.push(`[turn_start] Steering 队列为空，进入请求准备`);
      }
      s.stage = 2;
    } else if (s.stage === 2) {
      s.events.push(`[declareToolChanges] 对比 transcript 与 context.tools，锁定前缀`);
      s.stage = 3;
    } else if (s.stage === 3) {
      s.events.push(`[streamAssistantResponse] 收到 2 个 toolCall: read(a.ts), edit(a.ts)`);
      s.stage = 4;
    } else if (s.stage === 4) {
      if (s.truncateNext) {
        s.events.push(`[length_guard] stopReason==="length"! 整批拒执 2 个 toolCall 并要求重发`);
        s.truncateNext = false;
      } else {
        s.events.push(`[executeToolCallsParallel] 顺序Preflight -> 并发执行(带文件锁) -> 按源序写入toolResult`);
      }
      s.stage = 5;
    } else if (s.stage === 5) {
      if (s.steering.length > 0) {
        s.turn += 1;
        s.stage = 1;
        s.events.push(`[inner_loop] 检测到新 Steering，立刻开启 Turn #${s.turn} 纠偏！`);
      } else if (s.followUp.length > 0) {
        const fu = s.followUp.shift();
        s.turn += 1;
        s.stage = 1;
        s.events.push(`[outer_loop] 内层结束，从 FollowUp 队列取出: "${fu}" -> Turn #${s.turn}`);
      } else {
        s.stage = 0;
        s.events.push(`[agent_end] 双队列均为空，运行结束。`);
      }
    }
    renderCourse();
  }

  function getActiveDagPath() {
    const byId = new Map(state.simDag.nodes.map((n) => [n.id, n]));
    const path = [];
    let cur = byId.get(state.simDag.leafId);
    while (cur) {
      path.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return path.reverse();
  }

  function renderSessionDagSimulatorHtml() {
    const dag = state.simDag;
    const path = getActiveDagPath();
    const compIdx = dag.compaction ? path.findIndex((n) => n.id === dag.compaction.firstKeptEntryId) : 0;
    const totalTokens = path.reduce((sum, n) => sum + n.tokens, 0);
    const projected = path.slice(Math.max(0, compIdx));
    const projectedTokens = (dag.compaction ? 950 : 0) + projected.reduce((sum, n) => sum + n.tokens, 0);

    return `
      <div class="sim-panel">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center;">
          <h3 style="margin:0;color:var(--cyan);">交互式仿真器 2 · JSONL v3 会话树分叉与 Compaction 投影沙盘</h3>
          <span class="badge badge-emerald">Active Leaf: ${esc(dag.leafId)}</span>
        </div>
        <p style="font-size:13px;color:var(--text-muted);margin:6px 0 0;">磁盘 JSONL 只增不改保存全部节点；点击历史节点 <code>Branch</code> 可无损分叉；点击 <code>Compaction</code> 观察如何跳过 <code>toolResult</code> 找切点并保留跨代 FileOps 账本。</p>
        <div class="sim-controls">
          <button class="btn btn-primary btn-sm" type="button" data-sim-dag="append">+ 追加 Tool 回合</button>
          <button class="btn btn-sm" type="button" data-sim-dag="branch-e3">⑂ 从 e3 分叉新分支 (含 BranchSummary)</button>
          <button class="btn btn-sm" type="button" data-sim-dag="compact">🗜 触发 Auto-Compaction</button>
          <button class="btn btn-sm" type="button" data-sim-dag="reset">↺ 重置会话树</button>
        </div>
        <div class="sim-grid">
          <div class="sim-box">
            <div style="color:var(--amber);font-weight:700;margin-bottom:8px;">磁盘 JSONL 树全量历史 (总节点 ${dag.nodes.length} · 原始 ${totalTokens} tok)</div>
            ${dag.nodes
              .map((n) => {
                const inPath = path.some((p) => p.id === n.id);
                const idx = path.findIndex((p) => p.id === n.id);
                const isCompacted = dag.compaction && inPath && idx < compIdx;
                const isFirstKept = dag.compaction && dag.compaction.firstKeptEntryId === n.id;
                return `<div class="dag-node ${isFirstKept ? 'checkpoint' : isCompacted ? 'compacted' : inPath ? 'kept' : ''}">
                  <span><strong>${esc(n.id)}</strong> ← ${esc(n.parentId || 'root')} [${esc(n.role)}] ${esc(n.text)}</span>
                  <span style="white-space:nowrap;color:var(--text-dim);">${n.tokens}t ${!inPath ? '(旁支)' : isFirstKept ? '★切点' : isCompacted ? '(已折叠)' : ''}</span>
                </div>`;
              })
              .join('')}
          </div>
          <div class="sim-box">
            <div style="color:var(--emerald);font-weight:700;margin-bottom:8px;">buildSessionProjection() 发送给 LLM 的工作集 (${projectedTokens} tok)</div>
            ${
              dag.compaction
                ? `<div class="dag-node checkpoint"><span><strong>[CompactionEntry]</strong> 已摘要 ${compIdx} 条历史 · 保留跨代账本 read=[${dag.fileOps.read.join(',')}] modified=[${dag.fileOps.modified.join(',')}]</span><span>950t</span></div>`
                : ''
            }
            ${projected.map((n) => `<div class="dag-node kept"><span>${esc(n.id)} [${esc(n.role)}]: ${esc(n.text)}</span><span>${n.tokens}t</span></div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  function handleDagAction(act) {
    const dag = state.simDag;
    if (act === 'reset') {
      state.simDag = {
        nodes: [
          { id: 'e1', parentId: null, role: 'user', tokens: 1200, text: '重构 auth 模块并补齐单测', branch: 'main' },
          { id: 'e2', parentId: 'e1', role: 'assistant', tokens: 2400, text: 'toolCall: read(src/auth.ts)', branch: 'main' },
          { id: 'e3', parentId: 'e2', role: 'toolResult', tokens: 6800, text: 'read result: auth.ts (240 lines)', branch: 'main' },
          { id: 'e4', parentId: 'e3', role: 'assistant', tokens: 3200, text: 'toolCall: edit(src/auth.ts)', branch: 'main' },
          { id: 'e5', parentId: 'e4', role: 'toolResult', tokens: 2900, text: 'edit ok: src/auth.ts', branch: 'main' },
          { id: 'e6', parentId: 'e5', role: 'user', tokens: 900, text: '顺便修复 session-manager 缓存', branch: 'main' }
        ],
        leafId: 'e6',
        compaction: null,
        fileOps: { read: ['src/auth.ts'], modified: ['src/auth.ts'] },
        nextSeq: 7
      };
    } else if (act === 'append') {
      const aId = `e${dag.nextSeq++}`;
      const rId = `e${dag.nextSeq++}`;
      dag.nodes.push({ id: aId, parentId: dag.leafId, role: 'assistant', tokens: 2600, text: 'toolCall: read(src/session.ts)', branch: 'cur' });
      dag.nodes.push({ id: rId, parentId: aId, role: 'toolResult', tokens: 5400, text: 'read result: session.ts', branch: 'cur' });
      if (!dag.fileOps.read.includes('src/session.ts')) dag.fileOps.read.push('src/session.ts');
      dag.leafId = rId;
    } else if (act === 'branch-e3') {
      const bId = `e${dag.nextSeq++}`;
      const uId = `e${dag.nextSeq++}`;
      dag.nodes.push({ id: bId, parentId: 'e3', role: 'branch_summary', tokens: 700, text: 'LCA 摘要: 已放弃直接修改 auth.ts 分支', branch: 'alt' });
      dag.nodes.push({ id: uId, parentId: bId, role: 'user', tokens: 1100, text: '改用中间件装饰器方案实现鉴权', branch: 'alt' });
      dag.leafId = uId;
      dag.compaction = null;
    } else if (act === 'compact') {
      const path = getActiveDagPath();
      // Find safe cut point near tail that is NOT toolResult
      let cut = path[Math.max(0, path.length - 2)];
      for (let i = Math.max(1, path.length - 3); i < path.length; i++) {
        if (path[i].role !== 'toolResult') {
          cut = path[i];
          break;
        }
      }
      dag.compaction = { firstKeptEntryId: cut.id };
    }
    renderCourse();
  }

  function renderCourse() {
    const el = document.getElementById('view-course');
    const mod = CURRICULUM.modules.find((m) => m.id === state.moduleId) || CURRICULUM.modules[0];
    const modIdx = CURRICULUM.modules.findIndex((m) => m.id === mod.id);
    const prevMod = CURRICULUM.modules[modIdx - 1];
    const nextMod = CURRICULUM.modules[modIdx + 1];

    el.innerHTML = `
      <div class="course-layout">
        <aside class="course-sidebar" aria-label="十讲目录">
          <div style="font-size:12px;font-weight:700;color:var(--text-dim);padding:4px 8px 10px;">AGENT 架构设计十讲</div>
          ${CURRICULUM.modules
            .map(
              (m) => `
            <button class="module-nav-btn${m.id === mod.id ? ' active' : ''}" type="button" data-select-module="${esc(m.id)}">
              <span class="module-num">${esc(m.num)}</span>
              <div>
                <div style="font-size:13px;font-weight:600;line-height:1.35;">${esc(m.title)}</div>
                <div style="font-size:11px;color:var(--text-dim);margin-top:2px;">${esc(m.readingTime)}</div>
              </div>
            </button>`
            )
            .join('')}
        </aside>
        <article class="module-main">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:10px;">
            <span class="badge badge-cyan">第 ${esc(mod.num)} 讲 · 精读预计 ${esc(mod.readingTime)}</span>
            <div style="display:flex;gap:8px;">
              ${prevMod ? `<button class="btn btn-sm" type="button" data-select-module="${esc(prevMod.id)}">← 上一讲</button>` : ''}
              ${nextMod ? `<button class="btn btn-sm btn-primary" type="button" data-select-module="${esc(nextMod.id)}">下一讲 →</button>` : ''}
            </div>
          </div>
          <h1 style="margin:6px 0 8px;font-size:28px;">${esc(mod.title)}</h1>
          <p style="margin:0 0 14px;color:var(--text-muted);font-size:15px;">${esc(mod.subtitle)}</p>
          ${sourceChipsHtml((mod.keyFiles || []).map((f) => ({ file: f, lines: [1, 80], label: '读本讲核心源码' })))}

          ${
            mod.visuals?.length
              ? `<div class="visual-gallery">${mod.visuals
                  .map(
                    (v) => `
                  <figure class="visual-figure" data-lightbox="${esc(v.src)}" data-caption="${esc(v.caption)}">
                    <img src="${esc(v.src)}" alt="${esc(v.caption)}" loading="lazy" />
                    <figcaption class="visual-caption">
                      <span>${esc(v.caption)}</span>
                      <span class="badge badge-amber">${esc(v.engine)}</span>
                    </figcaption>
                  </figure>`
                  )
                  .join('')}</div>`
              : ''
          }

          ${
            mod.mermaid
              ? `<div class="mermaid-card">
                  <div class="mermaid-card-head"><span>架构控制流 / 时序图</span><span>Interactive Vector Diagram</span></div>
                  <div class="mermaid-render" data-rendered="false" data-source="${esc(mod.mermaid)}"></div>
                </div>`
              : ''
          }

          ${mod.sections
            .map(
              (sec) => `
            <section class="module-section">
              <h3>${esc(sec.heading)}</h3>
              <div style="font-size:14.5px;color:var(--text);">${sec.body}</div>
              ${sourceChipsHtml(sec.sources)}
            </section>`
            )
            .join('')}

          ${mod.simulator === 'agent-loop' ? renderAgentLoopSimulatorHtml() : ''}
          ${mod.simulator === 'session-dag' ? renderSessionDagSimulatorHtml() : ''}

          <div class="takeaway-banner">
            <strong>💡 本讲核心领悟：</strong>${esc(mod.takeaway)}
          </div>
        </article>
      </div>
    `;
    renderMermaidDiagrams();
  }

  function renderTreeNodes(nodes, expandedPaths) {
    return nodes
      .map((n) => {
        if (n.type === 'dir') {
          const open = expandedPaths.has(n.path);
          return `
            <div>
              <button class="tree-dir-btn" type="button" data-toggle-dir="${esc(n.path)}">
                <span>${open ? '▾' : '▸'} 📁 ${esc(n.name)}</span>
              </button>
              ${open ? `<div class="tree-children">${renderTreeNodes(n.children || [], expandedPaths)}</div>` : ''}
            </div>`;
        }
        const isActive = state.activeFile === n.path;
        return `<button class="tree-file-btn${isActive ? ' active' : ''}" type="button" data-select-file="${esc(n.path)}">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(n.name)}</span>
          <span style="font-size:10.5px;color:var(--text-dim);">${n.lines}L</span>
        </button>`;
      })
      .join('');
  }

  const expandedDirs = new Set([
    'packages/agent',
    'packages/agent/src',
    'packages/ai',
    'packages/ai/src',
    'packages/ai/src/utils',
    'packages/coding-agent',
    'packages/coding-agent/src',
    'packages/coding-agent/src/core'
  ]);

  async function renderExplorer() {
    const el = document.getElementById('view-explorer');
    const flow = BUNDLE.callFlows.find((f) => f.id === state.activeFlowId) || BUNDLE.callFlows[0];
    const currentStep = flow?.steps?.[state.activeFlowStep] || flow?.steps?.[0];
    const record = await loadFileRecord(state.activeFile);

    el.innerHTML = `
      <div class="flow-strip">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;align-items:center;">
          <div>
            <strong style="font-size:14.5px;">🧭 5 条端到端真实调用链追踪器</strong>
            <span style="font-size:12.5px;color:var(--text-muted);margin-left:8px;">点击任意步骤，下方 IDE 自动定位对应源码文件与行区间</span>
          </div>
          <select id="flow-selector" class="btn btn-sm" style="max-width:460px;">
            ${BUNDLE.callFlows.map((f) => `<option value="${esc(f.id)}"${f.id === flow?.id ? ' selected' : ''}>${esc(f.title)}</option>`).join('')}
          </select>
        </div>
        ${flow ? `<p style="font-size:13px;color:var(--text-muted);margin:8px 0 4px;">${esc(flow.summary)}</p>` : ''}
        <div class="flow-steps">
          ${(flow?.steps || [])
            .map(
              (st, idx) => `
            <button class="flow-step-btn${idx === state.activeFlowStep ? ' active' : ''}" type="button" data-flow-step="${idx}">
              <div style="font-family:var(--font-mono);font-size:11px;color:var(--cyan);">STEP 0${st.step} · ${esc(st.actor)}</div>
              <div style="font-size:12.5px;font-weight:700;margin:3px 0;">${esc(st.action)}</div>
              <div style="font-size:11.5px;color:var(--text-muted);">${esc(st.detail)}</div>
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="explorer-shell">
        <aside class="explorer-pane">
          <div class="pane-header">
            <span>Pi 源码导航 (${BUNDLE.stats.packages || 12} 包)</span>
            <span class="badge badge-cyan">${BUNDLE.featured.length} 核</span>
          </div>
          <div class="pane-body">
            <input class="search-input" id="ide-filter-input" placeholder="过滤核心文件或按 Enter 跨全仓搜索..." />
            <div style="font-size:11px;font-weight:700;color:var(--amber);margin:6px 4px;">★ 核心必读源码 (${BUNDLE.featured.length})</div>
            <div id="featured-list">
              ${BUNDLE.featured
                .map(
                  (f) => `
                <button class="tree-file-btn${state.activeFile === f.path ? ' active' : ''}" type="button" data-select-file="${esc(f.path)}" title="${esc(f.summary)}">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(f.pkg)}/${esc(f.path.split('/').pop())}</span>
                  <span class="badge" style="font-size:10px;padding:0 5px;">${esc(f.badge)}</span>
                </button>`
                )
                .join('')}
            </div>
            <div style="font-size:11px;font-weight:700;color:var(--text-dim);margin:14px 4px 6px;">📁 全仓库目录树 (按需分片加载)</div>
            <div id="repo-tree">${renderTreeNodes(BUNDLE.tree || [], expandedDirs)}</div>
          </div>
        </aside>

        <main class="explorer-pane">
          <div class="pane-header">
            <div style="display:flex;align-items:center;gap:8px;overflow:hidden;">
              <span style="font-family:var(--font-mono);color:var(--cyan);overflow:hidden;text-overflow:ellipsis;">${esc(state.activeFile)}</span>
              ${record ? `<span class="badge">${record.lines} 行</span>` : ''}
            </div>
            <span style="font-size:11.5px;color:var(--text-dim);">${currentStep?.file === state.activeFile ? `当前聚焦 L${state.highlightLines[0]}–L${state.highlightLines[1]}` : '静态分片离线/在线通用'}</span>
          </div>
          <div class="code-viewer" id="ide-code-viewer">${renderCodeHtml(record, state.highlightLines)}</div>
        </main>

        <aside class="explorer-pane">
          <div class="pane-header"><span>文件精要 &amp; 符号大纲</span></div>
          <div class="pane-body">
            ${
              (() => {
                const feat = BUNDLE.featured.find((f) => f.path === state.activeFile);
                return feat
                  ? `<div style="padding:10px;border-radius:10px;background:var(--cyan-glow);border:1px solid var(--border-strong);font-size:12.5px;margin-bottom:12px;">
                      <div style="font-weight:700;color:var(--cyan);margin-bottom:4px;">${esc(feat.title)}</div>
                      <div style="color:var(--text-muted);">${esc(feat.summary)}</div>
                    </div>`
                  : '';
              })()
            }
            <div style="font-size:11px;font-weight:700;color:var(--text-dim);margin-bottom:6px;">SYMBOL OUTLINE</div>
            ${
              record?.outline?.length
                ? record.outline
                    .map(
                      (o) => `
                  <button class="tree-file-btn" type="button" data-jump-line="${o.line}">
                    <span><span style="color:var(--amber);margin-right:4px;">${esc(o.kind)}</span>${esc(o.name)}</span>
                    <span style="color:var(--text-dim);">:${o.line}</span>
                  </button>`
                    )
                    .join('')
                : '<div style="font-size:12px;color:var(--text-dim);padding:6px;">该文件暂无顶层导出符号</div>'
            }
          </div>
        </aside>
      </div>
    `;

    const viewer = document.getElementById('ide-code-viewer');
    if (viewer && state.highlightLines?.[0]) {
      const lineEl = viewer.querySelector(`.code-line[data-line="${state.highlightLines[0]}"]`);
      if (lineEl) lineEl.scrollIntoView({ block: 'center' });
    }
  }

  function switchView(viewName, subArg) {
    state.view = viewName;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    if (viewName === 'course' && subArg) state.moduleId = subArg;
    if (viewName === 'overview') renderOverview();
    if (viewName === 'literature') renderLiterature();
    if (viewName === 'course') renderCourse();
    if (viewName === 'explorer') renderExplorer();
    renderMermaidDiagrams();
    const hash = viewName === 'course' ? `#course/${state.moduleId}` : `#${viewName}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }

  async function runGlobalSearch(query) {
    const q = query.trim().toLowerCase();
    const resultsEl = document.getElementById('cmd-results');
    if (!q) {
      resultsEl.innerHTML = '<div style="padding:14px;color:var(--text-dim);font-size:13px;">输入关键词检索 10 大章节、10 篇经典文献、40 个核心文件，或输入 ≥3 字符全文搜索全仓源码...</div>';
      return;
    }

    const items = [];
    for (const m of CURRICULUM.modules) {
      if (`${m.num} ${m.title} ${m.subtitle}`.toLowerCase().includes(q)) {
        items.push({ type: '讲次', title: `${m.num} · ${m.title}`, sub: m.subtitle, action: () => switchView('course', m.id) });
      }
    }
    for (const l of CURRICULUM.literature) {
      if (`${l.title} ${l.authors} ${l.piMapping}`.toLowerCase().includes(q)) {
        items.push({ type: '文献', title: l.title, sub: l.authors, action: () => switchView('literature') });
      }
    }
    for (const f of BUNDLE.featured) {
      if (`${f.path} ${f.title} ${f.summary}`.toLowerCase().includes(q)) {
        items.push({ type: '核心源码', title: f.path, sub: f.title, action: () => { state.activeFile = f.path; state.highlightLines = [1, 1]; switchView('explorer'); } });
      }
    }

    // Full-text search across loaded bundle files first, then lazy-load shards if query >= 3
    if (q.length >= 3) {
      for (const [fPath, rec] of Object.entries(BUNDLE.files || {})) {
        const idx = (rec.content || '').toLowerCase().indexOf(q);
        if (idx >= 0) {
          const lineNo = rec.content.slice(0, idx).split('\n').length;
          items.push({
            type: `L${lineNo}`,
            title: fPath,
            sub: rec.content.split('\n')[lineNo - 1].trim().slice(0, 90),
            action: () => { state.activeFile = fPath; state.highlightLines = [lineNo, lineNo]; switchView('explorer'); }
          });
        }
      }
    }

    resultsEl.innerHTML = items.length
      ? items
          .slice(0, 28)
          .map(
            (it, idx) => `
          <button class="cmd-item" type="button" data-cmd-idx="${idx}">
            <span><strong style="color:var(--cyan);">[${esc(it.type)}]</strong> ${esc(it.title)}</span>
            <span style="font-size:12px;color:var(--text-dim);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(it.sub)}</span>
          </button>`
          )
          .join('')
      : '<div style="padding:14px;color:var(--text-dim);font-size:13px;">未找到直接匹配项，试试英文符号名如 runLoop / Compaction / Decision Region。</div>';

    resultsEl._actions = items.slice(0, 28).map((i) => i.action);
  }

  function bindGlobalEvents() {
    document.body.addEventListener('click', (e) => {
      const navBtn = e.target.closest('[data-view]');
      if (navBtn) return switchView(navBtn.getAttribute('data-view'));

      const gotoBtn = e.target.closest('[data-goto-view]');
      if (gotoBtn) return switchView(gotoBtn.getAttribute('data-goto-view'));

      const modBtn = e.target.closest('[data-select-module]');
      if (modBtn) return switchView('course', modBtn.getAttribute('data-select-module'));

      const srcBtn = e.target.closest('[data-open-source]');
      if (srcBtn) {
        const file = srcBtn.getAttribute('data-open-source');
        const rawLines = (srcBtn.getAttribute('data-lines') || '1-1').split('-').map(Number);
        return openSourceDrawer(file, rawLines);
      }

      const dirBtn = e.target.closest('[data-toggle-dir]');
      if (dirBtn) {
        const dirPath = dirBtn.getAttribute('data-toggle-dir');
        if (expandedDirs.has(dirPath)) expandedDirs.delete(dirPath);
        else expandedDirs.add(dirPath);
        return renderExplorer();
      }

      const fileBtn = e.target.closest('[data-select-file]');
      if (fileBtn) {
        state.activeFile = fileBtn.getAttribute('data-select-file');
        state.highlightLines = [1, 1];
        return renderExplorer();
      }

      const jumpBtn = e.target.closest('[data-jump-line]');
      if (jumpBtn) {
        const ln = Number(jumpBtn.getAttribute('data-jump-line'));
        state.highlightLines = [ln, ln];
        const viewer = document.getElementById('ide-code-viewer');
        const target = viewer?.querySelector(`.code-line[data-line="${ln}"]`);
        if (target) {
          viewer.querySelectorAll('.code-line.highlight').forEach((n) => n.classList.remove('highlight'));
          target.classList.add('highlight');
          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        return;
      }

      const flowBtn = e.target.closest('[data-flow-step]');
      if (flowBtn) {
        const idx = Number(flowBtn.getAttribute('data-flow-step'));
        state.activeFlowStep = idx;
        const flow = BUNDLE.callFlows.find((f) => f.id === state.activeFlowId);
        const st = flow?.steps?.[idx];
        if (st) {
          state.activeFile = st.file;
          state.highlightLines = [st.startLine, st.endLine];
        }
        return renderExplorer();
      }

      const simLoopBtn = e.target.closest('[data-sim-loop]');
      if (simLoopBtn) {
        const act = simLoopBtn.getAttribute('data-sim-loop');
        const s = state.simLoop;
        if (act === 'step') return stepAgentLoopSim();
        if (act === 'steer') {
          s.steering.push(`只修复 src/auth.ts，别碰测试 (#${s.steering.length + 1})`);
          s.events.push(`[Agent.steer] 入队 Steering 消息 (等待当前 Turn 边界生效)`);
        } else if (act === 'followup') {
          s.followUp.push(`全部改完后更新 CHANGELOG (#${s.followUp.length + 1})`);
          s.events.push(`[Agent.followUp] 入队 FollowUp 消息 (等待内层结束)`);
        } else if (act === 'toggle-length') {
          s.truncateNext = !s.truncateNext;
        } else if (act === 'reset') {
          state.simLoop = { stage: 0, turn: 1, steering: [], followUp: [], truncateNext: false, events: ['[Ready] 状态机已重置'] };
        }
        return renderCourse();
      }

      const simDagBtn = e.target.closest('[data-sim-dag]');
      if (simDagBtn) return handleDagAction(simDagBtn.getAttribute('data-sim-dag'));

      const lbFig = e.target.closest('[data-lightbox]');
      if (lbFig) {
        const lb = document.getElementById('lightbox');
        document.getElementById('lightbox-img').src = lbFig.getAttribute('data-lightbox');
        lb.classList.add('open');
        return;
      }

      const cmdItem = e.target.closest('[data-cmd-idx]');
      if (cmdItem) {
        const idx = Number(cmdItem.getAttribute('data-cmd-idx'));
        const resultsEl = document.getElementById('cmd-results');
        document.getElementById('cmd-modal').classList.remove('open');
        resultsEl._actions?.[idx]?.();
      }
    });

    document.body.addEventListener('change', (e) => {
      if (e.target.id === 'flow-selector') {
        state.activeFlowId = e.target.value;
        state.activeFlowStep = 0;
        const flow = BUNDLE.callFlows.find((f) => f.id === state.activeFlowId);
        if (flow?.steps?.[0]) {
          state.activeFile = flow.steps[0].file;
          state.highlightLines = [flow.steps[0].startLine, flow.steps[0].endLine];
        }
        renderExplorer();
      }
    });

    document.body.addEventListener('keydown', (e) => {
      if (e.target.id === 'ide-filter-input' && e.key === 'Enter') {
        document.getElementById('cmd-modal').classList.add('open');
        const input = document.getElementById('cmd-input');
        input.value = e.target.value;
        input.focus();
        runGlobalSearch(input.value);
      }
    });

    document.getElementById('btn-toggle-theme').addEventListener('click', () => {
      applyTheme(state.theme === 'light' ? 'dark' : 'light');
      rerenderVisibleMermaid();
    });

    document.getElementById('btn-drawer-close').addEventListener('click', closeSourceDrawer);
    document.getElementById('drawer-backdrop').addEventListener('click', closeSourceDrawer);
    document.getElementById('btn-drawer-open-ide').addEventListener('click', () => {
      closeSourceDrawer();
      switchView('explorer');
    });

    const cmdModal = document.getElementById('cmd-modal');
    const cmdInput = document.getElementById('cmd-input');
    document.getElementById('btn-open-cmd').addEventListener('click', () => {
      cmdModal.classList.add('open');
      cmdInput.focus();
      runGlobalSearch(cmdInput.value);
    });
    document.getElementById('btn-cmd-close').addEventListener('click', () => cmdModal.classList.remove('open'));
    cmdInput.addEventListener('input', () => runGlobalSearch(cmdInput.value));

    document.getElementById('lightbox').addEventListener('click', (e) => {
      e.currentTarget.classList.remove('open');
    });

    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        cmdModal.classList.add('open');
        cmdInput.focus();
        runGlobalSearch(cmdInput.value);
      } else if (e.key === 'Escape') {
        cmdModal.classList.remove('open');
        closeSourceDrawer();
        document.getElementById('lightbox').classList.remove('open');
      }
    });
  }

  function init() {
    applyTheme(state.theme);
    bindGlobalEvents();
    const h = location.hash.replace(/^#/, '');
    if (h.startsWith('course/')) {
      switchView('course', h.slice(7));
    } else if (['overview', 'literature', 'course', 'explorer'].includes(h)) {
      switchView(h);
    } else {
      switchView('overview');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
