(() => {
  'use strict';

  const themeKey = 'agent-handbook-theme';
  const root = document.documentElement;
  const mobile = window.matchMedia('(max-width: 1023px)');

  // Apply before stylesheet paint when this script is loaded in the head.
  try {
    root.dataset.theme = localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light';
  } catch {
    root.dataset.theme = 'light';
  }

  function initTheme() {
    const toggle = document.getElementById('theme-toggle');
    if (!toggle) return;

    const home = document.createComment('desktop theme control');
    const mobileSlot = document.querySelector('.theme-mobile-slot');
    toggle.before(home);

    function syncPlacement() {
      if (!mobileSlot) return;

      const focused = document.activeElement === toggle;
      if (mobile.matches) mobileSlot.append(toggle);
      else home.after(toggle);
      if (focused) toggle.focus({ preventScroll: true });
    }

    function render() {
      const dark = root.dataset.theme === 'dark';
      toggle.setAttribute('aria-pressed', String(dark));
      toggle.textContent = dark ? '☾' : '☀';
      toggle.setAttribute('aria-label', '深色主题');
      toggle.title = dark ? '切换到浅色主题' : '切换到深色主题';
    }

    toggle.addEventListener('click', () => {
      const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = theme;
      try {
        localStorage.setItem(themeKey, theme);
      } catch {
        // The current page still toggles when browser storage is unavailable.
      }
      render();
      rerenderAllMermaid();
    });

    window.addEventListener('storage', event => {
      if (event.key !== themeKey && event.key !== null) return;
      root.dataset.theme = event.newValue === 'dark' ? 'dark' : 'light';
      render();
      rerenderAllMermaid();
    });

    mobile.addEventListener('change', syncPlacement);
    syncPlacement();
    render();
  }

  function initSidebar() {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    const filter = sidebar.querySelector('#sidebar-filter');
    const links = [...sidebar.querySelectorAll('.nav-link')];
    const empty = sidebar.querySelector('.sidebar-empty');
    if (filter) {
      const normalize = value => value.normalize('NFKC').toLowerCase().trim();
      const entries = links.map(link => ({
        row: link.closest('li') || link,
        text: normalize([link.textContent, link.dataset.keywords || '', link.getAttribute('href')].join(' ')),
      }));

      function applyFilter() {
        const terms = normalize(filter.value).split(/\s+/).filter(Boolean);
        let matches = 0;
        entries.forEach(({ row, text }) => {
          const visible = terms.every(term => text.includes(term));
          row.hidden = !visible;
          if (visible) matches++;
        });
        if (empty) empty.hidden = matches > 0;
      }

      filter.addEventListener('input', applyFilter);
      applyFilter();
    }

    const trigger = document.querySelector('#sidebar-toggle, .sidebar-toggle');
    if (!trigger) return;

    const close = sidebar.querySelector('.sidebar-close');
    let backdrop = document.querySelector('.sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.className = 'sidebar-backdrop';
      backdrop.hidden = true;
      backdrop.setAttribute('aria-hidden', 'true');
      sidebar.before(backdrop);
    }

    const background = [...document.querySelectorAll('.mobile-header, .content-wrap, .toc-panel, .skip-link')];
    let open = false;

    function setOpen(next, returnFocus = true) {
      if (open === next) return;

      open = next;
      sidebar.classList.toggle('is-open', open);
      document.body.classList.toggle('drawer-open', open);
      trigger.setAttribute('aria-expanded', String(open));
      backdrop.hidden = !open;
      background.forEach(element => { element.inert = open; });

      if (open) {
        sidebar.setAttribute('role', 'dialog');
        sidebar.setAttribute('aria-modal', 'true');
        if (!sidebar.hasAttribute('aria-label') && !sidebar.hasAttribute('aria-labelledby')) {
          sidebar.setAttribute('aria-label', '章节导航');
        }
        (close || filter || links[0] || sidebar).focus();
      } else {
        sidebar.removeAttribute('role');
        sidebar.removeAttribute('aria-modal');
        if (returnFocus) trigger.focus();
      }
    }

    trigger.addEventListener('click', () => { if (mobile.matches) setOpen(!open); });
    close?.addEventListener('click', () => setOpen(false));
    backdrop.addEventListener('click', () => setOpen(false));
    mobile.addEventListener('change', () => {
      if (!mobile.matches && open) {
        const focused = document.activeElement;
        setOpen(false, false);
        if (focused === close || !sidebar.contains(focused)) (filter || links[0])?.focus();
      }
    });

    sidebar.addEventListener('keydown', event => {
      if (!open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
      if (event.key !== 'Tab') return;

      const controls = [...sidebar.querySelectorAll('a[href], button, input')]
        .filter(element => element.tabIndex >= 0 && !element.disabled && element.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      const edge = event.shiftKey ? first : last;
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
  }

  function initToc() {
    const list = document.querySelector('#toc-list, .toc-panel .toc-list');
    const headings = [...document.querySelectorAll('.main-article h2, .main-article h3')];
    if (!list || !headings.length) return;

    function addId(heading) {
      if (heading.id) return;
      const base = heading.textContent.normalize('NFKC').toLowerCase().trim()
        .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
      let id = base;
      for (let suffix = 2; document.getElementById(id); suffix++) id = base + '-' + suffix;
      heading.id = id;
    }

    headings.forEach(addId);
    if (!list.querySelector('a')) {
      for (const heading of headings) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        item.className = 'toc-level-' + heading.tagName.slice(1);
        link.href = '#' + encodeURIComponent(heading.id);
        link.textContent = heading.textContent.trim();
        item.append(link);
        list.append(item);
      }
    }

    const links = new Map();
    list.querySelectorAll('a[href^="#"]').forEach(link => {
      const fragment = link.getAttribute('href').slice(1);
      try {
        links.set(decodeURIComponent(fragment), link);
      } catch {
        links.set(fragment, link);
      }
    });

    let active = null;
    let observer;
    let offset = 24;

    function updateActive() {
      const scroller = document.scrollingElement;
      const atEnd = scroller.scrollTop > 0 &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
      let current;
      if (atEnd) {
        current = headings.at(-1);
      } else {
        for (const heading of headings) {
          if (heading.getBoundingClientRect().top > offset) break;
          current = heading;
        }
      }

      const next = current ? links.get(current.id) : undefined;
      if (next === active) return;
      active?.classList.remove('active');
      active?.removeAttribute('aria-current');
      next?.classList.add('active');
      next?.setAttribute('aria-current', 'location');
      active = next;
    }

    function observeHeadings() {
      offset = Math.ceil(parseFloat(getComputedStyle(headings[0]).scrollMarginTop)) + 1 || 25;
      observer?.disconnect();
      if ('IntersectionObserver' in window) {
        observer = new IntersectionObserver(updateActive, { rootMargin: '-' + offset + 'px 0px 0px 0px' });
        headings.forEach(heading => observer.observe(heading));
      }
      updateActive();
    }

    // Account for jumps across several headings and the document end as well as
    // normal heading intersections.
    window.addEventListener('scroll', limitToFrame(updateActive), { passive: true });
    window.addEventListener('resize', limitToFrame(observeHeadings));
    window.addEventListener('load', updateActive, { once: true });
    observeHeadings();
  }

  function limitToFrame(callback) {
    let scheduled = false;
    return () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        callback();
      });
    };
  }

  function initProgress() {
    const bar = document.querySelector('.reading-progress');
    if (!bar) return;

    function update() {
      const scroller = document.scrollingElement;
      const distance = scroller.scrollHeight - scroller.clientHeight;
      const ratio = distance > 0 ? scroller.scrollTop / distance : 0;
      bar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, ratio)) + ')';
    }

    window.addEventListener('scroll', limitToFrame(update), { passive: true });
    window.addEventListener('resize', limitToFrame(update));
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(document.body);
    update();
  }

  function initTabs() {
    document.querySelectorAll('[data-tabs]').forEach((group, groupIndex) => {
      const panels = [...group.querySelectorAll('.code-tab-panel[data-panel]')];
      const tabs = [...group.querySelectorAll('.code-tab-btn[data-tab]')];
      const pairs = tabs.map((tab, index) => {
        const panel = panels.find(candidate => candidate.dataset.panel === tab.dataset.tab);
        if (!panel) return null;

        const id = 'code-tabs-' + (groupIndex + 1) + '-' + (index + 1);
        tab.id ||= id + '-tab';
        panel.id ||= id + '-panel';
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', panel.id);
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        panel.tabIndex = 0;
        return { tab, panel };
      }).filter(Boolean);

      if (!pairs.length) return;

      function activate(selected, focus = false) {
        for (const pair of pairs) {
          const active = pair === selected;
          pair.tab.classList.toggle('active', active);
          pair.tab.setAttribute('aria-selected', String(active));
          pair.tab.tabIndex = active ? 0 : -1;
          pair.panel.classList.toggle('active', active);
          pair.panel.hidden = !active;
        }
        if (selected?.panel) renderVisibleMermaid(selected.panel);
        if (focus) selected.tab.focus();
      }

      pairs.forEach((pair, index) => {
        pair.tab.addEventListener('click', () => activate(pair));
        pair.tab.addEventListener('keydown', event => {
          const destinations = {
            ArrowLeft: (index - 1 + pairs.length) % pairs.length,
            ArrowRight: (index + 1) % pairs.length,
            Home: 0,
            End: pairs.length - 1,
          };
          if (!Object.hasOwn(destinations, event.key)) return;
          event.preventDefault();
          activate(pairs[destinations[event.key]], true);
        });
      });

      activate(pairs.find(({ tab }) => tab.getAttribute('aria-selected') === 'true') ||
        pairs.find(({ tab }) => tab.classList.contains('active')) || pairs[0]);
    });
  }

  async function copyText(value) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      const field = document.createElement('textarea');
      const focused = document.activeElement;
      field.value = value;
      field.readOnly = true;
      field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
      document.body.append(field);
      field.focus({ preventScroll: true });
      field.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        field.remove();
        focused?.focus({ preventScroll: true });
      }
    }
  }

  const LANG_LABELS = {
    ts: 'TypeScript',
    typescript: 'TypeScript',
    js: 'JavaScript',
    javascript: 'JavaScript',
    rust: 'Rust',
    rs: 'Rust',
    python: 'Python',
    py: 'Python',
    json: 'JSON',
    bash: 'Bash',
    sh: 'Shell',
    text: 'Text',
    'file-tree': 'Directory Tree',
  };

  const LANG_LEXERS = {
    ts: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(?<keyword>\b(?:import|from|export|default|type|interface|class|extends|implements|enum|const|let|var|function|async|await|return|if|else|switch|case|break|continue|for|while|do|try|catch|finally|throw|new|typeof|instanceof|in|of|as|is|keyof|readonly|private|public|protected|static|true|false|null|undefined|void|never|unknown|any)\b)|(?<number>\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?)\b)|(?<type>\b(?:Promise|Record|Partial|Required|Readonly|Pick|Omit|Map|Set|Array|Error|AbortSignal|AbortController|Uint8Array|Buffer|RegExp|string|number|boolean|object|bigint|symbol|[A-Z][A-Za-z0-9_]*)\b)|(?<fn>\b[a-z_$][\w$]*(?=\s*\())/g,
    rust: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<attr>#!?\[[^\]]+\])|(?<string>"(?:\\.|[^"\\])*")|(?<keyword>\b(?:pub|fn|struct|enum|impl|trait|type|where|use|mod|crate|super|self|Self|let|mut|const|static|async|await|move|match|if|else|loop|while|for|in|return|break|continue|as|ref|true|false|Some|None|Ok|Err|unsafe|dyn)\b)|(?<number>\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:usize|isize|u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)?)\b)|(?<type>\b(?:String|str|Vec|Option|Result|Box|Arc|Mutex|RwLock|HashMap|HashSet|PathBuf|Path|bool|usize|isize|u8|u16|u32|u64|i32|i64|[A-Z][A-Za-z0-9_]*)\b)|(?<fn>\b[a-z_][a-zA-Z0-9_]*!?(?=\s*\())/g,
    python: /(?<comment>#[^\n]*)|(?<attr>@[A-Za-z_][\w.]*)|(?<string>"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<keyword>\b(?:import|from|as|def|async|await|class|return|yield|if|elif|else|for|while|in|is|not|and|or|try|except|finally|raise|with|pass|break|continue|lambda|True|False|None|self|cls)\b)|(?<number>\b\d[\d_]*(?:\.\d[\d_]*)?\b)|(?<type>\b(?:str|int|float|bool|list|dict|set|tuple|Any|Optional|Union|Sequence|Mapping|[A-Z][A-Za-z0-9_]*)\b)|(?<fn>\b[a-z_][\w]*(?=\s*\())/g,
    json: /(?<attr>"(?:\\.|[^"\\])*"(?=\s*:))|(?<string>"(?:\\.|[^"\\])*")|(?<keyword>\b(?:true|false|null)\b)|(?<number>-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g,
    bash: /(?<comment>#[^\n]*)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<keyword>\b(?:export|cd|git|node|npm|npx|curl|mkdir|rm|ls|cat|grep|rg|if|then|else|fi|for|do|done)\b)|(?<attr>--?[A-Za-z0-9_-]+|\$[A-Za-z_][\w]*)/g,
    'file-tree': /(?<comment>#[^\n]*)|(?<punct>├──|└──|│)|(?<fn>[\w.-]+\/)/g,
  };

  function escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function wrapToken(tokenClass, value) {
    if (!value.includes('\n')) {
      return '<span class="' + tokenClass + '">' + escapeHtml(value) + '</span>';
    }
    return value
      .split('\n')
      .map(part => (part ? '<span class="' + tokenClass + '">' + escapeHtml(part) + '</span>' : ''))
      .join('\n');
  }

  function highlightToLinesHtml(raw, lang) {
    const normalized = lang === 'typescript' || lang === 'js' || lang === 'javascript'
      ? 'ts'
      : lang === 'rs'
        ? 'rust'
        : lang === 'py'
          ? 'python'
          : lang === 'sh'
            ? 'bash'
            : lang;

    const lexer = LANG_LEXERS[normalized];
    let html;
    if (!lexer) {
      html = escapeHtml(raw);
    } else {
      lexer.lastIndex = 0;
      let cursor = 0;
      let out = '';
      for (const match of raw.matchAll(lexer)) {
        const idx = match.index ?? 0;
        if (idx > cursor) out += escapeHtml(raw.slice(cursor, idx));
        const groups = match.groups || {};
        const groupName = Object.keys(groups).find(k => groups[k] !== undefined);
        out += groupName ? wrapToken('tok-' + groupName, match[0]) : escapeHtml(match[0]);
        cursor = idx + match[0].length;
      }
      if (cursor < raw.length) out += escapeHtml(raw.slice(cursor));
      html = out;
    }

    return html
      .split('\n')
      .map(line => '<span class="code-line">' + line + '</span>')
      .join('');
  }

  function initCodeBlocks() {
    document.querySelectorAll('pre:not(.mermaid-source)').forEach(pre => {
      const code = pre.querySelector('code');
      const rawText = (code ? code.textContent : pre.textContent || '').replace(/\n$/, '');
      const langClass = code ? [...code.classList].find(c => c.startsWith('language-')) : null;
      const lang = pre.classList.contains('file-tree')
        ? 'file-tree'
        : langClass
          ? langClass.slice('language-'.length)
          : 'text';

      const lineCount = rawText ? rawText.split('\n').length : 1;
      const showLineNumbers = lineCount >= 2 && lang !== 'file-tree';
      if (showLineNumbers) pre.classList.add('code-has-lines');

      const linesHtml = highlightToLinesHtml(rawText, lang);
      if (code) {
        code.innerHTML = linesHtml;
      } else {
        pre.innerHTML = linesHtml;
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block';

      const header = document.createElement('div');
      header.className = 'code-block-header';

      const meta = document.createElement('div');
      meta.className = 'code-block-meta';
      const dots = document.createElement('span');
      dots.className = 'code-dots';
      dots.setAttribute('aria-hidden', 'true');
      dots.innerHTML = '<i></i><i></i><i></i>';

      const langBadge = document.createElement('span');
      langBadge.className = 'code-lang-badge';
      langBadge.textContent = LANG_LABELS[lang] || lang.toUpperCase();
      meta.append(dots, langBadge);

      if (lineCount >= 4) {
        const countBadge = document.createElement('span');
        countBadge.className = 'code-line-count';
        countBadge.textContent = lineCount + ' 行';
        meta.append(countBadge);
      }

      const actions = document.createElement('div');
      actions.className = 'code-block-actions';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'copy-button';
      button.textContent = '复制';
      button.setAttribute('aria-live', 'polite');

      let reset;
      button.addEventListener('click', async () => {
        const copied = await copyText(rawText);
        button.textContent = copied ? '已复制' : '复制失败';
        clearTimeout(reset);
        reset = setTimeout(() => { button.textContent = '复制'; }, 1600);
      });

      actions.append(button);
      header.append(meta, actions);
      pre.before(wrapper);
      wrapper.append(header, pre);
    });
  }

  let sharedModal = null;
  let sharedModalImg = null;

  function ensureLightboxModal() {
    if (sharedModal) return { modal: sharedModal, image: sharedModalImg };
    const modal = document.createElement('dialog');
    const image = document.createElement('img');
    const close = document.createElement('button');
    modal.id = 'lightbox-modal';
    modal.setAttribute('aria-label', '架构图放大预览');
    image.className = 'lightbox-image';
    image.alt = '';
    close.className = 'lightbox-close';
    close.type = 'button';
    close.textContent = '关闭';
    modal.append(close, image);
    document.body.append(modal);

    close.addEventListener('click', () => modal.close());
    modal.addEventListener('click', event => {
      if (event.target === modal) modal.close();
    });
    modal.addEventListener('close', () => image.removeAttribute('src'));
    sharedModal = modal;
    sharedModalImg = image;
    return { modal, image };
  }

  function openLightbox(src, alt) {
    const { modal, image } = ensureLightboxModal();
    image.alt = alt || '';
    image.src = src;
    modal.showModal();
  }

  function initLightbox() {
    const zoomable = document.querySelectorAll('img[data-zoomable]');
    if (!zoomable.length && !document.querySelector('[data-mermaid-zoom]')) return;
    ensureLightboxModal();

    zoomable.forEach(diagram => {
      let trigger = diagram.closest('button');
      if (!trigger) {
        trigger = document.createElement('button');
        trigger.className = 'diagram-zoom-button';
        trigger.type = 'button';
        const hint = diagram.parentElement.querySelector('.diagram-zoom-hint');
        diagram.before(trigger);
        trigger.append(diagram);
        if (hint) trigger.append(hint);
      }
      trigger.setAttribute('aria-label', '放大查看：' + diagram.alt);
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.addEventListener('click', () => {
        openLightbox(diagram.dataset.zoomSrc || diagram.currentSrc || diagram.src, diagram.alt);
      });
    });
  }

  let mermaidSeq = 0;
  let mermaidQueue = Promise.resolve();

  function renderVisibleMermaid(scope = document) {
    if (typeof window.mermaid === 'undefined') return;
    const containers = [...scope.querySelectorAll('.mermaid-diagram')];
    if (!containers.length) return;

    const isDark = root.dataset.theme === 'dark';
    mermaidQueue = mermaidQueue.then(async () => {
      window.mermaid.initialize({
        startOnLoad: false,
        theme: isDark ? 'dark' : 'neutral',
        securityLevel: 'loose',
        flowchart: { curve: 'basis', htmlLabels: true },
        sequence: { actorMargin: 45, messageMargin: 35 },
      });

      for (const el of containers) {
        if (el.closest('[hidden]')) continue;
        if (el.dataset.mermaidRendered === 'true' && el.dataset.mermaidTheme === (isDark ? 'dark' : 'light')) {
          continue;
        }
        let raw = el.dataset.mermaidCode;
        if (!raw) {
          const srcNode = el.querySelector('.mermaid-source');
          raw = (srcNode ? srcNode.textContent : el.textContent || '').trim();
          el.dataset.mermaidCode = raw;
        }
        if (!raw) continue;
        try {
          mermaidSeq += 1;
          const { svg } = await window.mermaid.render('mermaid-svg-' + mermaidSeq, raw);
          el.innerHTML = svg;
          el.dataset.mermaidRendered = 'true';
          el.dataset.mermaidTheme = isDark ? 'dark' : 'light';
        } catch (err) {
          el.dataset.mermaidRendered = 'error';
          console.error('Mermaid render error:', err);
        }
      }
    });
  }

  function rerenderAllMermaid() {
    document.querySelectorAll('.mermaid-diagram').forEach(el => {
      el.dataset.mermaidRendered = 'false';
    });
    renderVisibleMermaid(document);
  }

  function initMermaidActions() {
    document.querySelectorAll('.mermaid-card').forEach(card => {
      const diagram = card.querySelector('.mermaid-diagram');
      if (!diagram) return;
      if (!diagram.dataset.mermaidCode) {
        const srcNode = diagram.querySelector('.mermaid-source');
        diagram.dataset.mermaidCode = (srcNode ? srcNode.textContent : diagram.textContent || '').trim();
      }
      const copyBtn = card.querySelector('[data-mermaid-copy]');
      if (copyBtn) {
        let timer;
        copyBtn.addEventListener('click', async () => {
          const ok = await copyText(diagram.dataset.mermaidCode || '');
          copyBtn.textContent = ok ? '已复制' : '复制失败';
          clearTimeout(timer);
          timer = setTimeout(() => { copyBtn.textContent = '复制 Mermaid'; }, 1600);
        });
      }
      const zoomBtn = card.querySelector('[data-mermaid-zoom]');
      if (zoomBtn) {
        zoomBtn.addEventListener('click', () => {
          const svgEl = diagram.querySelector('svg');
          if (!svgEl) return;
          const clone = svgEl.cloneNode(true);
          if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          const bg = root.dataset.theme === 'dark' ? '#161922' : '#FFFFFF';
          clone.style.background = bg;
          const serialized = new XMLSerializer().serializeToString(clone);
          const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);
          const title = card.querySelector('.mermaid-title')?.textContent || 'Mermaid 流程图';
          openLightbox(url, title);
        });
      }
    });
    renderVisibleMermaid(document);
  }

  function initChapterNav() {
    const nav = document.querySelector('.chapter-nav');
    if (!nav) return;

    const previous = nav.querySelector('a[rel~="prev"], a.chapter-prev, a.prev');
    const next = nav.querySelector('a[rel~="next"], a.chapter-next, a.next');
    window.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.repeat || event.isComposing ||
          document.body.classList.contains('drawer-open') || document.querySelector('dialog[open]')) return;

      if (event.target instanceof Element &&
          (event.target.isContentEditable ||
          event.target.closest('input, textarea, select, pre, .table-wrap, [role="tablist"]'))) return;
      if (window.getSelection()?.toString()) return;

      const destination = event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : null;
      if (!destination) return;

      event.preventDefault();
      destination.click();
    });
  }

  function init() {
    initTheme();
    initSidebar();
    initProgress();
    initToc();
    initTabs();
    initCodeBlocks();
    initLightbox();
    initMermaidActions();
    initChapterNav();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
