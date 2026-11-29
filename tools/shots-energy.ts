/**
 * 能源站像素画面的截图：七关各取几个状态，加上投影模式、矮屏和窄屏。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:4173/ npx tsx tools/shots-energy.ts [只拍哪几关，例如 E04 E07]
 * 图存到 test-results/pixel/。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = join(ROOT, 'test-results', 'pixel');
const ONLY = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const courseOf = (id: string) => LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [id] }));

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors: string[] = [];
  const open = async (id: string, opts: { projector?: boolean; width?: number; height?: number; motion?: boolean } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 }, reducedMotion: opts.motion ? 'no-preference' : 'reduce' });
    await context.addInitScript(() => window.localStorage.setItem('reboot-factory:intro-seen', '1'));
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
  const knob = (page: Page, name: string, value: number) => page.locator(`[data-knob-input="${name}"]`).fill(String(value));
  const done = (page: Page) => page.context().close();
  const wanted = (id: string) => ONLY.length === 0 || ONLY.includes(id);
  let page: Page;

  // 第 1 关：只报一个数。订单、柱子、验收、讲解
  if (wanted('E01')) {
    page = await open('E01');
    await shot(page, 'E01-01-briefing');
    await click(page, '[data-action="start"]');
    await shot(page, 'E01-02-bottom');
    await click(page, '[data-action="submit"]');
    await shot(page, 'E01-03-verdict-fail');
    await click(page, '[data-action="continue"]');
    await knob(page, 'value', 290);
    await page.locator('[data-breaker]').nth(2).hover();
    await shot(page, 'E01-04-mean');
    await click(page, '[data-action="toggle-table"]');
    await shot(page, 'E01-05-table');
    await click(page, '[data-action="toggle-table"]');
    await click(page, '[data-action="hints"]');
    await click(page, '[data-action="more-hint"]');
    await shot(page, 'E01-06-hints');
    await page.getByRole('button', { name: '知道了' }).click();
    await click(page, '[data-action="submit"]');
    await shot(page, 'E01-07-verdict-pass');
    await click(page, '[data-action="continue"]');
    await page.waitForSelector('[data-debrief]');
    await shot(page, 'E01-08-debrief');
    await shot(page, 'E01-09-debrief-full', true);
    await done(page);
  }

  // 第 2 关：点和线
  if (wanted('E02')) {
    page = await open('E02');
    await click(page, '[data-action="start"]');
    await shot(page, 'E02-01-flat');
    await knob(page, 'slope', 2.4);
    await knob(page, 'intercept', 150);
    await click(page, '[data-breaker]');
    await shot(page, 'E02-02-line');
    await done(page);
  }

  // 第 3 关：一键校准，送检之后看下周的班次
  if (wanted('E03')) {
    page = await open('E03');
    await click(page, '[data-action="start"]');
    await click(page, '[data-action="autofit"]');
    await shot(page, 'E03-01-auto');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-view="test"]');
    await shot(page, 'E03-02-test-batch');
    await done(page);
  }

  // 第 4 关：一步一步走，越走越远，几步走到
  if (wanted('E04')) {
    page = await open('E04');
    await click(page, '[data-action="start"]');
    await shot(page, 'E04-01-start');
    await click(page, '[data-choice="rate"][data-value="1.1"]');
    await click(page, '[data-action="step-all"]');
    await shot(page, 'E04-02-wild');
    await click(page, '[data-choice="rate"][data-value="0.3"]');
    for (let i = 0; i < 6; i++) await click(page, '[data-action="step"]');
    await shot(page, 'E04-03-steady');
    await done(page);
  }

  // 第 5 关：装仪表，超出预算
  if (wanted('E05')) {
    page = await open('E05');
    await click(page, '[data-action="start"]');
    await shot(page, 'E05-01-load-only');
    for (const key of ['speed', 'temp', 'crew']) await click(page, `[data-meter="${key}"]`);
    await shot(page, 'E05-02-over-budget');
    await click(page, '[data-meter="temp"]');
    await click(page, '[data-meter="crew"]');
    await shot(page, 'E05-03-two-meters');
    await done(page);
  }

  // 第 6 关：异常班次，安全余量
  if (wanted('E06')) {
    page = await open('E06');
    await click(page, '[data-action="start"]');
    await shot(page, 'E06-01-keep');
    await click(page, '[data-choice="drop"][data-value="true"]');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-action="start"]');
    await knob(page, 'margin', 16);
    await shot(page, 'E06-02-margin');
    await done(page);
  }

  // 第 7 关：伸到没有数据的地方，按铭牌订，两批班次
  if (wanted('E07')) {
    page = await open('E07');
    await click(page, '[data-action="start"]');
    await shot(page, 'E07-01-old');
    await click(page, '[data-choice="scope"][data-value="range"]');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-action="start"]');
    await shot(page, 'E07-02-rated');
    await click(page, '[data-choice="source"][data-value="new"]');
    await click(page, '[data-choice="scope"][data-value="all"]');
    await shot(page, 'E07-03-new');
    await done(page);
  }

  // 投影模式、矮屏、窄屏；放动画的一遍（师傅说话）
  if (wanted('wide')) {
    page = await open('E05', { projector: true });
    await click(page, '[data-action="start"]');
    await shot(page, 'E05-04-projector');
    await shot(page, 'E05-05-projector-full', true);
    await done(page);

    page = await open('E07', { projector: true });
    await click(page, '[data-action="start"]');
    await shot(page, 'E07-04-projector-full', true);
    await done(page);

    page = await open('E02', { width: 1280, height: 720 });
    await click(page, '[data-action="start"]');
    await shot(page, 'E02-03-1280x720');
    await done(page);

    // 机房里常见的屏幕：看板要一屏放得下
    page = await open('E02', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await shot(page, 'E02-05-1366x768');
    await done(page);

    page = await open('E07', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await shot(page, 'E07-06-1366x768');
    await done(page);

    page = await open('E07', { width: 800, height: 900 });
    await click(page, '[data-action="start"]');
    await shot(page, 'E07-05-narrow', true);
    await done(page);

    page = await open('E02', { motion: true });
    await page.waitForTimeout(500);
    await shot(page, 'E02-04-briefing-typing');
    await done(page);
  }

  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
