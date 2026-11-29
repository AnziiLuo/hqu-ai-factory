import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { convolve, DEFECT_CLASSES, judgeVision, MAP, parseVisionLevel, runVision, SIZE, visionTasks, windowAt, type VisionLevel, type VisionPlan, type VisionResult } from '../src/core';
import { backToMap, choose, goOn, keyboardOnly, levelCard, openMap, openOnly, ROOT, send, setKnob, snap, start, stat, tap, test } from './helpers';

/**
 * 视觉工位五关（V01—V05）的主流程，和三段回放（相机线、扫一遍、学习机）。预期的数字不写死：测试进程用同一份内核把方案算一遍，再和界面上显示的对照。
 * mouse、keyboard 两个项目各跑一遍。
 */

function loadVision(id: string): VisionLevel {
  return parseVisionLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

function kernel(level: VisionLevel, taskId: string, plan: VisionPlan): VisionResult {
  const task = visionTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`关卡 ${level.id} 没有订单 ${taskId}`);
  return runVision(task, plan);
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

/** 填探头里的九个数：鼠标直接填；键盘聚焦到格子上，用上下方向键一格一格调 */
async function setKernel(page: Page, values: readonly number[]): Promise<void> {
  for (const [i, value] of values.entries()) {
    const cell = page.locator(`[data-kernel-cell="${i}"]`);
    if (keyboardOnly()) {
      await cell.focus();
      for (let guard = 0; guard < 8; guard++) {
        const now = Number(await cell.inputValue());
        if (now === value) break;
        await page.keyboard.press(now < value ? 'ArrowUp' : 'ArrowDown');
      }
    } else {
      await cell.fill(String(value));
    }
    await expect(cell).toHaveValue(String(value));
  }
}

/** 装上或者卸下一个现成的探头：鼠标点，键盘聚焦后按空格 */
async function toggleProbe(page: Page, name: string): Promise<void> {
  const box = page.locator(`[data-probe="${name}"]`);
  if (keyboardOnly()) {
    await box.focus();
    await page.keyboard.press('Space');
  } else await box.click();
}

async function expectTrain(page: Page, expected: VisionResult): Promise<void> {
  await expect(page.locator('[data-summary] [data-stat="errors"]')).toHaveAttribute('data-value', String(expected.train.stats.errors));
  await expect(page.locator('[data-gallery] [data-wrong="true"]')).toHaveCount(expected.train.stats.errors);
}

/** 试产运行：试产批过一遍相机。关掉动画时一下子过完 */
async function trial(page: Page): Promise<void> {
  await tap(page.locator('[data-action="trial"]'));
  await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'done');
}

/** 相机线上各只箱子里的张数，和判错的张数 */
async function expectBins(page: Page, counts: Record<string, number>, wrongs: number): Promise<void> {
  for (const [bin, count] of Object.entries(counts)) await expect(page.locator(`[data-camera] [data-bin="${bin}"]`)).toHaveAttribute('data-count', String(count));
  await expect(page.locator('[data-camera] [data-binned][data-wrong="true"]')).toHaveCount(wrongs);
}

const VISION_LEVELS = ['V01', 'V02', 'V03', 'V04', 'V05'];

test('工厂地图：视觉工位五关按顺序解锁', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="vision"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(VISION_LEVELS.length);
  await expect(section).toContainText(`已上线 0/${VISION_LEVELS.length} 台相机`);
  await expect(levelCard(page, 'V04')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'V05')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'V01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'V02')).toHaveAttribute('data-access', 'locked');
  await tap(levelCard(page, 'V01'));
  await expect(root(page, 'V01')).toContainText('视觉工位 第 1 关');
});

