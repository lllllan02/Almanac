import { access } from 'node:fs/promises';
import path from 'node:path';
import type { Nodes, Root } from 'mdast';
import { visit } from 'unist-util-visit';
import { parseMarkdown } from './markdown/mdast.ts';
import type { Config, LinkRef } from './model.ts';

const ABS_HOME_RE = /^(?:file:\/\/)?\/home\/[^/]+\/hik\/([^/]+)\/(.+)$/;
const REPO_RE = /^([a-z0-9][a-z0-9-]*):(.+)$/i;
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const MAIL_RE = /^mailto:/i;
const ATTACHMENT_RE = /^(?:\.{1,2}\/)*attachments\/(.+)$/i;

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 去掉查询串和锚点，只留文件路径 */
function splitHref(href: string): { target: string; hash: string } {
  const i = href.indexOf('#');
  return i < 0 ? { target: href, hash: '' } : { target: href.slice(0, i), hash: href.slice(i) };
}

/** 把一个链接归类；per 4.7：本仓库相对路径、仓库名:路径、外部 URL、附件。 */
export function classifyLink(raw: string, config: Config, line = 1): LinkRef {
  const href = String(raw ?? '').trim();
  const { target, hash } = splitHref(href);
  const text = safeDecode(target);
  const base: Omit<LinkRef, 'kind' | 'path'> = { href, text: '', line, absolute: false };

  if (!target) return { ...base, kind: 'anchor', path: hash, exists: true };
  if (MAIL_RE.test(href) || EXTERNAL_RE.test(href)) {
    if (/^file:/i.test(href)) {
      const m = text.match(ABS_HOME_RE);
      if (m) return { ...base, kind: 'repo', repo: m[1], path: m[2], absolute: true };
    }
    return { ...base, kind: 'external', path: href, exists: true };
  }
  if (target.startsWith('#')) return { ...base, kind: 'anchor', path: target, exists: true };

  const abs = text.match(ABS_HOME_RE);
  if (abs) return { ...base, kind: 'repo', repo: abs[1], path: abs[2], absolute: true };

  const repo = text.match(REPO_RE);
  if (repo && Object.hasOwn(config.repos, repo[1])) {
    return { ...base, kind: 'repo', repo: repo[1], path: repo[2].replace(/^\/+/, '') };
  }

  const att = text.match(ATTACHMENT_RE);
  if (att) return { ...base, kind: 'attachment', path: att[1] };

  return { ...base, kind: 'local', path: text.replace(/^\.?\//, '') };
}

/** 从 mdast 取所有链接和图片 */
export function linksFromMdast(tree: Root, config: Config, baseLine = 1): LinkRef[] {
  const out: LinkRef[] = [];
  visit(tree, (node: Nodes) => {
    if (node.type !== 'link' && node.type !== 'image') return;
    const line = baseLine + (node.position?.start.line ?? 1) - 1;
    out.push(classifyLink(node.url, config, line));
  });
  return out;
}

export function linksOf(md: string, config: Config, baseLine = 1): LinkRef[] {
  return linksFromMdast(parseMarkdown(md), config, baseLine);
}

/** 目标是否存在；external / anchor 直接算存在。 */
export async function linkExists(link: LinkRef, root: string, config: Config): Promise<boolean> {
  let abs: string;
  if (link.kind === 'external' || link.kind === 'anchor') return true;
  if (link.kind === 'repo') {
    const repoRoot = config.repos[link.repo ?? ''];
    if (!repoRoot) return false;
    abs = path.join(repoRoot, link.path);
  } else if (link.kind === 'attachment') {
    abs = path.join(root, 'attachments', link.path);
  } else {
    abs = path.join(root, link.path);
  }
  const candidates = [abs, `${abs}.md`];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return true;
    } catch {
      /* 继续试下一个 */
    }
  }
  return false;
}

/**
 * 批量补 exists，原地返回。
 * 传了文档路径时，根目录相对路径找不到会再按文档所在目录试一次；
 * 落在 attachments/ 下的算附件（附件索引里就写文件名）。
 */
export async function fillExists(
  links: LinkRef[],
  root: string,
  config: Config,
  from?: string,
): Promise<LinkRef[]> {
  await Promise.all(
    links.map(async (link) => {
      link.exists = await linkExists(link, root, config);
      if (link.exists || link.kind !== 'local' || !from) return;
      const dir = path.posix.dirname(from);
      if (dir === '.') return;
      const joined = path.posix.normalize(path.posix.join(dir, link.path));
      if (joined.startsWith('..')) return;
      const candidate: LinkRef = { ...link, path: joined };
      if (await linkExists(candidate, root, config)) {
        link.exists = true;
        if (joined.startsWith('attachments/')) {
          link.kind = 'attachment';
          link.path = joined.slice('attachments/'.length);
        } else {
          link.path = joined;
        }
      }
    }),
  );
  return links;
}
