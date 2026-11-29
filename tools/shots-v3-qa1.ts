/**
 * 第三版收尾（检查者 qa1）的截图：物流区第 3—6 关、能源站七关、拆机关三关里第三版改过的画面。
 *
 * 用法：先构建、起预览（各用各的目录和端口，见 test-results/v3-qa-rules.md），再
 *   BASE_URL=http://127.0.0.1:4186/ npx tsx tools/shots-v3-qa1.ts [组…] [--size=normal,proj,short]
 * 组：l03 l04 l05 l06 e01 e02 e03 e04 e05 e06 e07 d01 d02 d03 hover；不写就是全部。
 * 尺寸：normal 是 1440×900；proj 是 1440×900 加投影模式；short 是 1366×768。不写时每一组拍它自己默认的那几种
 *   （新关和改得多的关三种都拍，其余只拍 normal）。
 *
 * 图存到 test-results/v3/，文件名是 qa1-<关>-<尺寸>-<序号>-<状态>.png。都是视口大小的截图：看得出什么在屏幕外面。
 * 每拍一张，顺带打印几样要紧的东西在视口里的上下位置（where）：用来判断“回放在不在屏幕里”“回放前后画面跳没跳”。
 * 到达各个状态的点法照 e2e/logistics.spec.ts、e2e/energy.spec.ts、e2e/teardown.spec.ts；要点的格子、方案里的数由内核和关卡文件给。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { gridTasks, handoverRange, neuronTasks, runNeuron, runPlan, type Cell, type GridPlan, type PartRow } from '../src/core';
import { loadEnergyLevels, loadGridLevels, loadNeuronLevels, ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4186/';
const OUT = join(ROOT, 'test-results', 'v3');
mkdirSync(OUT, { recursive: true });

type Size = 'normal' | 'proj' | 'short';
const VIEW: Record<Size, { width: number; height: number }> = {
  normal: { width: 1440, height: 900 },
  proj: { width: 1440, height: 900 },
  short: { width: 1366, height: 768 },
};
const ALL_SIZES: Size[] = ['normal', 'proj', 'short'];

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const courseOf = (id: string) => LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [id] }));

const grid = (id: string) => loadGridLevels().find((l) => l.id === id)!;
const energy = (id: string) => loadEnergyLevels().find((l) => l.id === id)!;
const neuron = (id: string) => loadNeuronLevels().find((l) => l.id === id)!;

/** 接手时该点的那几格：由内核算出来 */
function handoverCells(id: string, taskId: string, plan: GridPlan): Cell[] {
  const task = gridTasks(grid(id)).find((t) => t.id === taskId)!;
  const trace = runPlan(task, plan).search!.trace;
  const range = handoverRange(task.handover, trace.length);
  return range ? trace.slice(range.from, range.to).map((s) => s.cell) : [];
}

/** 试产批里离别的零件最远的那一个：在图上点它，不会点到旁边的 */
function loneRow(rows: readonly PartRow[]): PartRow {
  const gap = (a: PartRow) => Math.min(...rows.filter((b) => b !== a).map((b) => Math.hypot(a.hole - b.hole, a.shaft - b.shaft)));
  return rows.reduce((best, row) => (gap(row) > gap(best) ? row : best));
}

const errors: string[] = [];
let browser: Browser;

async function open(id: string, size: Size, motion = false): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEW[size], reducedMotion: motion ? 'no-preference' : 'reduce', locale: 'zh-CN' });
  // 当作看过开场了：直接进厂区
  await context.addInitScript((key) => window.localStorage.setItem(key, '1'), 'reboot-factory:intro-seen');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`));
  if (size === 'proj') {
    // 投影模式：在厂区的设置对话框里打开，再进关卡
    await page.goto(`${BASE}#/?course=${courseOf(id)}`);
    await page.waitForSelector('[data-page="map"]');
    await page.locator('[data-action="settings"]').click();
    await page.locator('[data-setting="projector"]').setChecked(true);
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.waitForSelector('html[data-projector="true"]');
  }
  await page.goto(`${BASE}#/level/${id}?course=${courseOf(id)}`);
  await page.waitForSelector(`[data-level="${id}"]`);
  return page;
}

