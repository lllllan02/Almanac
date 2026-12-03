import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.ts';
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
import { clearDocCache, index, loadAll, loading, revision } from './store.ts';
import { esc, Icon, tagLabel } from './utils.tsx';

export const pageHead = signal<ComponentChildren>(null);
export const canFilter = signal(false);
const menuOpen = signal(false);
const paletteOpen = signal(false);
const helpOpen = signal(false);

type Theme = 'light' | 'dark';
const theme = signal<Theme>(
  (() => {
    try {
      return localStorage.getItem('log-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  })(),
);

function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem('log-theme', theme.value);
  } catch {
    /* 隐私模式忽略 */
  }
}

type NavItem = { key: string; href: string; label: string; icon: string } | { sep: string };

const NAV: NavItem[] = [
  { key: 'overview', href: '#/', label: '概览', icon: 'overview' },
  { sep: '记录' },
  { key: 'timeline', href: '#/timeline', label: '时间线', icon: 'timeline' },
  { key: 'days', href: '#/days', label: '日志', icon: 'days' },
  { key: 'reports', href: '#/reports', label: '总结', icon: 'reports' },
  { sep: '事项' },
  { key: 'tasks', href: '#/tasks', label: '任务', icon: 'tasks' },
  { key: 'issues', href: '#/issues', label: '问题', icon: 'issues' },
  { sep: '沉淀' },
  { key: 'learning', href: '#/learning', label: '学习', icon: 'learning' },
];

function navKey(): string {
  const r = route.value;
  if (r.name === 'day') return 'days';
  if (r.name === 'task') return 'tasks';
  if (r.name === 'roadmap') return 'learning';
  if (r.name === 'doc') {
    if (r.path.startsWith('tasks/')) return 'tasks';
    if (r.path.startsWith('issues/')) return 'issues';
    if (r.path.startsWith('learning/')) return 'learning';
    if (r.path.startsWith('reports/')) return 'reports';
  }
  return r.name;
}

function navMeta(): Record<string, string> {
  const idx = index.value;
  if (!idx) return {};
  const entries = idx.days.reduce((n, d) => n + d.count, 0);
  const openTasks = idx.tasks.filter((t) => t.status === '进行中').length;
  const openIssues = idx.issues.filter((i) => i.status === '进行中').length;
  return {
    timeline: `${entries} 条`,
    days: `${idx.days.length} 天`,
    reports: `${idx.reports.length} 份`,
    tasks: openTasks ? `${openTasks} 进行中` : `${idx.tasks.length} 个`,
    issues: openIssues ? `${openIssues} 进行中` : `${idx.issues.length} 个`,
    learning: `${idx.learning.notes.length} 篇笔记`,
  };
}

function Sidebar() {
  const meta = navMeta();
  return (
    <>
      <aside id="sidebar" aria-label="导航">
        <div class="brand">
          <a href="#/" class="brand-name">
            <span class="brand-mark" aria-hidden="true" />
            工作日志
          </a>
          <button
            type="button"
            class="icon-btn"
            title="刷新数据"
            aria-label="刷新数据"
            onClick={() => {
              clearDocCache();
              void loadAll();
            }}
          >
            <Icon name="refresh" size={16} />
          </button>
        </div>
        <button class="palette-trigger" type="button" onClick={() => (paletteOpen.value = true)}>
          <Icon name="search" size={15} />
          <span class="pt-text">搜索或跳转</span>
          <kbd>Ctrl K</kbd>
        </button>
        <nav id="nav">
          {NAV.map((item) =>
            'sep' in item ? (
              <div class="nav-sep" key={item.sep}>
                {item.sep}
              </div>
            ) : (
              <a
                key={item.key}
                href={item.href}
                class={`nav-item${navKey() === item.key ? ' active' : ''}`}
                aria-current={navKey() === item.key ? 'page' : undefined}
                onClick={() => (menuOpen.value = false)}
              >
                <Icon name={item.icon} size={17} />
                <span class="nav-label">{item.label}</span>
                <span
                  class={`nav-meta${item.key === 'tasks' && meta.tasks?.includes('进行中') ? ' live' : ''}`}
                >
                  {meta[item.key] ?? ''}
                </span>
              </a>
            ),
          )}
        </nav>
        <div class="side-foot">
          <button class="side-btn" type="button" onClick={toggleTheme}>
            <Icon name={theme.value === 'dark' ? 'sun' : 'moon'} size={16} />
            <span>{theme.value === 'dark' ? '浅色' : '深色'}</span>
          </button>
          <button
            class="side-btn"
            type="button"
            title="快捷键"
            onClick={() => (helpOpen.value = true)}
          >
            <span class="sb-ico" aria-hidden="true">
              ?
            </span>
            <span>快捷键</span>
          </button>
        </div>
      </aside>
      <button
        id="scrim"
        type="button"
        aria-label="关闭导航"
        hidden={!menuOpen.value}
        onClick={() => (menuOpen.value = false)}
      />
    </>
  );
}

function Filters() {
  const idx = index.value;
  const options = scopeOptions();
  const current = route.value;
  const dayDate = current.name === 'day' ? current.date : '';
  const domainCounts = new Map<string, number>();
  for (const day of idx?.days ?? []) {
    if (dayDate && day.date !== dayDate) continue;
    for (const [key, count] of Object.entries(day.domains)) {
      domainCounts.set(key, (domainCounts.get(key) ?? 0) + count);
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
        {topTags().map((tag) => (
          <button
            type="button"
            key={tag}
            class={`chip ${CHIP_CLASS[tag] ?? ''} ${selectedTags.value.includes(tag) ? 'on' : ''}`}
            onClick={() => toggleTag(tag)}
          >
            {tagLabel(tag)}
            <b>{idx?.tagCounts[tag] ?? 0}</b>
          </button>
        ))}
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

function topTags(): string[] {
  const counts = index.value?.tagCounts ?? {};
  return Object.entries(counts)
    .filter(([tag]) => !['work', 'study', 'meta', 'personal'].includes(tag))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([tag]) => tag);
}

function Palette() {
  if (!paletteOpen.value) return null;
  return <PaletteBox />;
}

type PaletteItem = { path: string; title: string };

/** 结果按来源分组，顺序和侧栏一致 */
function groupOf(path: string): string {
  if (path.startsWith('#/')) return '页面';
  if (path.startsWith('daily/')) return '日志';
  if (path.startsWith('tasks/')) return '任务';
  if (path.startsWith('issues/')) return '问题';
  if (path.startsWith('learning/notes/')) return '学习笔记';
  if (path.startsWith('learning/')) return '学习';
  if (path.startsWith('reports/')) return '总结';
  return '其他';
}

function PaletteBox() {
  const [results, setResults] = useState<PaletteItem[]>([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const pages = [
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
    ...(index.value?.learning.roadmaps ?? []).map((r) => ({
      path: `#/roadmap/${r.path.replace(/^learning\/roadmaps\//, '').replace(/\.md$/, '')}`,
      title: r.title,
    })),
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
        setResults(out.results.map((r) => ({ path: docHref(r.path), title: r.title })));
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
                <span class="pl-title">{item.title}</span>
                <span class="pl-hint">{item.path.replace(/^#\//, '')}</span>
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
          <dd>聚焦当前页的条目筛选（时间线、流水）</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>o</kbd>
          </dt>
          <dd>概览</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>t</kbd>
          </dt>
          <dd>时间线</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>d</kbd>
          </dt>
          <dd>日志</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>k</kbd>
          </dt>
          <dd>任务</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>i</kbd>
          </dt>
          <dd>问题</dd>
          <dt>
            <kbd>g</kbd> 然后 <kbd>l</kbd>
          </dt>
          <dd>学习</dd>
          <dt>
            <kbd>[</kbd> <kbd>]</kbd>
          </dt>
          <dd>某一天里，上一天 / 下一天</dd>
          <dt>
            <kbd>Esc</kbd>
          </dt>
          <dd>关闭弹层 / 清空筛选</dd>
        </dl>
      </div>
    </div>
  );
}

export function Toc() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const toc = ref.current;
    if (!toc) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let links: { link: HTMLAnchorElement; head: HTMLElement }[] = [];

    const build = () => {
      const heads = [...document.querySelectorAll('#content .md h2, #content .md h3')].filter(
        (h) => !h.closest('details'),
      ) as HTMLElement[];
      toc.innerHTML = '';
      links = [];
      const hide = heads.length < 3 || ['overview', 'timeline'].includes(route.value.name);
      if (hide) {
        toc.hidden = true;
        document.body.classList.remove('has-toc');
        return;
      }
      toc.hidden = false;
      document.body.classList.add('has-toc');
      const title = document.createElement('div');
      title.className = 'toc-title';
      title.textContent = '本页目录';
      toc.append(title);
      for (const h of heads) {
        h.id = h.id || `sec-${Math.random().toString(36).slice(2, 7)}`;
        const a = document.createElement('a');
        a.href = `#${h.id}`;
        a.className = `toc-link${h.tagName === 'H3' ? ' l3' : ''}`;
        a.textContent = h.textContent ?? '';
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
      ? new MutationObserver(() => {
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
    };
  }, [route.value, revision.value]);
  return <aside id="toc" aria-label="本页目录" hidden ref={ref} />;
}

function Lightbox() {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLImageElement &&
        (target.dataset.zoom || target.classList.contains('thumb'))
      ) {
        setSrc(target.dataset.zoom || target.src);
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  if (!src) return null;
  return (
    <div class="lightbox" role="dialog" aria-modal="true">
      <button class="lightbox-bg" type="button" aria-label="关闭图片" onClick={() => setSrc('')} />
      <button
        class="lightbox-close"
        type="button"
        aria-label="关闭（Esc）"
        onClick={() => setSrc('')}
      >
        ×
      </button>
      <img alt="" src={src} />
    </div>
  );
}

function ToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 600);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <button
      class="to-top"
      type="button"
      aria-label="回到顶部"
      hidden={!visible}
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
      if (e.key === 'Escape') {
        paletteOpen.value = false;
        helpOpen.value = false;
        menuOpen.value = false;
        if (isFiltering()) resetFilters();
        return;
      }
      if (typing) return;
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
          o: '#/',
          t: '#/timeline',
          d: '#/days',
          k: '#/tasks',
          i: '#/issues',
          l: '#/learning',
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

export function Layout({ children }: { children: ComponentChildren }) {
  useEffect(() => {
    subscribeTheme();
  }, []);
  return (
    <>
      <a class="skip" href="#content">
        跳到正文
      </a>
      <div id="app">
        <Sidebar />
        <main>
          <header id="topbar" class={canFilter.value ? 'flow' : ''}>
            <div class="bar-head">
              <button
                type="button"
                class="icon-btn menu"
                aria-label="打开导航"
                onClick={() => (menuOpen.value = true)}
              >
                <Icon name="overview" size={18} />
              </button>
              <div id="pagehead" class="page-head">
                {pageHead.value}
              </div>
              <div class="search-box">
                <input
                  type="search"
                  placeholder="筛选当前条目  /"
                  autocomplete="off"
                  aria-label="筛选条目"
                  value={query.value}
                  onInput={(e) => (query.value = (e.target as HTMLInputElement).value)}
                />
              </div>
            </div>
            {canFilter.value ? <Filters /> : null}
          </header>
          <section id="content" tabindex={-1}>
            {children}
          </section>
        </main>
        <Toc />
      </div>
      <ToTop />
      <Palette />
      <Help />
      <Lightbox />
      <Keyboard />
      {loading.value ? <div class="loading-bar" /> : null}
      <CopyToast />
    </>
  );
}

function subscribeTheme(): void {
  document.documentElement.dataset.theme = theme.value;
}

const toast = signal('');

function CopyToast() {
  if (!toast.value) return null;
  return <div class="toast">{toast.value}</div>;
}

export function say(text: string): void {
  toast.value = text;
  setTimeout(() => {
    if (toast.value === text) toast.value = '';
  }, 1600);
}

/** 复制编号、代码块和普通文本 */
export function installCopyHandler(): void {
  const copy = async (target: HTMLElement) => {
    const text = target.dataset.copy ?? '';
    try {
      await navigator.clipboard.writeText(text);
      say(`已复制 ${text}`);
    } catch {
      say('复制失败，请手动选择');
    }
  };
  document.addEventListener('click', async (e) => {
    const target = (e.target as HTMLElement).closest('[data-copy]') as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    await copy(target);
  });
  document.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = (e.target as HTMLElement).closest('[data-copy]') as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    await copy(target);
  });
}

export function usePageHead(render: () => ComponentChildren, deps: unknown[]): void {
  useEffect(() => {
    pageHead.value = render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export { esc };
