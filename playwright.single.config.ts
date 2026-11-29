import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SINGLE_DIR, SINGLE_NAME } from './single-file';

/**
 * 单文件版的端到端测试：npm run e2e:single 会先构建单文件版。
 * 不起服务器，浏览器直接打开 dist-single 里的那个 HTML 文件（file:// 地址），
 * 与学生在没有网络的机房里双击打开它是同一种情况。
 */
const here = dirname(fileURLToPath(import.meta.url));

/** 单文件版的 file:// 地址 */
const SINGLE_URL = pathToFileURL(join(here, SINGLE_DIR, SINGLE_NAME)).href;

export default defineConfig({
  testDir: 'e2e',
  testMatch: /single\.spec\.ts/,
  outputDir: 'test-results/e2e-single',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  timeout: 90_000,
  expect: { timeout: 8_000 },
  use: {
    // 相对地址（例如 #/level/Q02）都落在这个文件上
    baseURL: SINGLE_URL,
    channel: 'msedge',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // 名字与主配置里的一致：helpers 里按项目名区分鼠标和键盘
  projects: [{ name: 'mouse' }],
});