const done = (page: Page) => page.context().close();
const click = (page: Page, sel: string) => page.locator(sel).first().click();
const cell = (page: Page, n: Cell) => click(page, `[data-board] [data-cell="${n}"]`);
const begin = async (page: Page) => {
  await click(page, '[data-action="start"]');
  await page.locator('[data-action="start"]').waitFor({ state: 'hidden' });
};
const goOn = async (page: Page) => {
  await click(page, '[data-action="continue"]');
  await page.locator('[data-verdict]').waitFor({ state: 'detached' });
};
const choose = (page: Page, name: string, value: string | number | boolean) => click(page, `[data-choice="${name}"][data-value="${value}"]`);
const setKnob = (page: Page, name: string, value: number) => page.locator(`[data-knob-input="${name}"]`).fill(String(value));
/** 送检，等验收结果出来（关掉动画时回放直接到结尾） */
const send = async (page: Page) => {
  await click(page, '[data-action="submit"]');
  await page.waitForSelector('[data-verdict]');
};
/** 回放的控制条：暂停，再单步走几下 */
const pause = async (page: Page, scope = '[data-replay]') => {
  await page.waitForSelector(scope);
  await page.locator(scope).getByRole('button', { name: '暂停' }).click();
};
const stepBy = async (page: Page, n: number, scope = '[data-replay]') => {
  for (let i = 0; i < n; i++) await page.locator(scope).getByRole('button', { name: '单步' }).click();
};
/** 等画面不再动：一格一格跳的小动画放完，师傅那句一个字一个字打出来的话打完 */
async function rest(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  const said = () => page.evaluate(() => document.querySelector('.hud .speech')?.textContent ?? '');
  let before = await said();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(110);
    const now = await said();
    if (now === before) return;
    before = now;
  }
}

/** 几样东西在视口里的上下位置；out 表示有一部分（或者整个）在场景那一条的外面，要滚动才看得到 */
async function where(page: Page, name: string, selectors: string[]): Promise<void> {
  const rows = await page.evaluate((sels) => {
    const scroll = document.querySelector('.stage-scroll');
    const view = scroll?.getBoundingClientRect();
    const lines: string[] = [];
    if (scroll && view) lines.push(`场景 ${Math.round(view.top)}–${Math.round(view.bottom)}，滚动 ${Math.round(scroll.scrollTop)}/${Math.round(scroll.scrollHeight - scroll.clientHeight)}`);
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (!el) {
        lines.push(`${sel} 没有`);
        continue;
      }
      const box = el.getBoundingClientRect();
      const lo = view ? view.top : 0;
      const hi = view ? view.bottom : window.innerHeight;
      const seen = Math.max(0, Math.min(box.bottom, hi) - Math.max(box.top, lo));
      const state = box.height === 0 ? '' : seen >= box.height - 1 ? '' : seen <= 0 ? ' out(看不到)' : ` out(露出 ${Math.round((seen / box.height) * 100)}%)`;
      lines.push(`${sel} ${Math.round(box.top)}–${Math.round(box.bottom)}${state}`);
    }
    return lines;
  }, selectors);
  console.log(`  ${name}: ${rows.join('；')}`);
}

async function shot(page: Page, id: string, size: Size, name: string, probe: string[] = []): Promise<void> {
  await rest(page);
  const file = `qa1-${id}-${size}-${name}`;
  await page.screenshot({ path: join(OUT, `${file}.png`) });
  console.log('shot', file);
  if (probe.length > 0) await where(page, name, probe);
}

// ---------- 物流区 ----------

async function l03(size: Size) {
  const id = 'L03';
  const page = await open(id, size);
  await begin(page);
  // 第一张订单：“走到黑”，名单是一摞；接手时点错一格
  await click(page, '[data-chip="dfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '01-handover-dfs', ['[data-board]', '[data-open-list]', '[data-replay]']);
  await click(page, '[data-board] [data-kind="goal"]');
  await shot(page, id, size, '02-handover-wrong');
  for (const c of handoverCells(id, 'main', { chip: { type: 'dfs' } })) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '03-dfs-done', ['[data-board]', '[data-open-list]', '[data-replay]']);
  await send(page);
  await goOn(page);
  // 第二张订单：进来时“走到黑”先跑了一遍；换“铺开找”，接手（名单是一队）
  await begin(page);
  await click(page, '[data-chip="bfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '04-handover-bfs', ['[data-board]', '[data-open-list]', '[data-replay]']);
  for (const c of handoverCells(id, 'short', { chip: { type: 'bfs' } })) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await send(page);
  await goOn(page);
  // 第三张订单：给“走到黑”出题，摆障碍
  await shot(page, id, size, '05-snare-briefing');
  await begin(page);
  await shot(page, id, size, '06-snare-empty', ['[data-board]', '[data-walls]', '[data-action="clear-walls"]']);
  for (const c of grid(id).plans.three.walls!) await cell(page, c);
  await shot(page, id, size, '07-snare-three-walls');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '08-snare-ran', ['[data-board]', '[data-open-list]', '[data-replay]', '[data-runs]']);
  // 摆满了再点一格
  await cell(page, 0);
  await cell(page, 8);
  await shot(page, id, size, '09-snare-full');
  await done(page);

  // 打开动画：回放放到一半（还没到接手的地方）名单的样子
  const live = await open(id, size, true);
  await begin(live);
  await click(live, '[data-chip="bfs"]');
  await click(live, '[data-action="run"]');
  await live.waitForSelector('[data-replay][data-held="yes"]');
  for (const c of handoverCells(id, 'main', { chip: { type: 'bfs' } })) await cell(live, c);
  await pause(live);
  await stepBy(live, 6);
  await shot(live, id, size, '10-replay-bfs-mid', ['[data-board]', '[data-open-list]', '[data-replay]']);
  await done(live);
}

