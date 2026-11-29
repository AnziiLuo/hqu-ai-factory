import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gateSteps, judgeChip, judgeNeuron, neuronTasks, parseNeuronLevel, runNeuron, type NeuronLevel, type NeuronPlan, type NeuronResult, type PartRow, type SoftGate } from '../src/core';
import { backToMap, choose, goOn, keyboardOnly, levelCard, openMap, openOnly, ROOT, send, setKnob, snap, start, stat, reloadSaved, tap, test } from './helpers';

/**
 * 拆机关三关（D01、D02、D03）的主流程。预期的数字不写死：测试进程用同一份内核把方案算一遍，再和界面上显示的对照。
 * mouse、keyboard 两个项目各跑一遍。
 *
 * 默认是在“系统要求减少动态效果”下跑的：生产线的回放和训练的回放都直接到结尾。回放本身的测试在最后一组里。
 */

function loadNeuron(id: string): NeuronLevel {
  return parseNeuronLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

function kernel(level: NeuronLevel, taskId: string, plan: NeuronPlan): NeuronResult {
  const task = neuronTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`关卡 ${level.id} 没有订单 ${taskId}`);
  return runNeuron(task, plan);
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

/** 把一个拆开的软闸门调到指定的权重和偏置 */
async function setGate(page: Page, id: string, gate: SoftGate): Promise<void> {
  await choose(page, `w1-${id}`, gate[0]);
  await choose(page, `w2-${id}`, gate[1]);
  await setKnob(page, `bias-${id}`, gate[2]);
}

async function expectTrain(page: Page, expected: NeuronResult): Promise<void> {
  await expect(page.locator('[data-summary] [data-stat="errors"]')).toHaveAttribute('data-value', String(expected.train.stats.errors));
  await expect(page.locator('[data-scatter] [data-wrong="true"]')).toHaveCount(expected.train.stats.errors);
}

/** 试产批里离别的零件最远的那一个：在图上点它，不会点到旁边的 */
function loneRow(result: NeuronResult): PartRow {
  const rows = result.train.rows;
  const gap = (a: PartRow) => Math.min(...rows.filter((b) => b !== a).map((b) => Math.hypot(a.hole - b.hole, a.shaft - b.shaft)));
  return rows.reduce((best, row) => (gap(row) > gap(best) ? row : best));
}

/** 拆开看：选中一个零件。鼠标点图上的点；键盘用图下面的下拉框 */
async function pickPart(page: Page, id: string): Promise<void> {
  if (keyboardOnly()) {
    const select = page.locator('[data-part-select]');
    await select.focus();
    // 第一项是“不看”，后面按试产批的顺序排
    await page.keyboard.press('Home');
    for (let guard = 0; guard < 80 && (await select.inputValue()) !== id; guard++) await page.keyboard.press('ArrowDown');
  } else {
    await page.locator(`[data-scatter] [data-point="${id}"]`).click();
  }
  await expect(page.locator('[data-part-select]')).toHaveValue(id);
  await expect(page.locator(`[data-scatter] [data-point="${id}"]`)).toHaveAttribute('data-selected', 'true');
}

/** 一台机器上显示的算式：零件、加起来的数、灯 */
async function expectFlow(page: Page, gate: string, part: string, z: number, lamp: 'on' | 'off' | 'dim'): Promise<void> {
  const flow = page.locator(`[data-flow="${gate}"]`);
  await expect(flow).toHaveAttribute('data-part', part);
  await expect(flow).toHaveAttribute('data-z', String(z));
  await expect(flow).toHaveAttribute('data-lamp', lamp);
}

/** 送检之后生产线上摆着的结果：验收批都过完了，每只箱子里的件数、判错的件数和内核算的一致 */
async function expectReturned(page: Page, expected: NeuronResult, review: boolean): Promise<void> {
  const rows = expected.test.rows;
  const line = page.locator('[data-return]');
  await expect(line).toHaveAttribute('data-returned', String(rows.length));
  await expect(line.locator('[data-bin]')).toHaveCount(review ? 3 : 2);
  for (const verdict of review ? ['pass', 'reject', 'review'] : ['pass', 'reject']) {
    const inside = rows.filter((r) => r.verdict === verdict);
    await expect(line.locator(`[data-bin="${verdict}"]`)).toHaveAttribute('data-count', String(inside.length));
    await expect(line.locator(`[data-bin="${verdict}"]`)).toHaveAttribute('data-wrong', String(inside.filter((r) => r.wrong).length));
  }
  await expect(line.locator('[data-line-wrong]')).toHaveAttribute('data-line-wrong', String(expected.test.stats.errors));
}

test('工厂地图：拆机关三关按顺序解锁', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="teardown"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(3);
  await expect(section).toContainText('已拆解 0/3 个元件');
  await expect(levelCard(page, 'D01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'D02')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'D03')).toHaveAttribute('data-access', 'locked');
  await tap(levelCard(page, 'D01'));
  await expect(root(page, 'D01')).toContainText('拆机关 第 1 关');
});

test('D01 斜着切：普通闸门切不开；软闸门调对权重和偏置；边界件用平滑输出送复核', async ({ page }) => {
  const level = loadNeuron('D01');
  const plain = kernel(level, 'main', level.plans['plain-hole']);
  const shifted = kernel(level, 'main', level.plans.shifted);
  const ref = level.plans.reference.gate!;
  const solved = kernel(level, 'main', level.plans.reference);
  const hard = kernel(level, 'smooth', level.plans.reference);
  const narrow = kernel(level, 'smooth', level.plans['smooth-narrow']);
  const smooth = level.plans['smooth-ref'];
  const reviewed = kernel(level, 'smooth', smooth);

  await openOnly(page, 'D01');
  await start(page);
  await expect(root(page, 'D01')).toHaveAttribute('data-mode', 'cut');
  // 进来时是普通闸门：一条竖线，切不开。普通闸门拆不开，没有“拆开看”
  await expect(page.locator('[data-scatter] [data-point]')).toHaveCount(plain.train.stats.n);
  await expect(page.locator('[data-scatter] [data-line]')).toHaveCount(1);
  await expect(page.locator('[data-part-select]')).toHaveCount(0);
  await expect(page.locator('[data-return]')).toHaveCount(0);
  await expectTrain(page, plain);
  expect(plain.train.stats.errors).toBeGreaterThan(0);
  await snap(page, 'd01-plain');
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(`判错了 ${plain.test.stats.errors} 件`);
  await goOn(page);
  // 装回生产线：验收批一件一件过完了，判错的落在哪只箱子里看得见
  await expectReturned(page, plain, false);
  expect(plain.test.stats.errors).toBeGreaterThan(0);

  // 拆开软闸门：方向对了、偏置还没调
  await choose(page, 'unit', 'soft');
  await setGate(page, 'gate', level.plans.shifted.gate!);
  await expectTrain(page, shifted);
  await setGate(page, 'gate', ref);
  await expect(page.locator('[data-gate-text="gate"]')).toHaveText('孔径 − 轴径 − 2 ≥ 0 时放行');
  await expectTrain(page, solved);
  expect(solved.train.stats.errors).toBe(0);

  // 拆开看：选一个零件，机器上显示两个读数各乘权重、加偏置得出的数，灯亮不亮
  const one = loneRow(solved);
  await expect(page.locator('[data-flow]')).toHaveCount(0);
  await pickPart(page, one.id);
  await expectFlow(page, 'gate', one.id, one.z, one.verdict === 'pass' ? 'on' : 'off');
  const steps = gateSteps(ref, one.hole, one.shaft);
  expect(steps.z).toBe(one.z);
  await expect(page.locator('[data-flow="gate"] [data-flow-z]')).toHaveText(String(steps.z).replace('-', '−'));
  await expect(page.locator('[data-flow="gate"]')).toContainText(`孔径 ${one.hole}`);
  await expect(page.locator('[data-flow="gate"]')).toContainText(`轴径 ${one.shaft}`);
  // 拧旋钮，算式跟着变
  await setGate(page, 'gate', level.plans.double.gate!);
  await expectFlow(page, 'gate', one.id, gateSteps(level.plans.double.gate!, one.hole, one.shaft).z, one.verdict === 'pass' ? 'on' : 'off');
  await setGate(page, 'gate', ref);
  await snap(page, 'd01-soft');
  expect(await send(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await goOn(page);

  // 第二张订单：边界件。硬判定有判错的，带宽太窄也不行
  await expect(root(page, 'D01')).toHaveAttribute('data-task', 'smooth');
  await start(page);
  await expect(page.locator('[data-choice="unit"]')).toHaveCount(0);
  await expectTrain(page, hard);
  expect(await send(page)).toBe('fail');
  await goOn(page);
  // 这张订单的生产线有三只箱子，硬判定时“送复核”那只是空的
  await expectReturned(page, hard, true);
  await choose(page, 'smooth', true);
  await choose(page, 'band', level.plans['smooth-narrow'].band!);
  expect(await stat(page, 'reviewed')).toBe(narrow.train.stats.reviewed);
  await expect(page.locator('[data-scatter] [data-review="true"]')).toHaveCount(narrow.train.stats.reviewed);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toBeVisible();
  await goOn(page);

  await choose(page, 'band', smooth.band!);
  expect(await stat(page, 'reviewed')).toBe(reviewed.train.stats.reviewed);
  // 送复核的零件：灯半亮
  const unsure = reviewed.train.rows.find((r) => r.verdict === 'review')!;
  await page.locator('[data-part-select]').selectOption(unsure.id);
  await expectFlow(page, 'gate', unsure.id, unsure.z, 'dim');
  await snap(page, 'd01-smooth');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'D01')).toHaveAttribute('data-phase', 'rate');
  const task = neuronTasks(level)[1];
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeNeuron(level, task, reviewed).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('激活函数');
  await expectReturned(page, reviewed, true);
  expect(reviewed.test.stats.reviewed).toBeGreaterThan(0);

  await backToMap(page);
  await expect(levelCard(page, 'D01')).toHaveAttribute('data-status', 'passed');
  await reloadSaved(page);
  await expect(levelCard(page, 'D01')).toHaveAttribute('data-status', 'passed');
});

test('D02 两刀夹住：两条线摆好后合格件落在同一个角上；去掉中间闸门的判定就夹不住', async ({ page }) => {
  const level = loadNeuron('D02');
  const ref = level.plans.reference;
  const blank = kernel(level, 'main', level.plans.blank);
  const either = kernel(level, 'main', level.plans.either);
  const solved = kernel(level, 'main', ref);
  const linear = kernel(level, 'main', level.plans['reference-linear']);
  const okCount = solved.train.rows.filter((r) => r.ok === 1).length;

  await openOnly(page, 'D02');
  await start(page);
  await expect(root(page, 'D02')).toHaveAttribute('data-mode', 'chip');
  await expectTrain(page, blank);
  expect(await send(page)).toBe('fail');
  await goOn(page);

  await setGate(page, 'h1', ref.h1!);
  await setGate(page, 'h2', ref.h2!);
  await expect(page.locator('[data-scatter] [data-line]')).toHaveCount(2);
  // 第三个闸门先调成“有一个放行就放行”：拦不住
  await setGate(page, 'out', level.plans.either.out!);
  await expectTrain(page, either);
  expect(either.train.stats.errors).toBeGreaterThan(0);

  // 换到“中间闸门的输出”：合格件全在（放行，放行）那个角上
  await tap(page.locator('[data-space="hidden"]'));
  await expect(page.locator('[data-scatter]')).toHaveAttribute('data-view', 'hidden');
  await expect(page.locator('[data-corner="11"]')).toHaveAttribute('data-ok', String(okCount));
  await expect(page.locator('[data-corner="11"]')).toHaveAttribute('data-bad', '0');
  for (const key of ['00', '10', '01']) await expect(page.locator(`[data-corner="${key}"]`)).toHaveAttribute('data-ok', '0');
  await setGate(page, 'out', ref.out!);
  await expectTrain(page, solved);
  await snap(page, 'd02-hidden');

  // 先猜再看：去掉中间闸门的判定
  await choose(page, 'linear', true);
  await expect(page.locator('[data-corners]')).toHaveCount(0);
  await expectTrain(page, linear);
  expect(linear.train.stats.errors).toBeGreaterThan(0);
  await snap(page, 'd02-linear');
  await choose(page, 'linear', false);
  await tap(page.locator('[data-space="input"]'));

  // 拆开看：三台机器连起来。前两台各算各的加权和，它们的灯（1 或 0）接到第三台的输入上
  const one = loneRow(solved);
  await pickPart(page, one.id);
  await expect(page.locator('[data-flow]')).toHaveCount(3);
  await expectFlow(page, 'h1', one.id, one.zs![0], one.hidden![0] === 1 ? 'on' : 'off');
  await expectFlow(page, 'h2', one.id, one.zs![1], one.hidden![1] === 1 ? 'on' : 'off');
  await expectFlow(page, 'out', one.id, one.z, one.verdict === 'pass' ? 'on' : 'off');
  await expect(page.locator('[data-flow="out"]')).toContainText(`闸门一的结果 ${one.hidden![0]}`);
  await expect(page.locator('[data-flow="out"]')).toContainText(`闸门二的结果 ${one.hidden![1]}`);
  await snap(page, 'd02-flow');

  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'D02')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('隐藏层');
  await expectReturned(page, solved, false);
  await backToMap(page);
  await expect(page.locator('[data-workshop="teardown"]')).toContainText('已拆解 1/3 个元件');
});

/** 点几次“训练”，每次等轮数到位 */
async function trainTo(page: Page, level: NeuronLevel, epochs: number): Promise<void> {
  const batch = level.train!.batch;
  let now = Number(await page.locator('[data-epochs]').getAttribute('data-epochs'));
  while (now < epochs) {
    await tap(page.locator('[data-action="train"]'));
    now += batch;
    await expect(page.locator('[data-epochs]')).toHaveAttribute('data-epochs', String(now));
  }
}

/** 机器上显示的九个数、损失曲线最后一点，和内核训练出来的一致 */
async function expectTrained(page: Page, expected: NeuronResult): Promise<void> {
  const t = expected.training!;
  const last = t.frames[t.frames.length - 1];
  for (const [g, gate] of ['h1', 'h2', 'out'].entries()) {
    for (let i = 0; i < 3; i++) await expect(page.locator(`[data-knob-now="${gate}-${i}"]`)).toHaveAttribute('data-value', String(t.knobs[g * 3 + i]));
  }
  const chart = page.locator('[data-loss-chart]');
  await expect(chart).toHaveAttribute('data-epoch', String(t.epochs));
  await expect(chart).toHaveAttribute('data-loss', String(last.loss));
  await expect(chart).toHaveAttribute('data-frames', String(t.frames.length));
  await expect(page.locator('[data-summary] [data-stat="loss"]')).toHaveAttribute('data-value', String(last.loss));
  await expectTrain(page, expected);
}

test('D03 让它自己调：步长太小走不到，合适的步长学会；再找一个会卡住的起点', async ({ page }) => {
  const level = loadNeuron('D03');
  const setup = level.train!;
  const { fresh, reference, slow, stuck } = level.plans;
  const full = level.plans['reference-full'];
  const untrained = kernel(level, 'main', fresh);
  const slowDone = kernel(level, 'main', slow);
  const learned = kernel(level, 'main', reference);
  const learnedFull = kernel(level, 'trap', full);
  const stuckDone = kernel(level, 'trap', stuck);
  const trap = neuronTasks(level)[1];
  const floor = trap.pass.find((c) => c.type === 'minTrainErrors')!.value;

  await openOnly(page, 'D03');
  await expect(root(page, 'D03')).toContainText('平滑输出');
  await start(page);
  await expect(root(page, 'D03')).toHaveAttribute('data-mode', 'train');
  // 进来时：最小的步长，还没有训练。三台机器上是起点的九个数，没有旋钮可拧
  await expect(page.locator('[data-choice="rate"]')).toHaveCount(setup.rates.length);
  await expect(page.locator('[data-choice="start"]')).toHaveCount(setup.starts.length);
  await expect(page.locator('[data-knob-input]')).toHaveCount(0);
  await expect(page.locator('[data-action="reset-train"]')).toBeDisabled();
  await expectTrained(page, untrained);
  expect(untrained.train.stats.errors).toBeGreaterThan(0);
  await snap(page, 'd03-start');

  // 步长太小：训练满上限还没学会
  await trainTo(page, level, setup.maxEpochs);
  await expect(page.locator('[data-action="train"]')).toBeDisabled();
  await expectTrained(page, slowDone);
  expect(slowDone.test.stats.errors).toBeGreaterThan(0);
  await expect(page.locator('[role="status"]')).toContainText('上限');
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(`判错了 ${slowDone.test.stats.errors} 件`);
  await goOn(page);
  await expectReturned(page, slowDone, false);

  // 换成合适的步长：从起点重新训练
  await choose(page, 'rate', reference.rate!);
  await expect(page.locator('[data-epochs]')).toHaveAttribute('data-epochs', '0');
  await choose(page, 'start', reference.start!);
  await trainTo(page, level, reference.epochs!);
  await expectTrained(page, learned);
  expect(learned.train.stats.errors).toBe(0);
  await expect(page.locator('[data-scatter] [data-line]')).toHaveCount(2);
  await expect(page.locator('[role="status"]')).toContainText('学会了');

  // 拆开看：三台平滑输出的机器。前两台的输出（0 到 1 的分数）接到第三台的输入上
  const one = loneRow(learned);
  await pickPart(page, one.id);
  await expectFlow(page, 'h1', one.id, one.zs![0], one.hidden![0] >= 0.5 ? 'on' : 'off');
  await expectFlow(page, 'h2', one.id, one.zs![1], one.hidden![1] >= 0.5 ? 'on' : 'off');
  await expect(page.locator('[data-flow="out"]')).toHaveAttribute('data-lamp', one.verdict === 'pass' ? 'on' : 'off');
  await expect(page.locator('[data-flow="out"]')).toContainText(`分数 ${one.score}`);
  // 中间闸门的输出那张图：零件按两个分数摆
  await tap(page.locator('[data-space="hidden"]'));
  await expect(page.locator('[data-scatter]')).toHaveAttribute('data-view', 'hidden');
  await expect(page.locator('[data-scatter] [data-point]')).toHaveCount(learned.train.stats.n);
  await expect(page.locator('[data-corners]')).toHaveCount(0);
  await tap(page.locator('[data-space="input"]'));
  await snap(page, 'd03-learned');

  expect(await send(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await goOn(page);

  // 第二张订单（出题）：步长定死，找一个会卡住的起点
  await expect(root(page, 'D03')).toHaveAttribute('data-task', 'trap');
  await start(page);
  await expect(page.locator('[data-choice="rate"]')).toHaveCount(0);
  await expect(page.locator('[data-rate]')).toHaveAttribute('data-rate', String(reference.rate));
  await expect(page.locator('[data-constraint="minEpochs"]')).toHaveAttribute('data-ok', 'false');
  // 学得会的起点不算
  await choose(page, 'start', full.start!);
  await trainTo(page, level, setup.maxEpochs);
  await expectTrained(page, learnedFull);
  await expect(page.locator('[data-constraint="minEpochs"]')).toHaveAttribute('data-ok', 'true');
  await expect(page.locator('[data-constraint="minTrainErrors"]')).toHaveAttribute('data-ok', 'false');
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="minTrainErrors"]')).toContainText('学会了');
  await goOn(page);

  // 卡住的起点：没训练满不算，训练满了才算
  await choose(page, 'start', stuck.start!);
  await expect(page.locator('[data-epochs]')).toHaveAttribute('data-epochs', '0');
  await trainTo(page, level, setup.maxEpochs - setup.batch);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="minEpochs"]')).toBeVisible();
  await goOn(page);
  await trainTo(page, level, setup.maxEpochs);
  await expectTrained(page, stuckDone);
  expect(stuckDone.train.stats.errors).toBeGreaterThanOrEqual(floor);
  await expect(page.locator('[data-constraint="minTrainErrors"]')).toHaveAttribute('data-ok', 'true');
  await expect(page.locator('[role="status"]')).toContainText('卡在半路');
  await snap(page, 'd03-stuck');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'D03')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('学习率');
  await backToMap(page);
  await expect(levelCard(page, 'D03')).toHaveAttribute('data-status', 'passed');
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('D01 装回生产线：验收批一件一件过闸门、落箱；可以暂停、单步、跳到结尾', async ({ page }) => {
    const level = loadNeuron('D01');
    const plain = kernel(level, 'main', level.plans['plain-hole']);
    const rows = plain.test.rows;
    const n = rows.length;
    /** 一件零件三小步，第三小步落箱 */
    const droppedAt = (pos: number) => Math.min(n, Math.floor(pos / 3) + (pos % 3 === 2 ? 1 : 0));

    await openOnly(page, 'D01');
    await start(page);
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    const line = page.locator('[data-return]');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('data-total', String(n * 3));
    await tap(controls.getByRole('button', { name: '暂停' }));
    // 回放期间：验收结果还没出来，方案不能改
    await expect(page.locator('[data-verdict]')).toHaveCount(0);
    await expect(line).toHaveAttribute('data-state', 'running');
    await expect(page.locator('[data-knob-input="threshold"]')).toBeDisabled();
    await expect(page.locator('[data-action="submit"]')).toBeDisabled();

    const check = async () => {
      const pos = Number(await controls.getAttribute('data-pos'));
      const seen = rows.slice(0, droppedAt(pos));
      await expect(line).toHaveAttribute('data-returned', String(seen.length));
      await expect(line.locator('[data-bin="pass"]')).toHaveAttribute('data-count', String(seen.filter((r) => r.verdict === 'pass').length));
      await expect(line.locator('[data-bin="reject"]')).toHaveAttribute('data-count', String(seen.filter((r) => r.verdict === 'reject').length));
      await expect(line.locator('[data-line-wrong]')).toHaveAttribute('data-line-wrong', String(seen.filter((r) => r.wrong).length));
      return pos;
    };
    let pos = await check();
    expect(pos).toBeLessThan(n * 3);
    // 单步走过两件
    for (let i = 0; i < 6; i++) {
      await tap(controls.getByRole('button', { name: '单步' }));
      await expect(controls).toHaveAttribute('data-pos', String(pos + 1));
      pos = await check();
    }
    // 正在过的那一件写在生产线上
    const current = rows[Math.floor(pos / 3)];
    await expect(line.locator('[data-line-now]')).toContainText(current.id);
    await expect(page.locator('[data-verdict]')).toHaveCount(0);

    // 跳到结尾：全部落箱，验收结果出来
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await goOn(page);
    await expect(line).toHaveAttribute('data-state', 'done');
    await expectReturned(page, plain, false);
    await expect(page.locator('[data-replay]')).toHaveCount(0);
    await expect(page.locator('[data-knob-input="threshold"]')).toBeEnabled();
  });

  test('D03 训练的回放：九个数自己动，线跟着挪，损失曲线一点一点长', async ({ page }) => {
    const level = loadNeuron('D03');
    const setup = level.train!;
    const { reference } = level.plans;
    const task = neuronTasks(level)[0];
    const one = kernel(level, 'main', { ...reference, epochs: setup.batch });
    const frames = one.training!.frames;
    const steps = setup.batch / setup.every;

    await openOnly(page, 'D03');
    await start(page);
    await choose(page, 'rate', reference.rate!);
    await choose(page, 'start', reference.start!);
    await tap(page.locator('[data-action="train"]'));
    const controls = page.locator('[data-train-replay] [data-replay]');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('data-total', String(steps));
    await tap(controls.getByRole('button', { name: '暂停' }));
    await expect(page.locator('[data-training]')).toHaveAttribute('data-training', 'running');
    // 训练放到半路：不能换步长和起点，不能再点训练
    await expect(page.locator(`[data-choice="rate"][data-value="${setup.rates[0]}"]`)).toBeDisabled();
    await expect(page.locator('[data-action="train"]')).toBeDisabled();

    const check = async () => {
      const pos = Number(await controls.getAttribute('data-pos'));
      const frame = frames[pos];
      const chart = page.locator('[data-loss-chart]');
      await expect(chart).toHaveAttribute('data-frames', String(pos + 1));
      await expect(chart).toHaveAttribute('data-epoch', String(frame.epoch));
      await expect(chart).toHaveAttribute('data-loss', String(frame.loss));
      await expect(page.locator('[data-knob-now="h1-0"]')).toHaveAttribute('data-value', String(frame.knobs[0]));
      await expect(page.locator('[data-knob-now="out-2"]')).toHaveAttribute('data-value', String(frame.knobs[8]));
      // 图上判错的件数按这一帧的九个数算
      await expect(page.locator('[data-scatter] [data-wrong="true"]')).toHaveCount(judgeChip(frame.knobs, task.data.train).stats.errors);
      return pos;
    };
    let pos = await check();
    expect(pos).toBeLessThan(steps);
    for (let i = 0; i < 3; i++) {
      await tap(controls.getByRole('button', { name: '单步' }));
      await expect(controls).toHaveAttribute('data-pos', String(pos + 1));
      pos = await check();
    }
    await tap(page.locator('[data-train-replay] [data-action="skip"]'));
    await expect(page.locator('[data-training]')).toHaveAttribute('data-training', 'idle');
    await expect(page.locator('[data-train-replay]')).toHaveCount(0);
    await expectTrained(page, one);
    await expect(page.locator('[data-action="train"]')).toBeEnabled();
  });
});
