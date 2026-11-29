import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { betHit, buildDemos, metricValue, parseRepairLevel, repairTasks, runRepair, type Level, type RunResult } from '../src/core';
import { gridTasks, handoverRange, parseGridLevel, runPlan, type GridPlan } from '../src/core';
import {
  closeSettings,
  continueAfterVerdict,
  courseHash,
  expectPhase,
  kernelRun,
  levelCard,
  loadDataset,
  loadLevel,
  nodes,
  openMap,
  openNode,
  openOnly,
  openSettings,
  pickBet,
  place,
  ROOT,
  run,
  setDepth,
  setGateThreshold,
  setSetting,
  solveLab,
  start,
  submit,
  tap,
  test,
  train,
} from './helpers';

/**
 * 可访问性的自动检查：用 axe 按 WCAG 2.1 A、AA 两级的规则扫描主要页面和对话框。
 * 自动检查只能发现一部分问题（对比度、名称、角色、标签等）；
 * “只用键盘能完成”由 quality.spec.ts 的 keyboard 项目保证，“投影上看得清”要人去看。
 */

async function scan(page: Page, where: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const found = results.violations.map(
    (v) =>
      `${v.id}（${v.impact ?? '—'}）${v.help}\n` +
      v.nodes
        .slice(0, 6)
        .map((n) => `    ${n.target.join(' ')}\n      ${n.html.slice(0, 160)}\n      ${(n.failureSummary ?? '').split('\n').slice(1).join(' ').trim().slice(0, 220)}`)
        .join('\n'),
  );
  expect.soft(found, `${where}：不应该有可访问性问题`).toEqual([]);
}

function winningBet(level: Level, result: RunResult): number {
  const value = metricValue(level.bet!.metric, result);
  return level.bet!.ranges.findIndex((_, i) => betHit(level, i, value));
}

test('工厂地图、设置、术语手册、提示页', async ({ page }) => {
  await openMap(page);
  await scan(page, '工厂地图');

  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await scan(page, '设置（教师模式，含课程链接）');
  await tap(page.locator('[data-action="reset"]'));
  await scan(page, '重置进度的确认');
  await tap(page.getByRole('button', { name: '取消' }));
  await setSetting(page, 'teacher', false);
  await closeSettings(page);

  await tap(page.getByRole('button', { name: '术语手册' }));
  await expect(page.locator('[data-page="glossary"]')).toBeVisible();
  await scan(page, '术语手册');

  await page.goto('./#/level/Q05');
  await expect(page.locator('[data-page="notice"]')).toBeVisible();
  await scan(page, '关卡没有解锁的提示页');
});

test('有进度的工厂地图：通关、进行中、未开放三种卡片', async ({ page }) => {
  await page.goto(courseHash(['Q02', 'Q03', 'Q04'], '可访问性检查'));
  await tap(levelCard(page, 'Q02'));
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
  expect(await submit(page)).toBe('pass');
  await continueAfterVerdict(page);
  await tap(page.locator('[data-action="next-level"]'));
  await start(page);
  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await expect(levelCard(page, 'Q03')).toHaveAttribute('data-status', 'started');
  await scan(page, '有进度的工厂地图');
});

test('第 1 关 手动分拣', async ({ page }) => {
  const items = loadDataset('quality-first').batches.sort;
  await openOnly(page, 'Q01');
  await scan(page, '第 1 关 订单');
  await start(page);
  await scan(page, '第 1 关 分拣前');
  for (const item of items) await tap(page.locator(`[data-part="${item.id}"] [data-choice="ship"]`));
  await tap(page.locator('[data-action="check"]'));
  await scan(page, '第 1 关 对照结果');
  await tap(page.locator('[data-action="finish"]'));
  await expectPhase(page, 'Q01', 'rate');
  await scan(page, '第 1 关 讲解');
});

test('第 3 关 搭建、运行、追查、验收、评级', async ({ page }) => {
  await openOnly(page, 'Q03');
  await scan(page, '第 3 关 订单');
  await start(page);
  await scan(page, '第 3 关 空的生产线');

  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await scan(page, '提示');
  await tap(page.getByRole('button', { name: '知道了' }));
  await tap(page.locator('[data-action="import"]'));
  await page.locator('#bp-code').fill('不是蓝图码');
  await tap(page.locator('[data-action="load-blueprint"]'));
  await scan(page, '载入蓝图（报错）');
  await tap(page.getByRole('button', { name: '取消' }));

  await place(page, 'sensor:crack', 'gate');
  // 没搭完就送检：状态行说明缺什么
  await tap(page.locator('[data-action="submit"]'));
  await scan(page, '第 3 关 没搭完');
  await place(page, 'bin:scrap', 'sensor:round', 'gate', 'bin:scrap', 'bin:ship');
  await openNode(page, nodes(page, 'gate').first());
  await scan(page, '第 3 关 闸门设置');

  // 新放的闸门把阈值放在读数中间，一定有错件
  await run(page, 'train');
  await scan(page, '第 3 关 运行结果');
  await tap(page.locator('[data-item][data-wrong="true"]').first());
  await expect(page.locator('[data-trace]')).toBeVisible();
  await scan(page, '第 3 关 追查零件');

  await setGateThreshold(page, 0, 0.8);
  await setGateThreshold(page, 1, 0.05);
  expect(await submit(page)).toBe('pass');
  await scan(page, '验收通过');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q03', 'rate');
  await scan(page, '第 3 关 评级与蓝图码');
});

