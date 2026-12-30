import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.ts';
import { addAiQuote, Assistant, aiOpen, currentContext, QuotePicker } from './components/Assistant.tsx';
import {
  isFiltering,
  query,
  resetFilters,
  scope,
  scopeOptions,
  selectedTags,
  toggleTag,
} from './filters.ts';
import { dayHref, docHref, navigate, route } from './router.ts';
import { index, loading, revision } from './store.ts';
import { esc, Icon, tagLabel } from './utils.tsx';

export const pageHead = signal<ComponentChildren>(null);
/** 文档正文里的批注入口，显示在页头操作区，和阅读完成并排 */
export const docAction = signal<{ count: number; open: () => void } | null>(null);
export const canFilter = signal(false);
const paletteOpen = signal(false);
const helpOpen = signal(false);
const unreadMails = signal(0);

type NavItem = { key: string; href: string; label: string; icon: string };

// 首页也放进导航：案头四个入口。
const NAV: NavItem[] = [
  { key: 'overview', href: '#/', label: '首页', icon: 'overview' },
  { key: 'tasks', href: '#/tasks', label: '任务', icon: 'tasks' },
  { key: 'documents', href: '#/documents', label: '文档', icon: 'search' },
  { key: 'review', href: '#/review', label: '回顾', icon: 'days' },
  { key: 'mail', href: '#/mail', label: '邮件', icon: 'mail' },
];

function navKey(): string {
  const r = route.value;
  if (r.name === 'day' || r.name === 'days' || r.name === 'reviewSchedule') return 'review';
  if (r.name === 'doc') {
    if (r.path.startsWith('learning/')) return 'documents';
    return 'review';
  }
  if (r.name === 'task' || r.name === 'tasks' || r.name === 'issues') return 'tasks';
  return r.name;
}

