/**
 * 第三版样品的截图：物流区第 3 关（待探查名单、接手几步、出题订单），能源站第 2 关（配电房、开工回放、拖线）。
 * 用法：先让页面跑起来（npm run dev 或 npm run serve），再
 *   BASE_URL=http://127.0.0.1:5199/ npx tsx tools/shots-v3.ts [l03|e02]
 * 图存到 test-results/v3/。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import LZString from 'lz-string';
import { gridTasks, handoverRange, runPlan, type Cell, type GridPlan } from '../src/core';
import { loadGridLevels, ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = join(ROOT, 'test-results', 'v3');
mkdirSync(OUT, { recursive: true });

/** 只开放这一关的课程码，这样不用从第 1 关打起 */
const courseOf = (id: string) => LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name: '', open: [id] }));

/** 接手时该点的那几格：由内核算出来 */
function handoverCells(id: string, taskId: string, plan: GridPlan): Cell[] {
  const level = loadGridLevels().find((l) => l.id === id)!;
  const task = gridTasks(level).find((t) => t.id === taskId)!;
  const trace = runPlan(task, plan).search!.trace;
  const range = handoverRange(task.handover, trace.length);
  return range ? trace.slice(range.from, range.to).map((s) => s.cell) : [];
}

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors: string[] = [];
  const open = async (id: string, opts: { width?: number; height?: number; motion?: boolean } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 }, reducedMotion: opts.motion ? 'no-preference' : 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`));
    await page.goto(`${BASE}#/level/${id}?course=${courseOf(id)}`);
    await page.waitForSelector(`[data-level="${id}"]`);
    return page;
  };
  const shot = async (page: Page, name: string) => {
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log('shot', name);
  };
  const click = (page: Page, sel: string) => page.locator(sel).first().click();
  const cell = (page: Page, n: Cell) => click(page, `[data-board] [data-cell="${n}"]`);
  const done = (page: Page) => page.context().close();

  const which = process.argv[2] ?? 'all';
  let page: Page;
  if (which === 'all' || which === 'l03') {
  // 第 3 关第一张订单：选“铺开找”，运行，停在接手的地方
  page = await open('L03');
  await click(page, '[data-action="start"]');
  await click(page, '[data-chip="bfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, 'L03-01-handover-bfs');
  // 故意点错一格（终点还远着），再照规矩点完
  await click(page, '[data-board] [data-kind="goal"]');
  await shot(page, 'L03-02-handover-wrong');
  for (const c of handoverCells('L03', 'main', { chip: { type: 'bfs' } })) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await shot(page, 'L03-03-bfs-done');

  // 换“走到黑”：名单是一摞
  await click(page, '[data-chip="dfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, 'L03-04-handover-dfs');
  for (const c of handoverCells('L03', 'main', { chip: { type: 'dfs' } })) await cell(page, c);
  await page.waitForSelector('[data-summary]');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="continue"]');

  // 第二张订单：换“铺开找”，这一关里已经接手过它了，一路放完
  await click(page, '[data-action="start"]');
  await click(page, '[data-chip="bfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await click(page, '[data-action="submit"]');
  await click(page, '[data-action="continue"]');

  // 第三张订单：给“走到黑”出题
  await shot(page, 'L03-05-snare-briefing');
  await click(page, '[data-action="start"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, 'L03-06-snare-none');
  for (const c of [26, 34]) await cell(page, c);
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot(page, 'L03-07-snare-two');
  await click(page, '[data-action="submit"]');
  await shot(page, 'L03-08-snare-verdict');
  await done(page);

  // 打开动画：回放放到一半时名单的样子（走到黑）
  page = await open('L03', { motion: true, width: 1366, height: 768 });
  await click(page, '[data-action="start"]');
  await click(page, '[data-chip="dfs"]');
  await click(page, '[data-action="run"]');
  await page.waitForSelector('[data-replay][data-held="yes"]');
  await shot(page, 'L03-09-1366-handover');
  await done(page);
  }

  if (which === 'all' || which === 'e02') {

  // ---------- 能源站第 2 关：配电房、开工回放、拖线 ----------
  page = await open('E02', { motion: true });
  await click(page, '[data-action="start"]');
  await page.locator('[data-breaker]').nth(4).hover();
  await shot(page, 'E02-01-edit-hover');
  // 拖线的右端：往上拉
  const right = page.locator('[data-handle="right"]');
  const box = (await right.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 90, { steps: 6 });
  await page.mouse.up();
  await shot(page, 'E02-02-dragged');
  await click(page, '[data-action="submit"]');
  await page.waitForSelector('[data-replay]');
  await page.locator('[data-replay]').getByRole('button', { name: '暂停' }).click();
  for (let i = 0; i < 9; i++) await page.locator('[data-replay]').getByRole('button', { name: '单步' }).click();
  await shot(page, 'E02-03-replay');
  await click(page, '[data-action="skip"]');
  await page.waitForSelector('[data-verdict]');
  await shot(page, 'E02-04-verdict');
  await done(page);
  }

  await browser.close();
  if (errors.length > 0) {
    console.error('页面报错：\n' + errors.join('\n'));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