test('第 4 关 学习机与下注', async ({ page }) => {
  const level = loadLevel('Q04');
  await openOnly(page, 'Q04');
  await start(page);
  await place(page, 'sensor:crack', 'sensor:round', 'sensor:tray', 'learner');
  await scan(page, '第 4 关 学习机没训练');
  await train(page);
  await run(page, 'train');
  await openNode(page, nodes(page, 'learner').first());
  await scan(page, '第 4 关 学到的闸门与对照线');
  await tap(page.locator('[data-action="submit"]'));
  await pickBet(page, winningBet(level, kernelRun(level, level.lines['learner-all'], 'test1', true)));
  await scan(page, '下注');
});

test('第 6 关 精细度曲线', async ({ page }) => {
  await openOnly(page, 'Q06');
  await start(page);
  await setDepth(page, 2);
  await train(page);
  await run(page, 'val');
  await scan(page, '第 6 关 精细度曲线（图）');
  await tap(page.getByRole('button', { name: '看数据表' }));
  await scan(page, '第 6 关 精细度曲线（数据表）');
});

test('第 7 关 演示、没通过的验收、封存的验收批', async ({ page }) => {
  await openOnly(page, 'Q07');
  await start(page);
  await expect(page.locator('[data-cherry]')).toBeVisible();
  await scan(page, '第 7 关 “反复送检”的演示');
  await tap(page.locator('[data-action="demo-done"]'));
  await scan(page, '第 7 关 超出预算');
  await tap(page.locator('[data-node][data-type="sensor"]', { hasText: '粗糙度仪' }));
  await tap(page.locator('[data-inspector]').getByRole('button', { name: /^拆掉/ }));
  await tap(page.locator('[data-node][data-type="sensor"]', { hasText: '称重台' }));
  await tap(page.locator('[data-inspector]').getByRole('button', { name: /^拆掉/ }));
  await train(page);
  expect(await submit(page, 0)).toBe('fail');
  await scan(page, '验收没有通过');
  await continueAfterVerdict(page);
  await tap(page.locator('[data-view="test"]'));
  await scan(page, '第 7 关 封存的验收批');
});

test('第 8 关 打分表、四格表、成本', async ({ page }) => {
  await openOnly(page, 'Q08');
  await start(page);
  await scan(page, '第 8 关 起始生产线');
  await openNode(page, nodes(page, 'band').first());
  await tap(page.locator('[data-cell="1-scrap"]'));
  await scan(page, '第 8 关 三段闸门与四格表');
});