async function l04(size: Size) {
  const id = 'L04';
  const page = await open(id, size);
  await begin(page);
  await click(page, '[data-chip="greedy"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '01-handover-greedy', ['[data-board]', '[data-open-list]', '[data-replay]']);
  // 点一个估计更远的：师傅说明原因
  const task = gridTasks(grid(id))[0];
  const trace = runPlan(task, { chip: { type: 'greedy' } }).search!.trace;
  await cell(page, trace[task.handover!.after].open!.at(-1)!.cell);
  await shot(page, id, size, '02-handover-wrong');
  for (const c of handoverCells(id, 'main', { chip: { type: 'greedy' } })) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '03-greedy-done');
  await send(page);
  await goOn(page);
  // 第二张订单：出题，摆障碍
  await begin(page);
  for (const c of grid(id).plans.eight.walls!) await cell(page, c);
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '04-trap-eight-walls', ['[data-board]', '[data-open-list]', '[data-replay]']);
  await done(page);
}

async function l05(size: Size) {
  const id = 'L05';
  const page = await open(id, size);
  await begin(page);
  await shot(page, id, size, '01-knobs-none', ['[data-knob="take"]', '[data-knob="score"]', '[data-composed]', '[data-action="run"]']);
  await click(page, '[data-take="min"]');
  await shot(page, id, size, '02-min-no-score', ['[data-composed]']);
  await click(page, '[data-take="first"]');
  await shot(page, id, size, '03-first-score-idle', ['[data-knob-idle]', '[data-composed]']);
  // 只看已花：接手时名单和格子上只写已花的时间
  await click(page, '[data-take="min"]');
  await click(page, '[data-score="g"]');
  await shot(page, id, size, '04-spent-composed', ['[data-composed]']);
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '05-spent-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
  for (const c of handoverCells(id, 'main', grid(id).plans.spent)) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  // 两头都算：箱子上写着 已花+估计=合计
  await click(page, '[data-score="sum"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '06-astar-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
  for (const c of handoverCells(id, 'main', grid(id).plans.astar)) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  // 另外三种也跑一遍：“跑过的方案”里五行
  for (const [take, score, plan] of [
    ['first', null, 'bfs'],
    ['last', null, 'dfs'],
    ['min', 'h', 'greedy'],
  ] as const) {
    await click(page, `[data-take="${take}"]`);
    if (score) await click(page, `[data-score="${score}"]`);
    await click(page, '[data-action="run"]');
    await page.waitForSelector('[data-replay][data-held="yes"]');
    if (plan === 'dfs') await shot(page, id, size, '07-dfs-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
    if (plan === 'greedy') await shot(page, id, size, '08-greedy-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
    for (const c of handoverCells(id, 'main', grid(id).plans[plan])) await cell(page, c);
    await page.waitForSelector('[data-summary]');
  }
  await shot(page, id, size, '09-five-runs', ['[data-runs]', '[data-composed]']);
  await click(page, '[data-score="sum"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await send(page);
  await shot(page, id, size, '10-verdict');
  await done(page);

  // 打开动画：回放放到一半
  const live = await open(id, size, true);
  await begin(live);
  await click(live, '[data-take="min"]');
  await click(live, '[data-score="sum"]');
  await click(live, '[data-action="run"]');
  await live.waitForSelector('[data-replay][data-held="yes"]');
  for (const c of handoverCells(id, 'main', grid(id).plans.astar)) await cell(live, c);
  await pause(live);
  await stepBy(live, 5);
  await shot(live, id, size, '11-replay-astar-mid', ['[data-board]', '[data-open-list]', '[data-replay]']);
  await done(live);
}

async function l06(size: Size) {
  const id = 'L06';
  const level = grid(id);
  const page = await open(id, size);
  await begin(page);
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '01-bfs-first', ['[data-board]', '[data-open-list]', '[data-replay]']);
  // 两头都算，按平地估：接手时箱子上写 已花+估计=合计
  await click(page, '[data-chip="astar"]');
  await shot(page, id, size, '02-astar-heuristics');
  await click(page, '[data-heuristic="manhattan"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '03-astar-flat-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
  for (const c of handoverCells(id, 'main', level.plans['astar-flat'])) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '04-astar-flat-done', ['[data-runs]']);
  await send(page);
  await goOn(page);
  // 急单：按油污估
  await begin(page);
  await click(page, '[data-chip="astar"]');
  await click(page, '[data-heuristic="manhattanOil"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, id, size, '05-rush-oil-handover', ['[data-board]', '[data-open-list]', '[data-replay]']);
  for (const c of handoverCells(id, 'rush', level.plans['astar-oil'])) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await send(page);
  await goOn(page);
  // 第三张订单：给“铺开找”出题，倒油污
  await shot(page, id, size, '06-spill-briefing');
  await begin(page);
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '07-spill-clean', ['[data-board]', '[data-oils]', '[data-action="clear-oils"]', '[data-action="submit"]']);
  for (const c of level.plans['spill-three'].oils!) await cell(page, c);
  await shot(page, id, size, '08-spill-three-poured', ['[data-oils]', '[data-action="clear-oils"]']);
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, id, size, '09-spill-three-ran', ['[data-board]', '[data-open-list]', '[data-runs]']);
  // 倒满六格，再点一格；起点上不能倒
  for (const c of [36, 34, 35]) await cell(page, c);
  await shot(page, id, size, '10-spill-six', ['[data-oils]']);
  await cell(page, 40);
  await shot(page, id, size, '11-spill-full-notice');
  await click(page, '[data-action="clear-oils"]');
  await shot(page, id, size, '12-spill-cleared', ['[data-oils]']);
  for (const c of level.plans['spill-three'].oils!) await cell(page, c);
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await send(page);
  await shot(page, id, size, '13-spill-verdict');
  await goOn(page);
  await shot(page, id, size, '14-rate', ['[data-debrief]', '[data-board]']);
  await done(page);
}

// ---------- 能源站 ----------

const ENERGY_PROBE = ['.zone', '[data-bowl]', '[data-power-room]', '.plot-board', '.breakers', '[data-replay]', '.hud'];

/** 拖图上的一个把手：往上（dy 为负）或往下 */
async function drag(page: Page, handle: string, dy: number) {
  const box = (await page.locator(`[data-handle="${handle}"]`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 6 });
  await page.mouse.up();
}

async function e01(size: Size) {
  const id = 'E01';
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-start', ENERGY_PROBE);
  await drag(page, 'level', -70);
  await page.locator('[data-breaker]').nth(3).hover();
  await shot(page, id, size, '02-dragged-hover', ENERGY_PROBE);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 17);
  await shot(page, id, size, '03-replay-mid', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '04-verdict');
  await done(page);
}

async function e02(size: Size) {
  const id = 'E02';
  const page = await open(id, size, true);
  await begin(page);
  await drag(page, 'right', -90);
  await shot(page, id, size, '01-dragged', ENERGY_PROBE);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 9);
  await shot(page, id, size, '02-replay-ok', ENERGY_PROBE);
  await stepBy(page, 20);
  await shot(page, id, size, '03-replay-later', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await click(page, '[data-view="test"]');
  await shot(page, id, size, '04-view-test', ENERGY_PROBE);
  await click(page, '[data-action="toggle-table"]');
  await shot(page, id, size, '05-table');
  await done(page);
}

async function e03(size: Size) {
  const id = 'E03';
  const level = energy(id);
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-start-locked', [...ENERGY_PROBE, '[data-action="autofit"]']);
  // 进来时那条水平线原样交上去：不算
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await shot(page, id, size, '02-flat-not-counted');
  // 自己拉一条：先拖，再把数对齐到参考的那条马虎的线
  await drag(page, 'right', -60);
  await setKnob(page, 'slope', level.plans.rough.slope!);
  await setKnob(page, 'intercept', level.plans.rough.intercept!);
  await shot(page, id, size, '03-own-line', ENERGY_PROBE);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 13);
  await shot(page, id, size, '04-own-line-replay', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '05-own-line-verdict');
  await goOn(page);
  await shot(page, id, size, '06-staked', ['[data-action="autofit"]']);
  // 一键校准：灰色虚线是自己交的线，看板上多一张两行的对照表
  await click(page, '[data-action="autofit"]');
  await shot(page, id, size, '07-auto-ghost', [...ENERGY_PROBE, '[data-compare-lines]', '[data-ghost-key]', '[data-constraints]']);
  await page.locator('[data-breaker]').nth(5).hover();
  await shot(page, id, size, '08-auto-ghost-hover');
  await page.mouse.move(5, 5);
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await shot(page, id, size, '09-rate', ['[data-debrief]', '.plot-board']);
  await done(page);
}