test('V01 相机上线：只看亮不亮分不开；竖向探头通过；找横划痕要把探头转过来', async ({ page }) => {
  const level = loadVision('V01');
  const blank = kernel(level, 'main', level.plans.blank);
  const bright = kernel(level, 'main', level.plans.bright);
  const vertical = level.plans.vertical;
  const solved = kernel(level, 'main', vertical);
  const stale = kernel(level, 'horizontal', vertical);
  const horizontal = level.plans.horizontal;
  const turned = kernel(level, 'horizontal', horizontal);

  await openOnly(page, 'V01');
  await start(page);
  await expect(root(page, 'V01')).toHaveAttribute('data-mode', 'detect');
  await expect(page.locator('[data-gallery] [data-picture]')).toHaveCount(blank.train.stats.n);
  // 空白的探头：每张图都报“有”
  await expectTrain(page, blank);
  await expect(page.locator('[data-pixels]')).toBeVisible();
  await expect(page.locator('[data-feature-map] [data-lit="true"]')).toHaveCount(1);

  // 九个数全填 1：斑点比划痕还亮
  await setKernel(page, level.plans.bright.kernel!);
  await setKnob(page, 'threshold', level.plans.bright.threshold!);
  await expectTrain(page, bright);
  expect(bright.train.stats.errors).toBeGreaterThan(0);
  await snap(page, 'v01-bright');
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(`判错了 ${bright.test.stats.errors} 张`);
  await goOn(page);

  await setKernel(page, vertical.kernel!);
  await setKnob(page, 'threshold', vertical.threshold!);
  await expectTrain(page, solved);
  // 点一张有竖划痕的图：最亮的一格和内核算的一样
  const withScratch = visionTasks(level)[0].data.train.find((p) => p.scratch === 'v')!;
  const row = solved.train.rows.find((r) => r.id === withScratch.id)!;
  await tap(page.locator(`[data-picture="${withScratch.id}"]`));
  await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', withScratch.id);
  await expect(page.locator('[data-picture-verdict]')).toContainText(`最亮的一格是 ${row.score}`);
  await expect(page.locator(`[data-feature-map] [data-cell="${row.at}"]`)).toHaveAttribute('data-lit', 'true');
  await snap(page, 'v01-vertical');
  expect(await send(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await goOn(page);

  // 第二张订单：竖向探头还装着，找不到横划痕
  await expect(root(page, 'V01')).toHaveAttribute('data-task', 'horizontal');
  await start(page);
  await expectTrain(page, stale);
  expect(await send(page)).toBe('fail');
  await goOn(page);
  await setKernel(page, horizontal.kernel!);
  await expectTrain(page, turned);
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'V01')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('卷积核');

  await backToMap(page);
  await expect(levelCard(page, 'V01')).toHaveAttribute('data-status', 'passed');
});

test('V02 换了灯：原来的阈值不行；归一化之后重调阈值；学习机学出一个探头', async ({ page }) => {
  const level = loadVision('V02');
  const raw = kernel(level, 'main', level.plans['raw-13']);
  const rawHigh = kernel(level, 'main', level.plans['raw-30']);
  const normOld = kernel(level, 'main', level.plans['norm-13']);
  const norm = kernel(level, 'main', level.plans['norm-22']);
  const learned = kernel(level, 'learner', level.plans['learned-norm']);
  const learnedRaw = kernel(level, 'learner', level.plans['learned-raw']);

  await openOnly(page, 'V02');
  await start(page);
  // 进来时是上一关的探头和阈值：新灯下的图误报
  await expectTrain(page, raw);
  expect(await stat(page, 'falseAlarm')).toBe(raw.train.stats.falseAlarm);
  await expect(page.locator('[data-choice="source"]')).toHaveCount(0);
  expect(await send(page)).toBe('fail');
  await goOn(page);
  // 阈值调高：旧灯下的划痕漏了
  await setKnob(page, 'threshold', level.plans['raw-30'].threshold!);
  expect(await stat(page, 'missed')).toBe(rawHigh.train.stats.missed);
  expect(rawHigh.train.stats.missed).toBeGreaterThan(0);

  await choose(page, 'normalize', true);
  await setKnob(page, 'threshold', level.plans['norm-13'].threshold!);
  await expectTrain(page, normOld);
  await setKnob(page, 'threshold', level.plans['norm-22'].threshold!);
  await expectTrain(page, norm);
  await snap(page, 'v02-normalized');
  expect(await send(page)).toBe('pass');
  await goOn(page);

  // 第二张订单：学习机
  await expect(root(page, 'V02')).toHaveAttribute('data-task', 'learner');
  await start(page);
  await choose(page, 'source', 'learned');
  await expect(page.locator('[data-kernel="learned"] [data-kernel-value]')).toHaveCount(9);
  for (const [i, value] of learned.kernel!.entries()) await expect(page.locator(`[data-kernel-value="${i}"]`)).toHaveText(String(value));
  await expect(page.locator('[data-learned-threshold]')).toHaveAttribute('data-learned-threshold', String(learned.threshold));
  await expect(page.locator('[data-knob="threshold"]')).toHaveCount(0);
  await expectTrain(page, learned);
  // 归一化关掉，学习机照着没处理的图另学一个
  await choose(page, 'normalize', false);
  await expect(page.locator('[data-kernel-value="4"]')).toHaveText(String(learnedRaw.kernel![4]));
  await expectTrain(page, learnedRaw);
  await choose(page, 'normalize', true);
  await snap(page, 'v02-learned');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'V02')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('预处理');
});

