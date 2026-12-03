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
  const dir = await mkdtemp(path.join(tmpdir(), 'hik-log-'));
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
