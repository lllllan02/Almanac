import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// 本机缺 libnss / libnspr 时，用解压出来的库；有系统库的机器不受影响。
const libs = path.join(os.homedir(), '.cache/playwright-libs');
if (existsSync(libs) && !(process.env.LD_LIBRARY_PATH ?? '').includes(libs)) {
  process.env.LD_LIBRARY_PATH = [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

const PORT = 8811;

// e2e 用假助手，不调真实模型；要打真实 OpenCode 时显式传 ALMANAC_AI_FAKE=0
if (process.env.ALMANAC_AI_FAKE === undefined) process.env.ALMANAC_AI_FAKE = '1';

export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 40_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'rm -f /tmp/almanac-e2e-ai-history.json && node server/main.ts',
    url: `http://127.0.0.1:${PORT}/api/index`,
    env: {
      PORT: String(PORT),
      LOG_ROOT: path.resolve('test/fixtures/repo'),
      ALMANAC_AI_FAKE: process.env.ALMANAC_AI_FAKE,
      ALMANAC_AI_HISTORY: '/tmp/almanac-e2e-ai-history.json',
    },
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
