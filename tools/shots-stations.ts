/**
 * 视觉工位、拆机关、控制中心和三个拆机演示的像素画面截图，加上投影模式、矮屏和窄屏。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:4173/ npx tsx tools/shots-stations.ts [只拍哪几组，例如 V01 D02 demo wide]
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
  const open = async (id: string, opts: { projector?: boolean; width?: number; height?: number; demo?: boolean } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 }, reducedMotion: 'reduce' });
    await context.addInitScript(() => window.localStorage.setItem('reboot-factory:intro-seen', '1'));
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`));
    await page.goto(opts.demo ? `${BASE}#/demo/${id}` : `${BASE}#/level/${id}?course=${courseOf(id)}`);
    await page.waitForSelector(opts.demo ? `[data-demo="${id}"]` : `[data-level="${id}"]`);
    if (opts.projector) await page.evaluate(() => (document.documentElement.dataset.projector = 'true'));
    return page;
  };
  const shot = async (page: Page, name: string, full = false) => {
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
    console.log('shot', name);
  };
  const click = (page: Page, sel: string) => page.locator(sel).first().click();
  const fill = (page: Page, sel: string, value: number) => page.locator(sel).fill(String(value));
  const knob = (page: Page, name: string, value: number) => fill(page, `[data-knob-input="${name}"]`, value);
  const choose = (page: Page, name: string, value: string | number | boolean) => click(page, `[data-choice="${name}"][data-value="${value}"]`);
  const kernel = async (page: Page, values: number[]) => {
    for (const [i, v] of values.entries()) await fill(page, `[data-kernel-cell="${i}"]`, v);
  };
  /** 这块场景自己滚动：滚到最下面再拍一张，看得到地上靠下的东西 */
  const bottom = (page: Page) => page.evaluate(() => document.querySelector('.stage-scroll')?.scrollTo(0, 1e6));
  const done = (page: Page) => page.context().close();
  const wanted = (id: string) => ONLY.length === 0 || ONLY.includes(id);
  const VERTICAL = [-1, 2, -1, -1, 2, -1, -1, 2, -1];
  let page: Page;

  // 视觉工位第 1 关：空白的探头，竖向探头，验收
  if (wanted('V01')) {
    page = await open('V01');
    await shot(page, 'V01-01-briefing');
    await click(page, '[data-action="start"]');
    await shot(page, 'V01-02-blank');
    await kernel(page, VERTICAL);
    await knob(page, 'threshold', 13);
    await shot(page, 'V01-03-vertical');
    await bottom(page);
    await shot(page, 'V01-04-vertical-bottom');
    await click(page, '[data-action="submit"]');
    await shot(page, 'V01-05-verdict');
    await done(page);
  }

  // 第 2 关：归一化，学习机学出来的探头
  if (wanted('V02')) {
    page = await open('V02');
    await click(page, '[data-action="start"]');
    await shot(page, 'V02-01-raw');
    await choose(page, 'normalize', true);
    await knob(page, 'threshold', 22);
    await shot(page, 'V02-02-normalized');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-action="start"]');
    await choose(page, 'source', 'learned');
    await shot(page, 'V02-03-learned');
    await done(page);
  }

  // 第 3 关：定位
  if (wanted('V03')) {
    page = await open('V03');
    await click(page, '[data-action="start"]');
    await shot(page, 'V03-01-one-probe');
    await click(page, '[data-probe="horizontal"]');
    await knob(page, 'spark', 6);
    await shot(page, 'V03-02-both');
    await bottom(page);
    await shot(page, 'V03-03-both-bottom');
    await done(page);
  }

  // 拆机关第 1 关：普通闸门，拆开的软闸门，平滑输出和复核
  if (wanted('D01')) {
    page = await open('D01');
    await click(page, '[data-action="start"]');
    await shot(page, 'D01-01-plain');
    await choose(page, 'unit', 'soft');
    await choose(page, 'w1-gate', 1);
    await choose(page, 'w2-gate', -1);
    await knob(page, 'bias-gate', -2);
    await shot(page, 'D01-02-soft');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-action="start"]');
    await choose(page, 'smooth', true);
    await shot(page, 'D01-03-smooth');
    await done(page);
  }

  // 第 2 关：双层芯片的两张图
  if (wanted('D02')) {
    page = await open('D02');
    await click(page, '[data-action="start"]');
    await shot(page, 'D02-01-blank');
    await choose(page, 'w1-h1', 1);
    await choose(page, 'w2-h1', -1);
    await knob(page, 'bias-h1', -2);
    await choose(page, 'w1-h2', -1);
    await choose(page, 'w2-h2', 1);
    await knob(page, 'bias-h2', 6);
    await shot(page, 'D02-02-two-lines');
    await click(page, '[data-space="hidden"]');
    await shot(page, 'D02-03-hidden');
    await shot(page, 'D02-04-hidden-full', true);
    await done(page);
  }

  // 控制中心：还没选，选了几个，交付之后
  if (wanted('C03')) {
    page = await open('C03');
    await shot(page, 'C03-01-briefing');
    await click(page, '[data-action="start"]');
    await shot(page, 'C03-02-empty');
    await choose(page, 'type-power', 'regression');
    await choose(page, 'action-power', 'revalidate');
    await choose(page, 'action-inspect', 'rebuild');
    await shot(page, 'C03-03-some');
    await done(page);
  }
  if (wanted('C01')) {
    page = await open('C01');
    await click(page, '[data-action="start"]');
    for (const id of ['quality', 'energy', 'logistics']) await choose(page, `action-${id}`, 'reuse');
    await shot(page, 'C01-01-reuse-all');
    await click(page, '[data-action="submit"]');
    await shot(page, 'C01-02-verdict-fail');
    await click(page, '[data-action="continue"]');
    await shot(page, 'C01-03-delivered');
    await shot(page, 'C01-04-delivered-full', true);
    await done(page);
  }

  // 三个拆机演示：每个拍第一步，和“先猜再看”答过之后的那一步
  if (wanted('demo')) {
    for (const id of ['demo-backprop', 'demo-rnn', 'demo-attention']) {
      page = await open(id, { demo: true });
      await shot(page, `${id}-01-first`);
      for (let guard = 0; guard < 8 && (await page.locator('[data-option]').count()) === 0; guard++) await click(page, '[data-action="next-step"]');
      if ((await page.locator('[data-option]:not(:disabled)').count()) > 0) await click(page, '[data-option="0"]');
      await shot(page, `${id}-02-guessed`);
      await shot(page, `${id}-03-guessed-full`, true);
      await done(page);
    }
  }

  // 投影模式、机房里常见的矮屏、窄屏
  if (wanted('wide')) {
    page = await open('V01', { projector: true });
    await click(page, '[data-action="start"]');
    await kernel(page, VERTICAL);
    await shot(page, 'V01-06-projector');
    await shot(page, 'V01-07-projector-full', true);
    await done(page);

    page = await open('V01', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await shot(page, 'V01-08-1366x768');
    await done(page);

    page = await open('D02', { projector: true });
    await click(page, '[data-action="start"]');
    await shot(page, 'D02-05-projector-full', true);
    await done(page);

    page = await open('D01', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await choose(page, 'unit', 'soft');
    await shot(page, 'D01-04-1366x768');
    await done(page);

    page = await open('C03', { width: 800, height: 900 });
    await click(page, '[data-action="start"]');
    await shot(page, 'C03-04-narrow', true);
    await done(page);

    page = await open('demo-rnn', { demo: true, width: 800, height: 900 });
    await shot(page, 'demo-rnn-04-narrow', true);
    await done(page);
  }

  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
