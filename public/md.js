// 极简 markdown 渲染，浏览器和 node 测试共用。
export function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// 可复制的小标签（任务编号 T-001 等）：点击后由 app.js 的统一事件处理写剪贴板。
// 外面套着链接也没问题——外层点击处理会先拦下，只复制不跳转。
export function copyChip(value, cls = 'task-id') {
  const v = String(value);
  return `<span class="copy-chip ${cls}" data-copy="${esc(v)}" role="button" tabindex="0" title="点击复制 ${esc(v)}">${esc(v)}<span class="copy-ico" aria-hidden="true"></span></span>`;
}

// [[learning/plan]] -> learning/plan.md ；已经带 .md 的原样返回
export function wikiTarget(t) {
  const clean = t.trim().replace(/^\/+/, '');
  return clean.endsWith('.md') ? clean : `${clean}.md`;
}

export function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });

  const links = [];
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, href) => {
    const src = attachmentImageUrl(href);
    const description = esc(alt.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]));
    links.push(src
      ? `<button type="button" class="zoom" data-zoom="${src}" aria-label="放大查看：${description}"><img src="${src}" alt="${description}" loading="lazy"></button>`
      : description);
    return `\u0001${links.length - 1}\u0001`;
  });
  s = esc(s);

  // 任务编号 T-001：显示成可点击复制的小标签。放在链接抽取之前，链接文字里的编号也能复制；
  // 前面不能是单词字符、斜杠、点或横线，避免把 URL、文件名里的同形串也当成编号
  s = s.replace(/(?<![\w/.-])(T-\d{3,})(?![\w-])/g, (_, id) => copyChip(id));

  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // 链接先抽成占位符，避免标签/裸链接规则二次处理 href 里的 # 和 URL
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    links.push(renderLink(label, href));
    return `\u0001${links.length - 1}\u0001`;
  });

  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, t) => {
    const [target, label] = t.split('|');
    return renderLink(esc((label || target).trim()), target);
  });
  s = s.replace(/(^|[\s(（])(#[\p{L}\p{N}_-]+)/gu, '$1<span class="tag" data-tag="$2">$2</span>');
  // 没写成 []() 的裸链接也点得动
  s = s.replace(/(^|[\s(（])(https?:\/\/[^\s<>"'（）()，。、；：]+)/gi, (_, pre, url) =>
    `${pre}${renderLink(displayUrl(url), url)}`);
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => links[Number(i)]);
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
  return s;
}

function attachmentImageUrl(href) {
  const match = href.match(/^(?:\/|(?:\.\.\/|\.\/)*)attachments\/([\w-][\w.-]*\.(?:png|jpe?g|gif|webp))$/i);
  return match ? `/attachments/${match[1]}` : null;
}

// [显示文字](地址)：http(s)/mailto 走外链，其余当作仓库内文件，在查看器里跳转
function renderLink(label, href) {
  const image = attachmentImageUrl(href);
  if (image) return `<a class="md-link" href="${image}" target="_blank" rel="noopener">${label}</a>`;
  if (/^(?:https?:|mailto:)/i.test(href)) {
    return `<a class="md-link ext" href="${href}" target="_blank" rel="noreferrer" title="${href}">${label}<span class="lk-ico" aria-hidden="true">↗</span></a>`;
  }
  if (/^#/.test(href)) return label;
  const target = wikiTarget(href.split('#')[0]);
  return `<a class="md-link wikilink" href="#/file/${encodeURI(target)}" title="${esc(target)}">${label}<span class="lk-ico" aria-hidden="true">→</span></a>`;
}

// 裸链接没有文字可显示，去掉协议头和结尾斜杠，省点空间
function displayUrl(url) {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

export function mdToHtml(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      const lang = line.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre class="code${lang ? ` lang-${esc(lang)}` : ''}"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^<!--/.test(line.trim())) {
      while (i < lines.length && !/-->/.test(lines[i])) i++;
      i++;
      continue;
    }

    if (!line.trim()) { i++; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const n = h[1].length;
      out.push(`<h${n} id="h-${esc(h[2].trim()).replace(/\s+/g, '-')}">${inline(h[2])}</h${n}>`);
      i++;
      continue;
    }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    if (isTableStart(lines, i)) {
      const header = splitRow(lines[i]);
      const aligns = splitRow(lines[i + 1]).map(alignOf);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      out.push(renderTable(header, aligns, rows));
      continue;
    }

    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${buf.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const items = [];
      while (i < lines.length && (/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        items.push(lines[i++]);
      }
      out.push(renderList(items));
      continue;
    }

    const buf = [];
    while (
      i < lines.length && lines[i].trim() &&
      !/^(#{1,6}\s|```|\s*>|\s*([-*+]|\d+\.)\s)/.test(lines[i]) &&
      !(buf.length && isTableStart(lines, i))
    ) {
      buf.push(lines[i++]);
    }
    if (!buf.length) { i++; continue; }
    out.push(`<p>${inline(buf.join(' '))}</p>`);
  }

  return out.join('\n');
}

// ---------- 表格 ----------

// 按 | 切分一行；`a \| b` 的转义管道和反引号内的 | 不算分隔符
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && s[k + 1] === '|') { cur += '|'; k++; continue; }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

// |---|:---:|---:| 这样的分隔行
function isDelimRow(line) {
  if (!line || !line.includes('-')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

function isTableStart(lines, i) {
  return lines[i].includes('|') && i + 1 < lines.length && isDelimRow(lines[i + 1]);
}

function alignOf(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return '';
}

function renderTable(header, aligns, rows) {
  const n = aligns.length;
  const fit = (cells) => Array.from({ length: n }, (_, k) => cells[k] ?? '');
  const cell = (tag, text, k) =>
    `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(text)}</${tag}>`;
  const head = fit(header).map((c, k) => cell('th', c, k)).join('');
  const body = rows
    .map((r) => `<tr>${fit(r).map((c, k) => cell('td', c, k)).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${head}</tr></thead>${body ? `<tbody>${body}</tbody>` : ''}</table>`;
}

function renderList(rawLines) {
  // 缩进 2 空格算一级
  const nodes = rawLines.map((l) => {
    const m = l.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!m) return { indent: Math.floor(l.match(/^(\s*)/)[1].length / 2), text: l.trim(), cont: true };
    const indent = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
    let text = m[3];
    let box = '';
    const task = text.match(/^\[([ xX])\]\s+(.*)$/);
    if (task) {
      box = `<input type="checkbox" disabled${task[1].toLowerCase() === 'x' ? ' checked' : ''}> `;
      text = task[2];
    }
    return { indent, text, box, ordered: /\d/.test(m[2]), cont: false };
  });

  let html = '';
  const stack = [];
  for (const n of nodes) {
    if (n.cont) {
      if (stack.length) html += `<br><span class="cont">${inline(n.text)}</span>`;
      continue;
    }
    while (stack.length && stack[stack.length - 1] > n.indent) {
      html += '</li></ul>';
      stack.pop();
    }
    if (!stack.length || stack[stack.length - 1] < n.indent) {
      html += `<ul class="${n.ordered ? 'ol' : ''}">`;
      stack.push(n.indent);
    } else {
      html += '</li>';
    }
    html += `<li class="${n.box ? 'task' : ''}">${n.box}${inline(n.text)}`;
  }
  while (stack.length) { html += '</li></ul>'; stack.pop(); }
  return html;
}