function Topbar() {
  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetch('/api/todos', { headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { mailUnread?: number } | null) => {
          if (alive && typeof d?.mailUnread === 'number') unreadMails.value = d.mailUnread;
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <header id="topbar">
      <div class="topbar-in">
        <a href="#/" class="brand" aria-label="Almanac 首页">
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M10 3.4a6.4 6.4 0 0 1 6.4 6.4H3.6A6.4 6.4 0 0 1 10 3.4Z" />
            <path d="M2.6 13h14.8M5.6 16.4h8.8" />
          </svg>
          <span class="brand-text">Almanac</span>
        </a>
        <nav id="nav" aria-label="导航">
          {NAV.map((item) => (
            <a
              key={item.key}
              href={item.href}
              class={`nav-item${navKey() === item.key ? ' active' : ''}`}
              aria-current={navKey() === item.key ? 'page' : undefined}
            >
              <span class="nav-label">{item.label}</span>
              {item.key === 'mail' && unreadMails.value > 0 ? (
                <span class="nav-badge" aria-label={`${unreadMails.value} 封未读邮件`}>
                  {unreadMails.value}
                </span>
              ) : null}
            </a>
          ))}
        </nav>
        <div class="top-right">
          <button
            type="button"
            class="search-btn"
            aria-label="搜索或跳转"
            onClick={() => (paletteOpen.value = true)}
          >
            <Icon name="search" size={14} />
            <span>搜索或跳转</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button
            type="button"
            class={`ai-toggle${aiOpen.value ? ' active' : ''}`}
            aria-label="打开助手"
            aria-pressed={aiOpen.value}
            title="Almanac 助手（Alt J）"
            onClick={() => (aiOpen.value = !aiOpen.value)}
          >
            <span class="ai-toggle-mark" aria-hidden="true" />
            <span class="ai-toggle-text">助手</span>
          </button>
        </div>
      </div>
    </header>
  );
}

function Filters() {
  const idx = index.value;
  const options = scopeOptions();
  const current = route.value;
  const dayDate = current.name === 'day' ? current.date : '';
  const domainCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  for (const day of idx?.days ?? []) {
    if (dayDate && day.date !== dayDate) continue;
    for (const [key, count] of Object.entries(day.domains)) {
      domainCounts.set(key, (domainCounts.get(key) ?? 0) + count);
    }
    for (const [tag, count] of Object.entries(day.tags)) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + count);
    }
  }
  const total = [...domainCounts.values()].reduce((a, b) => a + b, 0);
  return (
    <div class="filters">
      <div id="scopes" class="scopes">
        {options.map((s) => {
          const n = s.key === 'all' ? total : (domainCounts.get(s.key) ?? 0);
          return (
            <button
              type="button"
              key={s.key}
              class={`chip scope ${scope.value === s.key ? 'on' : ''}`}
              onClick={() => (scope.value = s.key)}
            >
              {s.label}
              <b>{n}</b>
            </button>
          );
        })}
      </div>
      <div id="tags" class="chips">
        <details class="tag-menu">
          <summary class="chip">
            {selectedTags.value.length ? `类型：已选 ${selectedTags.value.length}` : '类型：全部'} ▾
          </summary>
          <div class="tag-menu-pop">
            {topTags(tagCounts, idx?.config.domains ?? {}).map((tag) => (
              <button
                type="button"
                key={tag}
                class={`chip ${CHIP_CLASS[tag] ?? ''} ${selectedTags.value.includes(tag) ? 'on' : ''}`}
                onClick={() => toggleTag(tag)}
              >
                {tagLabel(tag)}
                <b>{tagCounts.get(tag) ?? 0}</b>
              </button>
            ))}
          </div>
        </details>
        {isFiltering() ? (
          <button type="button" class="chip clear" onClick={resetFilters}>
            清除筛选
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 类型标签的颜色类跟旧版一致：t-done、t-bug…… */
const CHIP_CLASS: Record<string, string> = {
  done: 't-done',
  bug: 't-bug',
  decision: 't-decision',
  meeting: 't-meeting',
  learn: 't-learn',
  help: 't-help',
  risk: 't-risk',
  idea: 't-idea',
  misc: 't-misc',
  research: 't-research',
};

function topTags(counts: Map<string, number>, domains: Record<string, unknown>): string[] {
  return [...counts.entries()]
    .filter(([tag]) => !Object.hasOwn(domains, tag))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([tag]) => tag);
}

function Palette() {
  if (!paletteOpen.value) return null;
  return <PaletteBox />;
}

type PaletteItem = { path: string; title: string; snippet?: string };

/** 结果按来源分组，顺序和侧栏一致 */
function groupOf(path: string): string {
  if (path.startsWith('#/')) return '页面';
  if (path.startsWith('daily/')) return '日志';
  if (path.startsWith('tasks/')) return '任务';
  if (path.startsWith('issues/')) return '问题';
  if (path.startsWith('learning/')) return '文档';
  if (path.startsWith('reports/')) return '总结';
  return '其他';
}

/** 结果右侧的位置提示：去掉 #/ 和 doc/，只留所在目录 */
function hintOf(path: string): string {
  const raw = path.replace(/^#\//, '').replace(/^doc\//, '');
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* 保留原样 */
  }
  if (path.includes('/doc/') || path.startsWith('doc/')) {
    const parts = decoded.split('/');
    return parts.length > 1 ? parts.slice(0, -1).join('/') : '文档';
  }
  return decoded;
}

function highlightSnippet(text: string, query: string) {
  const terms = [
    ...new Set(
      query
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .sort((a, b) => b.length - a.length),
    ),
  ];
  if (!terms.length) return text;
  const re = new RegExp(
    `(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi',
  );
  return text.split(re).map((part, i) => (i % 2 ? <mark>{part}</mark> : part));
}

function PaletteBox() {
  const [results, setResults] = useState<PaletteItem[]>([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const pages: PaletteItem[] = [
    ...NAV.flatMap((n) => ('sep' in n ? [] : [{ path: n.href, title: n.label }])),
    ...(index.value?.days ?? []).map((d) => ({
      path: dayHref(d.date),
      title: `${d.date} ${d.weekday}`,
    })),
    ...(index.value?.tasks ?? []).map((t) => ({
      path: `#/tasks/${t.path.replace(/^tasks\//, '').replace(/\.md$/, '')}`,
      title: `${t.id} ${t.title}`,
    })),
    ...(index.value?.issues ?? []).map((i) => ({ path: docHref(i.path), title: i.title })),
    ...(index.value?.reports ?? []).map((r) => ({ path: docHref(r.path), title: r.title })),
  ];

  const onInput = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (!value.trim()) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(async () => {
      try {
        const out = await api.search(value.trim());
        setResults(
          out.results.map((r) => ({
            path: docHref(r.path),
            title: r.title,
            snippet: r.snippet,
          })),
        );
      } catch {
        setResults([]);
      }
    }, 120);
  };

  const list = results.length
    ? results
    : pages
        .filter(
          (p) =>
            !query.value.trim() || p.title.toLowerCase().includes(query.value.trim().toLowerCase()),
        )
        .slice(0, 12);

  const open = (path: string) => {
    paletteOpen.value = false;
    navigate(path.startsWith('#') ? path : `#${path}`);
  };

  return (
    <div class="palette">
      <button
        class="palette-bg"
        type="button"
        aria-label="关闭搜索"
        onClick={() => (paletteOpen.value = false)}
      />
      <div class="palette-box" role="dialog" aria-modal="true" aria-label="搜索或跳转">
        <input
          id="palette-input"
          ref={inputRef}
          type="text"
          placeholder="搜索页面、日志、任务、问题、笔记，或流水内容…"
          autocomplete="off"
          spellcheck={false}
          onInput={(e) => {
            query.value = (e.target as HTMLInputElement).value;
            onInput(query.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive(Math.min(active + 1, list.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive(Math.max(active - 1, 0));
            } else if (e.key === 'Enter' && list[active]) {
              e.preventDefault();
              open(list[active].path);
            } else if (e.key === 'Escape') {
              paletteOpen.value = false;
            }
          }}
        />
        <div id="palette-list" role="listbox">
          {list.map((item, i) => (
            <Fragment key={`${item.path}-${i}`}>
              {i === 0 || groupOf(list[i - 1].path) !== groupOf(item.path) ? (
                <div class="pl-group" role="presentation">
                  {groupOf(item.path)}
                </div>
              ) : null}
              <div
                role="option"
                aria-selected={i === active}
                tabIndex={-1}
                class={`pl-item${i === active ? ' sel' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => open(item.path)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') open(item.path);
                }}
              >
                <span class="pl-main">
                  <span class="pl-title">{item.title}</span>
                  {item.snippet ? (
                    <span class="pl-snippet">{highlightSnippet(item.snippet, query.value)}</span>
                  ) : null}
                </span>
                <span class="pl-hint">{hintOf(item.path)}</span>
              </div>
            </Fragment>
          ))}
          {!list.length ? <div class="pl-empty">没有匹配的内容</div> : null}
        </div>
        <div class="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>Enter</kbd> 打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>
  );
}

function Help() {
  if (!helpOpen.value) return null;
  return (
    <div class="palette">
      <button
        class="palette-bg"
        type="button"
        aria-label="关闭快捷键"
        onClick={() => (helpOpen.value = false)}
      />
      <div class="palette-box help-box" role="dialog" aria-modal="true" aria-label="快捷键">
        <h2>快捷键</h2>
        <dl>
          <dt>
            <kbd>Ctrl</kbd> <kbd>K</kbd>
          </dt>
          <dd>全局搜索 / 跳转</dd>
          <dt>
            <kbd>/</kbd>
          </dt>
          <dd>聚焦当前页的条目筛选（流水）</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>h</kbd>
          </dt>
          <dd>首页</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>w</kbd>
          </dt>
          <dd>任务</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>d</kbd>
          </dt>
          <dd>文档</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>r</kbd>
          </dt>
          <dd>回顾</dd>
          <dt>
            <kbd>[</kbd> <kbd>]</kbd>
          </dt>
          <dd>某一天里，上一天 / 下一天</dd>
          <dt>
            <kbd>Alt</kbd> <kbd>J</kbd>
          </dt>
          <dd>打开 / 关闭助手</dd>
          <dt>
            <kbd>?</kbd>
          </dt>
          <dd>打开这份快捷键</dd>
          <dt>
            <kbd>Esc</kbd>
          </dt>
          <dd>关闭弹层 / 清空筛选</dd>
        </dl>
      </div>
    </div>
  );
}

export function Toc({ inline = false }: { inline?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const toc = ref.current;
    if (!toc) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let links: { link: HTMLAnchorElement; head: HTMLElement }[] = [];

    const setBodyMode = (on: boolean) => {
      document.body.classList.toggle('has-toc', on);
      document.body.classList.toggle('toc-inline', on && inline);
    };

    const build = () => {
      const heads = [...document.querySelectorAll('#content .md h2, #content .md h3')].filter(
        (h) => !h.closest('details'),
      ) as HTMLElement[];
      toc.innerHTML = '';
      links = [];
      const hide = heads.length < 3 || route.value.name === 'overview';
      if (hide) {
        toc.hidden = true;
        setBodyMode(false);
        return;
      }
      toc.hidden = false;
      setBodyMode(true);
      const title = document.createElement('h2');
      title.textContent = '本页目录';
      toc.append(title);
      for (const h of heads) {
        h.id = h.id || `sec-${Math.random().toString(36).slice(2, 7)}`;
        const a = document.createElement('a');
        a.href = `#${h.id}`;
        a.className = `toc-link${h.tagName === 'H3' ? ' l3' : ''}`;
        a.textContent = h.textContent ?? '';
        a.title = h.textContent ?? '';
        a.addEventListener('click', (e) => {
          e.preventDefault();
          h.scrollIntoView({ block: 'start' });
        });
        toc.append(a);
        links.push({ link: a, head: h });
      }
      spy();
    };

    /** 滚动时高亮当前小节 */
    const spy = () => {
      if (!links.length) return;
      let current = links[0];
      for (const item of links) {
        if (item.head.getBoundingClientRect().top <= 120) current = item;
      }
      for (const item of links) item.link.classList.toggle('on', item === current);
    };

    build();
    const content = document.getElementById('content');
    const observer = content
      ? new MutationObserver((records) => {
          // 目录跟着正文变；目录自己插节点也会触发，别把自己当成正文变化
          if (!records.some((record) => !toc.contains(record.target))) return;
          if (timer) clearTimeout(timer);
          timer = setTimeout(build, 60);
        })
      : null;
    observer?.observe(content as HTMLElement, { childList: true, subtree: true });
    window.addEventListener('scroll', spy, { passive: true });
    return () => {
      observer?.disconnect();
      if (timer) clearTimeout(timer);
      window.removeEventListener('scroll', spy);
      document.body.classList.remove('has-toc', 'toc-inline');
    };
  }, [route.value, revision.value, inline]);
  return (
    <nav
      id="toc"
      class={inline ? 'side-card toc-card' : undefined}
      aria-label="本页目录"
      hidden
      ref={ref}
    />
  );
}

function Lightbox() {
  const [image, setImage] = useState<{ src: string; alt: string } | null>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLImageElement &&
        (target.dataset.zoom || target.classList.contains('thumb'))
      ) {
        setImage({ src: target.dataset.zoom || target.src, alt: target.alt || '' });
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setImage(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [image]);
  if (!image) return null;
  const close = () => setImage(null);
  const quoteImage = () => {
    const ctx = currentContext();
    const alt = image.alt.trim();
    addAiQuote({
      text: '',
      image: { src: image.src, alt: alt || undefined },
      path: ctx.path,
      title: ctx.title,
      source: 'content',
    });
    aiOpen.value = true;
    close();
    window.setTimeout(() => {
      document
        .querySelector<HTMLTextAreaElement>('.ai-panel textarea, .ai-compose-dock textarea')
        ?.focus();
    }, 0);
  };
  return (
    <div class="lightbox" role="dialog" aria-modal="true">
      <button class="lightbox-bg" type="button" aria-label="关闭图片" onClick={close} />
      <button class="lightbox-close" type="button" aria-label="关闭（Esc）" onClick={close}>
        ×
      </button>
      <button class="lightbox-img" type="button" aria-label="关闭图片" onClick={close}>
        <img alt={image.alt} src={image.src} />
      </button>
      <button type="button" class="lightbox-quote" onClick={quoteImage}>
        引用图片到助手
      </button>
    </div>
  );
}

function ToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 60);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  if (!visible) return null;
  return (
    <button
      class="to-top"
      type="button"
      aria-label="回到顶部"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
    >
      <Icon name="up" size={18} />
    </button>
  );
}

