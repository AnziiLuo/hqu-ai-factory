/**
 * 第三版收尾时看画面用的截图：维修站八关（M01—M08）和视觉工位五关（V01—V05）第三版改过的画面。
 * 用法：先构建、起预览（各用各的目录和端口，见 test-results/v3-qa-rules.md），再
 *   BASE_URL=http://127.0.0.1:4187/ npx tsx tools/shots-v3-qa2.ts [只拍哪几组]
 * 参数按前缀对组名：M04 拍 M04、M04-replay、M04-wide 三组；M04-wide 只拍那一组；不带参数全拍。
 * 每一关最多三组：不带后缀的是关掉动效时各个状态；-replay 打开动效，停在回放中间；-wide 是投影模式和 1366×768。
 *
 * 图是视口大小的（不是整页的），看得出什么在屏幕外面；存到 test-results/v3/，文件名以关卡编号开头。
 * 除了拍图还量两样东西，打印在最后：
 *   “在不在屏幕里”：点了送检、回放开始的那一刻，诊断车间（相机线）和回放控制条露在场景里没有；
 *   “动没动”：回放单步往前走时，句子下面的东西（控制条、图例、下一块场景）的位置变没变。
 * 到达各个状态的点法照 e2e/repair.spec.ts、e2e/vision.spec.ts；要点的词、要猜的读数由内核算。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { repairTasks, runRepair, runVision, visionTasks, type RepairLevel, type VisionLevel } from '../src/core';
import { loadRepairLevels, loadVisionLevels, ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4187/';
const OUT = join(ROOT, 'test-results', 'v3');
const ONLY = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const courseOf = (id: string) => LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [id] }));

const repairLevel = (id: string): RepairLevel => loadRepairLevels().find((l) => l.id === id)!;
const visionLevel = (id: string): VisionLevel => loadVisionLevels().find((l) => l.id === id)!;

interface OpenOptions {
  projector?: boolean;
  width?: number;
  height?: number;
  /** 打开动效：回放一步一步放。默认关着，回放直接到结尾 */
  motion?: boolean;
}

const SHORT = { width: 1366, height: 768 };

