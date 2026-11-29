/**
 * 维修站像素画面的截图：八关各取几个状态，加上投影模式、矮屏和窄屏。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:4173/ npx tsx tools/shots-repair.ts [只拍哪几关，例如 M02 M08]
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
  const open = async (id: string, opts: { projector?: boolean; width?: number; height?: number } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 }, reducedMotion: 'reduce' });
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
  const choose = (page: Page, name: string, value: string | number | boolean) => click(page, `[data-choice="${name}"][data-value="${value}"]`);
  const gate = async (page: Page, path: string, reading: string, threshold: number) => {
    await click(page, `[data-action="add-gate-${path}"]`);
    await choose(page, `reading-${path}`, reading);
    await knob(page, `threshold-${path}`, threshold);
  };
  /** 这块场景自己滚动：滚到最下面再拍一张，看得到地上靠下的东西 */
  const bottom = (page: Page) => page.evaluate(() => document.querySelector('.stage-scroll')?.scrollTo(0, 1e6));
  const done = (page: Page) => page.context().close();
  const wanted = (id: string) => ONLY.length === 0 || ONLY.includes(id);
  let page: Page;

  // 第 1 关：一道闸门也没有；装一道振动闸门
  if (wanted('M01')) {
    page = await open('M01');
    await shot(page, 'M01-01-briefing');
    await click(page, '[data-action="start"]');
    await shot(page, 'M01-02-empty');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    await click(page, '[data-action="start"]');
    await click(page, '[data-action="submit"]');
    await shot(page, 'M01-03-verdict-fail');
    await click(page, '[data-action="continue"]');
    await gate(page, 'r', 'vib', 6);
    await shot(page, 'M01-04-gate');
    await done(page);
  }

  // 第 2 关：三道闸门，一道接一道
  if (wanted('M02')) {
    page = await open('M02');
    await click(page, '[data-action="start"]');
    await gate(page, 'r', 'vib', 6);
    await gate(page, 'rn', 'temp', 80);
    await shot(page, 'M02-01-two');
    await gate(page, 'rny', 'cur', 30);
    await shot(page, 'M02-02-three');
    await shot(page, 'M02-03-three-full', true);
    await bottom(page);
    await shot(page, 'M02-04-three-bottom');
    await done(page);
  }

  // 第 3 关：猜学习机选哪个读数
  if (wanted('M03')) {
    page = await open('M03');
    await click(page, '[data-action="start"]');
    await shot(page, 'M03-01-first');
    await click(page, '[data-pick]');
    await shot(page, 'M03-02-after-pick');
    for (let guard = 0; guard < 12 && (await page.locator('[data-guess-done]').count()) === 0; guard++) {
      const picks = page.locator('[data-pick]');
      const n = await picks.count();
      const before = await page.locator('[data-guess-node][data-solved="true"]').count();
      for (let i = 0; i < n; i++) {
        await picks.nth(i).click();
        if ((await page.locator('[data-guess-node][data-solved="true"]').count()) > before) break;
      }
    }
    await shot(page, 'M03-03-done');
    await bottom(page);
    await shot(page, 'M03-04-done-bottom');
    await done(page);
  }

  // 第 4 关：一台，换一把，三台
  if (wanted('M04')) {
    page = await open('M04');
    await click(page, '[data-action="start"]');
    await shot(page, 'M04-01-one');
    await click(page, '[data-action="grab-0"]');
    for (const k of [1, 2]) {
      await click(page, '[data-action="add-machine"]');
      await click(page, `[data-action="grab-${k}"]`);
    }
    await shot(page, 'M04-02-three');
    await done(page);
  }

  // 第 5 关：投票，接力
  if (wanted('M05')) {
    page = await open('M05');
    await click(page, '[data-action="start"]');
    await choose(page, 'method', 'vote');
    for (let i = 0; i < 2; i++) await click(page, '[data-action="add-round"]');
    await shot(page, 'M05-01-vote');
    await choose(page, 'method', 'relay');
    for (let i = 0; i < 2; i++) await click(page, '[data-action="add-round"]');
    await shot(page, 'M05-02-relay');
    await bottom(page);
    await shot(page, 'M05-03-relay-bottom');
    await done(page);
  }

  // 第 6 关：现在的温度，一段时间的趋势，伸到现在之后
  if (wanted('M06')) {
    page = await open('M06');
    await click(page, '[data-action="start"]');
    await shot(page, 'M06-01-now');
    await choose(page, 'probe', 'trend');
    await page.locator('[data-knob-input="window"]').fill('6');
    await shot(page, 'M06-02-trend');
    await choose(page, 'align', 'centered');
    await shot(page, 'M06-03-centered');
    await done(page);
  }

  // 第 7 关：读工单
  if (wanted('M07')) {
    page = await open('M07');
    await click(page, '[data-action="start"]');
    await shot(page, 'M07-01-raw');
    for (const no of [0, 1]) await click(page, `[data-mark$=":${no}"] >> nth=0`);
    await choose(page, 'scrub', true);
    await choose(page, 'reader', 'pair');
    await shot(page, 'M07-02-scrubbed');
    await bottom(page);
    await shot(page, 'M07-03-bottom');
    await click(page, '[data-action="submit"]');
    await click(page, '[data-action="continue"]');
    if ((await page.locator('[data-action="start"]').count()) > 0) {
      await click(page, '[data-action="start"]');
      await bottom(page);
      await shot(page, 'M07-04-synonyms-bottom');
    }
    await done(page);
  }

  // 第 8 关：线索，检修，点名
  if (wanted('M08')) {
    page = await open('M08');
    await click(page, '[data-action="start"]');
    await shot(page, 'M08-01-clues');
    await click(page, '[data-repair="G2"]');
    await choose(page, 'cause', 'G2');
    await shot(page, 'M08-02-verified');
    await bottom(page);
    await shot(page, 'M08-03-bottom');
    await click(page, '[data-action="submit"]');
    await shot(page, 'M08-04-verdict');
    await click(page, '[data-action="continue"]');
    await page.waitForSelector('[data-debrief]');
    await shot(page, 'M08-05-debrief');
    await done(page);
  }

  // 投影模式、机房里常见的矮屏、窄屏
  if (wanted('wide')) {
    page = await open('M02', { projector: true });
    await click(page, '[data-action="start"]');
    await gate(page, 'r', 'vib', 6);
    await gate(page, 'rn', 'temp', 80);
    await shot(page, 'M02-05-projector');
    await shot(page, 'M02-06-projector-full', true);
    await done(page);

    page = await open('M02', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await gate(page, 'r', 'vib', 6);
    await shot(page, 'M02-07-1366x768');
    await done(page);

    page = await open('M08', { width: 1366, height: 768 });
    await click(page, '[data-action="start"]');
    await shot(page, 'M08-06-1366x768');
    await done(page);

    page = await open('M06', { width: 800, height: 900 });
    await click(page, '[data-action="start"]');
    await choose(page, 'probe', 'trend');
    await shot(page, 'M06-04-narrow', true);
    await done(page);
  }

  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
