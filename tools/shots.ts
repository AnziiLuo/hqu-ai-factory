/**
 * 截图脚本：用本机的 Edge 打开应用，按步骤操作并截图，供人工查看界面。
 * 用法：先运行 npm run serve，再运行 npx tsx tools/shots.ts [场景名]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = join(ROOT, 'test-results', 'shots');
mkdirSync(OUT, { recursive: true });

const only = process.argv[2];

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  console.log(`已截图 ${name}`);
}

const click = (page: Page, selector: string) => page.locator(selector).first().click();

async function place(page: Page, entry: string): Promise<void> {
  await click(page, `[data-entry="${entry}"]`);
}

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  const scenes: Record<string, () => Promise<void>> = {
    async map() {
      await page.goto(BASE);
      await page.waitForSelector('[data-page="map"]');
      await shot(page, '01-map');
    },

    async q01() {
      await page.goto(`${BASE}#/level/Q01`);
      await page.waitForSelector('[data-action="start"]');
      await shot(page, '02-q01-intro');
      await click(page, '[data-action="start"]');
      const parts = page.locator('[data-part]');
      const n = await parts.count();
      for (let i = 0; i < n; i++) {
        // 故意全部放进发货箱，看对照结果
        await parts.nth(i).locator('[data-choice="ship"]').click();
      }
      await shot(page, '03-q01-sorted');
      await click(page, '[data-action="check"]');
      await shot(page, '04-q01-checked');
      await click(page, '[data-action="finish"]');
      await shot(page, '05-q01-done');
    },

    async q02() {
      // 教师模式下可以直接进入任意关卡
      await page.goto(BASE);
      await page.waitForSelector('[data-page="map"]');
      await click(page, '[data-action="settings"]');
      await page.getByLabel('教师模式').check();
      await shot(page, '06-settings');
      await page.keyboard.press('Escape');
      await page.goto(`${BASE}#/level/Q02`);
      await click(page, '[data-action="start"]');
      await shot(page, '07-q02-empty');
      await place(page, 'sensor:crack');
      await place(page, 'gate');
      await shot(page, '08-q02-gate-placed');
      await place(page, 'bin:scrap');
      await place(page, 'bin:ship');
      await shot(page, '09-q02-built');
      await click(page, '[data-action="run"]');
      await page.waitForTimeout(1500);
      await shot(page, '10-q02-running');
      await click(page, '[data-action="skip"]');
      await shot(page, '11-q02-ran');
    },
  };

  for (const [name, run] of Object.entries(scenes)) {
    if (only && only !== name) continue;
    try {
      await run();
    } catch (err) {
      console.log(`场景 ${name} 出错：${err instanceof Error ? err.message.split('\n')[0] : err}`);
      await shot(page, `error-${name}`);
    }
  }

  console.log(errors.length === 0 ? '页面没有报错。' : `页面报错 ${errors.length} 条：\n${errors.slice(0, 10).join('\n')}`);
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
