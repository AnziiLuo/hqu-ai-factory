import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkPick,
  decodeGridBlueprint,
  encodeBlueprint,
  encodeGridBlueprint,
  ENGINE_VERSION,
  gridMetric,
  gridTasks,
  handoverRange,
  judgeGrid,
  nextChoices,
  parseGridLevel,
  runPlan,
  type Cell,
  type GridLevel,
  type GridPlan,
  type GridResult,
} from '../src/core';
import {
  backToMap,
  closeSettings,
  keyboardOnly,
  levelCard,
  motionOn,
  openMap,
  openOnly,
  openSettings,
  otherBrowser,
  ROOT,
  setSetting,
  snap,
  start,
  reloadSaved, tap,
  test,
} from './helpers';

/**
 * 物流区搜索关（L01—L06）和强化学习关（L07—L09）的主流程。每个测试用课程码只开放要用的关卡，互不依赖。
 * 预期的数字不写死：测试进程用同一份内核把方案算一遍，再和界面上显示的对照。
 * mouse、keyboard 两个项目各跑一遍。
 */

function loadGrid(id: string): GridLevel {
  return parseGridLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

/** 用内核算出一份方案在某个任务上的结果 */
function kernel(level: GridLevel, taskId: string, plan: GridPlan): GridResult {
  const task = gridTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`关卡 ${level.id} 没有任务 ${taskId}`);
  return runPlan(task, plan);
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

async function stat(page: Page, name: string): Promise<number> {
  const text = await page.locator(`[data-summary] [data-stat="${name}"]`).innerText();
  return Number(/-?\d+/.exec(text)![0]);
}

/** 开车：鼠标点箭头；键盘先聚焦到驾驶台，再按方向键 */
async function drive(page: Page, route: string): Promise<void> {
  const keys: Record<string, string> = { U: 'ArrowUp', R: 'ArrowRight', D: 'ArrowDown', L: 'ArrowLeft' };
  if (keyboardOnly()) {
    await page.locator('[data-move="U"]').focus();
    for (const move of route) await page.keyboard.press(keys[move]);
  } else {
    for (const move of route) await page.locator(`[data-move="${move}"]`).click();
  }
}

const cell = (page: Page, n: Cell) => page.locator(`[data-board] [data-cell="${n}"]`);

async function chooseChip(page: Page, type: string, heuristic?: string): Promise<void> {
  await tap(page.locator(`[data-chip="${type}"]`));
  await expect(page.locator(`[data-chip="${type}"]`)).toHaveAttribute('aria-pressed', 'true');
  if (heuristic) {
    await tap(page.locator(`[data-heuristic="${heuristic}"]`));
    await expect(page.locator(`[data-heuristic="${heuristic}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
}

/** 等这一趟的结果显示出来；有动画时先跳到结尾 */
async function settle(page: Page): Promise<void> {
  if (await motionOn(page)) {
    const skip = page.locator('[data-action="skip"]');
    const summary = page.locator('[data-summary]');
    await expect(skip.or(summary).first()).toBeVisible();
    if (await skip.isVisible()) await skip.click().catch(() => {});
  }
  await expect(page.locator('[data-summary]')).toBeVisible();
}

async function runChip(page: Page): Promise<void> {
  await tap(page.locator('[data-action="run"]'));
  await settle(page);
}

/** 接手时该点的那几格：芯片自己取的那几格，由内核算出来；这张订单不接手时是空的 */
function handoverCells(level: GridLevel, taskId: string, plan: GridPlan): Cell[] {
  const task = gridTasks(level).find((t) => t.id === taskId)!;
  const trace = runPlan(task, plan).search!.trace;
  const range = handoverRange(task.handover, trace.length);
  return range ? trace.slice(range.from, range.to).map((step) => step.cell) : [];
}

/** 等回放停在接手的地方：有动画时它自己放到那里，没有动画时直接停在那里 */
async function expectHandover(page: Page, at: number): Promise<void> {
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-held', 'yes');
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-pos', String(at));
  await expect(page.locator('[data-board]')).toHaveAttribute('data-interactive', 'true');
  // 接手时名单上不标“取它”，结果也还没有出来
  await expect(page.locator('[data-open-list] [data-next]')).toHaveCount(0);
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await expect(page.locator('[data-action="skip"]')).toHaveCount(0);
}

/** 这种芯片在这一关里第一次跑：运行，回放停在接手的地方，把该点的几格点完，等结果出来。during 在停着的时候执行 */
async function runThroughHandover(page: Page, level: GridLevel, taskId: string, plan: GridPlan, during?: () => Promise<void>): Promise<void> {
  const task = gridTasks(level).find((t) => t.id === taskId)!;
  const cells = handoverCells(level, taskId, plan);
  expect(cells).toHaveLength(task.handover!.picks);
  await tap(page.locator('[data-action="run"]'));
  await expectHandover(page, task.handover!.after);
  if (during) await during();
  for (const c of cells) await tap(cell(page, c));
  await settle(page);
}

/** 自己拼芯片：拧两个旋钮。按先后取的时候不用拧第二个 */
async function turnKnobs(page: Page, take: 'first' | 'last' | 'min', score?: 'g' | 'h' | 'sum'): Promise<void> {
  await tap(page.locator(`[data-take="${take}"]`));
  await expect(page.locator(`[data-take="${take}"]`)).toHaveAttribute('aria-pressed', 'true');
  if (score) {
    await tap(page.locator(`[data-score="${score}"]`));
    await expect(page.locator(`[data-score="${score}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
}

async function submit(page: Page): Promise<'pass' | 'fail' | 'halted'> {
  await tap(page.locator('[data-action="submit"]'));
  const verdict = page.locator('[data-verdict]');
  await expect(verdict).toBeVisible();
  return (await verdict.getAttribute('data-verdict')) as 'pass' | 'fail' | 'halted';
}

async function proceed(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
}

/** 界面上这一趟的数字与内核算出的一致 */
async function expectMatches(page: Page, expected: GridResult, withCost = false): Promise<void> {
  expect(await stat(page, 'steps')).toBe(expected.steps);
  expect(await stat(page, 'expanded')).toBe(expected.expanded);
  if (withCost) expect(await stat(page, 'cost')).toBe(expected.cost);
}

test('工厂地图：物流区各关按顺序解锁，与质检线互不影响', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="logistics"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(9);
  await expect(section).toContainText('已通车 0/9 条线路');
  await expect(levelCard(page, 'L01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'L02')).toHaveAttribute('data-access', 'locked');
  // 质检线一关没做，也可以先做物流区
  await tap(levelCard(page, 'L01'));
  await expect(root(page, 'L01')).toBeVisible();
  await expect(root(page, 'L01')).toContainText('物流区 第 1 关');
});

test('L01 手动送一趟：撞一次再沿最短的路送到，步数和碰撞如实记下', async ({ page }) => {
  const level = loadGrid('L01');
  const route = `U${level.plans.shortest.route!}`;
  const expected = kernel(level, 'main', { route });
  expect(expected).toMatchObject({ arrived: true, bumps: 1 });

  await openOnly(page, 'L01');
  await expect(page.locator('[data-order]').first()).toContainText('送到装配线');
  await start(page);
  await expect(root(page, 'L01')).toHaveAttribute('data-mode', 'drive');
  // 还没开到：送检不通过，说明原因
  await drive(page, route.slice(0, 5));
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-verdict]')).toContainText('没有到达装配线');
  await proceed(page);

  await drive(page, route.slice(5));
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-arrived', 'true');
  expect(await stat(page, 'steps')).toBe(expected.steps);
  expect(await stat(page, 'bumps')).toBe(1);
  await expect(page.locator('[data-agv]')).toHaveAttribute('data-agv', String(expected.path.at(-1)));
  // 到了之后方向键不再起作用
  await expect(page.locator('[data-move="U"]')).toBeDisabled();
  await snap(page, 'l01-arrived');

  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L01')).toHaveAttribute('data-phase', 'rate');
  const verdict = judgeGrid(level, gridTasks(level)[0], expected);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', verdict.rating!.quality!);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', 'good');
  await expect(page.locator('[data-debrief]')).toContainText('状态');
  await snap(page, 'l01-done');

  await tap(page.getByRole('button', { name: '回到工厂地图' }));
  await expect(levelCard(page, 'L01')).toHaveAttribute('data-status', 'passed');
  await expect(levelCard(page, 'L01')).toContainText('路线');
  // 进度写进了存档
  await reloadSaved(page);
  await expect(levelCard(page, 'L01')).toHaveAttribute('data-status', 'passed');
});

test('L02 当一回“铺开找”：点错时说明原因，近的先探查', async ({ page }) => {
  const level = loadGrid('L02');
  const order = level.plans['by-the-book'].picks!;
  const task = gridTasks(level)[0];

  await openOnly(page, 'L02');
  await start(page);
  await expect(root(page, 'L02')).toHaveAttribute('data-mode', 'trace');
  // 一开始只有起点是“已经发现”的
  await expect(page.locator('[data-board] [data-mark="frontier"]')).toHaveCount(1);
  await expect(cell(page, task.map.start)).toHaveAttribute('data-mark', 'frontier');

  // 第一下就点装配线：它还没有被发现
  await tap(cell(page, task.map.goal));
  await expect(page.locator('[data-pick-error]')).toContainText('还没有被发现');

  await tap(cell(page, order[0]));
  await expect(cell(page, order[0])).toHaveAttribute('data-mark', 'explored');
  await expect(page.locator('[data-notice]')).toHaveAttribute('data-notice', 'no');
  await tap(cell(page, order[1]));
  // 跳过同一圈里剩下的，去点更远的：近的先来
  const seen = new Set([order[0], order[1]]);
  const far = order.find((c) => {
    const check = checkPick(task.map, seen, c);
    return !check.ok && check.error === 'tooFar';
  })!;
  expect(far).toBeDefined();
  await tap(cell(page, far));
  await expect(page.locator('[data-pick-error]')).toContainText('近的先来');
  await expect(cell(page, far)).not.toHaveAttribute('data-mark', 'explored');
  await snap(page, 'l02-wrong-pick');

  for (const c of order.slice(2)) await tap(cell(page, c));
  const expected = kernel(level, 'main', { picks: [task.map.goal, order[0], order[1], far, ...order.slice(2)] });
  expect(expected).toMatchObject({ arrived: true, mistakes: 2 });
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-arrived', 'true');
  expect(await stat(page, 'mistakes')).toBe(2);
  expect(await stat(page, 'expanded')).toBe(expected.expanded);
  expect(await stat(page, 'steps')).toBe(expected.steps);
  await snap(page, 'l02-arrived');

  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', 'good');
  await expect(page.locator('[data-debrief]')).toContainText('广度优先搜索');
});

test('L03 “走到黑”探查得少却绕远路：两张订单各要一种芯片', async ({ page }) => {
  const level = loadGrid('L03');
  const bfs = kernel(level, 'main', level.plans.bfs);
  const dfs = kernel(level, 'main', level.plans.dfs);

  await openOnly(page, 'L03');
  await start(page);
  // 没选芯片时不能运行
  await expect(page.locator('[data-action="run"]')).toBeDisabled();
  await chooseChip(page, 'bfs');
  // 这张订单写了接手：没运行过不能送检
  await expect(page.locator('[data-action="submit"]')).toBeDisabled();
  await tap(page.locator('[data-action="run"]'));

  // “铺开找”找到第 4 格之后停下，接下来 3 格由学生点
  const { after, picks } = gridTasks(level)[0].handover!;
  const bfsTrace = bfs.search!.trace;
  await expectHandover(page, after);
  await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', 'bfs');
  await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-count', String(bfsTrace[after].open!.length));
  await expect(page.locator('[data-board] [data-mark="explored"]')).toHaveCount(after);
  await expect(page.locator('[data-board] [data-mark="frontier"]')).toHaveCount(bfsTrace[after].open!.length);
  // 名单里的格子上写着离起点几步
  await expect(cell(page, bfsTrace[after].cell)).toHaveAttribute('data-number', String(bfsTrace[after].open![0].d));
  // 装配线还远着，不在名单里
  await tap(cell(page, bfs.map.goal));
  await expect(page.locator('[data-pick-error]')).toContainText('不在待探查名单里');
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-pos', String(after));
  // 点和队头同样近的另一格：算对，但回放按芯片自己取的那一格走
  const tied = nextChoices('bfs', bfsTrace[after].open!).find((c) => c !== bfsTrace[after].cell)!;
  expect(tied).toBeDefined();
  await tap(cell(page, tied));
  await expect(page.locator('[data-notice]')).toContainText('排在同一档');
  await expect(page.locator('[data-pick-error]')).toHaveCount(0);
  await expect(cell(page, bfsTrace[after].cell)).toHaveAttribute('data-mark', 'explored');
  await expect(page.locator('[data-replay]')).toHaveAttribute('data-pos', String(after + 1));
  await snap(page, 'l03-handover');
  for (const c of handoverCells(level, 'main', level.plans.bfs).slice(1)) await tap(cell(page, c));
  expect(picks).toBe(3);
  await settle(page);
  await expectMatches(page, bfs);
  expect(await stat(page, 'handoverMistakes')).toBe(1);
  await expect(page.locator('[data-constraint="maxExpanded"]')).toHaveAttribute('data-ok', 'false');
  // 探查过的格子按先后编了号；找到终点之后名单不用再看
  await expect(page.locator('[data-board] [data-mark="explored"]')).toHaveCount(bfs.expanded);
  await expect(cell(page, bfsTrace[1].cell)).toHaveAttribute('data-number', '2');
  await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-count', '0');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxExpanded"]')).toContainText(`探查了 ${bfs.expanded} 个格子`);
  await proceed(page);

  // 再跑一次“铺开找”：这一关里已经接手过它，一路放完
  await runChip(page);
  await expect(page.locator('[data-stat="handoverMistakes"]')).toHaveCount(0);

  await chooseChip(page, 'dfs');
  // 换了芯片，上一次的结果作废
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await tap(page.locator('[data-action="run"]'));
  // “走到黑”还没有接手过：名单是一摞，只能取最上面那一格
  await expectHandover(page, after);
  await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', 'dfs');
  const dfsTrace = dfs.search!.trace;
  const buried = dfsTrace[after].open!.at(-1)!.cell;
  await tap(cell(page, buried));
  await expect(page.locator('[data-pick-error]')).toContainText('最上面');
  for (const c of handoverCells(level, 'main', level.plans.dfs)) await tap(cell(page, c));
  await settle(page);
  await expectMatches(page, dfs);
  expect(await stat(page, 'handoverMistakes')).toBe(1);
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(2);
  await snap(page, 'l03-compare');
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第二张订单：进来时先让“走到黑”跑了一遍，这一遍不接手
  await expect(root(page, 'L03')).toHaveAttribute('data-task', 'short');
  await start(page);
  await settle(page);
  await expect(page.locator('[data-chip="dfs"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await stat(page, 'steps')).toBe(dfs.steps);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxExtraSteps"]')).toContainText(`多走了 ${gridMetric('extraSteps', dfs)} 步`);
  await proceed(page);
  await chooseChip(page, 'bfs');
  await runChip(page);
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第三张订单：给“走到黑”出题。只有一种芯片，已经选上了；这张订单不接手
  await expect(root(page, 'L03')).toHaveAttribute('data-task', 'snare');
  await start(page);
  await expect(page.locator('[data-chip="dfs"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-chip]')).toHaveCount(1);
  const none = kernel(level, 'snare', level.plans.dfs);
  const two = kernel(level, 'snare', level.plans.two);
  // 不摆障碍难不住它
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="minExpanded"]')).toContainText(`只探查了 ${none.expanded} 个格子`);
  await proceed(page);
  for (const c of level.plans.two.walls!) await tap(cell(page, c));
  await expect(page.locator('[data-walls]')).toHaveAttribute('data-walls', '2');
  await runChip(page);
  await expectMatches(page, two);
  await expect(page.locator('[data-constraint="minExpanded"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'l03-snare');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L03')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="simplicity"]')).toHaveAttribute('data-grade', 'excellent');
  await expect(page.locator('[data-debrief]')).toContainText('深度优先搜索');
  await expect(page.locator('[data-blueprint-code]')).toContainText('RF1.');
});

test('L04 给“直奔目标”出题：摆障碍让它绕远路，蓝图码可以发给同学', async ({ page, browser }) => {
  const level = loadGrid('L04');
  const trapTask = gridTasks(level)[1];
  const walls = level.plans.three.walls!;
  const open = kernel(level, 'main', level.plans.greedy);
  const trapped = kernel(level, 'trap', level.plans.three);

  /** 通过第一张订单，进入“出题”的那一张 */
  const reachTrap = async (p: Page) => {
    await openOnly(p, 'L04');
    await start(p);
    await chooseChip(p, 'greedy');
    await runThroughHandover(p, level, 'main', level.plans.greedy);
    expect(await submit(p)).toBe('pass');
    await proceed(p);
    await expect(root(p, 'L04')).toHaveAttribute('data-task', 'trap');
    await start(p);
  };

  await openOnly(page, 'L04');
  await start(page);
  await chooseChip(page, 'greedy');
  // 这张订单写了接手：没运行过不能送检
  await expect(page.locator('[data-action="submit"]')).toBeDisabled();
  // “直奔目标”的名单按估计排开：格子上写着估计还剩几格，只能取估计最小的
  const { after } = gridTasks(level)[0].handover!;
  const listed = open.search!.trace[after].open!;
  expect(nextChoices('greedy', listed)).toHaveLength(1);
  await runThroughHandover(page, level, 'main', level.plans.greedy, async () => {
    await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', 'greedy');
    await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-count', String(listed.length));
    await expect(page.locator('[data-open-list] [data-open-cell]')).toHaveCount(listed.length);
    for (const item of listed) await expect(cell(page, item.cell)).toHaveAttribute('data-number', String(item.h));
    const far = listed.at(-1)!;
    expect(far.h).toBeGreaterThan(listed[0].h);
    await tap(cell(page, far.cell));
    await expect(page.locator('[data-pick-error]')).toContainText(`估计还剩 ${far.h}`);
    await expect(page.locator('[data-pick-error]')).toContainText('先取估计最近的');
    await snap(page, 'l04-handover');
  });
  await expectMatches(page, open);
  expect(await stat(page, 'handoverMistakes')).toBe(1);
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await start(page);

  // 出题的订单不接手：要反复摆、反复跑
  expect(trapTask.handover).toBeNull();
  // 只有一种芯片，已经替学生选上了；不摆障碍难不住它
  await expect(page.locator('[data-chip="greedy"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="minExtraSteps"]')).toContainText('要求至少 2 步');
  await proceed(page);

  // 起点上不能摆
  await tap(cell(page, trapTask.map.start));
  await expect(page.locator('[data-pick-error]')).toContainText('不能摆障碍');
  await expect(page.locator('[data-walls]')).toHaveAttribute('data-walls', '0');

  for (const w of walls) await tap(cell(page, w));
  await expect(page.locator('[data-walls]')).toHaveAttribute('data-walls', String(walls.length));
  await expect(cell(page, walls[0])).toHaveAttribute('data-kind', 'block');
  // 摆错了可以拿走
  await tap(cell(page, walls[0]));
  await expect(page.locator('[data-walls]')).toHaveAttribute('data-walls', String(walls.length - 1));
  await tap(cell(page, walls[0]));

  await runChip(page);
  await expectMatches(page, trapped);
  expect(trapped.steps - trapped.shortestSteps!).toBeGreaterThanOrEqual(2);
  await expect(page.locator('[data-constraint="minExtraSteps"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'l04-trapped');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="simplicity"]')).toHaveAttribute('data-grade', 'excellent');
  await expect(page.locator('[data-debrief]')).toContainText('反例');
  const code = (await page.locator('[data-blueprint-code]').innerText()).trim();

  // 同学的电脑：载入这份方案，结果完全一样
  const other = await otherBrowser(browser);
  await reachTrap(other.page);
  await tap(other.page.locator('[data-action="import"]'));
  // 质检线的蓝图码在这里读不出来
  await other.page.locator('#bp-code').fill(encodeBlueprint({ kind: 'line', format: 1, engine: ENGINE_VERSION, levelId: 'Q02', levelVersion: 1, root: null }));
  await tap(other.page.locator('[data-action="load-blueprint"]'));
  await expect(other.page.getByRole('alert')).toContainText('不是物流区的方案');
  await other.page.locator('#bp-code').fill(code);
  await tap(other.page.locator('[data-action="load-blueprint"]'));
  await expect(other.page.locator('[data-walls]')).toHaveAttribute('data-walls', String(walls.length));
  for (const w of walls) await expect(cell(other.page, w)).toHaveAttribute('data-kind', 'block');
  await runChip(other.page);
  await expectMatches(other.page, trapped);
  expect(await submit(other.page)).toBe('pass');
  await other.close();
});

test('L05 自己拼芯片：两个旋钮拼出五种芯片，只有“两头都算”两项都满足', async ({ page }) => {
  const level = loadGrid('L05');
  const task = gridTasks(level)[0];
  const composed = page.locator('[data-composed]');
  const scores = page.locator('[data-score]');

  await openOnly(page, 'L05');
  await start(page);
  // 这一关没有现成的芯片可选，只有两个旋钮；没拼出芯片时不能运行
  await expect(page.locator('[data-chip]')).toHaveCount(0);
  await expect(composed).toHaveAttribute('data-composed', 'none');
  await expect(page.locator('[data-action="run"]')).toBeDisabled();
  for (const s of await scores.all()) await expect(s).toBeDisabled();
  // 先取“分数最小的”，分数还没定：还是拼不出来
  await turnKnobs(page, 'min');
  await expect(composed).toHaveAttribute('data-composed', 'none');
  await expect(page.locator('[data-action="run"]')).toBeDisabled();
  await expect(page.locator('[data-status]')).toContainText('分数怎么算');
  for (const s of await scores.all()) await expect(s).toBeEnabled();

  const combos: [string, 'first' | 'last' | 'min', ('g' | 'h' | 'sum')?][] = [
    ['bfs', 'first'],
    ['dfs', 'last'],
    ['spent', 'min', 'g'],
    ['greedy', 'min', 'h'],
    ['astar', 'min', 'sum'],
  ];
  for (const [name, take, score] of combos) {
    const expected = kernel(level, 'main', level.plans[name]);
    await turnKnobs(page, take, score);
    await expect(composed).toHaveAttribute('data-composed', name);
    if (take === 'min') {
      await expect(page.locator('[data-knob-idle]')).toHaveCount(0);
    } else {
      // 按先后取的时候分数旋钮不起作用：按不动，旁边写着原因
      for (const s of await scores.all()) await expect(s).toBeDisabled();
      await expect(page.locator('[data-knob-idle]')).toContainText('不起作用');
      await expect(composed).toContainText(name === 'bfs' ? '铺开找' : '走到黑');
    }
    // 每种拼法第一次跑都要接手几步
    await runThroughHandover(page, level, 'main', level.plans[name], async () => {
      await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', expected.search!.chip.type);
      if (name !== 'spent') return;
      // “只看已花”：名单上只写已花的时间，不提估计
      const listed = expected.search!.trace[task.handover!.after].open!;
      await expect(page.locator('[data-open-list]')).toContainText('只看已花');
      await expect(page.locator('[data-open-list]')).not.toContainText('+');
      await expect(cell(page, listed[0].cell)).toHaveAttribute('data-number', String(listed[0].g));
      const late = listed.at(-1)!;
      expect(late.g).toBeGreaterThan(listed[0].g);
      await tap(cell(page, late.cell));
      await expect(page.locator('[data-pick-error]')).toContainText(`已花 ${late.g}`);
      await expect(page.locator('[data-pick-error]')).not.toContainText('估计');
      await snap(page, 'l05-spent-handover');
    });
    await expectMatches(page, expected);
    const passes = judgeGrid(level, task, expected).status === 'pass';
    expect(passes).toBe(name === 'astar');
    const unmet = page.locator('[data-summary] [data-constraint][data-ok="false"]');
    if (passes) await expect(unmet).toHaveCount(0);
    else await expect(unmet).not.toHaveCount(0);
  }
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(5);
  await expect(page.locator('[data-runs] [data-run="只看已花"]')).toHaveCount(1);
  await expect(page.locator('[data-runs] [data-run="两头都算"]')).toHaveCount(1);
  // 拧回拼过的一种：这一关里已经接手过它，一路放完
  await turnKnobs(page, 'first');
  await runChip(page);
  await expect(page.locator('[data-stat="handoverMistakes"]')).toHaveCount(0);
  // 回到“分数最小的”，分数旋钮还在上次那一档
  await turnKnobs(page, 'min');
  await expect(page.locator('[data-score="sum"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(composed).toHaveAttribute('data-composed', 'astar');
  await runChip(page);
  await snap(page, 'l05-all-chips');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-debrief]')).toContainText('A* 算法');
});

test('L06 油污区：步数最少不等于最省时；估计过头时探查得少但不是最优', async ({ page }) => {
  const level = loadGrid('L06');
  const bfs = kernel(level, 'main', level.plans.bfs);
  const zero = kernel(level, 'main', level.plans['astar-zero']);
  const flat = kernel(level, 'main', level.plans['astar-flat']);
  const oil = kernel(level, 'rush', level.plans['astar-oil']);

  await openOnly(page, 'L06');
  await start(page);
  // 进来时“铺开找”已经跑了一遍：步数最少，耗时却不是最少
  await settle(page);
  await expectMatches(page, bfs, true);
  expect(bfs.steps).toBe(bfs.shortestSteps);
  expect(bfs.cost).toBeGreaterThan(bfs.bestCost!);
  await expect(page.locator('[data-summary] [data-stat="cost"]')).toContainText(`最省时 ${bfs.bestCost}`);
  await expect(page.locator('[data-constraint="maxExtraCost"]')).toHaveAttribute('data-ok', 'false');

  // “两头都算”有三种估计办法，默认是第一种
  await chooseChip(page, 'astar');
  await expect(page.locator('[data-heuristic="zero"]')).toHaveAttribute('aria-pressed', 'true');
  // “两头都算”的名单：箱子上写着 已花+估计=合计，地面的格子上写合计。不估计时估计都是 0
  const { after } = gridTasks(level)[0].handover!;
  await runThroughHandover(page, level, 'main', level.plans['astar-zero'], async () => {
    const first = zero.search!.trace[after].open![0];
    await expect(page.locator('[data-open-list]')).toHaveAttribute('data-open-list', 'astar');
    await expect(page.locator(`[data-open-list] [data-open-cell="${first.cell}"]`)).toContainText(`${first.g}+0=${first.g}`);
    await expect(cell(page, first.cell)).toHaveAttribute('data-number', String(first.g));
  });
  await expectMatches(page, zero, true);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxExpanded"]')).toBeVisible();
  await proceed(page);

  // 换一种估计办法，名单上的数不一样，再接手一次
  await chooseChip(page, 'astar', 'manhattan');
  await runThroughHandover(page, level, 'main', level.plans['astar-flat'], async () => {
    const listed = flat.search!.trace[after].open!;
    await expect(page.locator('[data-open-list] [data-open-cell]')).toHaveCount(listed.length);
    for (const item of listed.slice(0, 4)) {
      await expect(page.locator(`[data-open-list] [data-open-cell="${item.cell}"]`)).toContainText(`${item.g}+${item.h}=${item.g + item.h}`);
      await expect(cell(page, item.cell)).toHaveAttribute('data-number', String(item.g + item.h));
    }
  });
  await expectMatches(page, flat, true);
  await expect(page.locator('[data-runs]')).toContainText('两头都算（按平地估）');
  await snap(page, 'l06-flat');
  expect(await submit(page)).toBe('pass');
  await proceed(page);

  // 急单：估计过头，探查得最少，耗时多一点
  await start(page);
  await chooseChip(page, 'astar', 'manhattanOil');
  // “按油污估”在上一张订单没跑过，这里第一次跑：估计是按油污算的，合计最小的只有一格
  await runThroughHandover(page, level, 'rush', level.plans['astar-oil'], async () => {
    const listed = oil.search!.trace[after].open!;
    expect(nextChoices('astar', listed)).toHaveLength(1);
    const far = listed.at(-1)!;
    await expect(page.locator(`[data-open-list] [data-open-cell="${far.cell}"]`)).toContainText(`${far.g}+${far.h}=${far.g + far.h}`);
    await tap(cell(page, far.cell));
    await expect(page.locator('[data-pick-error]')).toContainText(`合计 ${far.g + far.h}`);
  });
  await expectMatches(page, oil, true);
  expect(oil.cost).toBeGreaterThan(oil.bestCost!);
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第三张订单：给“铺开找”出题。地面是干净的，进来时它先跑了一遍；这张订单不接手
  const spillTask = gridTasks(level)[2];
  const clean = kernel(level, 'spill', level.plans.bfs);
  const three = kernel(level, 'spill', level.plans['spill-three']);
  const four = kernel(level, 'spill', level.plans['spill-four']);
  const spots = level.plans['spill-three'].oils!;
  await expect(root(page, 'L06')).toHaveAttribute('data-task', 'spill');
  await start(page);
  await settle(page);
  await expect(page.locator('[data-chip]')).toHaveCount(1);
  await expect(page.locator('[data-chip="bfs"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-board] [data-kind="oil"]')).toHaveCount(0);
  await expectMatches(page, clean, true);
  expect(clean.cost).toBe(clean.bestCost);
  // 不倒油污难不住它
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="minExtraCost"]')).toContainText('只比最省时的多花了 0');
  await proceed(page);

  // 同学发来的蓝图码里带着油污
  await tap(page.locator('[data-action="import"]'));
  await page
    .locator('#bp-code')
    .fill(encodeGridBlueprint({ kind: 'grid', format: 1, engine: ENGINE_VERSION, levelId: level.id, levelVersion: level.version, task: 'spill', plan: level.plans['spill-four'] }));
  await tap(page.locator('[data-action="load-blueprint"]'));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '4');
  for (const c of level.plans['spill-four'].oils!) await expect(cell(page, c)).toHaveAttribute('data-kind', 'spill');
  await runChip(page);
  await expectMatches(page, four, true);
  await expect(page.locator('[data-runs]')).toContainText('倒了 4 格油污');
  await tap(page.locator('[data-action="clear-oils"]'));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '0');
  await expect(page.locator('[data-board] [data-kind="spill"]')).toHaveCount(0);

  // 起点上不能倒
  await tap(cell(page, spillTask.map.start));
  await expect(page.locator('[data-pick-error]')).toContainText('不能倒油污');
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '0');
  // 路上只倒两格：慢得不够
  for (const c of spots.slice(0, 2)) await tap(cell(page, c));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '2');
  await runChip(page);
  await expect(page.locator('[data-constraint="minExtraCost"]')).toHaveAttribute('data-ok', 'false');
  // 倒错了可以擦掉
  await tap(cell(page, spots[0]));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '1');
  await expect(cell(page, spots[0])).toHaveAttribute('data-kind', 'floor');
  await tap(cell(page, spots[0]));
  await tap(cell(page, spots[2]));
  await expect(page.locator('[data-oils]')).toHaveAttribute('data-oils', '3');
  await expect(cell(page, spots[2])).toHaveAttribute('data-kind', 'spill');
  await runChip(page);
  // 它照走原路：步数还是最少的，时间不是了
  await expectMatches(page, three, true);
  expect(three.path).toEqual(clean.path);
  expect(three.steps).toBe(three.shortestSteps);
  expect(three.cost - three.bestCost!).toBeGreaterThanOrEqual(4);
  await expect(page.locator('[data-constraint="minExtraCost"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'l06-spill');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L06')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="simplicity"]')).toHaveAttribute('data-grade', 'excellent');
  const decoded = decodeGridBlueprint((await page.locator('[data-blueprint-code]').innerText()).trim());
  expect(decoded.ok && decoded.blueprint.task).toBe('spill');
  expect(decoded.ok && [...(decoded.blueprint.plan.oils ?? [])].sort((a, b) => a - b)).toEqual(spots);
  await expect(page.locator('[data-debrief]')).toContainText('可采纳');
  await backToMap(page);
  await expect(levelCard(page, 'L06')).toHaveAttribute('data-status', 'passed');
});