async function e04(size: Size) {
  const id = 'E04';
  const page = await open(id, size);
  await begin(page);
  await shot(page, id, size, '01-start', [...ENERGY_PROBE, '[data-action="step"]']);
  // 合适的步长：走三步
  await choose(page, 'rate', 0.3);
  for (let i = 0; i < 3; i++) await click(page, '[data-action="step"]');
  await shot(page, id, size, '02-steady-3', [...ENERGY_PROBE, '[data-action="step"]', '[data-path]']);
  // 步长偏大：冲到对面又回来
  await choose(page, 'rate', 0.9);
  for (let i = 0; i < 3; i++) await click(page, '[data-action="step"]');
  await shot(page, id, size, '03-bouncy-3', ENERGY_PROBE);
  // 步长太大：越冲越高，小车冲出画面
  await choose(page, 'rate', 1.1);
  for (let i = 0; i < 2; i++) await click(page, '[data-action="step"]');
  await shot(page, id, size, '04-wild-2', ENERGY_PROBE);
  for (let i = 0; i < 2; i++) await click(page, '[data-action="step"]');
  await shot(page, id, size, '05-wild-4', ENERGY_PROBE);
  await click(page, '[data-action="step-all"]');
  await shot(page, id, size, '06-wild-out', [...ENERGY_PROBE, '[data-cart-out]', '[data-line-off]', '[data-path]']);
  // 步长太小：十步还离槽底很远
  await choose(page, 'rate', 0.02);
  await click(page, '[data-action="step-all"]');
  await shot(page, id, size, '07-tiny-10', ENERGY_PROBE);
  // 通过
  await choose(page, 'rate', 0.3);
  for (let i = 0; i < 6; i++) await click(page, '[data-action="step"]');
  await page.locator('[data-breaker]').nth(4).hover();
  await shot(page, id, size, '08-steady-6-hover', ENERGY_PROBE);
  await page.mouse.move(5, 5);
  await send(page);
  await shot(page, id, size, '09-verdict');
  await goOn(page);
  await shot(page, id, size, '10-rate', ['[data-debrief]', '[data-bowl]', '.plot-board']);
  await done(page);
}

