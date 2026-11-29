import { expect, type Page } from '@playwright/test';
import { betHit, judge, judgeByReadings, metricValue, type Level, type RunResult } from '../src/core';
import {
  attemptsLeft,
  continueAfterVerdict,
  courseHash,
  expectPhase,
  kernelRun,
  loadDataset,
  loadLevel,
  nodes,
  openNode,
  openOnly,
  pickBet,
  place,
  removeNode,
  run,
  setDepth,
  setGateThreshold,
  snap,
  start,
  submit,
  reloadSaved, tap,
  test,
  train,
  verdictValue,
} from './helpers';

/**
 * 质检线九关的主流程。每个测试用课程码只开放要用的关卡，互不依赖。
 * 预期的数字不写死：测试进程用同一份内核把预置生产线算一遍，再和界面上显示的对照。
 */

const errorsOf = (r: RunResult) => r.summary.fn + r.summary.fp;

/** 下注时选哪个区间才会估中 */
function winningBet(level: Level, result: RunResult): number {
  const value = metricValue(level.bet!.metric, result);
  return level.bet!.ranges.findIndex((_, i) => betHit(level, i, value));
}

const sensor = (page: Page, name: string) => page.locator('[data-node][data-type="sensor"]', { hasText: name });

/** 第 4 关：装传感器和学习机，训练，送检通过 */
async function passQ04(page: Page, withTray: boolean): Promise<void> {
  const level = loadLevel('Q04');
  const line = level.lines[withTray ? 'learner-all' : 'learner-two'];
  await start(page);
  await place(page, 'sensor:crack', 'sensor:round', ...(withTray ? ['sensor:tray'] : []), 'learner');
  await train(page);
  expect(await submit(page, winningBet(level, kernelRun(level, line, 'test1', true)))).toBe('pass');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q04', 'rate');
}

test('Q01 手动分拣：按读数分，不一致的都是边界件', async ({ page }) => {
  const items = loadDataset('quality-first').batches.sort;
  await openOnly(page, 'Q01');
  await start(page);
  await expectPhase(page, 'Q01', 'build');
  for (const item of items) {
    await tap(page.locator(`[data-part="${item.id}"] [data-choice="${judgeByReadings(item) === 1 ? 'scrap' : 'ship'}"]`));
  }
  await expect(page.locator('[data-sorted]')).toHaveAttribute('data-sorted', String(items.length));
  await tap(page.locator('[data-action="check"]'));

  // 严格按标准卡和读数来分，和师傅不一致的只可能是边界件
  const expected = items.filter((item) => judgeByReadings(item) !== item.label).length;
  expect(expected).toBeGreaterThan(0);
  const summary = page.locator('[data-disagree]');
  await expect(summary).toHaveAttribute('data-disagree', String(expected));
  await expect(summary).toContainText('边界件');
  await snap(page, 'q01-checked');

  await tap(page.locator('[data-action="finish"]'));
  await expectPhase(page, 'Q01', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('样本');
  await tap(page.getByRole('button', { name: '回到工厂地图' }));
  await expect(page.locator('[data-level-card="Q01"]')).toHaveAttribute('data-status', 'passed');
});

test('Q02 一台传感器加一道闸门', async ({ page }) => {
  const level = loadLevel('Q02');
  await openOnly(page, 'Q02');
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
  await expect(nodes(page, 'gate').first()).toContainText('裂纹长度 > 0.80');
  await run(page, 'train');
  await snap(page, 'q02-ran');

  expect(await submit(page)).toBe('pass');
  const expected = kernelRun(level, level.lines['crack-gate'], 'test1');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q02', 'rate');
  await expect(page.locator('[data-blueprint-code]')).toContainText('RF1.');
});

test('Q02 追查错件：点开箱子里的零件能看到它走过的每一步', async ({ page }) => {
  await openOnly(page, 'Q02');
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'bin:ship');
  // 新放的闸门把阈值放在读数的中间，所以一定有好件被错杀
  await run(page, 'train');
  const wrong = page.locator('[data-bin="scrap"] [data-item][data-wrong="true"]');
  expect(await wrong.count()).toBeGreaterThan(0);
  await tap(wrong.first());
  const trace = page.locator('[data-trace]');
  await expect(trace).toContainText('错杀');
  await expect(trace).toContainText('我读到裂纹长度是');
  await expect(trace).toContainText('读数与真实尺寸');
});