test('第 9 关 停线', async ({ page }) => {
  await openOnly(page, 'Q09');
  await start(page);
  const learnerId = await nodes(page, 'learner').first().getAttribute('data-node');
  await tap(page.locator(`[data-insert="${learnerId}"]`));
  await place(page, 'sensor:recheck');
  await train(page);
  await tap(page.locator('[data-action="submit"]'));
  await pickBet(page, 0);
  await tap(page.locator('[data-action="confirm-submit"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'halted');
  await scan(page, '停线');
});

test('投影模式下的地图和关卡', async ({ page }) => {
  await page.goto(courseHash(['Q08']));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await scan(page, '投影模式 工厂地图');
  await tap(levelCard(page, 'Q08'));
  await start(page);
  await scan(page, '投影模式 第 8 关');
});

// ---------- 物流区 ----------

/** 物流区写了接手的订单：运行之后回放停下，把芯片自己取的那几格点完（格子由内核算出来）。before 在停着的时候执行 */
async function gridHandover(page: Page, id: string, taskId: string, plan: GridPlan, before?: () => Promise<void>): Promise<void> {
  const level = parseGridLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
  const task = gridTasks(level).find((t) => t.id === taskId)!;
  const trace = runPlan(task, plan).search!.trace;
  const range = handoverRange(task.handover, trace.length)!;
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-held', 'yes');
  if (before) await before();
  for (const step of trace.slice(range.from, range.to)) await tap(page.locator(`[data-board] [data-cell="${step.cell}"]`));
  await expect(page.locator('[data-summary]')).toBeVisible();
}

test('物流区 第 2 关 当一回芯片：可以点的地面、点错的说明', async ({ page }) => {
  await openOnly(page, 'L02');
  await scan(page, '物流区 第 2 关 订单');
  await start(page);
  await scan(page, '物流区 第 2 关 可以点的地面');
  await tap(page.locator('[data-board] [data-kind="goal"]'));
  await expect(page.locator('[data-pick-error]')).toBeVisible();
  await scan(page, '物流区 第 2 关 点错的说明');
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await scan(page, '物流区 提示');
});

test('物流区 第 3 关 待探查名单、接手几步', async ({ page }) => {
  await openOnly(page, 'L03');
  await start(page);
  await tap(page.locator('[data-chip="bfs"]'));
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-held', 'yes');
  await scan(page, '物流区 第 3 关 接手：名单排成一队');
  await tap(page.locator('[data-board] [data-kind="goal"]'));
  await expect(page.locator('[data-pick-error]')).toBeVisible();
  await scan(page, '物流区 第 3 关 接手时点错的说明');
  await tap(page.locator('[data-chip="dfs"]'));
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', 'dfs');
  await scan(page, '物流区 第 3 关 接手：名单叠成一摞');
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('能源站 第 2 关 配电房、开工回放', async ({ page }) => {
    await openOnly(page, 'E02');
    await start(page);
    await page.locator('[data-breaker]').first().focus();
    await scan(page, '能源站 第 2 关 配电房：指着一个班次');
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    await tap(controls.getByRole('button', { name: '暂停' }));
    for (let i = 0; i < 6; i++) await tap(controls.getByRole('button', { name: '单步' }));
    await scan(page, '能源站 第 2 关 开工回放放到一半');
  });
});

test('物流区 第 4 关 选芯片、摆障碍、验收、评级', async ({ page }) => {
  await openOnly(page, 'L04');
  await start(page);
  await tap(page.locator('[data-chip="greedy"]'));
  await gridHandover(page, 'L04', 'main', { chip: { type: 'greedy' } }, () => scan(page, '物流区 第 4 关 接手：名单按估计排开'));
  await scan(page, '物流区 第 4 关 运行之后');
  await tap(page.locator('[data-action="submit"]'));
  await scan(page, '物流区 验收通过');
  await tap(page.locator('[data-action="continue"]'));
  await start(page);
  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
  await scan(page, '物流区 验收没有通过');
  await tap(page.locator('[data-action="continue"]'));
  for (const n of [30, 39, 40]) await tap(page.locator(`[data-board] [data-cell="${n}"]`));
  await scan(page, '物流区 第 4 关 摆了障碍');
  await tap(page.locator('[data-action="import"]'));
  await scan(page, '物流区 载入方案');
  await tap(page.getByRole('button', { name: '取消' }));
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '物流区 第 4 关 讲解、评级与蓝图码');
});

test('物流区 第 7 关 奖励贴纸、箭头、分数、讲解', async ({ page }) => {
  await openOnly(page, 'L07');
  await start(page);
  await scan(page, '物流区 第 7 关 贴纸');
  await tap(page.locator('[data-sticker="goal"][data-value="10"]'));
  await tap(page.locator('[data-sticker="bump"][data-value="-10"]'));
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-summary]')).toBeVisible();
  await tap(page.locator('[data-board] [data-kind="start"]'));
  await expect(page.locator('[data-q]')).toBeVisible();
  await scan(page, '物流区 第 7 关 试跑之后');
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  await tap(page.locator('[data-sticker="goal"][data-value="10"]'));
  await tap(page.locator('[data-sticker="bump"][data-value="-10"]'));
  await tap(page.locator('[data-action="run"]'));
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '物流区 第 7 关 讲解与评级');
});

test('物流区 第 8 关 充电桩；第 9 关 禁行区、护栏、试送的每一趟', async ({ page }) => {
  await openOnly(page, 'L08');
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  await scan(page, '物流区 第 8 关 夜班的贴纸');

  await openOnly(page, 'L09');
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  await tap(page.locator('[data-trip="0"]'));
  await scan(page, '物流区 第 9 关 禁行区和试送的每一趟');
  await tap(page.locator('[data-action="submit"]'));
  await scan(page, '物流区 第 9 关 验收没有通过');
  await tap(page.locator('[data-action="continue"]'));
  await tap(page.locator('[data-sticker="zone"][data-value="-10"]'));
  for (let n = 0; n < 6; n++) await tap(page.locator('[data-action="run"]'));
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await start(page);
  await tap(page.locator('[data-fence="on"]'));
  await scan(page, '物流区 第 9 关 装了护栏');
  for (let n = 0; n < 4; n++) await tap(page.locator('[data-action="run"]'));
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '物流区 第 9 关 讲解与评级');
});

