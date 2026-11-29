import { defineConfig } from '@playwright/test';

/**
 * 端到端测试。跑的是构建产物（dist），与部署出去的版本一致：npm run e2e 会先构建。
 * 浏览器用本机已安装的 Edge，不需要另外下载 Playwright 自带的浏览器。
 *
 * 两个项目跑同一套流程（各车间的主流程）：
 * - mouse：用鼠标点。
 * - keyboard：只用键盘（聚焦后按回车、空格或方向键），保证每个操作都有键盘路径。
 */
const PORT = Number(process.env.E2E_PORT ?? 4173);
const BASE = `http://127.0.0.1:${PORT}/`;
/** 预览哪个构建目录：几处同时开发时各用各的（E2E_DIST=test-results/dist-x，配一个不同的 E2E_PORT） */
const DIST = process.env.E2E_DIST ?? 'dist';

export default defineConfig({
  testDir: 'e2e',
  // 单文件版另有一份配置（playwright.single.config.ts），它不经过服务器
  testIgnore: /single\.spec\.ts/,
  outputDir: 'test-results/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  timeout: 90_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: BASE,
    channel: 'msedge',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    // 默认关掉动画，测试更快也更稳；需要看回放的测试自己打开
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mouse' },
    // 各车间的主流程都跑；其余测试（存档文件、剪贴板、可访问性扫描）与输入方式无关，不跑。
    // 写成“排除”而不是“列举”：新加一个车间的测试文件，自动就有键盘这一遍
    { name: 'keyboard', testIgnore: /(shell|a11y|single)\.spec\.ts/ },
  ],
  webServer: {
    command: `npx vite preview --outDir ${DIST} --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