test('V03 划痕在哪：只装一个探头框不全；阈值太低框大了；调对了通过', async ({ page }) => {
  const level = loadVision('V03');
  const one = kernel(level, 'main', level.plans['vertical-only']);
  const low = kernel(level, 'main', level.plans['both-low']);
  const ref = level.plans.reference;
  const solved = kernel(level, 'main', ref);

  await openOnly(page, 'V03');
  await start(page);
  await expect(root(page, 'V03')).toHaveAttribute('data-mode', 'locate');
  expect(await stat(page, 'unlocated')).toBe(one.train.stats.unlocated);
  expect(one.train.stats.unlocated).toBeGreaterThan(0);
  // 选中的是一张没框好的图：只有真实区域的虚线框
  await expect(page.locator('[data-pixels] [data-box="truth"]')).toHaveCount(1);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxUnlocated"]')).toContainText(`有 ${one.test.stats.unlocated} 张`);
  await goOn(page);

  await toggleProbe(page, 'horizontal');
  await setKnob(page, 'spark', level.plans['both-low'].spark!);
  expect(await stat(page, 'meanIou')).toBe(low.train.stats.meanIou);
  expect(await stat(page, 'unlocated')).toBe(0);
  await snap(page, 'v03-low');
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="minMeanIou"]')).toBeVisible();
  await goOn(page);

  await setKnob(page, 'spark', ref.spark!);
  expect(await stat(page, 'meanIou')).toBe(solved.train.stats.meanIou);
  // 每张图的重叠程度写在缩略图上，和内核算的一样
  for (const row of solved.train.rows.slice(0, 4)) await expect(page.locator(`[data-picture="${row.id}"]`)).toHaveAttribute('data-iou', String(row.iou));
  await tap(page.locator(`[data-picture="${solved.train.rows[0].id}"]`));
  await expect(page.locator('[data-pixels] [data-box="found"]')).toHaveCount(1);
  await snap(page, 'v03-reference');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  const task = visionTasks(level)[0];
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', judgeVision(level, task, solved).rating!.quality!);
  await expect(page.locator('[data-debrief]')).toContainText('交并比');
  await backToMap(page);
  await expect(page.locator('[data-workshop="vision"]')).toContainText(`已上线 1/${VISION_LEVELS.length} 台相机`);
});