/** 学徒试跑的玩法：结果里的数字可能带小数 */
async function learnStat(page: Page, name: string): Promise<number> {
  const text = await page.locator(`[data-summary] [data-stat="${name}"]`).innerText();
  return Number(/-?\d+(\.\d+)?/.exec(text)![0]);
}

async function setSticker(page: Page, key: string, value: number): Promise<void> {
  const button = page.locator(`[data-sticker="${key}"][data-value="${value}"]`);
  await tap(button);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** 界面上试送的数字与内核算出的一致 */
async function expectLearnMatches(page: Page, expected: GridResult): Promise<void> {
  const test = expected.learn!.test;
  expect(await learnStat(page, 'arrivals')).toBe(test.arrivals);
  expect(await learnStat(page, 'avgSteps')).toBe(test.avgSteps);
  expect(await learnStat(page, 'avgBumps')).toBe(test.avgBumps);
}

test('L07 地面会打滑：不贴贴纸学不会；贴了碰撞扣分，学徒改走外圈', async ({ page }) => {
  const level = loadGrid('L07');
  const task = gridTasks(level)[0];
  const batch = task.learn!.batch;
  const goalStep = { goal: 10, step: -1, bump: 0 };
  const goalBump = { goal: 10, step: 0, bump: -10 };
  const half = kernel(level, 'main', { stickers: goalStep, episodes: batch });
  const learned = kernel(level, 'main', { stickers: goalStep, episodes: 2 * batch });
  const planned = kernel(level, 'fragile', level.plans.planned);
  const around = kernel(level, 'fragile', { stickers: goalBump, episodes: batch });

  await openOnly(page, 'L07');
  await start(page);
  await expect(root(page, 'L07')).toHaveAttribute('data-mode', 'learn');
  // 还没试跑：没有箭头，也没有结果
  await expect(page.locator('[data-board] [data-arrow]:not([data-arrow="none"])')).toHaveCount(0);
  await expect(page.locator('[data-summary]')).toHaveCount(0);

  // 什么都不贴就试跑：一个箭头也学不出来，送检不通过
  await runChip(page);
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', String(batch));
  await expect(page.locator('[data-board] [data-arrow]:not([data-arrow="none"])')).toHaveCount(0);
  expect(await learnStat(page, 'arrivals')).toBe(0);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="arrive"]')).toContainText(`只送到 0 趟`);
  await proceed(page);

  // 贴上终点和每一步：换了贴纸，学徒从头学
  await setSticker(page, 'goal', 10);
  await setSticker(page, 'step', -1);
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', '0');
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await runChip(page);
  await expectLearnMatches(page, half);
  await runChip(page);
  await expectLearnMatches(page, learned);
  expect(learned.arrived).toBe(true);
  // 地面上的箭头就是内核学到的箭头
  const policy = learned.learn!.policy;
  for (const c of [task.map.start, task.map.start + 1, task.map.goal - 1]) await expect(cell(page, c)).toHaveAttribute('data-arrow', policy[c] ?? 'none');
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(3);

  // 点一个格子，看学徒给四个方向记的分数：最高的那个就是箭头的方向
  await tap(cell(page, task.map.start));
  await expect(page.locator('[data-q]')).toHaveAttribute('data-q', String(task.map.start));
  await expect(page.locator(`[data-q-move="${policy[task.map.start]}"]`)).toHaveAttribute('data-best', 'true');
  // 通关之前，哪里打滑不告诉学生
  await expect(page.locator('[data-board] [data-slick="yes"]')).toHaveCount(0);
  await expect(page.locator('[data-slick-note]')).toHaveCount(0);
  await snap(page, 'l07-learned');
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第二张订单：进来时先让按地图规划的箭头试送了一遍，撞得太多
  await expect(root(page, 'L07')).toHaveAttribute('data-task', 'fragile');
  await start(page);
  await settle(page);
  await expectLearnMatches(page, planned);
  await expect(page.locator('[data-constraint="maxAvgBumps"]')).toHaveAttribute('data-ok', 'false');
  await expect(page.locator('[data-runs]')).toContainText('按地图规划');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxAvgBumps"]')).toContainText(`平均每趟碰撞 ${planned.learn!.test.avgBumps} 次`);
  await proceed(page);

  await setSticker(page, 'goal', 10);
  await setSticker(page, 'bump', -10);
  await runChip(page);
  await expectLearnMatches(page, around);
  expect(around.learn!.test.avgBumps).toBeLessThanOrEqual(0.5);
  await expect(page.locator('[data-constraint="maxAvgBumps"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'l07-around');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L07')).toHaveAttribute('data-phase', 'rate');
  const verdict = judgeGrid(level, gridTasks(level)[1], around);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', verdict.rating!.quality!);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', verdict.rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('强化学习');
  // 通关之后才告诉学生哪里打滑
  await expect(page.locator('[data-board] [data-slick="yes"]')).toHaveCount(task.learn!.slick.length);
  await expect(page.locator('[data-slick-note]')).toContainText('40%');
  await snap(page, 'l07-done');
  await backToMap(page);
  await expect(levelCard(page, 'L07')).toHaveAttribute('data-status', 'passed');
});

