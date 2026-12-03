import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const HOOKS = path.join(os.homedir(), '.claude/hooks');
const CHECK_DAILY = path.join(HOOKS, 'check-daily.sh');
const STOP_CHECK = path.join(HOOKS, 'stop-check.sh');
const GUARD_BASH = path.join(HOOKS, 'guard-bash.sh');
const INJECT_TIME = path.join(HOOKS, 'inject-time.sh');
const REMIND_CONVENTIONS = path.join(HOOKS, 'remind-conventions.sh');

/** 全局 hook 是仓库外的副本，这里用真实输入验证它们的行为 */
function run(hook: string, input: unknown, env: Record<string, string> = {}) {
  return spawnSync('bash', [hook], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

async function tempRepo(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'hik-log-hook-'));
  await mkdir(path.join(dir, 'daily/2026'), { recursive: true });
  await writeFile(
    path.join(dir, 'log.config.yaml'),
    [
      'domains:',
      '  work: { label: 工作, report: true }',
      '  env: { label: 环境 }',
      'types:',
      '  done: 完成',
      '  custom: 自定义',
      '',
    ].join('\n'),
  );
  return dir;
}

type Entry =
  | { type: 'user'; message: { content: string } }
  | { type: 'assistant'; message: { content: Array<Record<string, unknown>> } };

function ask(text: string): Entry {
  return { type: 'user', message: { content: text } };
}

/** 一条 assistant 消息带一个 tool_use，形状和 Claude Code 的 transcript 一致 */
function call(name: string, input: Record<string, unknown>): Entry {
  return { type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } };
}

async function transcript(dir: string, entries: Entry[]): Promise<string> {
  const file = path.join(dir, 'transcript.jsonl');
  await writeFile(file, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`);
  return file;
}

function stop(file: string) {
  return run(STOP_CHECK, { transcript_path: file, stop_hook_active: false });
}

test('全局 hook：流水检查按项目 log.config.yaml 校验，新增词表不用改 hook', {
  skip: !existsSync(CHECK_DAILY),
}, async () => {
  const dir = await tempRepo();
  try {
    const day = path.join(dir, 'daily/2026/2099-01-01.md');

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #env #custom 词表里新加的归属和类型\n');
    assert.equal(run(CHECK_DAILY, { tool_input: { file_path: day } }, { LOG_REPO: dir }).status, 0);

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #done 缺归属\n');
    const missingDomain = run(CHECK_DAILY, { tool_input: { file_path: day } }, { LOG_REPO: dir });
    assert.equal(missingDomain.status, 2);
    assert.match(missingDomain.stderr, /缺少归属/);

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #env 缺类型\n');
    const missingType = run(CHECK_DAILY, { tool_input: { file_path: day } }, { LOG_REPO: dir });
    assert.equal(missingType.status, 2);
    assert.match(missingType.stderr, /缺少类型/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('全局 hook：stop 检查认相对路径的 shell 追加，不再误拦', {
  skip: !existsSync(STOP_CHECK),
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hik-log-stop-'));
  try {
    // 真实误拦场景：cd 到 log 仓库后用相对路径 cat >> daily/…
    const file = await transcript(dir, [
      ask('改完文档，把流水记一下'),
      call('Write', { file_path: '/home/sutongbo/hik/dev-conventions/README.md', content: '# x' }),
      call('Bash', {
        command:
          'cd /home/sutongbo/hik/log && cat >> daily/2026/2026-12-03.md <<EOF\n- 14:30 #personal #done 记流水\nEOF',
      }),
    ]);
    const result = stop(file);
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), '');

    // 用 python 改相对路径的流水，同样算已记
    const py = await transcript(dir, [
      ask('补一下流水'),
      call('Edit', { file_path: '/home/sutongbo/hik/dev-conventions/rules.md' }),
      call('Bash', {
        command:
          "cd /home/sutongbo/hik/log && python3 - <<'EOF'\np='daily/2026/2026-12-03.md'\nopen(p,'a').write('- 14:31 #personal #done x\\n')\nEOF",
      }),
    ]);
    assert.equal(stop(py).stdout.trim(), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('全局 hook：stop 检查仍拦「改了文件没写流水」，已写过则放行', {
  skip: !existsSync(STOP_CHECK),
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hik-log-stop-'));
  try {
    const skipped = await transcript(dir, [
      ask('改一下文档'),
      call('Write', { file_path: '/home/sutongbo/hik/dev-conventions/README.md', content: '# x' }),
      call('Edit', { file_path: '/home/sutongbo/hik/dev-conventions/CLAUDE.md' }),
    ]);
    const blocked = stop(skipped);
    assert.equal(blocked.status, 0);
    const decision = JSON.parse(blocked.stdout) as { decision: string; reason: string };
    assert.equal(decision.decision, 'block');
    assert.match(decision.reason, /还没写当天流水/);

    const wrote = await transcript(dir, [
      ask('改一下文档'),
      call('Write', {
        file_path: '/home/sutongbo/hik/log/daily/2026/2026-12-03.md',
        content: '# x',
      }),
      call('Write', { file_path: '/home/sutongbo/hik/dev-conventions/README.md', content: '# x' }),
    ]);
    assert.equal(stop(wrote).stdout.trim(), '');

    // 纯问答、没动文件，不拦
    assert.equal(stop(await transcript(dir, [ask('这个 hook 有什么用')])).stdout.trim(), '');

    // 已经被拦过一次（stop_hook_active），直接放行，避免死循环
    const active = run(STOP_CHECK, { transcript_path: skipped, stop_hook_active: true });
    assert.equal(active.stdout.trim(), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('全局 hook：Bash 拦截 make down 和 cloudcli 重启，放行普通命令', {
  skip: !existsSync(GUARD_BASH),
}, () => {
  const deny = (command: string) => {
    const out = run(GUARD_BASH, { tool_input: { command } }).stdout.trim();
    if (!out) return false;
    const payload = JSON.parse(out) as {
      hookSpecificOutput?: { permissionDecision?: string };
    };
    return payload.hookSpecificOutput?.permissionDecision === 'deny';
  };

  assert.equal(deny('cd /home/sutongbo/hik/local-servers && make down'), true);
  assert.equal(deny('lsv stop --all'), true);
  assert.equal(deny('lsv restart cloudcli'), true);

  assert.equal(deny('cd /home/sutongbo/hik/local-servers && ./bin/lsv status hik-log'), false);
  assert.equal(run(GUARD_BASH, { tool_input: { command: 'git status' } }).stdout.trim(), '');
});

test('全局 hook：每轮注入真实时间和今天的流水路径', {
  skip: !existsSync(INJECT_TIME),
}, () => {
  const result = run(INJECT_TIME, {});
  const payload = JSON.parse(result.stdout) as {
    hookSpecificOutput?: { additionalContext?: string };
  };
  const context = payload.hookSpecificOutput?.additionalContext ?? '';
  assert.match(context, /当前时间 \d{2}:\d{2}/);
  assert.match(context, /\/daily\/\d{4}\/\d{4}-\d{2}-\d{2}\.md/);
});

test('全局 hook：用户纠正时提醒记规范，普通请求和长文本不提醒', {
  skip: !existsSync(REMIND_CONVENTIONS),
}, () => {
  const remind = (prompt: string) => run(REMIND_CONVENTIONS, { prompt }).stdout.trim();

  assert.match(remind('不对，你又漏了测试'), /conventions-record/);
  assert.match(remind('别猜了，先看日志'), /conventions-record/);
  assert.equal(remind('帮我加一个导出按钮'), '');
  assert.equal(remind(`不对${'x'.repeat(600)}`), '');
});