test('V01 探头的框：挪到哪，九个乘积的和就是特征图上那一格；扫一遍；试产运行落箱；送检之后看验收批', async ({ page }) => {
  const level = loadVision('V01');
  const task = visionTasks(level)[0];
  const vertical = level.plans.vertical;
  const solved = kernel(level, 'main', vertical);
  const low = kernel(level, 'main', level.plans['vertical-low']);

  await openOnly(page, 'V01');
  await start(page);
  await setKernel(page, vertical.kernel!);
  await setKnob(page, 'threshold', vertical.threshold!);
  const picture = task.data.train.find((p) => p.scratch === 'v')!;
  const row = solved.train.rows.find((r) => r.id === picture.id)!;
  await tap(page.locator(`[data-picture="${picture.id}"]`));

  // 框一开始停在最亮的一格上：九个乘积的和就是那个最亮的值
  const sum = page.locator('[data-window]');
  await expect(sum).toHaveAttribute('data-window', String(row.at));
  await expect(sum).toHaveAttribute('data-window-sum', String(row.score));
  await expect(page.locator('[data-feature-map] [data-frame-cell]')).toHaveAttribute('data-frame-cell', String(row.at));
  // 往右挪一格：键盘用方向键，鼠标点框中心右边的那个像素
  const next = row.at + 1;
  expect(next % MAP).toBeGreaterThan(0);
  if (keyboardOnly()) {
    await page.locator('[data-frame]').focus();
    await page.keyboard.press('ArrowRight');
  } else {
    await page.locator(`[data-pixel="${(Math.floor(next / MAP) + 1) * SIZE + (next % MAP) + 1}"]`).click();
  }
  const moved = windowAt(picture.px, vertical.kernel!, next);
  expect(moved.sum).toBe(convolve(picture.px, vertical.kernel!)[next]);
  await expect(sum).toHaveAttribute('data-window', String(next));
  await expect(sum).toHaveAttribute('data-window-sum', String(moved.sum));
  await expect(sum.locator('[data-product]')).toHaveCount(9);
  for (const [i, product] of moved.products.entries()) await expect(sum.locator('[data-product]').nth(i)).toHaveAttribute('data-product', String(product));
  await expect(page.locator('[data-frame]')).toHaveAttribute('data-frame', String(next));

  // 扫一遍（关掉动画时直接到结尾）：特征图全亮，框回到最亮的一格
  await tap(page.locator('[data-action="scan"]'));
  await expect(page.locator('[data-feature-map]')).toHaveAttribute('data-upto', String(MAP * MAP));
  await expect(sum).toHaveAttribute('data-window', String(row.at));
  await expect(page.locator(`[data-feature-map] [data-cell="${row.at}"]`)).toHaveAttribute('data-lit', 'true');

  // 试产运行：还没运行时箱子是空的；运行之后每张照片落进“打磨”或“放行”
  await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'idle');
  await trial(page);
  const flagged = solved.train.rows.filter((r) => r.pred === 1).length;
  await expectBins(page, { flag: flagged, pass: solved.train.stats.n - flagged }, 0);
  // 改了方案，上一次试产运行的结果作废
  await setKnob(page, 'threshold', level.plans['vertical-low'].threshold!);
  await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'idle');
  await trial(page);
  const lowFlagged = low.train.rows.filter((r) => r.pred === 1).length;
  await expectBins(page, { flag: lowFlagged, pass: low.train.stats.n - lowFlagged }, low.train.stats.errors);
  expect(low.train.stats.errors).toBeGreaterThan(0);
  // 点开箱子里判错的一张：下面看的就是它
  const wrong = low.train.rows.find((r) => r.wrong)!;
  await tap(page.locator(`[data-binned="${wrong.id}"]`));
  await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', wrong.id);
  await expect(page.locator('[data-picture-verdict]')).toContainText('判错了');
  await snap(page, 'v01-camera');

  // 送检没过：可以切到验收批，看是哪几张判错了
  expect(await send(page)).toBe('fail');
  await goOn(page);
  await tap(page.locator('[data-view="test"]'));
  await expect(page.locator('[data-gallery]')).toHaveAttribute('data-batch', 'test');
  await expect(page.locator('[data-camera]')).toHaveAttribute('data-revealed', String(low.test.stats.n));
  const testFlagged = low.test.rows.filter((r) => r.pred === 1).length;
  await expectBins(page, { flag: testFlagged, pass: low.test.stats.n - testFlagged }, low.test.stats.errors);
  await expect(page.locator('[data-gallery] [data-wrong="true"]')).toHaveCount(low.test.stats.errors);
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-batch', 'test');
  // 一改方案就回到试产批
  await setKnob(page, 'threshold', vertical.threshold!);
  await expect(page.locator('[data-gallery]')).toHaveAttribute('data-batch', 'train');
  await expectTrain(page, solved);
});

test('V03 定位也过相机：框出来了、没框出来各一只箱子', async ({ page }) => {
  const level = loadVision('V03');
  const one = kernel(level, 'main', level.plans['vertical-only']);
  await openOnly(page, 'V03');
  await start(page);
  // 定位没有“一个探头”，不摆框
  await expect(page.locator('[data-window]')).toHaveCount(0);
  await trial(page);
  const off = one.train.rows.filter((r) => !r.box || r.iou < 0.5).length;
  await expectBins(page, { found: one.train.stats.n - one.train.stats.unlocated, none: one.train.stats.unlocated }, off);
});

