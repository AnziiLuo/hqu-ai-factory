/**
 * 像素车间样品的截图：质检线第 2 关的几个状态。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:5199/ npx tsx tools/shots-pixel.ts [关卡编号]
 * 图存到 test-results/pixel/。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const LEVEL = process.argv[2] ?? 'Q02';
const OUT = join(ROOT, 'test-results', 'pixel');
mkdirSync(OUT, { recursive: true });

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const course = LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [LEVEL] }));

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors: string[] = [];
  const open = async (motion: boolean, projector = false): Promise<Page> => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: motion ? 'no-preference' : 'reduce',
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(`${BASE}#/level/${LEVEL}?course=${course}`);
    await page.waitForSelector(`[data-level="${LEVEL}"]`);
    if (projector) await page.evaluate(() => (document.documentElement.dataset.projector = 'true'));
    return page;
  };
  const shot = async (page: Page, name: string, full = false) => {
    await page.screenshot({ path: join(OUT, `${LEVEL}-${name}.png`), fullPage: full });
    console.log('shot', name);
  };
  const click = (page: Page, sel: string) => page.locator(sel).first().click();

  // 不放动画的一遍：每个状态都是稳定的画面
  let page = await open(false);
  await shot(page, '01-briefing');
  await click(page, '[data-action="start"]');
  await shot(page, '02-empty');
  if (LEVEL === 'Q02') {
    await click(page, '[data-entry="sensor:crack"]');
    await click(page, '[data-entry="gate"]');
    await shot(page, '03-half');
    await click(page, '[data-entry="bin:scrap"]');
    await click(page, '[data-entry="bin:ship"]');
    await shot(page, '04-built');
  }
  if (await page.locator('[data-action="train"]:not(:disabled)').count()) await click(page, '[data-action="train"]');
  if (await page.locator('[data-action="run"]:not(:disabled)').count()) {
    await click(page, '[data-action="run"]');
    await page.waitForSelector('[data-summary]');
    await shot(page, '05-ran');
    await shot(page, '05-ran-full', true);
    const wrong = page.locator('[data-item][data-wrong="true"]');
    if (await wrong.count()) {
      await wrong.first().click();
      await shot(page, '06-trace');
    }
  }
  await click(page, '[data-action="hints"]');
  await click(page, '[data-action="more-hint"]');
  await shot(page, '07-hints');
  await page.keyboard.press('Escape');
  if (LEVEL === 'Q02') {
    await click(page, '[data-action="submit"]');
    await shot(page, '08-submit');
    await click(page, '[data-action="confirm-submit"]');
    await page.waitForSelector('[data-verdict]');
    await shot(page, '09-verdict');
  }
  await page.context().close();

  // 放动画的一遍：师傅说话、零件在传送带上、落箱
  if (LEVEL === 'Q02') {
    page = await open(true);
    await page.waitForTimeout(500);
    await shot(page, '10-briefing-typing');
    await click(page, '[data-action="start"]');
    for (const e of ['sensor:crack', 'gate', 'bin:scrap', 'bin:ship']) await click(page, `[data-entry="${e}"]`);
    await click(page, '[data-action="run"]');
    await page.waitForTimeout(1500);
    await page.locator('[data-replay]').getByRole('button', { name: '暂停' }).click();
    await shot(page, '11-replay');
    await page.locator('svg[aria-label="生产线"]').screenshot({ path: join(OUT, `${LEVEL}-12-replay-line.png`) });
    console.log('shot 12-replay-line');
    await page.context().close();

    // 投影模式
    page = await open(false, true);
    await click(page, '[data-action="start"]');
    for (const e of ['sensor:crack', 'gate', 'bin:scrap', 'bin:ship']) await click(page, `[data-entry="${e}"]`);
    await click(page, '[data-action="run"]');
    await page.waitForSelector('[data-summary]');
    await shot(page, '13-projector');
    await page.context().close();
  }

  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