test('物流区 第 6 关 油污、估计办法、跑过的方案；投影模式', async ({ page }) => {
  await openOnly(page, 'L06');
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  await tap(page.locator('[data-chip="astar"]'));
  await tap(page.locator('[data-heuristic="manhattan"]'));
  await gridHandover(page, 'L06', 'main', { chip: { type: 'astar', heuristic: 'manhattan' } }, () => scan(page, '物流区 第 6 关 接手：名单按合计排开'));
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(2);
  await scan(page, '物流区 第 6 关');

  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await scan(page, '投影模式 有物流区的工厂地图');
  await tap(levelCard(page, 'L06'));
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  await scan(page, '投影模式 物流区 第 6 关');
  // 放大之后地面不被裁掉，页面没有横向滚动
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
  const board = (await page.locator('[data-board]').boundingBox())!;
  expect(board.x).toBeGreaterThanOrEqual(0);
  expect(board.x + board.width).toBeLessThanOrEqual(1440);
});

test('物流区 第 5 关 两个旋钮拼芯片；第 6 关 自己倒油污', async ({ page }) => {
  await openOnly(page, 'L05');
  await start(page);
  await scan(page, '物流区 第 5 关 还没拼出芯片');
  await tap(page.locator('[data-take="first"]'));
  await expect(page.locator('[data-knob-idle]')).toBeVisible();
  await scan(page, '物流区 第 5 关 按先后取：分数旋钮不起作用');
  await tap(page.locator('[data-take="min"]'));
  await tap(page.locator('[data-score="g"]'));
  await gridHandover(page, 'L05', 'main', { chip: { type: 'astar', heuristic: 'zero' } }, () => scan(page, '物流区 第 5 关 接手：只看已花'));
  await scan(page, '物流区 第 5 关 运行之后');

  await openOnly(page, 'L06');
  await start(page);
  await tap(page.locator('[data-chip="astar"]'));
  await tap(page.locator('[data-heuristic="manhattan"]'));
  await gridHandover(page, 'L06', 'main', { chip: { type: 'astar', heuristic: 'manhattan' } });
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await start(page);
  await tap(page.locator('[data-chip="astar"]'));
  await tap(page.locator('[data-heuristic="manhattanOil"]'));
  await gridHandover(page, 'L06', 'rush', { chip: { type: 'astar', heuristic: 'manhattanOil' } });
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await start(page);
  await expect(page.locator('[data-summary]')).toBeVisible();
  for (const n of [37, 38, 39]) await tap(page.locator(`[data-board] [data-cell="${n}"]`));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '3');
  await scan(page, '物流区 第 6 关 倒了油污');
  await tap(page.locator('[data-board] [data-kind="start"]'));
  await expect(page.locator('[data-pick-error]')).toBeVisible();
  await scan(page, '物流区 第 6 关 不能倒的地方');
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-summary]')).toBeVisible();
  await scan(page, '物流区 第 6 关 倒了油污运行之后');
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '物流区 第 6 关 讲解、评级与蓝图码');
});

// ---------- 能源站、维修站 ----------

/** 两个车间的关卡页共用的几步：选一个档位、送检、看完验收结果接着走 */
async function pick(page: Page, name: string, value: string | number | boolean): Promise<void> {
  await tap(page.locator(`[data-choice="${name}"][data-value="${value}"]`));
}

async function send(page: Page, expected: 'pass' | 'fail' | 'halted'): Promise<void> {
  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', expected);
}

async function goOn(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
}

test('有四个车间的工厂地图；投影模式', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('[data-workshop="energy"]')).toBeVisible();
  await expect(page.locator('[data-workshop="repair"]')).toBeVisible();
  await scan(page, '四个车间的工厂地图');
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await scan(page, '投影模式 四个车间的工厂地图');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('能源站 第 1 关 柱子、验收、讲解；第 2 关 散点、直线、数据表', async ({ page }) => {
  await openOnly(page, 'E01');
  await scan(page, '能源站 第 1 关 订单');
  await start(page);
  await scan(page, '能源站 第 1 关 按班次排开的柱子');
  await send(page, 'fail');
  await scan(page, '能源站 验收没有通过');
  await goOn(page);
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await scan(page, '能源站 提示');

  await openOnly(page, 'E02');
  await start(page);
  await scan(page, '能源站 第 2 关 散点和直线');
  await tap(page.locator('[data-action="toggle-table"]'));
  await expect(page.locator('[data-shift-table]')).toBeVisible();
  await scan(page, '能源站 第 2 关 数据表');
});

