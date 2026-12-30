import { useEffect, useState } from 'preact/hooks';
import { saveReadMark } from '../api.ts';

/** 文档页的阅读标识：用户亲自读完后点一下，写进 frontmatter 的 read 字段 */
export function ReadToggle({
  path,
  read,
  disabled,
  floating,
}: {
  path: string;
  read: boolean;
  disabled?: boolean;
  /** 固定在页面右下角，不随正文滚走，长文档读到最下面也能直接点 */
  floating?: boolean;
}) {
  const [marked, setMarked] = useState(read);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setMarked(read), [read, path]);

  const toggle = async () => {
    if (saving || disabled) return;
    const next = !marked;
    setSaving(true);
    setError('');
    try {
      await saveReadMark({ path, read: next });
      setMarked(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <span class={`read-toggle-wrap${floating ? ' is-floating' : ''}`}>
      <button
        type="button"
        class={`read-toggle${marked ? ' is-read' : ''}`}
        aria-pressed={marked}
        disabled={disabled || saving}
        title={
          disabled ? '跨仓库文档只读' : marked ? '点击取消阅读完成' : '我亲自读完了，标记为阅读完成'
        }
        onClick={() => void toggle()}
      >
        {marked ? '✓ 阅读完成' : '标记阅读完成'}
      </button>
      {error ? <span class="read-toggle-error">{error}</span> : null}
    </span>
  );
}