test('V04 误检和漏检：只调阈值；每试一个阈值墙上多一对点；两张订单最好的阈值不一样', async ({ page }) => {
  const level = loadVision('V04');
  const [main, common] = visionTasks(level);
  const first = level.plans['from-v01'];
  const lowPlan = level.plans.low;
  const exportBest = level.plans['export-best'];
  const commonBest = level.plans['common-best'];
  const started = kernel(level, 'main', first);
  const low = kernel(level, 'main', lowPlan);
  const solved = kernel(level, 'main', exportBest);
  const stale = kernel(level, 'common', exportBest);
  const turned = kernel(level, 'common', commonBest);
  const costOf = (r: VisionResult, prices: { missed: number; falseAlarm: number }) => r.train.stats.missed * prices.missed + r.train.stats.falseAlarm * prices.falseAlarm;
  const tried = (t: number) => page.locator(`[data-tried-threshold="${t}"]`);

  await openOnly(page, 'V04');
  await start(page);
  await expect(root(page, 'V04')).toHaveAttribute('data-mode', 'detect');
  // 探头是装好的，不能改
  await expect(page.locator('[data-kernel="given"] [data-kernel-value]')).toHaveCount(9);
  await expect(page.locator('[data-kernel-cell]')).toHaveCount(0);
  for (const [i, value] of main.given!.entries()) await expect(page.locator(`[data-kernel-value="${i}"]`)).toHaveText(String(value));
  expect(await stat(page, 'missed')).toBe(started.train.stats.missed);
  expect(await stat(page, 'falseAlarm')).toBe(started.train.stats.falseAlarm);
  expect(await stat(page, 'cost')).toBe(started.train.stats.cost);
  expect(started.train.stats.cost).toBe(costOf(started, main.prices!));

  // 墙上的图：试产运行一次多一对点
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '0');
  await trial(page);
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '1');
  await expect(tried(first.threshold!)).toHaveAttribute('data-missed', String(started.train.stats.missed));
  await expect(tried(first.threshold!)).toHaveAttribute('data-false-alarm', String(started.train.stats.falseAlarm));
  await expect(tried(first.threshold!)).toHaveAttribute('data-cost', String(started.train.stats.cost));
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxCost"]')).toContainText(`${started.test.stats.cost} 元`);
  await goOn(page);

  // 阈值拧低：一张不漏，误检一大堆
  await setKnob(page, 'threshold', lowPlan.threshold!);
  expect(await stat(page, 'missed')).toBe(0);
  expect(await stat(page, 'falseAlarm')).toBe(low.train.stats.falseAlarm);
  await trial(page);
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '2');
  await expect(page.locator('[data-tradeoff] [data-series="falseAlarm"] [data-point]')).toHaveCount(2);
  await expect(page.locator(`[data-tradeoff] [data-series="falseAlarm"] [data-point="${lowPlan.threshold}"]`)).toHaveAttribute('data-value', String(low.train.stats.falseAlarm));

  await setKnob(page, 'threshold', exportBest.threshold!);
  await trial(page);
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '3');
  expect(await stat(page, 'cost')).toBe(solved.train.stats.cost);
  const flagged = solved.train.rows.filter((r) => r.pred === 1).length;
  await expectBins(page, { flag: flagged, pass: solved.train.stats.n - flagged }, solved.train.stats.errors);
  await snap(page, 'v04-export');
  expect(await send(page)).toBe('pass');
  await goOn(page);

  // 第二张订单：同一批照片、同一个探头，价钱反过来。墙上的点还在，代价那一列按新的价钱算
  await expect(root(page, 'V04')).toHaveAttribute('data-task', 'common');
  await start(page);
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '3');
  await expect(tried(exportBest.threshold!)).toHaveAttribute('data-cost', String(costOf(stale, common.prices!)));
  expect(await stat(page, 'cost')).toBe(stale.train.stats.cost);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxCost"]')).toContainText(`${stale.test.stats.cost} 元`);
  await goOn(page);
  await setKnob(page, 'threshold', commonBest.threshold!);
  await trial(page);
  await expect(page.locator('[data-tradeoff]')).toHaveAttribute('data-points', '4');
  expect(await stat(page, 'cost')).toBe(turned.train.stats.cost);
  expect(commonBest.threshold!).toBeGreaterThan(exportBest.threshold!);
  await snap(page, 'v04-common');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'V04')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('代价');
});