test('能源站 第 4 关 一步一步调；第 5 关 装表、超出预算；投影模式', async ({ page }) => {
  await openOnly(page, 'E04');
  await start(page);
  await pick(page, 'rate', 1.1);
  await tap(page.locator('[data-action="step-all"]'));
  await expect(page.locator('[data-path] [data-worse="true"]').first()).toBeVisible();
  await scan(page, '能源站 第 4 关 越走越远的路径');
  await pick(page, 'rate', 0.3);
  for (let i = 0; i < 6; i++) await tap(page.locator('[data-action="step"]'));
  await send(page, 'pass');
  await scan(page, '能源站 验收通过');
  await goOn(page);
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '能源站 第 4 关 讲解与评级');

  await openOnly(page, 'E05');
  await start(page);
  for (const key of ['speed', 'temp', 'crew']) await page.locator(`[data-meter="${key}"]`).click();
  await expect(page.locator('[data-halted]')).toBeVisible();
  await scan(page, '能源站 第 5 关 超出预算');
  await page.locator('[data-meter="temp"]').click();
  await page.locator('[data-meter="crew"]').click();
  await expect(page.locator('[data-weights] [data-weight]')).toHaveCount(2);
  await scan(page, '能源站 第 5 关 两块表和系数');

  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await tap(levelCard(page, 'E05'));
  await start(page);
  await scan(page, '投影模式 能源站 第 5 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('能源站 第 3 关 两条线并排；第 4 关 U 形槽；第 6 关 挑班次；第 7 关 先猜', async ({ page }) => {
  await openOnly(page, 'E03');
  await start(page);
  await page.locator('[data-knob-input="slope"]').fill('1.8');
  await send(page, 'fail');
  await goOn(page);
  await tap(page.locator('[data-action="autofit"]'));
  await expect(page.locator('[data-ghost-line]')).toHaveCount(1);
  await expect(page.locator('[data-compare-lines]')).toBeVisible();
  await scan(page, '能源站 第 3 关 自己的线和校准的线并排');

  await openOnly(page, 'E04');
  await start(page);
  await pick(page, 'rate', 0.9);
  for (let i = 0; i < 3; i++) await tap(page.locator('[data-action="step"]'));
  await expect(page.locator('[data-bowl] [data-trail]')).toHaveCount(3);
  await scan(page, '能源站 第 4 关 U 形槽：小车来回晃');
  await pick(page, 'rate', 1.1);
  await tap(page.locator('[data-action="step-all"]'));
  await expect(page.locator('[data-cart-out]')).toBeVisible();
  await scan(page, '能源站 第 4 关 U 形槽：小车冲出画面');

  await openOnly(page, 'E06');
  await start(page);
  await scan(page, '能源站 第 6 关 还没有放到一边的班次');
  await page.locator('[data-breaker]').nth(0).click();
  await page.locator('[data-breaker]').nth(1).click();
  await page.locator('[data-breaker]').nth(2).click();
  await expect(page.locator('[data-aside-count]')).toHaveAttribute('data-aside-count', '2');
  await expect(page.locator('[data-kept-stats]')).toBeVisible();
  await scan(page, '能源站 第 6 关 放了两个班次到一边，第三个放不进');

  await openOnly(page, 'E07');
  await start(page);
  await scan(page, '能源站 第 7 关 先猜会跳闸几个');
  await pick(page, 'guess', 'few');
  await send(page, 'fail');
  await goOn(page);
  await expect(page.locator('[data-guess-result]')).toBeVisible();
  await scan(page, '能源站 第 7 关 开过工：猜中没有');
});

test('维修站 第 2 关 诊断线和闸门；第 3 关 猜机器怎么分', async ({ page }) => {
  await openOnly(page, 'M02');
  await scan(page, '维修站 第 2 关 订单');
  await start(page);
  await scan(page, '维修站 第 2 关 空的诊断线');
  await tap(page.locator('[data-action="add-gate-r"]'));
  await tap(page.locator('[data-action="add-gate-rn"]'));
  await expect(page.locator('[data-gates]')).toHaveAttribute('data-gates', '2');
  await scan(page, '维修站 第 2 关 两道闸门');
  await send(page, 'fail');
  await scan(page, '维修站 验收没有通过');
  await goOn(page);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'done');
  await scan(page, '维修站 第 2 关 诊断车间里落了箱的设备');
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await scan(page, '维修站 提示');

  const level = parseRepairLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels/M03.json'), 'utf8')));
  const order = runRepair(repairTasks(level)[0], { picks: [] }).guess!.nodes.map((n) => n.chosen);
  const wrong = level.learner!.readings.find((r) => r !== order[0])!;
  await openOnly(page, 'M03');
  await start(page);
  await scan(page, '维修站 第 3 关 还没猜');
  await tap(page.locator(`[data-pick="${wrong}"]`));
  await expect(page.locator('[data-guess-wrong]')).toBeVisible();
  await scan(page, '维修站 第 3 关 猜错的说明');
  for (const reading of order) await tap(page.locator(`[data-pick="${reading}"]`));
  await expect(page.locator('[data-guess-done]')).toBeVisible();
  await send(page, 'pass');
  await scan(page, '维修站 验收通过');
  await goOn(page);
  await expect(page.locator('[data-debrief]')).toBeVisible();
  await scan(page, '维修站 第 3 关 讲解与评级');
});