async function e05(size: Size) {
  const id = 'E05';
  const page = await open(id, size, true);
  await begin(page);
  await page.locator('[data-meter="speed"]').check();
  await shot(page, id, size, '01-two-meters', [...ENERGY_PROBE, '[data-weights]']);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 21);
  await shot(page, id, size, '02-replay-mid', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '03-verdict');
  await done(page);
}

async function e06(size: Size) {
  const id = 'E06';
  const level = energy(id);
  const [outlier, decoy] = level.plans['pick-both'].exclude!;
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-none-aside', [...ENERGY_PROBE, '[data-no-aside]', '[data-action="clear-aside"]', '.aside-meter']);
  // 放一个正常班次到一边：看板上多出“含、不含”两行
  await click(page, `[data-breaker="${decoy}"]`);
  await page.mouse.move(5, 5);
  await shot(page, id, size, '02-one-aside', [...ENERGY_PROBE, '[data-kept-stats]', '[data-constraints]', '.aside-meter']);
  // 再放那个异常班次；第三个放不进去
  await click(page, `[data-breaker="${outlier}"]`);
  await click(page, '[data-breaker="a05"]');
  await shot(page, id, size, '03-two-aside-full', [...ENERGY_PROBE, '.aside-meter']);
  // 只留异常班次
  await click(page, `[data-breaker="${decoy}"]`);
  await page.mouse.move(5, 5);
  await shot(page, id, size, '04-outlier-aside', [...ENERGY_PROBE, '[data-kept-stats]']);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 14);
  await shot(page, id, size, '05-replay-mid', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  // 第二张订单：沿用放到一边的班次，加安全余量
  await begin(page);
  await setKnob(page, 'margin', level.plans['by-history'].margin!);
  await shot(page, id, size, '06-margin', [...ENERGY_PROBE, '[data-aside-trips]', '[data-kept-stats]', '[data-constraints]']);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 10);
  await shot(page, id, size, '07-margin-replay', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await shot(page, id, size, '08-rate', ['[data-debrief]', '.plot-board']);
  await done(page);
}

async function e07(size: Size) {
  const id = 'E07';
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-must-guess', [...ENERGY_PROBE, '[data-choice="guess"]']);
  // 没猜就送检：师傅拦一下
  await click(page, '[data-action="submit"]');
  await shot(page, id, size, '02-guess-first-notice');
  await choose(page, 'guess', 'half');
  await shot(page, id, size, '03-guessed', ENERGY_PROBE);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 18);
  await shot(page, id, size, '04-replay-trips', ENERGY_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '05-verdict');
  await goOn(page);
  // 开过工了：说猜中没有
  await shot(page, id, size, '06-guess-result', [...ENERGY_PROBE, '[data-guess-result]', '[data-constraints]']);
  await click(page, '[data-view="test"]');
  await shot(page, id, size, '07-view-test', ENERGY_PROBE);
  await click(page, '[data-view="train"]');
  await choose(page, 'scope', 'range');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  // 第二张订单：三种数据可选
  await begin(page);
  await choose(page, 'source', 'new');
  await choose(page, 'scope', 'all');
  await shot(page, id, size, '08-recalibrate', ENERGY_PROBE);
  await done(page);

  // 另一条路：猜了，但交的不是“照样预估”。这句话只在验收结果后面的看板上出现（通过之后就换下一张订单了）
  const other = await open(id, size);
  await begin(other);
  await choose(other, 'guess', 'few');
  await choose(other, 'scope', 'range');
  await send(other);
  await shot(other, id, size, '09-guess-unverified', ['[data-guess-result]']);
  await done(other);
}

