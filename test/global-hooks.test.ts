import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const HOOK = path.join(os.homedir(), '.claude/hooks/check-daily.sh');

/** 全局 hook 是仓库外的副本，这里用临时日志仓库验证它确实读项目配置 */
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

function runHook(root: string, file: string) {
  return spawnSync('bash', [HOOK], {
    input: JSON.stringify({ tool_input: { file_path: file } }),
    encoding: 'utf8',
    env: { ...process.env, LOG_REPO: root },
  });
}

test('全局 hook：按项目 log.config.yaml 校验，新增词表不用改 hook', {
  skip: !existsSync(HOOK),
}, async () => {
  const dir = await tempRepo();
  try {
    const day = path.join(dir, 'daily/2026/2099-01-01.md');

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #env #custom 词表里新加的归属和类型\n');
    assert.equal(runHook(dir, day).status, 0);

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #done 缺归属\n');
    const missingDomain = runHook(dir, day);
    assert.equal(missingDomain.status, 2);
    assert.match(missingDomain.stderr, /缺少归属/);

    await writeFile(day, '# 测试\n\n## 流水\n\n- 10:00 #env 缺类型\n');
    const missingType = runHook(dir, day);
    assert.equal(missingType.status, 2);
    assert.match(missingType.stderr, /缺少类型/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