test('Q03 两道闸门的参考解，三项评级与内核一致', async ({ page }) => {
  const level = loadLevel('Q03');
  await openOnly(page, 'Q03');
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'sensor:round', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
  await setGateThreshold(page, 1, 0.05);
  await expect(page.locator('[data-budget]')).toContainText('9 / 9');

  expect(await submit(page)).toBe('pass');
  const expected = kernelRun(level, level.lines['two-gates'], 'test1');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q03', 'rate');
  const rating = judge(level, expected).rating!;
  for (const [name, grade] of [['质量', rating.quality], ['成本', rating.cost], ['简洁度', rating.simplicity]] as const) {
    await expect(page.locator('[data-rating] tr', { hasText: name }).locator('[data-grade]')).toHaveAttribute('data-grade', grade!);
  }
  await snap(page, 'q03-rated');
});

test('Q03 只装颜色仪也能过关（第 5 关的伏笔）', async ({ page }) => {
  const level = loadLevel('Q03');
  await openOnly(page, 'Q03');
  await start(page);
  await place(page, 'sensor:tray', 'gate', 'bin:scrap', 'bin:ship');
  // 类别读数的闸门做“是哪一种”的判断
  await expect(nodes(page, 'gate').first()).toContainText('托盘颜色是灰');
  expect(await submit(page)).toBe('pass');
  const expected = kernelRun(level, level.lines['tray-only'], 'test1');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
});

test('Q04 学习机自己长出闸门，第一道选的是托盘颜色', async ({ page }) => {
  const level = loadLevel('Q04');
  await openOnly(page, 'Q04');
  await start(page);
  await place(page, 'sensor:crack', 'sensor:round', 'sensor:tray', 'learner');
  // 放入学习机时自动带出按判断分流的闸门和两个箱子
  await expect(nodes(page, 'gate')).toHaveCount(1);
  await expect(nodes(page, 'bin')).toHaveCount(2);
  await train(page);
  await expect(page.locator('[data-inspector="learner"]')).toContainText('托盘颜色是灰');
  await run(page, 'train');
  await expect(page.locator('[data-baselines]')).toContainText('全部放行');
  await snap(page, 'q04-trained');

  const expected = kernelRun(level, level.lines['learner-all'], 'test1', true);
  expect(await submit(page, winningBet(level, expected))).toBe('pass');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  await expect(page.locator('[data-verdict]')).toContainText('你估中了');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q04', 'rate');
});

test('Q04→Q05 自己的线用了托盘颜色：新批次翻车，追查后修好', async ({ page }) => {
  const level = loadLevel('Q05');
  await page.goto(courseHash(['Q04', 'Q05']));
  await tap(page.locator('[data-level-card="Q04"]'));
  await passQ04(page, true);
  await tap(page.locator('[data-action="next-level"]'));
  await expect(page.locator('[data-level="Q05"]')).toBeVisible();
  await start(page);

  // 沿用第 4 关的蓝图，进入后先在新到的批次上运行一次：不达标
  const broken = kernelRun(level, level.lines['learner-all'], 'arrival', true);
  expect(judge(level, broken).status).toBe('fail');
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]').first()).toBeVisible();
  await snap(page, 'q05-broken');

  // 追查一件错件：能看到学习机是按托盘颜色把它分走的
  await tap(page.locator('[data-item][data-wrong="true"]').first());
  await expect(page.locator('[data-trace]')).toContainText('托盘颜色');

  await removeNode(page, sensor(page, '颜色仪'));
  await train(page);
  await run(page, 'arrival');
  const fixed = kernelRun(level, level.lines['learner-two'], 'test1', true);
  expect(await submit(page, winningBet(level, fixed))).toBe('pass');
  expect(await verdictValue(page, '漏放')).toBe(fixed.summary.fn);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q05', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('伪相关');
});