test('V05 三种缺陷：斑点探头空着认不出斑点；照搬竖向探头也不行；画对了混淆矩阵只剩对角线', async ({ page }) => {
  const level = loadVision('V05');
  const blank = kernel(level, 'main', level.plans.blank);
  const copy = kernel(level, 'main', level.plans['copy-vertical-low']);
  const ref = level.plans.reference;
  const solved = kernel(level, 'main', ref);
  const expectMatrix = async (r: VisionResult) => {
    for (const [i, truth] of DEFECT_CLASSES.entries()) for (const [j, pred] of DEFECT_CLASSES.entries()) await expect(page.locator(`[data-confusion] [data-cell="${truth}-${pred}"]`)).toHaveAttribute('data-value', String(r.train.confusion![i][j]));
  };

  await openOnly(page, 'V05');
  await start(page);
  await expect(root(page, 'V05')).toHaveAttribute('data-mode', 'classify');
  expect(await stat(page, 'errors')).toBe(blank.train.stats.errors);
  expect(blank.train.stats.errors).toBeGreaterThanOrEqual(6);
  await expectMatrix(blank);
  await expect(page.locator('[data-gallery] [data-wrong="true"]')).toHaveCount(blank.train.stats.errors);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(`判错了 ${blank.test.stats.errors} 张`);
  await goOn(page);

  // 照搬竖向探头
  await setKernel(page, level.plans['copy-vertical-low'].kernel!);
  await setKnob(page, 'threshold', level.plans['copy-vertical-low'].threshold!);
  expect(await stat(page, 'errors')).toBe(copy.train.stats.errors);
  await expectMatrix(copy);

  await setKernel(page, ref.kernel!);
  await setKnob(page, 'threshold', ref.threshold!);
  expect(await stat(page, 'errors')).toBe(0);
  await expectMatrix(solved);
  // 点一张斑点的照片：三个探头各自最亮的值写在判定里；换一个探头看特征图
  const spot = solved.train.classRows.find((r) => r.truth === 'spot')!;
  await tap(page.locator(`[data-picture="${spot.id}"]`));
  await expect(page.locator('[data-picture-verdict]')).toContainText(`斑点探头 ${spot.scores.spot}`);
  await expect(page.locator('[data-picture-verdict]')).toContainText(`竖向探头 ${spot.scores.v}`);
  await expect(page.locator('[data-window]')).toHaveAttribute('data-window-sum', String(spot.scores.spot));
  await choose(page, 'probe-view', 'v');
  await expect(page.locator('[data-window]')).toHaveAttribute('data-window-sum', String(spot.scores.v));
  await expect(page.locator(`[data-feature-map] [data-cell="${spot.at.v}"]`)).toHaveAttribute('data-lit', 'true');

  // 试产运行：四只箱子
  await trial(page);
  await expectBins(page, Object.fromEntries(DEFECT_CLASSES.map((c) => [c, solved.train.classRows.filter((r) => r.pred === c).length])), 0);
  await snap(page, 'v05-reference');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'V05')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('混淆矩阵');
  await backToMap(page);
  await expect(levelCard(page, 'V05')).toHaveAttribute('data-status', 'passed');
});