test('维修站 第 4 关 投票；第 5 关 接力和散点；第 6 关 趋势和读不到数', async ({ page }) => {
  await openOnly(page, 'M04');
  await start(page);
  await tap(page.locator('[data-action="grab-0"]'));
  await tap(page.locator('[data-action="add-machine"]'));
  await expect(page.locator('[data-machines] [data-machine]')).toHaveCount(2);
  await scan(page, '维修站 第 4 关 一台抓过两把、一台还空着');
  await tap(page.locator('[data-action="grab-1"]'));
  await send(page, 'fail');
  await goOn(page);
  await expect(page.locator('[data-draws] [data-draw]').first()).toBeVisible();
  await scan(page, '维修站 第 4 关 投票的车间和十把数据');

  await openOnly(page, 'M05');
  await start(page);
  await tap(page.locator('[data-action="add-round"]'));
  await tap(page.locator('[data-action="add-round"]'));
  await expect(page.locator('[data-rounds="relay"] [data-round]')).toHaveCount(3);
  await scan(page, '维修站 第 5 关 接力');
  await send(page, 'fail');
  await goOn(page);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-kind', 'relay');
  await scan(page, '维修站 第 5 关 接力的车间');
  await pick(page, 'method', 'vote');
  await expect(page.locator('[data-rounds="vote"] [data-round]')).toHaveCount(3);
  await scan(page, '维修站 第 5 关 投票');

  await openOnly(page, 'M06');
  await start(page);
  await scan(page, '维修站 第 6 关 两条温度曲线');
  await pick(page, 'probe', 'trend');
  await page.locator('[data-knob-input="window"]').fill('4');
  await expect(page.locator('[data-window-handle]')).toHaveCount(1);
  await scan(page, '维修站 第 6 关 能拖的窗口和探头读数');
  await pick(page, 'align', 'centered');
  await send(page, 'halted');
  await scan(page, '维修站 第 6 关 探头读不到数');
});

test('维修站 第 7 关 工单和词；第 8 关 追查批次；投影模式', async ({ page }) => {
  await openOnly(page, 'M07');
  await start(page);
  await scan(page, '维修站 第 7 关 没脱敏的工单');
  // 先表态：样张上点出隐私词（故意多点一个普通的词），再装脱敏器对照
  const tickets = parseRepairLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels/M07.json'), 'utf8')));
  for (const key of tickets.plans['pair-sloppy'].marks!) await tap(page.locator(`[data-mark="${key}"]`));
  await scan(page, '维修站 第 7 关 样张上点出的词');
  await pick(page, 'scrub', true);
  await expect(page.locator('[data-mark][data-compare="extra"]')).toHaveCount(1);
  await scan(page, '维修站 第 7 关 脱敏器抹掉的和自己点的对照');
  await pick(page, 'reader', 'pair');
  await send(page, 'pass');
  await goOn(page);
  await start(page);
  await expect(page.locator('[data-word-map]')).toBeVisible();
  await scan(page, '维修站 第 7 关 不认识的词和词的地图');
  for (const [word, guess] of Object.entries(tickets.plans['vector-off'].twins!)) await pick(page, `twin-${word}`, guess);
  await pick(page, 'reader', 'vector');
  await expect(page.locator('[data-twin-ok="false"]')).toHaveCount(1);
  await scan(page, '维修站 第 7 关 词向量探头和配词的对照');

  await openOnly(page, 'M08');
  await start(page);
  await scan(page, '维修站 第 8 关 各台机器的缺陷率');
  await tap(page.locator('[data-repair="L2"]'));
  await expect(page.locator('[data-run="L2"]')).toBeVisible();
  await scan(page, '维修站 第 8 关 检修之后');

  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await tap(levelCard(page, 'M08'));
  await start(page);
  await scan(page, '投影模式 维修站 第 8 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test.describe('维修站：系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('维修站 第 2 关 回放中的诊断车间；第 5 关 新接一台的回放', async ({ page }) => {
    await openOnly(page, 'M02');
    await start(page);
    await tap(page.locator('[data-action="add-gate-r"]'));
    await tap(page.locator('[data-action="submit"]'));
    await tap(page.locator('[data-replay]').getByRole('button', { name: '暂停' }));
    for (let i = 0; i < 7; i++) await tap(page.locator('[data-replay]').getByRole('button', { name: '单步' }));
    await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'replaying');
    await scan(page, '维修站 第 2 关 回放中的诊断车间');

    await openOnly(page, 'M05');
    await start(page);
    await tap(page.locator('[data-action="add-round"]'));
    await tap(page.locator('[data-build-replay] [data-replay]').getByRole('button', { name: '暂停' }));
    await scan(page, '维修站 第 5 关 新接一台的回放');
  });
});