test('Q04→Q05 自己的线没用托盘颜色：如实认可，改查隔壁 2 号线', async ({ page }) => {
  const level = loadLevel('Q05');
  await page.goto(courseHash(['Q04', 'Q05']));
  await tap(page.locator('[data-level-card="Q04"]'));
  await passQ04(page, false);
  await tap(page.locator('[data-action="next-level"]'));
  await start(page);

  await tap(page.locator('[data-action="follow-up"]'));
  await expect(page.locator('[data-order]').first()).toContainText('隔壁 2 号线');
  await start(page);
  await expect(sensor(page, '颜色仪')).toHaveCount(1);
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]').first()).toBeVisible();

  await removeNode(page, sensor(page, '颜色仪'));
  await train(page);
  const fixed = kernelRun(level, level.lines['learner-two'], 'test1', true);
  expect(await submit(page, winningBet(level, fixed))).toBe('pass');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q05', 'rate');
});

test('Q05 独立进入：没有第 4 关的蓝图时用预置线', async ({ page }) => {
  await openOnly(page, 'Q05');
  await start(page);
  await expect(sensor(page, '颜色仪')).toHaveCount(1);
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]').first()).toBeVisible();
});

test('Q06 精细度最高时抽检批变差，调低后通关', async ({ page }) => {
  const level = loadLevel('Q06');
  const d8 = kernelRun(level, level.lines['night-d8'], 'val', true);
  const d2 = kernelRun(level, level.lines['night-d2'], 'val', true);
  expect(errorsOf(d8)).toBeGreaterThan(errorsOf(d2));

  await openOnly(page, 'Q06');
  await start(page);
  const errorsRow = page.locator('[data-summary] [data-constraints] li', { hasText: '判错' });
  await expect(errorsRow).toContainText(`判错 ${errorsOf(d8)}件`);

  await setDepth(page, 2);
  await train(page);
  await run(page, 'val');
  await expect(errorsRow).toContainText(`判错 ${errorsOf(d2)}件`);

  // 精细度曲线记下了试过的两档
  await tap(page.getByRole('button', { name: '看数据表' }));
  const table = page.locator('figure table');
  await expect(table.locator('tbody tr', { hasText: /^8/ })).toContainText(`${errorsOf(d8)} 件`);
  await expect(table.locator('tbody tr', { hasText: /^2/ })).toContainText(`${errorsOf(d2)} 件`);
  await tap(page.getByRole('button', { name: '看图' }));
  await snap(page, 'q06-curve');

  const onTest = kernelRun(level, level.lines['night-d2'], 'test1', true);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  expect(await verdictValue(page, '判错')).toBe(errorsOf(onTest));
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q06', 'rate');
});

test('Q07 先看“反复送检”的演示，再在预算内交付', async ({ page }) => {
  const level = loadLevel('Q07');
  await openOnly(page, 'Q07');
  await start(page);
  await expect(page.locator('[data-cherry]')).toContainText('没见过的新批次');
  await snap(page, 'q07-demo');
  await tap(page.locator('[data-action="demo-done"]'));
  await expectPhase(page, 'Q07', 'build');

  // 起始生产线超出预算
  await expect(page.locator('[data-budget]')).toContainText('13 / 9');
  await removeNode(page, sensor(page, '粗糙度仪'));
  await removeNode(page, sensor(page, '称重台'));
  await expect(page.locator('[data-budget]')).toContainText('9 / 9');
  await setDepth(page, 2);
  await train(page);
  await run(page, 'val');

  const onTest = kernelRun(level, level.lines['night-two-d2'], 'test1', true);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  expect(await verdictValue(page, '判错')).toBe(errorsOf(onTest));
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q07', 'rate');
});