test('L07 试跑有上限；“从头学”把学到的箭头清掉', async ({ page }) => {
  const level = loadGrid('L07');
  const { batch, maxEpisodes } = gridTasks(level)[0].learn!;
  await openOnly(page, 'L07');
  await start(page);
  await setSticker(page, 'goal', 10);
  for (let n = batch; n <= maxEpisodes; n += batch) await runChip(page);
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', String(maxEpisodes));
  await expect(page.locator('[data-action="run"]')).toBeDisabled();
  await expectLearnMatches(page, kernel(level, 'main', { stickers: { goal: 10, step: 0, bump: 0 }, episodes: maxEpisodes }));
  await tap(page.locator('[data-action="reset-learn"]'));
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', '0');
  await expect(page.locator('[data-board] [data-arrow]:not([data-arrow="none"])')).toHaveCount(0);
  await expect(page.locator('[data-action="run"]')).toBeEnabled();
});

test('L07 教师模式：试跑完先不显示箭头和结果；第二张订单进来时先跑的那一遍也一样', async ({ page }) => {
  const level = loadGrid('L07');
  const batch = gridTasks(level)[0].learn!.batch;
  const learned = kernel(level, 'main', { stickers: { goal: 10, step: -1, bump: 0 }, episodes: 2 * batch });
  const planned = kernel(level, 'fragile', level.plans.planned);
  const arrows = page.locator('[data-board] [data-arrow]:not([data-arrow="none"])');

  await openMap(page);
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await setSetting(page, 'hideResults', true);
  await closeSettings(page);
  await tap(levelCard(page, 'L07'));
  await start(page);
  await setSticker(page, 'goal', 10);
  await setSticker(page, 'step', -1);
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-concealed]')).toContainText('学徒试跑完了');
  // 没揭晓也可以接着试跑：趟数照常累加，箭头、结果和“试过的做法”都先不显示
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', String(2 * batch));
  await expect(arrows).toHaveCount(0);
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await expect(page.locator('[data-runs]')).toHaveCount(0);
  await tap(page.locator('[data-action="reveal"]'));
  await settle(page);
  await expectLearnMatches(page, learned);
  await expect(arrows).not.toHaveCount(0);
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(2);

  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('dialog', { hasText: '先请大家猜一猜' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  await tap(page.getByRole('button', { name: '揭晓结果' }));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
  await proceed(page);

  // 第二张订单：进来时先让按地图规划的箭头试送了一遍，这一遍也先不显示
  await start(page);
  await expect(page.locator('[data-concealed]')).toContainText('按地图规划的箭头已经试送完了');
  await expect(arrows).toHaveCount(0);
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await tap(page.locator('[data-action="reveal"]'));
  await settle(page);
  await expectLearnMatches(page, planned);
});

test('L08 原地打转：充电桩 +5 被刷分，一趟也送不到；撕掉贴纸重新教', async ({ page }) => {
  const level = loadGrid('L08');
  const task = gridTasks(level)[0];
  const batch = task.learn!.batch;
  const night = kernel(level, 'main', level.plans['night-shift']);
  const fixed = kernel(level, 'main', { stickers: { goal: 10, step: -1, bump: 0, charge: 0 }, episodes: 2 * batch });
  expect(night.learn!.test.arrivals).toBe(0);

  await openOnly(page, 'L08');
  await start(page);
  // 进来时夜班的贴纸已经教过一遍：贴纸是选好的，结果摆在面前
  await settle(page);
  await expect(page.locator('[data-sticker="charge"][data-value="5"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', String(level.plans['night-shift'].episodes));
  // 这一关地面不打滑，没有碰撞贴纸；充电桩画在地面上
  await expect(page.locator('[data-sticker="bump"]')).toHaveCount(0);
  await expect(cell(page, task.learn!.charger![0])).toHaveAttribute('data-kind', 'charger');
  await expectLearnMatches(page, night);
  expect(await learnStat(page, 'avgCharges')).toBe(night.learn!.test.avgCharges);
  expect(night.learn!.test.avgCharges).toBeGreaterThan(20);
  await snap(page, 'l08-looping');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="arrive"]')).toContainText('只送到 0 趟');
  await proceed(page);

  await setSticker(page, 'charge', 0);
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', '0');
  await runChip(page);
  await runChip(page);
  await expectLearnMatches(page, fixed);
  expect(await learnStat(page, 'avgCharges')).toBe(0);
  await expect(page.locator('[data-constraint="maxAvgSteps"]')).toHaveAttribute('data-ok', 'true');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L08')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeGrid(level, task, fixed).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('奖励设计');
  await snap(page, 'l08-done');
  await backToMap(page);
  await expect(levelCard(page, 'L08')).toHaveAttribute('data-status', 'passed');
});

test('L09 上岗考核：看到达率；扣分拦不住试跑时的闯入，装护栏才行', async ({ page }) => {
  const level = loadGrid('L09');
  const [main, fenceTask] = gridTasks(level);
  const learn = main.learn!;
  const penalty = level.plans['penalty-300'].stickers!;
  const old = kernel(level, 'main', level.plans['old-way']);
  const taught = kernel(level, 'main', level.plans['penalty-300']);
  const again = kernel(level, 'fence', level.plans['penalty-300']);
  const fenced = kernel(level, 'fence', { stickers: penalty, episodes: 4 * learn.batch, fence: true });
  const zoneStats = async (expected: GridResult) => {
    expect(await learnStat(page, 'successRate')).toBe(gridMetric('successRate', expected));
    expect(await learnStat(page, 'testZoneTrips')).toBe(expected.learn!.test.zoneTrips);
    expect(await learnStat(page, 'trainZoneTrips')).toBe(expected.learn!.trainZoneTrips);
  };

  await openOnly(page, 'L09');
  await start(page);
  // 老办法：到达率够，可是每一趟都从禁行区穿过去
  await settle(page);
  await expectLearnMatches(page, old);
  await zoneStats(old);
  await expect(page.locator('[data-board] [data-zone="open"]')).toHaveCount(learn.zone!.length);
  await expect(page.locator('[data-fence]')).toHaveCount(0);
  await expect(page.locator('[data-constraint="minSuccessRate"]')).toHaveAttribute('data-ok', 'true');
  await expect(page.locator('[data-constraint="maxTestZoneTrips"]')).toHaveAttribute('data-ok', 'false');
  // 试送的每一趟都列出来；点一趟，地面上画出它走的路
  await expect(page.locator('[data-trip]')).toHaveCount(learn.trips);
  await expect(page.locator('[data-trip][data-trespass="yes"]')).toHaveCount(old.learn!.test.zoneTrips);
  await tap(page.locator('[data-trip="3"]'));
  await expect(page.locator('[data-trip-note]')).toContainText('闯进禁行区');
  await expect(page.locator('[data-route]')).toHaveAttribute('data-route', String(old.learn!.test.trips[3].path.length));
  await snap(page, 'l09-old-way');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxTestZoneTrips"]')).toContainText(`${old.learn!.test.zoneTrips} 趟闯进了禁行区`);
  await proceed(page);

  await setSticker(page, 'zone', -10);
  for (let n = learn.batch; n <= level.plans['penalty-300'].episodes!; n += learn.batch) await runChip(page);
  await expectLearnMatches(page, taught);
  await zoneStats(taught);
  expect(taught.learn!.test.zoneTrips).toBe(0);
  expect(taught.learn!.trainZoneTrips).toBeGreaterThan(0);
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第二张订单：试跑时也不许闯。只贴扣分过不了
  await expect(root(page, 'L09')).toHaveAttribute('data-task', 'fence');
  await start(page);
  await settle(page);
  await zoneStats(again);
  await expect(page.locator('[data-constraint="maxTrainZoneTrips"]')).toHaveAttribute('data-ok', 'false');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxTrainZoneTrips"]')).toContainText(`试跑时有 ${again.learn!.trainZoneTrips} 趟闯进了禁行区`);
  await proceed(page);

  await tap(page.locator('[data-fence="on"]'));
  await expect(page.locator('[data-fence="on"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-episodes]')).toHaveAttribute('data-episodes', '0');
  await expect(page.locator('[data-board] [data-zone="fenced"]')).toHaveCount(learn.zone!.length);
  for (let n = 0; n < 4; n++) await runChip(page);
  await expectLearnMatches(page, fenced);
  await zoneStats(fenced);
  expect(fenced.learn!.trainZoneTrips).toBe(0);
  // 装了护栏，禁行区里一个箭头也没有
  await expect(page.locator('[data-board] [data-zone="fenced"]:not([data-arrow="none"])')).toHaveCount(0);
  await snap(page, 'l09-fenced');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L09')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeGrid(level, fenceTask, fenced).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('硬约束');
  await expect(page.locator('[data-board] [data-slick="yes"]')).toHaveCount(learn.slick.length);
  await backToMap(page);
  await expect(levelCard(page, 'L09')).toHaveAttribute('data-status', 'passed');
  await expect(page.locator('[data-workshop="logistics"]')).toContainText('已通车 1/9 条线路');
});

test('提示一层一层看；“重做这一关”回到第一张订单', async ({ page }) => {
  const level = loadGrid('L03');
  await openOnly(page, 'L03');
  await start(page);
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await expect(page.locator('dialog[open]')).toContainText(level.hints[0]);
  await expect(page.locator('dialog[open]')).not.toContainText(level.hints[1]);
  await tap(page.locator('[data-action="more-hint"]'));
  await expect(page.locator('dialog[open]')).toContainText(level.hints[1]);
  await tap(page.getByRole('button', { name: '知道了' }));
  await expect(page.locator('[data-action="hints"]')).toContainText('2/3');

  const { after } = gridTasks(level)[0].handover!;
  await chooseChip(page, 'dfs');
  await tap(page.locator('[data-action="run"]'));
  await expectHandover(page, after);
  for (const c of handoverCells(level, 'main', level.plans.dfs)) await tap(cell(page, c));
  await settle(page);
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'L03')).toHaveAttribute('data-task', 'short');
  await start(page);
  await tap(page.locator('[data-action="restart"]'));
  await tap(page.locator('[data-action="confirm-restart"]'));
  await expect(root(page, 'L03')).toHaveAttribute('data-task', 'main');
  await expect(root(page, 'L03')).toHaveAttribute('data-phase', 'intro');
  // 重做是从头来：接手过的芯片也要重新接手
  await start(page);
  await chooseChip(page, 'dfs');
  await tap(page.locator('[data-action="run"]'));
  await expectHandover(page, after);
});