// ---------- 回放：打开动效时才看得到 ----------

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  const bar = (page: Page, scope: string) => page.locator(`${scope} [data-replay]`);

  test('V01 试产运行和送检：照片一张一张过相机，过完才出验收结果；扫一遍时特征图一格一格亮', async ({ page }) => {
    const level = loadVision('V01');
    const blank = kernel(level, 'main', level.plans.blank);
    const n = blank.train.stats.n;
    await openOnly(page, 'V01');
    await start(page);

    // 扫一遍：一开始只亮了一部分，可以暂停、单步、跳到结尾
    await tap(page.locator('[data-action="scan"]'));
    await expect(page.locator('[data-scan]')).toHaveAttribute('data-scanning', 'yes');
    await tap(bar(page, '[data-scan]').getByRole('button', { name: '暂停' }));
    const upto = Number(await page.locator('[data-feature-map]').getAttribute('data-upto'));
    expect(upto).toBeLessThan(MAP * MAP);
    await expect(page.locator('[data-feature-map] [data-shown="true"]')).toHaveCount(upto);
    await expect(page.locator('[data-feature-map] [data-lit="true"]')).toHaveCount(0);
    await tap(bar(page, '[data-scan]').getByRole('button', { name: '单步' }));
    await expect(page.locator('[data-feature-map]')).toHaveAttribute('data-upto', String(upto + 2));
    // 框跟着走：现在算到哪一格，九个乘积就是哪一格的
    await expect(page.locator('[data-window]')).toHaveAttribute('data-window', String(upto + 1));
    await tap(bar(page, '[data-scan]').locator('[data-action="skip"]'));
    await expect(page.locator('[data-feature-map]')).toHaveAttribute('data-upto', String(MAP * MAP));
    await expect(page.locator('[data-feature-map] [data-lit="true"]')).toHaveCount(1);
    await expect(page.locator('[data-scan]')).toHaveAttribute('data-scanning', 'no');

    // 试产运行：先暂停，看到只落箱了一部分
    await tap(page.locator('[data-action="trial"]'));
    await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'running');
    await tap(bar(page, '[data-camera-replay]').getByRole('button', { name: '暂停' }));
    const revealed = Number(await page.locator('[data-camera]').getAttribute('data-revealed'));
    expect(revealed).toBeLessThan(n);
    await expect(page.locator('[data-camera] [data-binned]')).toHaveCount(revealed);
    await tap(bar(page, '[data-camera-replay]').locator('[data-action="skip"]'));
    await expect(page.locator('[data-camera]')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('[data-camera] [data-binned]')).toHaveCount(n);

    // 送检：验收批过相机，过完之前不出验收结果，方案也改不了
    await tap(page.locator('[data-action="submit"]'));
    await expect(page.locator('[data-replaying]')).toBeVisible();
    await expect(page.locator('[data-gallery]')).toHaveAttribute('data-batch', 'test');
    await expect(page.locator('[data-verdict]')).toHaveCount(0);
    await expect(page.locator('[data-kernel-cell="0"]')).toBeDisabled();
    await tap(bar(page, '[data-camera-replay]').getByRole('button', { name: '暂停' }));
    const seen = Number(await page.locator('[data-camera]').getAttribute('data-revealed'));
    expect(seen).toBeLessThan(blank.test.stats.n);
    // 还没落箱的照片，看片台上先不亮出判对判错
    await expect(page.locator('[data-gallery] .shot-mark')).toHaveCount(seen);
    await tap(bar(page, '[data-camera-replay]').locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await goOn(page);
    await expect(page.locator('[data-gallery]')).toHaveAttribute('data-batch', 'train');
  });

  test('V02 学习机：九个数一步一步变，损失曲线跟着长，放完是学成的那一组', async ({ page }) => {
    const level = loadVision('V02');
    const learned = kernel(level, 'learner', level.plans['learned-norm']);
    const steps = learned.learned!.steps;
    await openOnly(page, 'V02');
    await start(page);
    await choose(page, 'normalize', true);
    await setKnob(page, 'threshold', level.plans['norm-22'].threshold!);
    await tap(page.locator('[data-action="submit"]'));
    await tap(bar(page, '[data-camera-replay]').locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
    await goOn(page);
    await start(page);

    await choose(page, 'source', 'learned');
    const curve = page.locator('[data-loss-curve]');
    await expect(curve).toHaveAttribute('data-total', String(steps.length));
    await tap(bar(page, '[data-learn-replay]').getByRole('button', { name: '暂停' }));
    const shown = Number(await curve.getAttribute('data-shown'));
    expect(shown).toBeLessThan(steps.length);
    // 停在第几个记录点，九个数和阈值就是那一步的，曲线也只画到那里
    await expect(curve.locator('[data-curve-point]')).toHaveCount(shown);
    await expect(page.locator('[data-learned-threshold]')).toHaveAttribute('data-learning', 'yes');
    await expect(page.locator('[data-learned-threshold]')).toHaveAttribute('data-learned-threshold', String(steps[shown - 1].threshold));
    for (const [i, value] of steps[shown - 1].kernel.entries()) await expect(page.locator(`[data-kernel-value="${i}"]`)).toHaveText(String(value));
    await tap(bar(page, '[data-learn-replay]').locator('[data-action="skip"]'));
    await expect(curve).toHaveAttribute('data-shown', String(steps.length));
    await expect(page.locator('[data-learned-threshold]')).toHaveAttribute('data-learning', 'no');
    for (const [i, value] of learned.kernel!.entries()) await expect(page.locator(`[data-kernel-value="${i}"]`)).toHaveText(String(value));
    await expect(page.locator('[data-learned-threshold]')).toHaveAttribute('data-learned-threshold', String(learned.threshold));
  });
});