// ---------- 视觉工位、拆机关、拆机演示、控制中心 ----------

test('视觉工位 第 1 关 像素图和特征图；第 2 关 学到的探头；第 3 关 定位的框', async ({ page }) => {
  await openOnly(page, 'V01');
  await scan(page, '视觉工位 第 1 关 订单');
  await start(page);
  await scan(page, '视觉工位 第 1 关 空白的探头');
  await page.locator('[data-kernel-cell="4"]').fill('2');
  await send(page, 'fail');
  await scan(page, '视觉工位 验收没有通过');
  await goOn(page);

  await page.goto(courseHash(['V02']));
  await tap(levelCard(page, 'V02'));
  await start(page);
  await pick(page, 'normalize', true);
  await page.locator('[data-knob-input="threshold"]').fill('22');
  await send(page, 'pass');
  await goOn(page);
  await start(page);
  await pick(page, 'source', 'learned');
  await expect(page.locator('[data-kernel="learned"]')).toBeVisible();
  await scan(page, '视觉工位 第 2 关 学到的探头');

  await page.goto(courseHash(['V03']));
  await tap(levelCard(page, 'V03'));
  await start(page);
  await page.locator('[data-probe="horizontal"]').click();
  await scan(page, '视觉工位 第 3 关 两个探头和框');
  await openSettings2(page);
  await scan(page, '投影模式 视觉工位 第 3 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('视觉工位 探头的框和相机线；第 4 关 墙上的图；第 5 关 混淆矩阵', async ({ page }) => {
  await openOnly(page, 'V01');
  await start(page);
  await page.locator('[data-kernel-cell="4"]').fill('2');
  await page.locator('[data-frame]').focus();
  await page.keyboard.press('ArrowRight');
  await page.locator('[data-action="scan"]').click();
  await page.locator('[data-action="trial"]').click();
  await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'done');
  await scan(page, '视觉工位 第 1 关 探头的框、九个乘积和相机线');
  await send(page, 'fail');
  await goOn(page);
  await page.locator('[data-view="test"]').click();
  await scan(page, '视觉工位 第 1 关 验收批的箱子');

  await page.goto(courseHash(['V04']));
  await tap(levelCard(page, 'V04'));
  await start(page);
  await page.locator('[data-action="trial"]').click();
  await page.locator('[data-knob-input="threshold"]').fill('9');
  await page.locator('[data-action="trial"]').click();
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '2');
  await scan(page, '视觉工位 第 4 关 阈值—误检、漏检图');

  await page.goto(courseHash(['V05']));
  await tap(levelCard(page, 'V05'));
  await start(page);
  await page.locator('[data-kernel-cell="4"]').fill('4');
  await page.locator('[data-action="trial"]').click();
  await expect(page.locator('[data-confusion]')).toBeVisible();
  await scan(page, '视觉工位 第 5 关 混淆矩阵和四只箱子');
  await openSettings2(page);
  await scan(page, '投影模式 视觉工位 第 5 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

/** 回到地图打开投影模式，再回到刚才那一关的做题页面 */
async function openSettings2(page: Page): Promise<void> {
  const id = (await page.locator('[data-level]').getAttribute('data-level'))!;
  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await tap(levelCard(page, id));
  await start(page);
}

test('拆机关 第 1 关 散点和切分线、平滑输出；第 2 关 双层芯片的两张图', async ({ page }) => {
  await openOnly(page, 'D01');
  await start(page);
  await scan(page, '拆机关 第 1 关 普通闸门');
  await pick(page, 'unit', 'soft');
  await pick(page, 'w1-gate', 1);
  await pick(page, 'w2-gate', -1);
  await page.locator('[data-knob-input="bias-gate"]').fill('-2');
  await scan(page, '拆机关 第 1 关 拆开的软闸门');
  await send(page, 'pass');
  await goOn(page);
  await start(page);
  await pick(page, 'smooth', true);
  await scan(page, '拆机关 第 1 关 平滑输出和复核');

  await page.goto(courseHash(['D02']));
  await tap(levelCard(page, 'D02'));
  await start(page);
  await scan(page, '拆机关 第 2 关 双层芯片');
  await tap(page.locator('[data-space="hidden"]'));
  await expect(page.locator('[data-corners]')).toBeVisible();
  await scan(page, '拆机关 第 2 关 中间闸门的输出');
  await openSettings2(page);
  await scan(page, '投影模式 拆机关 第 2 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('拆机关 拆开看、装回生产线；第 3 关 让它自己调', async ({ page }) => {
  await openOnly(page, 'D01');
  await start(page);
  await pick(page, 'unit', 'soft');
  await page.locator('[data-part-select]').selectOption({ index: 1 });
  await expect(page.locator('[data-flow="gate"]')).toBeVisible();
  // 点完“软闸门”版面变了，鼠标正好停在旁边那个按键上；挪开再扫，扫的是平常的样子
  await page.mouse.move(0, 0);
  await scan(page, '拆机关 第 1 关 拆开看：一个零件流过软闸门');
  await send(page, 'fail');
  await scan(page, '拆机关 第 1 关 验收没有通过');
  await goOn(page);
  await expect(page.locator('[data-return]')).toBeVisible();
  await scan(page, '拆机关 第 1 关 装回生产线之后的箱子');

  await page.goto(courseHash(['D03']));
  await tap(levelCard(page, 'D03'));
  await scan(page, '拆机关 第 3 关 订单');
  await start(page);
  await scan(page, '拆机关 第 3 关 还没有训练');
  await tap(page.locator('[data-action="train"]'));
  await page.locator('[data-part-select]').selectOption({ index: 1 });
  await expect(page.locator('[data-flow="out"]')).toBeVisible();
  await scan(page, '拆机关 第 3 关 训练了一批，拆开看');
  await tap(page.locator('[data-space="hidden"]'));
  await scan(page, '拆机关 第 3 关 中间闸门的输出');
  await openSettings2(page);
  await tap(page.locator('[data-action="train"]'));
  await scan(page, '投影模式 拆机关 第 3 关');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('三个拆机演示的每一步', async ({ page }) => {
  for (const demo of buildDemos()) {
    await page.goto(`./#/demo/${demo.id}`);
    for (const [i, step] of demo.steps.entries()) {
      await expect(page.locator('[data-demo]')).toHaveAttribute('data-step', String(i));
      if (step.question) {
        await scan(page, `${demo.title} 第 ${i + 1} 步（还没猜）`);
        await tap(page.locator('[data-option="0"]'));
      }
      if (step.lab) {
        await scan(page, `${demo.title} 第 ${i + 1} 步（还没动手）`);
        await solveLab(page, step.lab);
      }
      await scan(page, `${demo.title} 第 ${i + 1} 步`);
      if (i < demo.steps.length - 1) await tap(page.locator('[data-action="next-step"]'));
    }
  }
});

test('控制中心：三选一、重验的结果、交付之后、和参考方案并排', async ({ page }) => {
  await openOnly(page, 'C03');
  await scan(page, '控制中心 第 3 关 订单');
  await start(page);
  await scan(page, '控制中心 第 3 关 还没选');
  await pick(page, 'type-power', 'regression');
  await pick(page, 'action-power', 'revalidate');
  await pick(page, 'action-inspect', 'rebuild');
  await scan(page, '控制中心 重验的结果和几种搭法');

  await page.goto(courseHash(['C01']));
  await tap(levelCard(page, 'C01'));
  await start(page);
  for (const id of ['quality', 'energy', 'logistics']) await pick(page, `action-${id}`, 'reuse');
  await send(page, 'fail');
  await scan(page, '控制中心 验收没有通过');
  await goOn(page);
  await scan(page, '控制中心 交付之后各环节的结果');
  await pick(page, 'action-quality', 'rebuild');
  await send(page, 'pass');
  await goOn(page);
  await expect(page.locator('[data-references]')).toBeVisible();
  await scan(page, '控制中心 讲解、评级和参考方案');
});

test('全部车间的工厂地图和术语手册；投影模式', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('[data-workshop]')).toHaveCount(7);
  await expect(page.locator('[data-demos]')).toBeVisible();
  await scan(page, '全部车间的工厂地图');
  await tap(page.getByRole('button', { name: '术语手册' }));
  await scan(page, '全部车间的术语手册');
  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await scan(page, '投影模式 全部车间的工厂地图');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test.describe('第一次打开', () => {
  test.use({ introSeen: false });

  test('标题页和开场', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('[data-page="title"]')).toBeVisible();
    await scan(page, '标题页');
    await tap(page.locator('[data-action="title-start"]'));
    for (let i = 0; i < 3; i += 1) {
      await expect(page.locator('[data-page="title"]')).toHaveAttribute('data-scene', String(i));
      await scan(page, `开场第 ${i + 1} 幕`);
      await tap(page.locator('[data-action="title-next"]'));
    }
    await expect(page.locator('[data-page="map"]')).toBeVisible();
  });
});
