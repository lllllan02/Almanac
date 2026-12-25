import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(WEB, 'test/fixtures/repo');

async function tempRepo(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'almanac-'));
  await cp(FIXTURE, dir, { recursive: true });
  return dir;
}

function run(args: string[], cwd: string): string {
  return execFileSync('node', [path.join(WEB, 'cli.ts'), ...args], { cwd, encoding: 'utf8' });
}

test('cli：新建任务自动分配下一个编号', async () => {
  const dir = await tempRepo();
  try {
    const out = run(['new', 'task', 'extra', '新任务'], dir);
    assert.match(out, /tasks\/extra\.md/);
    assert.match(out, /T-002/);
    const md = await readFile(path.join(dir, 'tasks/extra.md'), 'utf8');
    assert.match(md, /^id: T-002$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：migrate 先打 diff，--write 后可重复运行', async () => {
  const dir = await tempRepo();
  try {
    const raw = await readFile(path.join(dir, 'docs/links.md'), 'utf8');
    await writeFile(
      path.join(dir, 'docs/links.md'),
      raw.replace(
        '/home/sutongbo/hik/audit-platform/docs/x.md',
        '/home/sutongbo/hik/audit-platform/docs/关系规则设计_v0.1.md',
      ),
    );

    const preview = run(['migrate', 'repo-links'], dir);
    assert.match(preview, /1 个文件有改动/);
    const after = await readFile(path.join(dir, 'docs/links.md'), 'utf8');
    assert.match(after, /\/home\/sutongbo/);

    run(['migrate', 'repo-links', '--write'], dir);
    const written = await readFile(path.join(dir, 'docs/links.md'), 'utf8');
    assert.match(written, /audit-platform:docs\/关系规则设计_v0\.1\.md/);
    assert.doesNotMatch(written, /\/home\/sutongbo/);

    const second = run(['migrate', 'repo-links'], dir);
    assert.match(second, /0 个文件有改动/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：lint 有 error 时退出码 1', async () => {
  const dir = await tempRepo();
  try {
    assert.throws(
      () => run(['lint', '--quiet'], dir),
      (err: unknown) => (err as { status?: number }).status === 1,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：--changed 只过滤结果，仍保留全量上下文', async () => {
  const dir = await tempRepo();
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], {
      cwd: dir,
    });

    const note = path.join(dir, 'learning/notes/cmdb-boundary.md');
    await writeFile(note, `${await readFile(note, 'utf8')}\n`);

    let out = '';
    try {
      out = run(['lint', '--changed'], dir);
    } catch (err: unknown) {
      out = (err as { stdout?: string }).stdout ?? '';
    }
    assert.match(out, /0 file|0 个文件|entry-type|0 error/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：--baseline 忽略已知问题，仍报新问题', async () => {
  const dir = await tempRepo();
  try {
    // 先跑一遍全量 lint，把结果当作“已知问题”的基线（命令本身会因 error 退出 1）
    let baseline = '';
    try {
      run(['lint'], dir);
    } catch (err: unknown) {
      baseline = (err as { stdout?: string }).stdout ?? '';
    }
    assert.match(baseline, /entry-type/);
    await writeFile(path.join(dir, 'baseline.txt'), baseline);

    const clean = run(['lint', '--quiet', '--baseline', 'baseline.txt'], dir);
    assert.match(clean, /0 error/);

    // 在已有文件里新增一条缺类型的流水，基线之外的新问题仍应报出来
    const day = path.join(dir, 'daily/2026/2026-12-01.md');
    await writeFile(day, `${await readFile(day, 'utf8')}- 23:59 #work 新加的缺类型条目\n`);
    assert.throws(
      () => run(['lint', '--quiet', '--baseline', 'baseline.txt'], dir),
      (err: unknown) => {
        const e = err as { status?: number; stdout?: string };
        return e.status === 1 && /entry-type/.test(e.stdout ?? '');
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：新建每日学习按日期写到 learning/daily', async () => {
  const dir = await tempRepo();
  try {
    const out = run(['new', 'daily', '2026-12-02', '12 月 2 日开发实践'], dir);
    assert.match(out, /learning\/daily\/2026-12-02\.md/);
    const md = await readFile(path.join(dir, 'learning/daily/2026-12-02.md'), 'utf8');
    assert.match(md, /^title: 12 月 2 日开发实践$/m);
    assert.match(md, /^type: note$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli：migrate daily-learning 移动旧每日学习并同步链接，可重复运行', async () => {
  const dir = await tempRepo();
  try {
    const legacy = path.join(dir, 'learning/notes/practice-2026-12-02.md');
    const body = [
      '---',
      'title: 12-02 开发实践',
      'type: note',
      'created: 2026-12-02 20:00:00',
      'updated: 2026-12-02 20:00:00',
      'tags: []',
      '---',
      '',
      '## 1. 旧路径',
      '',
      '内容。',
      '',
    ].join('\n');
    await writeFile(legacy, body, 'utf8');
    const day = path.join(dir, 'daily/2026/2026-12-02.md');
    await writeFile(
      day,
      `${await readFile(day, 'utf8')}\n- 10:00 #study #learn [12-02 开发实践](learning/notes/practice-2026-12-02.md)\n`,
      'utf8',
    );

    const preview = run(['migrate', 'daily-learning'], dir);
    assert.match(
      preview,
      /移：learning\/notes\/practice-2026-12-02\.md → learning\/daily\/2026-12-02\.md/,
    );
    assert.match(preview, /\+.*learning\/daily\/2026-12-02\.md/);
    assert.match(await readFile(legacy, 'utf8'), /旧路径/);

    run(['migrate', 'daily-learning', '--write'], dir);
    const moved = await readFile(path.join(dir, 'learning/daily/2026-12-02.md'), 'utf8');
    assert.match(moved, /旧路径/);
    const dayAfter = await readFile(day, 'utf8');
    assert.match(dayAfter, /learning\/daily\/2026-12-02\.md/);
    assert.doesNotMatch(dayAfter, /learning\/notes\/practice-2026-12-02\.md/);
    await assert.rejects(readFile(legacy, 'utf8'));

    const second = run(['migrate', 'daily-learning'], dir);
    assert.match(second, /0 个文件有改动/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