test('Q07 送检次数写入存档，刷新不能重置；用完后换验收批并记延期', async ({ page }) => {
  const level = loadLevel('Q07');
  expect(judge(level, kernelRun(level, level.lines['night-two-d8'], 'test1', true)).status).toBe('fail');

  await openOnly(page, 'Q07');
  await start(page);
  await tap(page.locator('[data-action="demo-done"]'));
  await removeNode(page, sensor(page, '粗糙度仪'));
  await removeNode(page, sensor(page, '称重台'));
  await train(page);
  expect(await attemptsLeft(page)).toBe(3);

  expect(await submit(page, 0)).toBe('fail');
  await continueAfterVerdict(page);
  expect(await attemptsLeft(page)).toBe(2);

  // 验收批是封存的：没通过时只告诉结果，不能逐件查看
  await tap(page.locator('[data-view="test"]'));
  await expect(page.locator('[data-bin="ship"]')).toContainText('封存');
  await expect(page.locator('[data-bin="ship"] [data-item]')).toHaveCount(0);

  await reloadSaved(page);
  await expectPhase(page, 'Q07', 'build');
  expect(await attemptsLeft(page)).toBe(2);

  expect(await submit(page, 0)).toBe('fail');
  await continueAfterVerdict(page);
  expect(await submit(page, 0)).toBe('fail');
  await expect(page.locator('[data-verdict]')).toContainText('交付延期');
  await continueAfterVerdict(page);
  expect(await attemptsLeft(page)).toBe(3);
  await expect(page.locator('[data-order]').first()).toContainText('交付延期');

  // 换到第二个验收批以后，用调好的方案通过
  await setDepth(page, 2);
  await train(page);
  const onSecond = kernelRun(level, level.lines['night-two-d2'], 'test2', true);
  expect(await submit(page, winningBet(level, onSecond))).toBe('pass');
  expect(await verdictValue(page, '判错')).toBe(errorsOf(onSecond));
});

test('Q08 拉开两条阈值线，把拿不准的零件送去复核', async ({ page }) => {
  const level = loadLevel('Q08');
  await openOnly(page, 'Q08');
  await start(page);
  // 起始线没有复核段，在抽检批上不达标
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]').first()).toBeVisible();

  // 两条阈值线用键盘移动：0.5 → 0.02，0.5 → 0.98
  await page.locator('[data-threshold="low"]').focus();
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowLeft');
  await page.locator('[data-threshold="high"]').focus();
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await expect(nodes(page, 'band').first()).toContainText('2% — 98%');

  // 调参数时抽检批的结果跟着重算
  const onVal = kernelRun(level, level.lines['band-ref'], 'val', true);
  await expect(page.locator('[data-bin="review"] h4')).toContainText(`${onVal.summary.reviewed} 件`);
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]')).toHaveCount(0);
  await expect(page.locator('[data-cost]')).toContainText(`成本 ${onVal.cost.total}`);

  // 四格表的每一格都能点开，对应到箱子里的零件
  const cell = page.locator('[data-cell="1-scrap"]');
  await expect(cell).toContainText(String(onVal.summary.tp));
  await tap(cell);
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await snap(page, 'q08-band');

  const onTest = kernelRun(level, level.lines['band-ref'], 'test1', true);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  expect(await verdictValue(page, '漏放')).toBe(onTest.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(onTest.summary.fp);
  expect(await verdictValue(page, '送复核')).toBe(onTest.summary.reviewed);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q08', 'rate');
});

