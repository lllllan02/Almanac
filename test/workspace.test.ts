import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startViewer, type Viewer } from '../server/main.ts';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(WEB, 'test/fixtures/repo');

async function withViewer(fn: (viewer: Viewer, root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'almanac-workspace-'));
  await cp(FIXTURE, root, { recursive: true });
  await writeFile(
    path.join(root, 'learning/notes/practice-2026-12-01.md'),
    '---\ntitle: 12-01 开发实践\ntype: note\ntags: [开发实践, CSS]\ncreated: 2026-12-01 20:00:00\nupdated: 2026-12-01 20:00:00\n---\n\n## 一句话\n\n先量后改。\n\n## 1. 浮动表头高度\n\n- [ ] 复现\n- [x] 测宽度\n',
  );
  const viewer = await startViewer({ root, port: 0 });
  try {
    await fn(viewer, root);
  } finally {
    await viewer.close();
    await rm(root, { recursive: true, force: true });
  }
}

test('workspace：每日流水只数顶层条目', async () => {
  await withViewer(async (viewer) => {
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const day = index.days.find((d: { date: string }) => d.date === '2026-12-01');
    const body = await (await fetch(`${viewer.url}/api/doc?path=daily/2026/2026-12-01.md`)).json();
    assert.equal(day.count, body.data.entries.length);
    assert.ok(day.count < body.data.flat.length);
  });
});

test('workspace：每日学习笔记、分类推断和摘要', async () => {
  await withViewer(async (viewer) => {
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const notes = index.learning.notes as {
      path: string;
      daily: boolean;
      category: string;
      areas: string[];
      projects: string[];
      excerpt: string;
      takeaway: string;
      questionCount: number;
    }[];
    const daily = notes.find((n) => n.path === 'learning/notes/practice-2026-12-01.md');
    assert.ok(daily);
    assert.equal(daily.daily, true);
    assert.equal(daily.category, '每日学习');
    assert.equal(daily.questionCount, 1);
    assert.equal(daily.excerpt, '先量后改。');
    assert.ok(daily.areas.includes('前端'));

    const topic = notes.find((n) => n.path.endsWith('cmdb-boundary.md'));
    assert.ok(topic);
    assert.equal(topic.daily, false);
    assert.equal(topic.category, '技术专题');
    assert.deepEqual(topic.projects, []);
    assert.equal(topic.takeaway, '边界在于是否描述配置。');
  });
});

test('workspace：周计划顶层项、跳过项和资料分开', async () => {
  await withViewer(async (viewer) => {
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const weekly = index.learning.weekly.find((w: { path: string }) => w.path.includes('2026-W48'));
    assert.ok(weekly);
    assert.equal(weekly.items.length, 1);
    const item = weekly.items[0];
    assert.equal(item.text, '读 CMDB 资料');
    assert.equal(item.duration, '3h');
    assert.equal(item.done, false);
    assert.equal(item.skipped, false);
    assert.equal(item.materials.length, 1);
    assert.equal(item.materials[0].done, true);
    // 顶层进度仍是完成的顶层项/全部顶层项，不被嵌套资料拉高
    assert.equal(weekly.progress.done, 0);
    assert.equal(weekly.progress.total, 1);
    assert.equal(weekly.updated, '2026-11-23 09:00:00');
    assert.equal(weekly.excerpt, '搞清 CMDB。');

    // 路线和主线也有更新时间与摘要，统一文档列表才能一起排序和搜索
    const roadmap = index.learning.roadmaps.find((r: { path: string }) => r.path.includes('cmdb'));
    assert.ok(roadmap);
    assert.equal(roadmap.updated, '2026-11-28 09:00:00');
    assert.equal(roadmap.excerpt, '目标：搞清 CMDB 的边界。');
    assert.equal(index.learning.plan.updated, '2026-11-25 09:00:00');
    assert.match(index.learning.plan.excerpt, /云原生基础设施/);
  });
});

test('workspace：问题带项目归属和摘要，修复的不算待跟进', async () => {
  await withViewer(async (viewer) => {
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const issues = index.issues as {
      path: string;
      status: string;
      project: string;
      excerpt: string;
    }[];
    const demo = issues.find((i) => i.path.includes('2026-11-24-demo'));
    assert.ok(demo);
    assert.equal(demo.project, '');
    assert.equal(demo.excerpt, '报错。');
    assert.equal(issues.filter((i) => i.status === '进行中').length, 0);
    assert.ok(index.config.projects.includes('配置审计平台'));
  });
});