function Keyboard() {
  useEffect(() => {
    let g = false;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing =
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        paletteOpen.value = !paletteOpen.value;
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        aiOpen.value = !aiOpen.value;
        return;
      }
      if (e.key === 'Escape') {
        paletteOpen.value = false;
        helpOpen.value = false;
        aiOpen.value = false;
        if (isFiltering()) resetFilters();
        return;
      }
      if (typing) return;
      if (e.key === '?') {
        e.preventDefault();
        helpOpen.value = true;
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        (document.querySelector('.search-box input') as HTMLInputElement | null)?.focus();
        return;
      }
      if (e.key === 'g') {
        g = true;
        setTimeout(() => (g = false), 1200);
        return;
      }
      if (g) {
        const map: Record<string, string> = {
          h: '#/',
          w: '#/tasks',
          d: '#/documents',
          r: '#/review',
        };
        if (map[e.key]) {
          e.preventDefault();
          navigate(map[e.key]);
          g = false;
        }
        return;
      }
      if (route.value.name === 'day' && (e.key === '[' || e.key === ']')) {
        const list = index.value?.days ?? [];
        const i = list.findIndex((d) => d.date === (route.value as { date: string }).date);
        const next = e.key === '[' ? list[i + 1] : list[i - 1];
        if (next) navigate(dayHref(next.date));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

/** 代码块复制按钮的图形：复制、已复制、失败 */
const COPY_GLYPH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const CHECK_GLYPH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg>';
const CROSS_GLYPH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

export function Layout({ children }: { children: ComponentChildren }) {
  // 给正文里所有代码块补上复制按钮；整理片段、笔记、任务资料都走这里
  useEffect(() => {
    const root = document.getElementById('content');
    if (!root) return;
    const decorate = () => {
      for (const pre of root.querySelectorAll('pre')) {
        if (pre.closest('.code-block') || !pre.querySelector('code')) continue;
        const wrap = document.createElement('div');
        wrap.className = 'code-block';
        pre.before(wrap);
        wrap.append(pre);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-code';
        button.innerHTML = COPY_GLYPH;
        button.title = '复制';
        button.setAttribute('aria-label', '复制这段代码');
        wrap.append(button);
      }
    };
    decorate();
    const observer = new MutationObserver(decorate);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [route.value, revision.value]);
  return (
    <>
      <a class="skip" href="#content">
        跳到正文
      </a>
      <div id="app">
        <Topbar />
        <main>
          <div class="page">
            <div id="pagehead" class={`page-head${docAction.value ? ' has-actions' : ''}`}>
              {pageHead.value}
              {docAction.value ? (
                <button type="button" class="annot-open" onClick={() => docAction.value?.open()}>
                  批注 <span>{docAction.value.count}</span>
                </button>
              ) : null}
            </div>
            {canFilter.value ? (
              <div class="filter-dock">
                <Filters />
                <label class="search-box">
                  <Icon name="search" size={14} />
                  <input
                    type="search"
                    placeholder="筛选当前条目"
                    autocomplete="off"
                    aria-label="筛选条目"
                    value={query.value}
                    onInput={(e) => (query.value = (e.target as HTMLInputElement).value)}
                  />
                  <kbd>/</kbd>
                </label>
              </div>
            ) : null}
            <div class="page-body">
              <section id="content" tabindex={-1}>
                {children}
              </section>
              {route.value.name === 'day' ? null : <Toc />}
            </div>
          </div>
        </main>
      </div>
      <ToTop />
      <Palette />
      <Help />
      <Assistant />
      <QuotePicker />
      <Lightbox />
      <Keyboard />
      {loading.value ? <div class="loading-bar" /> : null}
      <CopyToast />
    </>
  );
}

type ToastKind = 'ok' | 'error';
const toast = signal<{ text: string; kind: ToastKind } | null>(null);
const toastOpen = signal(false);
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function CopyToast() {
  const current = toast.value;
  return (
    <div
      class={`toast${toastOpen.value ? ' show' : ''}${current?.kind === 'error' ? ' error' : ''}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {toastOpen.value && current ? (
        <>
          <Icon name={current.kind === 'error' ? 'issues' : 'check'} size={14} />
          <span>{current.text}</span>
        </>
      ) : null}
    </div>
  );
}

export function say(text: string, kind: ToastKind = 'ok'): void {
  toast.value = { text, kind };
  toastOpen.value = true;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastOpen.value = false;
    toastTimer = null;
  }, 1800);
}

const copyTimers = new WeakMap<
  HTMLElement,
  { timer: ReturnType<typeof setTimeout>; html: string }
>();

/** 复制成功后让按钮自己短暂显示「已复制」，失败则标红 */
function flashCopied(target: HTMLElement, ok: boolean): void {
  const previous = copyTimers.get(target);
  if (previous) clearTimeout(previous.timer);
  const html = previous?.html ?? target.innerHTML;
  target.classList.toggle('is-copied', ok);
  target.classList.toggle('is-copy-error', !ok);
  if (target.classList.contains('copy-code')) {
    target.innerHTML = ok ? CHECK_GLYPH : CROSS_GLYPH;
  } else {
    target.textContent = ok ? '已复制' : '复制失败';
  }
  const timer = setTimeout(() => {
    target.innerHTML = html;
    target.classList.remove('is-copied', 'is-copy-error');
    copyTimers.delete(target);
  }, 1600);
  copyTimers.set(target, { timer, html });
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 非安全上下文或权限被拒时退回 execCommand
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function codeText(pre: Element): string {
  const code = pre.querySelector('code');
  let text = code?.textContent ?? pre.textContent ?? '';
  // 命令块的 `$ ` 只是提示符，复制时去掉才能直接粘贴执行
  if (code?.classList.contains('language-console')) {
    text = text
      .split('\n')
      .map((line) => line.replace(/^\$ /, ''))
      .join('\n');
  }
  return text;
}

/** 复制编号、代码块和普通文本 */
export function installCopyHandler(): void {
  const copy = async (target: HTMLElement) => {
    const isCode = target.classList.contains('copy-code');
    const pre = isCode
      ? (target.closest('.code-block')?.querySelector('pre') ?? target.closest('pre'))
      : null;
    const text = isCode ? (pre ? codeText(pre) : '') : (target.dataset.copy ?? '');
    if (!text) {
      say('没有可复制的内容', 'error');
      return;
    }
    const ok = await copyText(text);
    flashCopied(target, ok);
    if (!ok) {
      say('复制失败，请手动选择', 'error');
      return;
    }
    if (isCode) say('已复制代码');
    else say(text.length > 24 ? '已复制' : `已复制 ${text}`);
  };
  const findTarget = (node: EventTarget | null): HTMLElement | null =>
    node instanceof Element
      ? (node.closest('[data-copy], .copy-code') as HTMLElement | null)
      : null;
  document.addEventListener('click', (e) => {
    const target = findTarget(e.target);
    if (!target) return;
    e.preventDefault();
    void copy(target);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = findTarget(e.target);
    // 代码块按钮是原生 button，交给 click 处理，避免回车触发两次
    if (!target || target.classList.contains('copy-code')) return;
    e.preventDefault();
    void copy(target);
  });
}

export function usePageHead(render: () => ComponentChildren, deps: unknown[]): void {
  useEffect(() => {
    pageHead.value = render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export { esc };