/** 量出来的结果，最后一起打印 */
const notes: string[] = [];
const note = (line: string) => {
  notes.push(line);
  console.log('  ' + line);
};

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors: string[] = [];
  /** 正在拍的那个页面：这一组中途出错时，把它当时的样子留一张图 */
  let current: Page | null = null;

  const open = async (id: string, opts: OpenOptions = {}): Promise<Page> => {
    const context = await browser.newContext({
      viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
      locale: 'zh-CN',
      reducedMotion: opts.motion ? 'no-preference' : 'reduce',
    });
    await context.addInitScript(() => window.localStorage.setItem('reboot-factory:intro-seen', '1'));
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    current = page;
    page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`));
    if (opts.projector) {
      // 和学生一样：在厂区的设置里打开投影模式，再进这一关
      await page.goto(`${BASE}#/?course=${courseOf(id)}`);
      await page.locator('[data-action="settings"]').click();
      await page.locator('[data-setting="projector"]').setChecked(true);
      await page.getByRole('button', { name: '完成', exact: true }).click();
      await page.locator(`[data-level-card="${id}"]`).click();
    } else {
      await page.goto(`${BASE}#/level/${id}?course=${courseOf(id)}`);
    }
    await page.waitForSelector(`[data-level="${id}"]`);
    return page;
  };
  const done = (page: Page) => page.context().close();
  const shot = async (page: Page, name: string) => {
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log('shot', name);
  };

  // ---------- 点法 ----------

  const click = (page: Page, sel: string) => page.locator(sel).first().click();
  const start = async (page: Page) => {
    await click(page, '[data-action="start"]');
    await page.waitForSelector('[data-action="start"]', { state: 'detached' });
  };
  const knob = (page: Page, name: string, value: number) => page.locator(`[data-knob-input="${name}"]`).fill(String(value));
  const choose = (page: Page, name: string, value: string | number | boolean) => click(page, `[data-choice="${name}"][data-value="${value}"]`);
  const gate = async (page: Page, path: string, reading: string, threshold: number) => {
    await click(page, `[data-action="add-gate-${path}"]`);
    await choose(page, `reading-${path}`, reading);
    await knob(page, `threshold-${path}`, threshold);
  };
  const setKernel = async (page: Page, values: readonly number[]) => {
    for (const [i, v] of values.entries()) await page.locator(`[data-kernel-cell="${i}"]`).fill(String(v));
  };
  /** 送检，等验收结果（关掉动效时回放直接到结尾） */
  const submit = async (page: Page) => {
    await click(page, '[data-action="submit"]');
    await page.waitForSelector('[data-verdict]');
  };
  const goOn = async (page: Page) => {
    await click(page, '[data-action="continue"]');
    await page.waitForSelector('[data-verdict]', { state: 'detached' });
  };
  /** 试产运行，等相机线过完（关掉动效时一下子过完） */
  const trial = async (page: Page) => {
    await click(page, '[data-action="trial"]');
    await page.waitForSelector('[data-camera][data-state="done"]');
  };

  /** 场景自己滚动（屏幕窄、矮的时候是整页滚动）：滚到最上或者最下 */
  const scrollScene = (page: Page, to: 'top' | 'bottom') =>
    page.evaluate((y) => {
      document.querySelector('.stage-scroll')?.scrollTo(0, y);
      window.scrollTo(0, y);
    }, to === 'top' ? 0 : 1e6);
  /** 让一样东西露出来：它的上沿贴着场景的上沿（留一点空） */
  const reveal = (page: Page, sel: string) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      const scroller = document.querySelector('.stage-scroll');
      if (!el || !scroller) return;
      if (getComputedStyle(scroller).overflowY === 'visible') window.scrollBy(0, el.getBoundingClientRect().top - 24);
      else scroller.scrollBy(0, el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24);
    }, sel);

  // ---------- 回放 ----------

  const bar = (page: Page, scope = ''): Locator => page.locator(`${scope} [data-replay]`).first();
  const pause = async (page: Page, scope = '') => {
    await bar(page, scope).waitFor();
    await bar(page, scope).getByRole('button', { name: '暂停' }).click();
  };
  const play = (page: Page, scope = '') => bar(page, scope).getByRole('button', { name: '播放' }).click();
  const step = async (page: Page, n = 1, scope = '') => {
    for (let i = 0; i < n; i++) await bar(page, scope).getByRole('button', { name: '单步' }).click();
  };
  const skip = (page: Page, scope = '') => click(page, `${scope} [data-action="skip"]`);
  const has = async (page: Page, sel: string) => (await page.locator(sel).count()) > 0;
  /** 单步往前走，直到条件成立 */
  const stepUntil = async (page: Page, cond: () => Promise<boolean>, scope = '', max = 800) => {
    for (let i = 0; i < max; i++) {
      if (await cond()) return true;
      const button = bar(page, scope).getByRole('button', { name: '单步' });
      if ((await button.count()) === 0 || (await button.isDisabled())) break;
      await button.click();
    }
    note(`（单步走到头也没等到要拍的那个状态：${scope || '诊断车间'}）`);
    return false;
  };
  /** 这一段回放还在放，就跳到结尾 */
  const skipIfActive = async (page: Page, scope = '') => {
    if (await has(page, `${scope} [data-action="skip"]`)) await skip(page, scope);
  };

  /** 在不在屏幕里：每样东西的上下沿，和场景露出来的那一段比 */
  const visible = async (page: Page, label: string, selectors: string[]) => {
    const rows = await page.evaluate((sels) => {
      const scroller = document.querySelector('.stage-scroll');
      // 屏幕窄、矮的时候整页滚动：按整个窗口算
      const own = scroller && getComputedStyle(scroller).overflowY !== 'visible';
      const box = own ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      return sels.map((s) => {
        const r = document.querySelector(s)?.getBoundingClientRect();
        return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), from: Math.round(box.top), to: Math.round(box.bottom) } : null;
      });
    }, selectors);
    selectors.forEach((s, i) => {
      const r = rows[i];
      if (!r) return note(`${label}｜${s}：页面上没有`);
      const state = r.top >= r.from && r.bottom <= r.to ? '整个在屏幕里' : r.bottom <= r.from || r.top >= r.to ? '整个在屏幕外' : `只露出一部分（${r.top < r.from ? '上面' : '下面'}被挡住 ${r.top < r.from ? r.from - r.top : r.bottom - r.to}px）`;
      note(`${label}｜${s}：${state}（上沿 ${r.top}，下沿 ${r.bottom}；场景露出 ${r.from}—${r.to}）`);
    });
  };

  /** 动没动：单步走 steps 步，每一步量一遍这几样东西的上沿 */
  const steady = async (page: Page, label: string, selectors: string[], steps: number, scope = '') => {
    const seen = selectors.map(() => new Set<number>());
    for (let i = 0; i <= steps; i++) {
      const tops = await page.evaluate((sels) => sels.map((s) => Math.round(document.querySelector(s)?.getBoundingClientRect().top ?? Number.NaN)), selectors);
      tops.forEach((t, k) => seen[k].add(t));
      if (i < steps) await step(page, 1, scope);
    }
    selectors.forEach((s, k) => {
      const values = [...seen[k]].sort((a, b) => a - b);
      note(`${label}｜${s}：${values.length === 1 ? `${steps} 步里没动（上沿 ${values[0]}）` : `${steps} 步里动了，上沿出现过 ${values.join('、')}`}`);
    });
  };

  // ---------- 各组 ----------

  const groups: Record<string, () => Promise<void>> = {};
  let page: Page;

  // ===== 维修站 =====

  /** 诊断车间回放时不该动的东西：句子下面的图例、回放控制条，和它下面那块场景的牌子 */
  const FLOOR_STEADY = ['[data-floor-text]', '.rp-legend', '[data-replay]', '.zone + .zone'];

  // 第 1 关：没有闸门（100 台全放行），装一道闸门
  groups['M01'] = async () => {
    const g = repairLevel('M01').plans['vib-gate'].tree as { reading: string; threshold: number };
    page = await open('M01');
    await start(page);
    await shot(page, 'M01-01-idle');
    await submit(page);
    await goOn(page);
    await start(page);
    await submit(page);
    await shot(page, 'M01-02-verdict-fail');
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M01-03-floor-all-run');
    await gate(page, 'r', g.reading, g.threshold);
    await reveal(page, '[data-spot="r"]');
    await shot(page, 'M01-04-gate-editor');
    await submit(page);
    await goOn(page);
    await reveal(page, '[data-floor]');
    await shot(page, 'M01-05-rate-floor-gate');
    await done(page);
  };
  groups['M01-replay'] = async () => {
    page = await open('M01', { motion: true });
    await start(page);
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M01 送检后', ['[data-floor]', '[data-replay]']);
    await steady(page, 'M01 回放', FLOOR_STEADY, 16);
    await shot(page, 'M01-10-replay-early');
    await click(page, '[data-speed="4"]');
    await play(page);
    await page.waitForFunction(() => Number(document.querySelector('[data-floor]')?.getAttribute('data-revealed')) >= 80);
    await pause(page);
    await visible(page, 'M01 过了 80 台', ['[data-floor]', '[data-replay]']);
    await shot(page, 'M01-11-replay-80');
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };

  // 第 2 关：两道闸门（误停一大串）；三道闸门的诊断线
  groups['M02'] = async () => {
    page = await open('M02');
    await start(page);
    await gate(page, 'r', 'vib', 6);
    await gate(page, 'rn', 'temp', 80);
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M02-01-floor-false-stops');
    await gate(page, 'rny', 'cur', 30);
    await reveal(page, '[data-spot="r"]');
    await shot(page, 'M02-02-three-gates-editor');
    await scrollScene(page, 'bottom');
    await shot(page, 'M02-03-three-gates-bottom');
    await submit(page);
    await shot(page, 'M02-04-verdict-pass');
    await goOn(page);
    await reveal(page, '[data-floor]');
    await shot(page, 'M02-05-rate-floor-three-gates');
    await done(page);
  };
  groups['M02-replay'] = async () => {
    page = await open('M02', { motion: true });
    await start(page);
    await gate(page, 'r', 'vib', 6);
    await gate(page, 'rn', 'temp', 80);
    await gate(page, 'rny', 'cur', 30);
    // 学生刚调完最下面那道闸门：场景滚在下面
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M02 送检后（场景原来滚在最下面）', ['[data-floor]', '[data-floor-line]', '[data-replay]']);
    await shot(page, 'M02-10-replay-after-submit');
    // 走到一张卡停在第三道闸门上
    await stepUntil(page, () => has(page, '[data-floor-spot="rny"] > .rp-gate-name [data-floor-card]'));
    await shot(page, 'M02-11-replay-third-gate');
    await steady(page, 'M02 回放', FLOOR_STEADY, 30);
    await click(page, '[data-speed="4"]');
    await play(page);
    await page.waitForFunction(() => Number(document.querySelector('[data-floor]')?.getAttribute('data-revealed')) >= 70);
    await pause(page);
    await visible(page, 'M02 过了 70 台', ['[data-floor]', '[data-replay]']);
    await shot(page, 'M02-12-replay-70');
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };
  groups['M02-wide'] = async () => {
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('M02', { ...opts, motion: true });
      await start(page);
      await gate(page, 'r', 'vib', 6);
      await gate(page, 'rn', 'temp', 80);
      await gate(page, 'rny', 'cur', 30);
      await scrollScene(page, 'bottom');
      await click(page, '[data-action="submit"]');
      await pause(page);
      await visible(page, `M02 ${name} 送检后`, ['[data-floor]', '[data-replay]']);
      await stepUntil(page, () => has(page, '[data-floor-spot="rny"] > .rp-gate-name [data-floor-card]'));
      await shot(page, `M02-20-${name}-replay-third-gate`);
      await skip(page);
      await page.waitForSelector('[data-verdict]');
      await goOn(page);
      await reveal(page, '[data-floor]');
      await shot(page, `M02-21-${name}-floor-done`);
      await done(page);
    }
  };

  // 第 3 关：猜学习机选哪个读数；猜完了送检，卡从学习机长出来的树上过
  const guessAll = async (p: Page) => {
    const level = repairLevel('M03');
    const order = runRepair(repairTasks(level)[0], { picks: [] }).guess!.nodes.map((n) => n.chosen);
    for (const reading of order) await click(p, `[data-pick="${reading}"]`);
    return { level, order };
  };
  groups['M03'] = async () => {
    const level = repairLevel('M03');
    const first = runRepair(repairTasks(level)[0], { picks: [] }).guess!.nodes[0].chosen;
    page = await open('M03');
    await start(page);
    await shot(page, 'M03-01-first');
    await click(page, `[data-pick="${level.learner!.readings.find((r) => r !== first)}"]`);
    await reveal(page, '[data-guess-node="0"]');
    await shot(page, 'M03-02-wrong');
    await guessAll(page);
    await scrollScene(page, 'bottom');
    await shot(page, 'M03-03-all-guessed');
    await submit(page);
    await goOn(page);
    await reveal(page, '[data-floor]');
    await shot(page, 'M03-04-rate-floor-learned-tree');
    await done(page);
  };
  groups['M03-replay'] = async () => {
    page = await open('M03', { motion: true });
    await start(page);
    await guessAll(page);
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M03 送检后（场景原来滚在最下面）', ['[data-floor]', '[data-floor-line]', '[data-replay]']);
    // 走到一张卡过了两道闸门的地方
    await stepUntil(page, async () => Number(await page.locator('[data-floor]').getAttribute('data-stage')) >= 2 && (await has(page, '[data-floor-card]')));
    await shot(page, 'M03-10-replay-deep');
    await steady(page, 'M03 回放', FLOOR_STEADY, 30);
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };

  // 第 4 关：一台换几把（“抓过的”小表），一台一台加到 7 台
  const sevenMachines = async (p: Page) => {
    for (let i = 0; i < 3; i++) await click(p, '[data-action="grab-0"]');
    for (let k = 1; k < 7; k++) {
      await click(p, '[data-action="add-machine"]');
      await click(p, `[data-action="grab-${k}"]`);
      // 第 2、3 台也换两把：三张小表并排
      if (k <= 2) for (let i = 0; i < 2; i++) await click(p, `[data-action="grab-${k}"]`);
    }
  };
  groups['M04'] = async () => {
    page = await open('M04');
    await start(page);
    await shot(page, 'M04-01-one');
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M04-02-floor-one-draws');
    await click(page, '[data-action="grab-0"]');
    await click(page, '[data-action="add-machine"]');
    await reveal(page, '[data-machines]');
    await shot(page, 'M04-03-two-one-empty');
    await click(page, '[data-action="remove-machine"]');
    await sevenMachines(page);
    await reveal(page, '[data-machines]');
    await shot(page, 'M04-04-seven');
    await scrollScene(page, 'bottom');
    await shot(page, 'M04-05-seven-bottom');
    await submit(page);
    await shot(page, 'M04-06-verdict-pass');
    await goOn(page);
    await reveal(page, '[data-floor]');
    await shot(page, 'M04-07-rate-floor-seven');
    await done(page);
  };
  groups['M04-replay'] = async () => {
    page = await open('M04', { motion: true });
    await start(page);
    await sevenMachines(page);
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M04 送检后（场景原来滚在最下面）', ['[data-floor]', '[data-floor-vote]', '[data-replay]']);
    await stepUntil(page, async () => (await page.locator('[data-floor]').getAttribute('data-stage')) === '1');
    await shot(page, 'M04-10-replay-votes');
    await steady(page, 'M04 回放（过卡）', FLOOR_STEADY, 18);
    // 放快，等卡都过完、开始一把一把亮“稳不稳”
    await click(page, '[data-speed="4"]');
    await play(page);
    await page.waitForSelector('[data-draws] [data-draw="2"]', { timeout: 60_000 });
    await pause(page);
    await visible(page, 'M04 亮到第 3 把', ['[data-floor]', '.rp-draws', '[data-replay]']);
    await shot(page, 'M04-11-replay-draws');
    await steady(page, 'M04 回放（亮十把数据）', ['.rp-legend', '[data-replay]', '.zone + .zone'], 10);
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };
  groups['M04-wide'] = async () => {
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('M04', opts);
      await start(page);
      await submit(page);
      await goOn(page);
      await scrollScene(page, 'top');
      await shot(page, `M04-20-${name}-floor-one-draws`);
      await sevenMachines(page);
      await reveal(page, '[data-machines]');
      await shot(page, `M04-21-${name}-seven`);
      await scrollScene(page, 'bottom');
      await shot(page, `M04-22-${name}-seven-bottom`);
      await submit(page);
      await goOn(page);
      await reveal(page, '[data-floor]');
      await shot(page, `M04-23-${name}-floor-seven`);
      await done(page);
    }
  };

  // 第 5 关：接力一台一台接到 7 台；投票；诊断车间的两种样子
  groups['M05'] = async () => {
    page = await open('M05');
    await start(page);
    await shot(page, 'M05-01-single');
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M05-02-floor-relay-one');
    for (let n = 2; n <= 7; n++) await click(page, '[data-action="add-round"]');
    await reveal(page, '[data-rounds]');
    await shot(page, 'M05-03-relay-seven');
    await click(page, '[data-focus="3"]');
    await reveal(page, '[data-build]');
    await shot(page, 'M05-04-relay-focus-3');
    await choose(page, 'method', 'vote');
    await reveal(page, '[data-rounds]');
    await shot(page, 'M05-05-vote-seven');
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M05-06-floor-vote-seven');
    await choose(page, 'method', 'relay');
    await submit(page);
    await shot(page, 'M05-07-verdict-relay');
    await goOn(page);
    await reveal(page, '[data-floor]');
    await shot(page, 'M05-08-floor-relay-seven');
    await done(page);
  };
  groups['M05-replay'] = async () => {
    const BUILD = '[data-build-replay]';
    const phase = (p: Page) => p.locator('[data-build]').getAttribute('data-build-phase');
    page = await open('M05', { motion: true });
    await start(page);
    // 一台一台接到 7 台：前面几台的回放跳过，最后一台停下来一段一段看
    for (let n = 2; n <= 6; n++) {
      await click(page, '[data-action="add-round"]');
      await skip(page, BUILD);
    }
    await click(page, '[data-action="add-round"]');
    await pause(page, BUILD);
    await visible(page, 'M05 新接第 7 台', ['[data-rounds]', '[data-build]', '[data-scatter]', `${BUILD} [data-replay]`]);
    await reveal(page, '[data-build]');
    for (const want of ['0', '1', '2', '3']) {
      await stepUntil(page, async () => (await phase(page)) === want, BUILD);
      await shot(page, `M05-10-build-phase-${want}`);
    }
    // 回到这一段的开头，量一遍：四段话长短不一，下面的图动不动
    await skipIfActive(page, BUILD);
    await click(page, '[data-action="remove-round"]');
    await click(page, '[data-action="add-round"]');
    await pause(page, BUILD);
    await steady(page, 'M05 新接一台的回放', ['[data-scatter]', `${BUILD} [data-replay]`, '[data-build] .plot-legend'], 22, BUILD);
    await skipIfActive(page, BUILD);
    // 送检：卡沿着这一串一台一台传下去
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M05 送检后（场景原来滚在最下面）', ['[data-floor]', '[data-floor-relay]', '[data-replay]']);
    await stepUntil(page, async () => (await page.locator('[data-floor-relay]').getAttribute('data-spoken')) === '4');
    await shot(page, 'M05-11-replay-relay-floor');
    await steady(page, 'M05 回放（过卡）', FLOOR_STEADY, 30);
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };
  groups['M05-wide'] = async () => {
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('M05', { ...opts, motion: true });
      await start(page);
      for (let n = 2; n <= 6; n++) {
        await click(page, '[data-action="add-round"]');
        await skip(page, '[data-build-replay]');
      }
      await click(page, '[data-action="add-round"]');
      await pause(page, '[data-build-replay]');
      await stepUntil(page, async () => (await page.locator('[data-build]').getAttribute('data-build-phase')) === '2', '[data-build-replay]');
      await visible(page, `M05 ${name} 新接第 7 台`, ['[data-rounds]', '[data-scatter]', '[data-build-replay] [data-replay]']);
      await reveal(page, '[data-rounds]');
      await shot(page, `M05-20-${name}-relay-seven`);
      await reveal(page, '[data-build]');
      await shot(page, `M05-21-${name}-build-phase-2`);
      await skip(page, '[data-build-replay]');
      await scrollScene(page, 'bottom');
      await click(page, '[data-action="submit"]');
      await pause(page);
      await visible(page, `M05 ${name} 送检后`, ['[data-floor]', '[data-replay]']);
      await stepUntil(page, async () => (await page.locator('[data-floor-relay]').getAttribute('data-spoken')) === '4');
      await shot(page, `M05-22-${name}-replay-relay-floor`);
      await skip(page);
      await page.waitForSelector('[data-verdict]');
      await done(page);
    }
  };

  // 第 6 关：在温度曲线上拖窗口的左边沿
  const handleBox = async (p: Page) => (await p.locator('[data-window-handle] rect').nth(1).boundingBox())!;
  groups['M06'] = async () => {
    const best = repairLevel('M06').plans['trend-best'];
    page = await open('M06');
    await start(page);
    await shot(page, 'M06-01-now');
    await choose(page, 'probe', 'trend');
    await knob(page, 'window', 4);
    await page.mouse.move(5, 5);
    await shot(page, 'M06-02-trend-handle');
    // 鼠标移到把手上；按住往左拖
    const box = await handleBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await shot(page, 'M06-03-handle-hover');
    await page.mouse.down();
    await page.mouse.move(box.x - 120, box.y + box.height / 2, { steps: 6 });
    await shot(page, 'M06-04-handle-dragging');
    await page.mouse.up();
    await page.mouse.move(5, 5);
    // 键盘：拧“窗口多长”的旋钮，是同一个数
    await page.locator('[data-choice="probe"][data-value="trend"]').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowLeft');
    await shot(page, 'M06-05-knob-keyboard');
    await choose(page, 'align', 'centered');
    await page.mouse.move(5, 5);
    await shot(page, 'M06-06-centered');
    await submit(page);
    await shot(page, 'M06-07-verdict-halted');
    await goOn(page);
    await choose(page, 'align', 'past');
    await knob(page, 'window', 2);
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M06-08-floor-probe-gate');
    await knob(page, 'window', best.window!);
    await scrollScene(page, 'bottom');
    await shot(page, 'M06-09-best-bottom');
    await done(page);
  };
  groups['M06-wide'] = async () => {
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('M06', { ...opts, motion: true });
      await start(page);
      await choose(page, 'probe', 'trend');
      await knob(page, 'window', 6);
      await page.mouse.move(5, 5);
      await shot(page, `M06-20-${name}-trend`);
      await scrollScene(page, 'bottom');
      await shot(page, `M06-21-${name}-trend-bottom`);
      await click(page, '[data-action="submit"]');
      await pause(page);
      await visible(page, `M06 ${name} 送检后`, ['[data-floor]', '[data-replay]']);
      await step(page, 9);
      await shot(page, `M06-22-${name}-replay`);
      await skip(page);
      await page.waitForSelector('[data-verdict]');
      await done(page);
    }
  };

  // 第 7 关：样张上点隐私词、和脱敏器对照；第二张订单配近义词、和词向量探头对照
  const firstOrder = async (p: Page, level: RepairLevel) => {
    for (const key of level.plans.pair.marks!) await click(p, `[data-mark="${key}"]`);
    await choose(p, 'scrub', true);
    await choose(p, 'reader', 'pair');
    await submit(p);
    await goOn(p);
    await start(p);
  };
  groups['M07'] = async () => {
    const level = repairLevel('M07');
    const exact = level.plans.pair.marks!;
    const sloppy = level.plans['pair-sloppy'].marks!;
    const twins = level.plans.vector.twins!;
    const off = level.plans['vector-off'].twins!;
    page = await open('M07');
    await start(page);
    await shot(page, 'M07-01-unmarked');
    for (const key of sloppy) await click(page, `[data-mark="${key}"]`);
    // 键盘：焦点落在一个没点的词上
    await page.locator(`[data-mark="${sloppy[0]}"]`).focus();
    await page.keyboard.press('Shift+Tab');
    await reveal(page, '[data-marks]');
    await shot(page, 'M07-02-marked-focus');
    await choose(page, 'scrub', true);
    await page.mouse.move(5, 5);
    await reveal(page, '[data-marks]');
    await shot(page, 'M07-03-compare-sloppy');
    await choose(page, 'scrub', false);
    for (const key of sloppy.filter((k) => !exact.includes(k))) await click(page, `[data-mark="${key}"]`);
    for (const key of exact.filter((k) => !sloppy.includes(k))) await click(page, `[data-mark="${key}"]`);
    await choose(page, 'scrub', true);
    await page.mouse.move(5, 5);
    await reveal(page, '[data-marks]');
    await shot(page, 'M07-04-compare-exact');
    await scrollScene(page, 'bottom');
    await shot(page, 'M07-05-tickets-bottom');
    await submit(page);
    await goOn(page);
    await scrollScene(page, 'top');
    await shot(page, 'M07-06-floor-plain');
    await choose(page, 'reader', 'pair');
    await submit(page);
    await goOn(page);
    await start(page);
    await shot(page, 'M07-07-twins-unpaired');
    for (const [word, guess] of Object.entries(off)) await choose(page, `twin-${word}`, guess);
    await choose(page, 'reader', 'vector');
    await page.mouse.move(5, 5);
    await reveal(page, '[data-twins]');
    await shot(page, 'M07-08-twins-compare-off');
    await choose(page, 'reader', 'pair');
    for (const [word, guess] of Object.entries(twins)) await choose(page, `twin-${word}`, guess);
    await choose(page, 'reader', 'vector');
    await page.mouse.move(5, 5);
    await reveal(page, '[data-twins]');
    await shot(page, 'M07-09-twins-compare-ok');
    await scrollScene(page, 'bottom');
    await shot(page, 'M07-10-word-map-bottom');
    await done(page);
  };
  groups['M07-replay'] = async () => {
    const level = repairLevel('M07');
    page = await open('M07', { motion: true });
    await start(page);
    for (const key of level.plans.pair.marks!) await click(page, `[data-mark="${key}"]`);
    await choose(page, 'scrub', true);
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page);
    await visible(page, 'M07 送检后（场景原来滚在最下面）', ['[data-floor]', '[data-floor-plain]', '[data-replay]']);
    await step(page, 6);
    await shot(page, 'M07-11-replay-plain');
    await steady(page, 'M07 回放', FLOOR_STEADY, 24);
    await skip(page);
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };
  groups['M07-wide'] = async () => {
    const level = repairLevel('M07');
    const sloppy = level.plans['pair-sloppy'].marks!;
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('M07', opts);
      await start(page);
      for (const key of sloppy) await click(page, `[data-mark="${key}"]`);
      await page.mouse.move(5, 5);
      await shot(page, `M07-20-${name}-marked`);
      await choose(page, 'scrub', true);
      await page.mouse.move(5, 5);
      await reveal(page, '[data-marks]');
      await shot(page, `M07-21-${name}-compare`);
      await choose(page, 'scrub', false);
      for (const key of sloppy) await click(page, `[data-mark="${key}"]`);
      await firstOrder(page, level);
      for (const [word, guess] of Object.entries(level.plans['vector-off'].twins!)) await choose(page, `twin-${word}`, guess);
      await choose(page, 'reader', 'vector');
      await page.mouse.move(5, 5);
      await scrollScene(page, 'top');
      await shot(page, `M07-22-${name}-twins-compare`);
      await done(page);
    }
  };

  // 第 8 关：没有诊断车间，过一遍
  groups['M08'] = async () => {
    page = await open('M08');
    await start(page);
    await shot(page, 'M08-01-clues');
    await click(page, '[data-repair="G2"]');
    await choose(page, 'cause', 'G2');
    await scrollScene(page, 'bottom');
    await shot(page, 'M08-02-verified-bottom');
    await done(page);
  };

  // ===== 视觉工位 =====

  /** 相机线回放时不该动的东西：那一句话下面的控制条，和再下面选中的那张图 */
  const CAMERA_STEADY = ['[data-camera-line]', '[data-camera-replay] [data-replay]', '.vision-detail'];

  // 第 1 关：3×3 的框、九个乘积、扫一遍、试产运行落箱、验收批
  groups['V01'] = async () => {
    const level = visionLevel('V01');
    const task = visionTasks(level)[0];
    const scratch = task.data.train.find((p) => p.scratch === 'v')!;
    page = await open('V01');
    await start(page);
    await shot(page, 'V01-01-blank');
    await setKernel(page, level.plans.vertical.kernel!);
    await knob(page, 'threshold', level.plans.vertical.threshold!);
    await click(page, `[data-picture="${scratch.id}"]`);
    await page.mouse.move(5, 5);
    await reveal(page, '[data-detail]');
    await shot(page, 'V01-02-frame-on-scratch');
    // 键盘：聚焦到像素图上，用方向键挪框
    await page.locator('[data-kernel-cell="8"]').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await shot(page, 'V01-03-frame-keyboard');
    await click(page, '[data-action="scan"]');
    await trial(page);
    await reveal(page, '.vision-run');
    await shot(page, 'V01-04-camera-done');
    await knob(page, 'threshold', level.plans['vertical-low'].threshold!);
    await trial(page);
    await click(page, '[data-binned][data-wrong="true"]');
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V01-05-camera-wrongs-picked');
    await submit(page);
    await shot(page, 'V01-06-verdict-fail');
    await goOn(page);
    await click(page, '[data-view="test"]');
    await page.mouse.move(5, 5);
    await scrollScene(page, 'top');
    await shot(page, 'V01-07-test-batch');
    await scrollScene(page, 'bottom');
    await shot(page, 'V01-08-test-batch-bottom');
    await done(page);
  };
  groups['V01-replay'] = async () => {
    const level = visionLevel('V01');
    const scratch = visionTasks(level)[0].data.train.find((p) => p.scratch === 'v')!;
    page = await open('V01', { motion: true });
    await start(page);
    await setKernel(page, level.plans.vertical.kernel!);
    await knob(page, 'threshold', level.plans.vertical.threshold!);
    await click(page, `[data-picture="${scratch.id}"]`);
    // 扫一遍：框一格一格滑
    await click(page, '[data-action="scan"]');
    await pause(page, '[data-scan]');
    await step(page, 30, '[data-scan]');
    await visible(page, 'V01 扫一遍', ['[data-pixels]', '[data-feature-map]', '[data-window]', '[data-scan] [data-replay]']);
    await reveal(page, '[data-detail]');
    await shot(page, 'V01-10-scan-paused');
    await steady(page, 'V01 扫一遍', ['[data-scan] [data-replay]', '[data-picture-verdict]'], 20, '[data-scan]');
    await skip(page, '[data-scan]');
    // 试产运行：照片一张一张过相机。扫一遍的控制条还留着（重放）
    await click(page, '[data-action="trial"]');
    await pause(page, '[data-camera-replay]');
    await step(page, 9, '[data-camera-replay]');
    await visible(page, 'V01 试产运行', ['[data-camera]', '[data-camera-replay] [data-replay]']);
    await reveal(page, '.vision-run');
    await shot(page, 'V01-11-trial-paused');
    await steady(page, 'V01 试产运行', CAMERA_STEADY, 16, '[data-camera-replay]');
    await skip(page, '[data-camera-replay]');
    await scrollScene(page, 'bottom');
    await shot(page, 'V01-12-two-bars-bottom');
    // 送检：场景滚在最下面（刚看完特征图）
    await click(page, '[data-action="submit"]');
    await pause(page, '[data-camera-replay]');
    await visible(page, 'V01 送检后（场景原来滚在最下面）', ['[data-camera]', '[data-camera-replay] [data-replay]']);
    await step(page, 7, '[data-camera-replay]');
    await shot(page, 'V01-13-submit-replay');
    await skip(page, '[data-camera-replay]');
    await page.waitForSelector('[data-verdict]');
    await done(page);
  };

  // 第 2 关第二张订单：学习机的回放
  const toLearner = async (p: Page, level: VisionLevel, motion: boolean) => {
    await choose(p, 'normalize', true);
    await knob(p, 'threshold', level.plans['norm-22'].threshold!);
    await click(p, '[data-action="submit"]');
    if (motion) await skip(p, '[data-camera-replay]');
    await p.waitForSelector('[data-verdict]');
    await goOn(p);
    await start(p);
  };
  groups['V02'] = async () => {
    const level = visionLevel('V02');
    page = await open('V02');
    await start(page);
    await shot(page, 'V02-01-new-light');
    await toLearner(page, level, false);
    await choose(page, 'source', 'learned');
    await page.mouse.move(5, 5);
    await reveal(page, '[data-detail]');
    await shot(page, 'V02-02-learned');
    await done(page);
  };
  groups['V02-replay'] = async () => {
    const LEARN = '[data-learn-replay]';
    const level = visionLevel('V02');
    page = await open('V02', { motion: true });
    await start(page);
    await toLearner(page, level, true);
    await choose(page, 'source', 'learned');
    await pause(page, LEARN);
    await step(page, 8, LEARN);
    await visible(page, 'V02 学习机回放', ['[data-kernel="learned"]', '[data-loss-curve]', `${LEARN} [data-replay]`]);
    await reveal(page, '[data-detail]');
    await shot(page, 'V02-10-learn-paused');
    await steady(page, 'V02 学习机回放', [`${LEARN} [data-replay]`, '[data-pixels]', '[data-loss-curve]', '[data-picture-verdict]'], 20, LEARN);
    await skip(page, LEARN);
    // 三段回放的控制条同时在：学习机（重放）、扫一遍（重放）、相机线（正在放）
    await click(page, '[data-action="scan"]');
    await skip(page, '[data-scan]');
    await click(page, '[data-action="trial"]');
    await pause(page, '[data-camera-replay]');
    await step(page, 5, '[data-camera-replay]');
    await reveal(page, '.vision-run');
    await shot(page, 'V02-11-three-bars-top');
    await scrollScene(page, 'bottom');
    await shot(page, 'V02-12-three-bars-bottom');
    await done(page);
  };

  // 第 3 关：定位也过相机
  groups['V03'] = async () => {
    const level = visionLevel('V03');
    page = await open('V03');
    await start(page);
    await trial(page);
    await shot(page, 'V03-01-camera-vertical-only');
    await click(page, '[data-probe="horizontal"]');
    await knob(page, 'spark', level.plans.reference.spark!);
    await trial(page);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V03-02-reference');
    await done(page);
  };

  // 第 4 关：墙上的“阈值—误检、漏检”图和下面的表
  const tryThresholds = async (p: Page, list: number[]) => {
    for (const t of list) {
      await knob(p, 'threshold', t);
      await trial(p);
    }
  };
  groups['V04'] = async () => {
    const level = visionLevel('V04');
    page = await open('V04');
    await start(page);
    await shot(page, 'V04-01-start');
    await trial(page);
    await tryThresholds(page, [5, 9]);
    await reveal(page, '.vision-run');
    await shot(page, 'V04-02-three-points');
    await tryThresholds(page, [7, 11, 15, 17, 20, 9]);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V04-03-eight-points');
    // 认真的学生会把每个阈值都试一遍：17 对点
    await tryThresholds(page, [4, 6, 8, 10, 12, 14, 16, 18, 19, 9]);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V04-04-all-points');
    await scrollScene(page, 'bottom');
    await shot(page, 'V04-05-all-points-bottom');
    await submit(page);
    await shot(page, 'V04-06-verdict-pass');
    await goOn(page);
    await start(page);
    await knob(page, 'threshold', level.plans['common-best'].threshold!);
    await trial(page);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V04-07-common-order');
    await done(page);
  };
  groups['V04-replay'] = async () => {
    page = await open('V04', { motion: true });
    await start(page);
    await click(page, '[data-action="trial"]');
    await skip(page, '[data-camera-replay]');
    await knob(page, 'threshold', 9);
    await click(page, '[data-action="trial"]');
    await pause(page, '[data-camera-replay]');
    await step(page, 15, '[data-camera-replay]');
    await visible(page, 'V04 试产运行', ['[data-camera]', '[data-camera-replay] [data-replay]', '[data-tradeoff]']);
    await reveal(page, '.vision-run');
    await shot(page, 'V04-10-trial-paused');
    await steady(page, 'V04 试产运行', [...CAMERA_STEADY, '[data-tradeoff]'], 16, '[data-camera-replay]');
    await skip(page, '[data-camera-replay]');
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page, '[data-camera-replay]');
    await visible(page, 'V04 送检后（场景原来滚在最下面）', ['[data-camera]', '[data-camera-replay] [data-replay]']);
    await step(page, 9, '[data-camera-replay]');
    await shot(page, 'V04-11-submit-replay');
    await done(page);
  };
  groups['V04-wide'] = async () => {
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('V04', opts);
      await start(page);
      await shot(page, `V04-20-${name}-start`);
      await trial(page);
      await tryThresholds(page, [5, 7, 9, 11, 15, 17, 20, 9]);
      await page.mouse.move(5, 5);
      await reveal(page, '.vision-run');
      await shot(page, `V04-21-${name}-eight-points`);
      await scrollScene(page, 'bottom');
      await shot(page, `V04-22-${name}-bottom`);
      await done(page);
    }
  };

  // 第 5 关：4×4 的混淆矩阵、四只箱子、切换看哪个探头的特征图
  groups['V05'] = async () => {
    const level = visionLevel('V05');
    const spot = runVision(visionTasks(level)[0], level.plans.reference).train.classRows.find((r) => r.truth === 'spot')!;
    page = await open('V05');
    await start(page);
    await shot(page, 'V05-01-blank');
    await trial(page);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V05-02-blank-bins-matrix');
    await setKernel(page, level.plans['copy-vertical-low'].kernel!);
    await knob(page, 'threshold', level.plans['copy-vertical-low'].threshold!);
    await trial(page);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V05-03-copy-vertical');
    await setKernel(page, level.plans.reference.kernel!);
    await knob(page, 'threshold', level.plans.reference.threshold!);
    await click(page, `[data-picture="${spot.id}"]`);
    await trial(page);
    await page.mouse.move(5, 5);
    await reveal(page, '.vision-run');
    await shot(page, 'V05-04-reference-bins-matrix');
    await reveal(page, '[data-detail]');
    await shot(page, 'V05-05-reference-detail');
    await choose(page, 'probe-view', 'v');
    await page.mouse.move(5, 5);
    await reveal(page, '[data-detail]');
    await shot(page, 'V05-06-probe-view-v');
    await submit(page);
    await shot(page, 'V05-07-verdict-pass');
    await done(page);
  };
  groups['V05-replay'] = async () => {
    page = await open('V05', { motion: true });
    await start(page);
    await click(page, '[data-action="trial"]');
    await pause(page, '[data-camera-replay]');
    await step(page, 21, '[data-camera-replay]');
    await visible(page, 'V05 试产运行', ['[data-camera]', '[data-camera-replay] [data-replay]', '[data-confusion]']);
    await reveal(page, '.vision-run');
    await shot(page, 'V05-10-trial-paused');
    await steady(page, 'V05 试产运行', [...CAMERA_STEADY, '[data-confusion]'], 16, '[data-camera-replay]');
    await skip(page, '[data-camera-replay]');
    await scrollScene(page, 'bottom');
    await click(page, '[data-action="submit"]');
    await pause(page, '[data-camera-replay]');
    await visible(page, 'V05 送检后（场景原来滚在最下面）', ['[data-camera]', '[data-camera-replay] [data-replay]']);
    await step(page, 15, '[data-camera-replay]');
    await shot(page, 'V05-11-submit-replay');
    await done(page);
  };
  groups['V05-wide'] = async () => {
    const level = visionLevel('V05');
    for (const [name, opts] of [
      ['projector', { projector: true }],
      ['1366', SHORT],
    ] as const) {
      page = await open('V05', opts);
      await start(page);
      await shot(page, `V05-20-${name}-blank`);
      await setKernel(page, level.plans['copy-vertical-low'].kernel!);
      await knob(page, 'threshold', level.plans['copy-vertical-low'].threshold!);
      await trial(page);
      await page.mouse.move(5, 5);
      await reveal(page, '.vision-run');
      await shot(page, `V05-21-${name}-bins-matrix`);
      await reveal(page, '[data-detail]');
      await shot(page, `V05-22-${name}-detail`);
      await scrollScene(page, 'bottom');
      await shot(page, `V05-23-${name}-bottom`);
      await done(page);
    }
  };

  const wanted = Object.keys(groups).filter((name) => ONLY.length === 0 || ONLY.some((arg) => name === arg || name.startsWith(`${arg}-`)));
  if (wanted.length === 0) console.log(`没有叫这个名字的组。有这些：${Object.keys(groups).join(' ')}`);
  for (const name of wanted) {
    console.log(`== ${name}`);
    try {
      await groups[name]();
    } catch (e) {
      errors.push(`${name} 这一组没拍完：${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
      const failed = current as Page | null;
      await failed?.screenshot({ path: join(OUT, `${name}-ERROR.png`) }).catch(() => {});
      await failed?.context().close().catch(() => {});
    }
  }

  await browser.close();
  if (notes.length > 0) console.log(`\n量出来的：\n${notes.join('\n')}`);
  if (errors.length > 0) {
    console.error('\n出错了：\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('\n页面没有报错。');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