// ---------- 拆机关 ----------

const BENCH_PROBE = ['.zone', '[data-return]', '[data-replay]', '.nr-bench', '.nr-bench-units', '.nr-bench-plot', '[data-scatter]', '.hud'];

async function setGate(page: Page, id: string, gate: readonly number[]) {
  await choose(page, `w1-${id}`, gate[0]);
  await choose(page, `w2-${id}`, gate[1]);
  await setKnob(page, `bias-${id}`, gate[2]);
}

async function d01(size: Size) {
  const id = 'D01';
  const level = neuron(id);
  const tasks = neuronTasks(level);
  const ref = level.plans.reference.gate!;
  const one = loneRow(runNeuron(tasks[0], level.plans.reference).train.rows);
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-plain', BENCH_PROBE);
  // 普通闸门送检：生产线出现在工作台上方
  await click(page, '[data-action="submit"]');
  await pause(page);
  await shot(page, id, size, '02-plain-replay-start', BENCH_PROBE);
  await stepBy(page, 10);
  await shot(page, id, size, '03-plain-replay-mid', BENCH_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '04-plain-verdict', BENCH_PROBE);
  await goOn(page);
  await shot(page, id, size, '05-plain-after', BENCH_PROBE);
  // 拆开软闸门，选一个零件“拆开看”
  await choose(page, 'unit', 'soft');
  await setGate(page, 'gate', ref);
  await shot(page, id, size, '06-soft', BENCH_PROBE);
  await click(page, `[data-scatter] [data-point="${one.id}"]`);
  await shot(page, id, size, '07-soft-flow', [...BENCH_PROBE, '[data-flow="gate"]', '.nr-pick']);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 7);
  await shot(page, id, size, '08-soft-replay-mid', [...BENCH_PROBE, '[data-flow="gate"]']);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  // 第二张订单：平滑输出，送复核；灯半亮
  await begin(page);
  await choose(page, 'smooth', true);
  await choose(page, 'band', level.plans['smooth-ref'].band!);
  const unsure = runNeuron(tasks[1], level.plans['smooth-ref']).train.rows.find((r) => r.verdict === 'review')!;
  await page.locator('[data-part-select]').selectOption(unsure.id);
  await shot(page, id, size, '09-smooth-dim', [...BENCH_PROBE, '[data-flow="gate"]']);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 16);
  await shot(page, id, size, '10-smooth-replay-mid', BENCH_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '11-smooth-verdict');
  await goOn(page);
  await shot(page, id, size, '12-rate', ['[data-debrief]', '.nr-bench', '[data-return]']);
  await page.locator('[data-return]').scrollIntoViewIfNeeded();
  await shot(page, id, size, '13-rate-line', ['.nr-bench', '[data-return]']);
  await done(page);
}

async function d02(size: Size) {
  const id = 'D02';
  const level = neuron(id);
  const ref = level.plans.reference;
  const one = loneRow(runNeuron(neuronTasks(level)[0], ref).train.rows);
  const page = await open(id, size, true);
  await begin(page);
  await shot(page, id, size, '01-blank', BENCH_PROBE);
  await setGate(page, 'h1', ref.h1!);
  await setGate(page, 'h2', ref.h2!);
  await setGate(page, 'out', ref.out!);
  await shot(page, id, size, '02-reference', BENCH_PROBE);
  // 拆开看：三台机器上各有一块算式
  await click(page, `[data-scatter] [data-point="${one.id}"]`);
  await shot(page, id, size, '03-flow-top', [...BENCH_PROBE, '[data-flow="h1"]', '[data-flow="h2"]', '[data-flow="out"]']);
  await page.locator('[data-flow="out"]').scrollIntoViewIfNeeded();
  await shot(page, id, size, '04-flow-bottom', [...BENCH_PROBE, '[data-flow="h1"]', '[data-flow="h2"]', '[data-flow="out"]']);
  await page.locator('.stage-scroll').evaluate((el) => el.scrollTo({ top: 0 }));
  // 中间闸门的输出：四个角
  await click(page, '[data-space="hidden"]');
  await shot(page, id, size, '05-hidden-corners', [...BENCH_PROBE, '[data-corners]']);
  await choose(page, 'linear', true);
  await shot(page, id, size, '06-hidden-linear', BENCH_PROBE);
  await choose(page, 'linear', false);
  await click(page, '[data-space="input"]');
  // 送检：滚到下面看第三台机器时点送检，生产线在不在屏幕里
  await page.locator('[data-flow="out"]').scrollIntoViewIfNeeded();
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 8);
  await shot(page, id, size, '07-replay-from-scrolled', [...BENCH_PROBE, '[data-flow="out"]']);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await shot(page, id, size, '08-rate', ['[data-debrief]', '.nr-bench', '[data-return]']);
  await done(page);
}

