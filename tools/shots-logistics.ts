/**
 * 物流区像素画面的截图：四种玩法各取一关，加上投影模式和窄屏。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:4173/ npx tsx tools/shots-logistics.ts
 * 图存到 test-results/pixel/。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = join(ROOT, 'test-results', 'pixel');
mkdirSync(OUT, { recursive: true });

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const courseOf = (id: string) => LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [id] }));

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors: string[] = [];
  const open = async (id: string, opts: { projector?: boolean; width?: number; height?: number } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`));
    await page.goto(`${BASE}#/level/${id}?course=${courseOf(id)}`);
    await page.waitForSelector(`[data-level="${id}"]`);
    if (opts.projector) await page.evaluate(() => (document.documentElement.dataset.projector = 'true'));
    return page;
  };
  const shot = async (page: Page, name: string, full = false) => {
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
    console.log('shot', name);
  };
  const click = (page: Page, sel: string) => page.locator(sel).first().click();
  const done = (page: Page) => page.context().close();

  // 第 1 关：手动驾驶
  let page = await open('L01');
  await shot(page, 'L01-01-briefing');
  await click(page, '[data-action="start"]');
  for (const move of ['R', 'R', 'D', 'D']) await click(page, `[data-move="${move}"]`);
  await shot(page, 'L01-02-driving');
  await done(page);

  // 第 2 关：当一回芯片
  page = await open('L02');
  await click(page, '[data-action="start"]');
  for (let i = 0; i < 4; i++) await click(page, '[data-board] [data-mark="frontier"]');
  await click(page, '[data-board] [data-kind="goal"]');
  await shot(page, 'L02-01-trace');
  await done(page);

  // 第 4 关：选芯片、摆障碍、验收
  page = await open('L04');
  await click(page, '[data-action="start"]');
  await shot(page, 'L04-01-empty');
  await click(page, '[data-chip="greedy"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, 'L04-02-ran');
  await click(page, '[data-action="submit"]');
  await shot(page, 'L04-03-verdict');
  await click(page, '[data-action="continue"]');
  await click(page, '[data-action="start"]');
  for (const n of [30, 39, 40]) await click(page, `[data-board] [data-cell="${n}"]`);
  await click(page, '[data-action="run"]');
  await shot(page, 'L04-04-walls');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="continue"]');
  await page.waitForSelector('[data-debrief]');
  await shot(page, 'L04-05-debrief');
  await shot(page, 'L04-06-debrief-full', true);
  await done(page);

  // 第 6 关：油污、估计办法
  page = await open('L06');
  await click(page, '[data-action="start"]');
  await click(page, '[data-chip="astar"]');
  await click(page, '[data-heuristic="manhattan"]');
  await click(page, '[data-action="run"]');
  await shot(page, 'L06-01-oil');
  await done(page);

  // 第 7 关：贴纸、箭头、分数
  page = await open('L07');
  await click(page, '[data-action="start"]');
  await shot(page, 'L07-01-stickers');
  await click(page, '[data-sticker="goal"][data-value="10"]');
  await click(page, '[data-sticker="bump"][data-value="-10"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await click(page, '[data-board] [data-kind="start"]');
  await shot(page, 'L07-02-arrows');
  await done(page);

  // 第 8 关：充电桩；第 9 关：禁行区、护栏、试送的每一趟
  page = await open('L08');
  await click(page, '[data-action="start"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, 'L08-01-charger');
  await done(page);

  page = await open('L09');
  await click(page, '[data-action="start"]');
  await page.waitForSelector('[data-summary]');
  await click(page, '[data-trip="3"]');
  await shot(page, 'L09-01-zone');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="continue"]');
  await click(page, '[data-sticker="zone"][data-value="-10"]');
  for (let n = 0; n < 6; n++) await click(page, '[data-action="run"]');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="continue"]');
  await click(page, '[data-action="start"]');
  await click(page, '[data-fence="on"]');
  await click(page, '[data-action="run"]');
  await shot(page, 'L09-02-fence');
  await done(page);

  // 投影模式、矮屏、窄屏
  page = await open('L09', { projector: true });
  await click(page, '[data-action="start"]');
  await shot(page, 'L09-03-projector');
  await shot(page, 'L09-04-projector-full', true);
  await done(page);

  page = await open('L09', { width: 1280, height: 720 });
  await click(page, '[data-action="start"]');
  await shot(page, 'L09-05-1280x720');
  await done(page);

  page = await open('L06', { width: 800, height: 900 });
  await click(page, '[data-action="start"]');
  await shot(page, 'L06-02-narrow', true);
  await done(page);

  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
