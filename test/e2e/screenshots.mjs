/**
 * 给页面拍截图：node web/test/e2e/screenshots.mjs [输出目录] [地址]
 * 默认对 9 个页面各拍浅色 / 深色一张，宽 1440；默认连 `./web/start.sh` 的 8777。
 * 产物不进 git，只做人工对比。
 */
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

// 本机缺 libnss/libnspr 时，用解压出来的库（见 docs/architecture.md）
const libs = path.join(os.homedir(), '.cache/playwright-libs');
if (existsSync(libs) && !(process.env.LD_LIBRARY_PATH ?? '').includes(libs)) {
  process.env.LD_LIBRARY_PATH = [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

const out = process.argv[2] || 'web/test/e2e/shots';
const base = process.argv[3] || 'http://127.0.0.1:8777';
const pages = [
  ['overview', '#/'],
  ['timeline', '#/timeline'],
  ['days', '#/days'],
  ['day', '#/day/2026-12-03'],
  ['tasks', '#/tasks'],
  ['issues', '#/issues'],
  ['learning', '#/learning'],
  ['reports', '#/reports'],
  ['file', '#/file/README.md'],
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
for (const theme of ['light', 'dark']) {
  await page.addInitScript((value) => localStorage.setItem('log-theme', value), theme);
  for (const [name, hash] of pages) {
    await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#app', { timeout: 20000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `${name}-${theme}.png`), fullPage: false });
    process.stdout.write(`${name}-${theme}\n`);
  }
}
await browser.close();