const TRAIN_PROBE = [...BENCH_PROBE, '[data-train-replay]', '[data-gate="h1"]', '[data-gate="h2"]', '[data-gate="out"]', '.nr-loss', '[data-loss-chart]'];

async function d03(size: Size) {
  const id = 'D03';
  const level = neuron(id);
  const { reference, stuck } = level.plans;
  const tasks = neuronTasks(level);
  const one = loneRow(runNeuron(tasks[0], reference).train.rows);
  const page = await open(id, size, true);
  await shot(page, id, size, '00-briefing');
  await begin(page);
  await shot(page, id, size, '01-start', TRAIN_PROBE);
  await choose(page, 'rate', reference.rate!);
  await choose(page, 'start', reference.start!);
  // 开始训练：九个数自己动，线跟着挪，损失曲线一点一点长
  await click(page, '[data-action="train"]');
  await pause(page, '[data-train-replay] [data-replay]');
  await shot(page, id, size, '02-train-start', TRAIN_PROBE);
  await stepBy(page, 9, '[data-train-replay] [data-replay]');
  await shot(page, id, size, '03-train-mid', TRAIN_PROBE);
  await click(page, '[data-train-replay] [data-action="skip"]');
  await page.locator('[data-train-replay]').waitFor({ state: 'detached' });
  await shot(page, id, size, '04-train-250', TRAIN_PROBE);
  // 训练到学会
  for (let e = level.train!.batch; e < reference.epochs!; e += level.train!.batch) {
    await click(page, '[data-action="train"]');
    await click(page, '[data-train-replay] [data-action="skip"]');
    await page.locator('[data-train-replay]').waitFor({ state: 'detached' });
  }
  await shot(page, id, size, '05-learned', TRAIN_PROBE);
  // 拆开看：三台平滑输出的机器
  await click(page, `[data-scatter] [data-point="${one.id}"]`);
  await shot(page, id, size, '06-flow-top', [...TRAIN_PROBE, '[data-flow="h1"]', '[data-flow="h2"]', '[data-flow="out"]']);
  await page.locator('[data-flow="out"]').scrollIntoViewIfNeeded();
  await shot(page, id, size, '07-flow-bottom', [...TRAIN_PROBE, '[data-flow="h1"]', '[data-flow="h2"]', '[data-flow="out"]']);
  await page.locator('.stage-scroll').evaluate((el) => el.scrollTo({ top: 0 }));
  await click(page, '[data-space="hidden"]');
  await shot(page, id, size, '08-hidden', TRAIN_PROBE);
  await click(page, '[data-space="input"]');
  await page.locator('[data-part-select]').selectOption('');
  // 送检：装回生产线
  await click(page, '[data-action="submit"]');
  await pause(page);
  await stepBy(page, 8);
  await shot(page, id, size, '09-return-replay', TRAIN_PROBE);
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, id, size, '10-verdict');
  await goOn(page);
  // 第二张订单：步长定死，找一个会卡住的起点
  await shot(page, id, size, '11-trap-briefing');
  await begin(page);
  await choose(page, 'start', stuck.start!);
  await shot(page, id, size, '12-trap-start', TRAIN_PROBE);
  for (let e = 0; e < stuck.epochs!; e += level.train!.batch) {
    await click(page, '[data-action="train"]');
    if (e === level.train!.batch * 2) {
      await pause(page, '[data-train-replay] [data-replay]');
      await stepBy(page, 12, '[data-train-replay] [data-replay]');
      await shot(page, id, size, '13-trap-train-mid', TRAIN_PROBE);
    }
    await click(page, '[data-train-replay] [data-action="skip"]');
    await page.locator('[data-train-replay]').waitFor({ state: 'detached' });
  }
  await shot(page, id, size, '14-trap-stuck', TRAIN_PROBE);
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await shot(page, id, size, '15-rate', ['[data-debrief]', '.nr-bench', '[data-return]']);
  await done(page);

  // 步长太大：线来回乱跳
  const big = await open(id, size);
  await begin(big);
  await choose(big, 'rate', level.plans.big.rate!);
  for (let i = 0; i < 3; i++) await click(big, '[data-action="train"]');
  await shot(big, id, size, '16-big-rate', TRAIN_PROBE);
  await done(big);
}

