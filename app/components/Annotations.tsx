import { useEffect, useRef, useState } from 'preact/hooks';
import type { AnnotationSave } from '../api.ts';
import { saveAnnotation } from '../api.ts';
import { say } from '../layout.tsx';
import { clearDocCache } from '../store.ts';

interface NoteItem {
  id: string;
  num: string;
  quote: string;
  html: string;
  el: HTMLElement | null;
}

interface ComposerState {
  id?: string;
  quote: string;
  text: string;
  rect: DOMRect;
}

const BLOCK = 'p, li, h1, h2, h3, h4, td, th, dd, blockquote';

function cleanText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const junk of clone.querySelectorAll('.annot-ref, .annot-store, .copy-code')) junk.remove();
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function collect(article: HTMLElement): NoteItem[] {
  const store = article.querySelector('.annot-store');
  const notes = new Map<string, string>();
  for (const node of store?.querySelectorAll<HTMLElement>('[data-note]') ?? []) {
    notes.set(node.dataset.note ?? '', node.innerHTML);
  }
  const seen = new Set<string>();
  const items: NoteItem[] = [];
  for (const ref of article.querySelectorAll<HTMLElement>('.annot-ref')) {
    const id = ref.dataset.note ?? '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const mark = ref.closest('mark.annot-mark') as HTMLElement | null;
    items.push({
      id,
      num: (ref.textContent ?? '').trim(),
      quote: mark ? cleanText(mark) : '',
      html: notes.get(id) ?? '',
      el: mark ?? ref,
    });
  }
  return items;
}

function noteText(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent ?? '').trim();
}

function anchorStyle(rect: DOMRect, width = 360): Record<string, string> {
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 16));
  return { left: `${left}px` };
}

/**
 * 阅读页的批注层：选中文字 → 加批注；正文里的数字 → 弹出批注；
 * 「N 条批注」 → 侧栏列出全部。正文 HTML 由服务端渲染好，这里只做交互。
 */
export function Annotations({
  path,
  html,
  writable,
}: {
  path: string;
  html: string;
  writable: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const [items, setItems] = useState<NoteItem[]>([]);
  const [active, setActive] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const article = ref.current;
    if (!article) return;
    setItems(collect(article));
    setActive(null);
    setComposer(null);
    setDrawer(false);
    setConfirmDelete(null);
    setError('');

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.annot-pop, .annot-drawer')) return;
      const host = target?.closest<HTMLElement>('.annot-ref, mark.annot-mark');
      const id = host?.dataset.note;
      if (id) {
        event.preventDefault();
        setActive({ id, rect: host.getBoundingClientRect() });
        setComposer(null);
        return;
      }
      // 拖选文字后浏览器还会补一个 click，别把刚出现的「加批注」清掉
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && article.contains(selection.anchorNode)) return;
      setActive(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setActive(null);
      setComposer(null);
      setDrawer(false);
    };

    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [html, writable]);

  const item = active ? items.find((entry) => entry.id === active.id) : undefined;

  const submit = async () => {
    if (!composer || !composer.id || saving) return;
    const note = composer.text.trim();
    if (!note) {
      setError('写点什么再保存');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveAnnotation({ path, op: 'update', id: composer.id, note });
      say('批注已更新');
      setComposer(null);
      setActive(null);
      clearDocCache();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setSaving(true);
    try {
      await saveAnnotation({ path, op: 'remove', id });
      say('批注已删除');
      setConfirmDelete(null);
      setActive(null);
      setComposer(null);
      clearDocCache();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const jump = (entry: NoteItem) => {
    setDrawer(false);
    entry.el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (entry.el) {
      entry.el.classList.add('annot-flash');
      setTimeout(() => entry.el?.classList.remove('annot-flash'), 1200);
    }
  };

  return (
    <div class="doc-annot">
      {items.length ? (
        <div class="annot-bar">
          <button type="button" class="annot-open" onClick={() => setDrawer(true)}>
            批注 <span>{items.length}</span>
          </button>
        </div>
      ) : null}

      <article class="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />

      {composer ? (
        <div
          class="annot-pop annot-compose"
          style={{
            ...anchorStyle(composer.rect),
            top: `${Math.max(12, Math.min(composer.rect.bottom + 10, window.innerHeight - 300))}px`,
          }}
          role="dialog"
          aria-label="编辑批注"
        >
          {composer.quote ? <p class="annot-quote">“{composer.quote}”</p> : null}
          <textarea
            class="annot-input"
            rows={4}
            placeholder="提问或者补充说明…"
            value={composer.text}
            onInput={(event) => {
              setComposer({ ...composer, text: (event.target as HTMLTextAreaElement).value });
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void submit();
              }
            }}
            autofocus
          />
          {error ? <p class="annot-error">{error}</p> : null}
          <div class="annot-actions">
            <button type="button" class="annot-btn primary" disabled={saving} onClick={submit}>
              {saving ? '保存中…' : '保存'}
            </button>
            <button type="button" class="annot-btn" onClick={() => setComposer(null)}>
              取消
            </button>
            <span class="annot-hint">Ctrl + Enter</span>
          </div>
        </div>
      ) : null}

      {active && item && !composer ? (
        <div
          class="annot-pop annot-view"
          style={{
            ...anchorStyle(active.rect),
            top: `${Math.max(12, Math.min(active.rect.bottom + 8, window.innerHeight - 220))}px`,
          }}
          role="dialog"
          aria-label="批注"
        >
          <div class="annot-head">
            <span class="annot-num">{item.num}</span>
            {item.quote ? <span class="annot-quote">“{item.quote}”</span> : null}
            <button type="button" class="annot-x" aria-label="关闭" onClick={() => setActive(null)}>
              ×
            </button>
          </div>
          <div class="annot-body" dangerouslySetInnerHTML={{ __html: item.html }} />
          {writable ? (
            <div class="annot-actions">
              {confirmDelete === item.id ? (
                <>
                  <span class="annot-warn">删除这条批注？</span>
                  <button
                    type="button"
                    class="annot-btn danger"
                    disabled={saving}
                    onClick={() => void remove(item.id)}
                  >
                    删除
                  </button>
                  <button type="button" class="annot-btn" onClick={() => setConfirmDelete(null)}>
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    class="annot-btn"
                    onClick={() => {
                      setComposer({
                        id: item.id,
                        quote: item.quote,
                        text: noteText(item.html),
                        rect: active.rect,
                      });
                      setError('');
                    }}
                  >
                    编辑
                  </button>
                  <button type="button" class="annot-btn" onClick={() => setConfirmDelete(item.id)}>
                    删除
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {drawer ? (
        <div class="annot-drawer-layer">
          <button
            type="button"
            class="annot-drawer-bg"
            aria-label="关闭批注栏"
            onClick={() => setDrawer(false)}
          />
          <aside class="annot-drawer" aria-label="批注列表">
            <header>
              <h2>批注</h2>
              <span>{items.length}</span>
              <button
                type="button"
                class="annot-x"
                aria-label="关闭"
                onClick={() => setDrawer(false)}
              >
                ×
              </button>
            </header>
            {items.length ? (
              <ol>
                {items.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" class="annot-jump" onClick={() => jump(entry)}>
                      <span class="annot-num">{entry.num}</span>
                      {entry.quote ? <span class="annot-quote">“{entry.quote}”</span> : null}
                    </button>
                    <div class="annot-body" dangerouslySetInnerHTML={{ __html: entry.html }} />
                  </li>
                ))}
              </ol>
            ) : (
              <p class="annot-empty">批注由助手添加，点正文里的数字查看。</p>
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