test('Q08 另一种结构：不用学习机，手工闸门加复核箱', async ({ page }) => {
  const level = loadLevel('Q08');
  await openOnly(page, 'Q08');
  await start(page);
  // 拆掉学习机和三段闸门，留下两台传感器
  await removeNode(page, nodes(page, 'learner').first());
  await removeNode(page, nodes(page, 'band').first());

  const chooseReading = async (nth: number, reading: string, threshold: number) => {
    await openNode(page, nodes(page, 'gate').nth(nth));
    await page.getByLabel('按哪个读数判断').selectOption(reading);
    await page.getByLabel('阈值', { exact: true }).fill(String(threshold));
  };
  // 裂纹：超过 0.88 报废，0.72—0.88 送复核；圆度：超过 0.056 报废，0.044—0.056 送复核
  await place(page, 'gate', 'bin:scrap', 'gate', 'bin:review', 'gate', 'bin:scrap', 'gate', 'bin:review', 'bin:ship');
  await chooseReading(0, 'crack', 0.88);
  await chooseReading(1, 'crack', 0.72);
  await chooseReading(2, 'round', 0.056);
  await chooseReading(3, 'round', 0.044);
  await run(page, 'val');

  const onTest = kernelRun(level, level.lines['manual-review'], 'test1');
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  expect(await verdictValue(page, '漏放')).toBe(onTest.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(onTest.summary.fp);
  expect(await verdictValue(page, '送复核')).toBe(onTest.summary.reviewed);
});

test('Q09 装上复检单读取器：抽检批全对，送检时停线且不扣次数', async ({ page }) => {
  const level = loadLevel('Q09');
  await openOnly(page, 'Q09');
  await start(page);

  // 在学习机前面加装读取器
  const learnerId = await nodes(page, 'learner').first().getAttribute('data-node');
  await tap(page.locator(`[data-insert="${learnerId}"]`));
  await place(page, 'sensor:recheck');
  await train(page);
  await expect(page.locator('[data-inspector="learner"]')).toContainText('客户复检单');
  await run(page, 'val');
  const onVal = kernelRun(level, level.lines['band-recheck'], 'val', true);
  expect(errorsOf(onVal) + onVal.summary.reviewed).toBe(0);
  await expect(page.locator('[data-summary] [data-constraints] li[data-ok="false"]')).toHaveCount(0);

  expect(await attemptsLeft(page)).toBe(3);
  await tap(page.locator('[data-action="submit"]'));
  await pickBet(page, 0);
  await tap(page.locator('[data-action="confirm-submit"]'));
  const verdict = page.locator('[data-verdict]');
  await expect(verdict).toHaveAttribute('data-verdict', 'halted');
  await expect(verdict).toContainText('复检单读取器');
  await expect(verdict).toContainText('不计入次数');
  await snap(page, 'q09-halted');
  await continueAfterVerdict(page);
  expect(await attemptsLeft(page)).toBe(3);

  await removeNode(page, sensor(page, '复检单读取器'));
  await train(page);
  const onTest = kernelRun(level, level.lines['band-ref'], 'test1', true);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  await continueAfterVerdict(page);
  // 已经亲自踩过坑，不再安排“隔壁 2 号线”
  await expectPhase(page, 'Q09', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('事后信息');
});

test('Q09 没用读取器：如实通过，再去排查装了读取器的 2 号线', async ({ page }) => {
  const level = loadLevel('Q09');
  await openOnly(page, 'Q09');
  await start(page);
  const onTest = kernelRun(level, level.lines['band-ref'], 'test1', true);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  await continueAfterVerdict(page);

  await expectPhase(page, 'Q09', 'intro');
  await expect(page.locator('[data-order]').first()).toContainText('隔壁 2 号线');
  await start(page);
  await expect(sensor(page, '复检单读取器')).toHaveCount(1);
  await removeNode(page, sensor(page, '复检单读取器'));
  await train(page);
  expect(await submit(page, winningBet(level, onTest))).toBe('pass');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q09', 'rate');
});