// ---------- 共用的 .hud-tab：悬停 ----------

async function hover(size: Size) {
  const clip = async (page: Page, name: string, sel: string, pad = 14) => {
    const box = (await page.locator(sel).first().boundingBox())!;
    await page.screenshot({
      path: join(OUT, `qa1-hover-${size}-${name}.png`),
      clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + 2 * pad, height: box.height + 2 * pad },
    });
    console.log('shot', `qa1-hover-${size}-${name}`);
  };
  // 能源站第 4 关的步长：一排档位，按下的一档是黄底
  let page = await open('E04', size);
  await begin(page);
  await choose(page, 'rate', 0.3);
  await page.locator('[data-choice="rate"][data-value="0.9"]').hover();
  await shot(page, 'hover', size, '01-e04-rate');
  await clip(page, '01-e04-rate-zoom', 'fieldset.dial');
  await page.locator('[data-choice="rate"][data-value="0.9"]').focus();
  await page.mouse.move(5, 5);
  await clip(page, '02-e04-rate-focus-zoom', 'fieldset.dial');
  await done(page);
  // 拆机关第 2 关：“看图”的两个页签和权重的档位
  page = await open('D02', size);
  await begin(page);
  await page.locator('[data-space="hidden"]').hover();
  await clip(page, '03-d02-space-zoom', '.hud-batches');
  await page.locator('[data-choice="w1-h1"][data-value="2"]').hover();
  await clip(page, '04-d02-weight-zoom', '[data-gate="h1"] .deck-row');
  await done(page);
  // 能源站第 2 关送检之后：“班次”的两个页签；回放控制条的速度键（它不是 .hud-tab，一并看一眼）
  page = await open('E02', size, true);
  await begin(page);
  await click(page, '[data-action="submit"]');
  await pause(page);
  await page.locator('[data-speed="2"]').hover();
  await clip(page, '05-e02-replay-speed-zoom', '[data-replay]');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await goOn(page);
  await page.locator('[data-view="test"]').hover();
  await clip(page, '06-e02-batches-zoom', '.hud-batches');
  await done(page);
  // 物流区第 7 关的贴纸档位（另一个车间也用同一条规则）
  page = await open('L07', size);
  await begin(page);
  await page.locator('[data-sticker]').nth(1).hover();
  await clip(page, '07-l07-sticker-zoom', '.hud-deck');
  await done(page);
}

// ---------- 入口 ----------

const GROUPS: Record<string, { run(size: Size): Promise<void>; sizes: Size[] }> = {
  l03: { run: l03, sizes: ['normal'] },
  l04: { run: l04, sizes: ['normal'] },
  l05: { run: l05, sizes: ALL_SIZES },
  l06: { run: l06, sizes: ALL_SIZES },
  e01: { run: e01, sizes: ['normal'] },
  e02: { run: e02, sizes: ['normal'] },
  e03: { run: e03, sizes: ALL_SIZES },
  e04: { run: e04, sizes: ALL_SIZES },
  e05: { run: e05, sizes: ['normal'] },
  e06: { run: e06, sizes: ALL_SIZES },
  e07: { run: e07, sizes: ALL_SIZES },
  d01: { run: d01, sizes: ['normal'] },
  d02: { run: d02, sizes: ['normal'] },
  d03: { run: d03, sizes: ALL_SIZES },
  hover: { run: hover, sizes: ['normal'] },
};

async function main() {
  const args = process.argv.slice(2);
  const sizeArg = args.find((a) => a.startsWith('--size='))?.slice('--size='.length);
  const only = sizeArg ? (sizeArg.split(',').filter((s) => (ALL_SIZES as string[]).includes(s)) as Size[]) : null;
  const names = args.filter((a) => !a.startsWith('--'));
  const picked = names.length > 0 ? names : Object.keys(GROUPS);
  const unknown = picked.filter((n) => !GROUPS[n]);
  if (unknown.length > 0) throw new Error(`没有这一组：${unknown.join('、')}。可以写的：${Object.keys(GROUPS).join(' ')}`);

  browser = await chromium.launch({ channel: 'msedge' });
  for (const name of picked) {
    for (const size of only ?? GROUPS[name].sizes) {
      console.log(`== ${name} ${size}`);
      try {
        await GROUPS[name].run(size);
      } catch (e) {
        // 一组走不下去（例如改版式时弄丢了什么）：记下来，接着拍别的
        errors.push(`${name} ${size}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
        for (const context of browser.contexts()) await context.close();
      }
    }
  }
  await browser.close();
  if (errors.length > 0) {
    console.error('出错了：\n' + errors.join('\n'));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