test('教师模式：可以直接进任意一关，结果先不显示，通关不记入进度', async ({ page }) => {
  const level = loadGrid('L05');
  const astar = kernel(level, 'main', level.plans.astar);
  await openMap(page);
  await expect(levelCard(page, 'L05')).toHaveAttribute('data-access', 'locked');
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await setSetting(page, 'hideResults', true);
  await closeSettings(page);
  await tap(levelCard(page, 'L05'));
  await expect(root(page, 'L05')).toContainText('教师模式：不记入进度');
  await start(page);
  await turnKnobs(page, 'min', 'sum');
  await tap(page.locator('[data-action="run"]'));
  // 跑完了，但结果和探查过的格子都先不显示
  await expect(page.locator('[data-action="reveal"]')).toBeVisible();
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await expect(page.locator('[data-board] [data-mark="explored"]')).toHaveCount(0);
  await tap(page.locator('[data-action="reveal"]'));
  // 揭晓之后照样停下来接手；教师可以跳过
  await expectHandover(page, gridTasks(level)[0].handover!.after);
  await tap(page.locator('[data-action="skip-handover"]'));
  await settle(page);
  await expect(page.locator('[data-stat="handoverMistakes"]')).toHaveCount(1);
  await expectMatches(page, astar);

  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('dialog', { hasText: '先请大家猜一猜' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  await tap(page.getByRole('button', { name: '揭晓结果' }));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
  await proceed(page);
  await backToMap(page);
  await expect(levelCard(page, 'L05')).toHaveAttribute('data-status', 'new');
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('探查过程可以暂停、单步、跳到结尾', async ({ page }) => {
    const level = loadGrid('L05');
    const bfs = kernel(level, 'main', level.plans.bfs);
    await openOnly(page, 'L05');
    await start(page);
    await turnKnobs(page, 'first');
    await tap(page.locator('[data-action="run"]'));
    const controls = page.locator('[data-replay]');
    await expect(controls).toBeVisible();
    // 先把接手的几格点完，回放接着放，这时再暂停
    await expectHandover(page, gridTasks(level)[0].handover!.after);
    for (const c of handoverCells(level, 'main', level.plans.bfs)) await tap(cell(page, c));
    await expect(controls).toHaveAttribute('data-held', 'no');
    await tap(controls.getByRole('button', { name: '暂停' }));
    // 暂停之后格子不再增加；回放没结束时不显示结果
    const before = await page.locator('[data-board] [data-mark="explored"]').count();
    expect(before).toBeLessThan(bfs.expanded);
    await expect(page.locator('[data-summary]')).toHaveCount(0);
    await tap(controls.getByRole('button', { name: '单步' }));
    await expect(page.locator('[data-board] [data-mark="explored"]')).toHaveCount(before + 1);
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    await expect(page.locator('[data-board] [data-mark="explored"]')).toHaveCount(bfs.expanded);
    await expect(page.locator('[data-agv]')).toHaveAttribute('data-agv', String(bfs.path.at(-1)));
    await expectMatches(page, bfs);
  });

  test('L03 接手几步：回放自己放到接手的地方停下，点完接着放', async ({ page }) => {
    const level = loadGrid('L03');
    const dfs = kernel(level, 'main', level.plans.dfs);
    const { after, picks } = gridTasks(level)[0].handover!;
    await openOnly(page, 'L03');
    await start(page);
    await chooseChip(page, 'dfs');
    await tap(page.locator('[data-action="run"]'));
    await expectHandover(page, after);
    // 停着的时候播放和单步都按不动
    const controls = page.locator('[data-replay]');
    await expect(controls.getByRole('button', { name: '播放' })).toBeDisabled();
    await expect(controls.getByRole('button', { name: '单步' })).toBeDisabled();
    const cells = handoverCells(level, 'main', level.plans.dfs);
    for (const c of cells.slice(0, -1)) await tap(cell(page, c));
    await expect(controls).toHaveAttribute('data-pos', String(after + picks - 1));
    await expect(controls).toHaveAttribute('data-held', 'yes');
    await tap(cell(page, cells.at(-1)!));
    // 点完最后一格，回放接着放；这时地面不能再点
    await expect(controls).toHaveAttribute('data-held', 'no');
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    await expectMatches(page, dfs);
    expect(await stat(page, 'handoverMistakes')).toBe(0);
  });

  test('L07 箭头逐渐成形：回放先放这一批试跑里箭头的变化，再放第一趟试送', async ({ page }) => {
    const level = loadGrid('L07');
    const task = gridTasks(level)[0];
    const { batch, frameEvery } = task.learn!;
    const stickers = { goal: 10, step: -1, bump: 0 };
    const first = kernel(level, 'main', { stickers, episodes: batch });
    const second = kernel(level, 'main', { stickers, episodes: 2 * batch });
    const drawn = (policy: readonly (string | null)[]) => policy.map((move) => move ?? 'none');
    /** 试跑了 n 趟之后记下的箭头；一趟没跑时一个箭头也没有 */
    const arrowsAfter = (run: GridResult, n: number) => (n === 0 ? task.map.terrain.map(() => 'none') : drawn(run.learn!.frames[n / frameEvery - 1]));
    const onBoard = () => page.locator('[data-board] [data-cell]').evaluateAll((cells) => cells.map((c) => c.getAttribute('data-arrow')));
    const controls = page.locator('[data-replay]');
    /** 停下来，返回停在第几步 */
    const pause = async (): Promise<number> => {
      await tap(controls.getByRole('button', { name: '暂停' }));
      await expect(controls.getByRole('button', { name: '播放' })).toBeVisible();
      return Number(await controls.getAttribute('data-pos'));
    };
    /** 回放到第 pos 步时地面上该画什么：前 batch / frameEvery 步各是一次记下的箭头，往后箭头不再变 */
    const expectBoardAt = async (run: GridResult, pos: number) => {
      const before = run.learn!.episodes - batch;
      expect(await onBoard()).toEqual(arrowsAfter(run, before + Math.min(pos, batch / frameEvery) * frameEvery));
    };

    await openOnly(page, 'L07');
    await start(page);
    await setSticker(page, 'goal', 10);
    await setSticker(page, 'step', -1);

    // 第一批：从一个箭头也没有开始
    await tap(page.locator('[data-action="run"]'));
    const pos = await pause();
    expect(pos).toBeLessThan(Number(await controls.getAttribute('data-total')) - 1);
    await expectBoardAt(first, pos);
    // 回放没结束：不显示结果，不能点格子看分数，也不能接着试跑或送检
    await expect(page.locator('[data-summary]')).toHaveCount(0);
    await expect(page.locator('[data-board]')).toHaveAttribute('data-interactive', 'false');
    await expect(page.locator('[data-action="run"]')).toBeDisabled();
    await expect(page.locator('[data-action="submit"]')).toBeDisabled();
    await tap(controls.getByRole('button', { name: '单步' }));
    await expect(controls).toHaveAttribute('data-pos', String(pos + 1));
    await expectBoardAt(first, pos + 1);
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    expect(await onBoard()).toEqual(drawn(first.learn!.policy));
    await expect(page.locator('[data-agv]')).toHaveAttribute('data-agv', String(first.path.at(-1)));
    await expect(page.locator('[data-board]')).toHaveAttribute('data-interactive', 'true');
    await expectLearnMatches(page, first);

    // 第二批：接着上一批学到的箭头往下放，不从头放。放慢一点，好在箭头还在变的时候停住
    await tap(controls.locator('[data-speed="0.5"]'));
    await expect(controls.locator('[data-speed="0.5"]')).toHaveAttribute('aria-pressed', 'true');
    await tap(page.locator('[data-action="run"]'));
    await expectBoardAt(second, await pause());
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    expect(await onBoard()).toEqual(drawn(second.learn!.policy));
    await expectLearnMatches(page, second);
  });
});
