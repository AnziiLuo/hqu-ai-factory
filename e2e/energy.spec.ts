import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cartAt, descentBowl, energyMetric, energyTasks, judgeEnergy, parseEnergyLevel, runEnergy, tripBandOf, tripsIfExtended, type EnergyLevel, type EnergyPlan, type EnergyResult } from '../src/core';
import { backToMap, closeSettings, keyboardOnly, levelCard, openMap, openOnly, openSettings, ROOT, setSetting, snap, start, reloadSaved, tap, test } from './helpers';

/**
 * 能源站七关（E01—E07）的主流程。每个测试用课程码只开放要用的关卡，互不依赖。
 * 预期的数字不写死：测试进程用同一份内核把方案算一遍，再和界面上显示的对照。
 * mouse、keyboard 两个项目各跑一遍。
 */

function loadEnergy(id: string): EnergyLevel {
  return parseEnergyLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

function kernel(level: EnergyLevel, taskId: string, plan: EnergyPlan): EnergyResult {
  const task = energyTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`关卡 ${level.id} 没有订单 ${taskId}`);
  return runEnergy(task, plan);
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

/** 结果区里的一个数 */
async function stat(page: Page, name: string): Promise<number> {
  return Number(await page.locator(`[data-summary] [data-stat="${name}"]`).getAttribute('data-value'));
}

/** 调一个旋钮：鼠标直接填数；键盘聚焦到滑块上，用方向键一格一格挪 */
async function setKnob(page: Page, name: string, value: number): Promise<void> {
  const input = page.locator(`[data-knob-input="${name}"]`);
  if (keyboardOnly()) {
    const slider = page.locator(`[data-knob="${name}"]`);
    await slider.focus();
    const step = Number(await slider.getAttribute('step'));
    for (let guard = 0; guard < 400; guard++) {
      const now = Number(await slider.inputValue());
      if (Math.abs(now - value) < step / 2) break;
      await page.keyboard.press(now < value ? 'ArrowRight' : 'ArrowLeft');
    }
  } else {
    await input.fill(String(value));
  }
  await expect(input).toHaveValue(String(value));
}

async function choose(page: Page, name: string, value: string | number | boolean): Promise<void> {
  const button = page.locator(`[data-choice="${name}"][data-value="${value}"]`);
  await tap(button);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

async function submit(page: Page): Promise<'pass' | 'fail' | 'halted'> {
  await tap(page.locator('[data-action="submit"]'));
  const verdict = page.locator('[data-verdict]');
  await expect(verdict).toBeVisible();
  return (await verdict.getAttribute('data-verdict')) as 'pass' | 'fail' | 'halted';
}

/** 第 6 关：把一个班次放到一边，或者放回来。鼠标点图上的那个点，键盘在它的开关上按回车 */
async function toggleShift(page: Page, id: string): Promise<void> {
  if (keyboardOnly()) {
    await tap(page.locator(`[data-breaker="${id}"]`));
    return;
  }
  const box = (await page.locator(`[data-point="${id}"] path`).last().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** 师傅现在说的话 */
const speech = (page: Page) => page.locator('.hud-talk [role="status"]');

async function proceed(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
}

/** 界面上历史班次的平均偏差与内核算出的一致 */
async function expectHistory(page: Page, expected: EnergyResult): Promise<void> {
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-batch', 'train');
  expect(await stat(page, 'mae')).toBe(expected.train.stats.mae);
}

test('工厂地图：能源站七关按顺序解锁，与别的车间互不影响', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="energy"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(7);
  await expect(section).toContainText('已接通 0/7 路供电');
  await expect(levelCard(page, 'E01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'E02')).toHaveAttribute('data-access', 'locked');
  await tap(levelCard(page, 'E01'));
  await expect(root(page, 'E01')).toContainText('能源站 第 1 关');
});

test('E01 先报个数：订得太低过不了，订在平均数附近通过', async ({ page }) => {
  const level = loadEnergy('E01');
  const task = energyTasks(level)[0];
  const low = kernel(level, 'main', level.plans.bottom);
  const mean = kernel(level, 'main', level.plans.mean);

  await openOnly(page, 'E01');
  await expect(page.locator('[data-order]').first()).toContainText('订同一个数');
  await start(page);
  await expect(root(page, 'E01')).toHaveAttribute('data-mode', 'constant');
  // 只报一个数：按班次排开的柱子
  await expect(page.locator('[data-chart]')).toHaveAttribute('data-chart', 'bars');
  await expect(page.locator('[data-point]')).toHaveCount(task.data.train.length);
  await expectHistory(page, low);
  await expect(page.locator('[data-point][data-trip="true"]')).toHaveCount(low.train.stats.trips);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxMae"]')).toContainText(`平均偏差 ${low.test.stats.mae} 千瓦`);
  await proceed(page);

  await setKnob(page, 'value', level.plans.mean.value!);
  await expectHistory(page, mean);
  await snap(page, 'e01-mean');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'E01')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', judgeEnergy(level, task, mean).rating!.quality!);
  await expect(page.locator('[data-debrief]')).toContainText('回归');
  await snap(page, 'e01-done');

  await tap(page.getByRole('button', { name: '回到工厂地图' }));
  await expect(levelCard(page, 'E01')).toHaveAttribute('data-status', 'passed');
  await expect(levelCard(page, 'E01')).toContainText('偏差');
  await reloadSaved(page);
  await expect(levelCard(page, 'E01')).toHaveAttribute('data-status', 'passed');
});

test('E02 拉一条线：水平线过不了，调好斜率和截距通过；数字可以在数据表里看', async ({ page }) => {
  const level = loadEnergy('E02');
  const flat = kernel(level, 'main', level.plans.flat);
  const ref = kernel(level, 'main', level.plans.reference);

  await openOnly(page, 'E02');
  await start(page);
  await expect(page.locator('[data-chart]')).toHaveAttribute('data-chart', 'scatter');
  await expect(page.locator('[data-model-line]')).toHaveCount(1);
  await expectHistory(page, flat);
  // 配电房：平时记的是上周这一批；指着一个班次，功率表显示它
  const room = page.locator('[data-power-room]');
  await expect(room).toHaveAttribute('data-revealed', String(flat.train.rows.length));
  await expect(room).toHaveAttribute('data-stops', String(flat.train.stats.trips));
  await expect(room).toHaveAttribute('data-state', 'idle');
  const tripped = flat.train.rows.find((r) => r.trip)!;
  const fine = flat.train.rows.find((r) => !r.trip)!;
  await page.locator(`[data-breaker="${tripped.id}"]`).focus();
  await expect(room).toHaveAttribute('data-shift', tripped.id);
  await expect(room).toHaveAttribute('data-state', 'trip');
  await expect(room.locator('[data-power-line]')).toContainText('跳闸');
  await page.locator(`[data-breaker="${fine.id}"]`).focus();
  await expect(room).toHaveAttribute('data-state', 'ok');
  await expect(room.locator('[data-power-line]')).toContainText(`多订 ${Math.round((fine.reserved - fine.actual) * 10) / 10}`);
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  await setKnob(page, 'slope', level.plans.reference.slope!);
  await setKnob(page, 'intercept', level.plans.reference.intercept!);
  await expectHistory(page, ref);
  await expect(page.locator('[data-predictor]')).toContainText('预估功率 = 150 + 2.4 × 负载');
  await snap(page, 'e02-line');

  // 数据表：每个班次一行，跳闸的班次数和图上一致
  await tap(page.locator('[data-action="toggle-table"]'));
  await expect(page.locator('[data-shift-table] [data-shift]')).toHaveCount(ref.train.rows.length);
  await expect(page.locator('[data-shift-table] [data-trip="true"]')).toHaveCount(ref.train.stats.trips);
  await tap(page.locator('[data-action="toggle-table"]'));

  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-debrief]')).toContainText('线性模型');
});

test('E03 自动校准：先交一条自己拉的线，“一键校准”才能按；校准之后两条线并排', async ({ page }) => {
  const level = loadEnergy('E03');
  const mean = kernel(level, 'main', level.plans.mean);
  const rough = kernel(level, 'main', level.plans.rough);
  const auto = kernel(level, 'main', level.plans.auto);
  const autofit = page.locator('[data-action="autofit"]');

  await openOnly(page, 'E03');
  await start(page);
  await expectHistory(page, mean);
  expect(Math.abs(await stat(page, 'r2'))).toBeLessThan(0.02);
  // 还没送检：送检那一批上的要求先不判
  await expect(page.locator('[data-constraint="minR2"]')).toHaveAttribute('data-ok', 'unknown');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="minR2"]')).toContainText(`R² 只有 ${mean.test.stats.r2}`);
  await proceed(page);
  await expect(page.locator('[data-constraint="minR2"]')).toHaveAttribute('data-ok', 'false');
  // 进来时摆好的水平线原样交上去，不算自己拉的：“一键校准”还是按不动
  await expect(autofit).toBeDisabled();
  await expect(autofit).toHaveAttribute('data-locked', 'true');
  await expect(speech(page)).toContainText('进来时那条水平线');
  await expect(page.locator('[data-ghost-line]')).toHaveCount(0);

  // 自己拉一条（拉得马虎，过不了也算数）
  await setKnob(page, 'slope', level.plans.rough.slope!);
  await setKnob(page, 'intercept', level.plans.rough.intercept!);
  await expectHistory(page, rough);
  await expect(autofit).toBeDisabled();
  expect(await submit(page)).toBe('fail');
  await proceed(page);
  await expect(autofit).toBeEnabled();
  await expect(speech(page)).toContainText('你的线交过了');

  await tap(autofit);
  await expect(page.locator('[data-auto]')).toHaveAttribute('data-auto', 'on');
  await expectHistory(page, auto);
  expect(await stat(page, 'r2')).toBe(auto.train.stats.r2);
  // 自己交的那条线留在图上，图例里有它；看板上两条线的成绩并排，数字和内核一致
  await expect(page.locator('[data-ghost-line]')).toHaveCount(1);
  await expect(page.locator('[data-ghost-key]')).toContainText('你自己交的那条线');
  await expect(page.locator('[data-cell="mine-mae"]')).toHaveText(String(rough.train.stats.mae));
  await expect(page.locator('[data-cell="mine-r2"]')).toHaveText(String(rough.train.stats.r2));
  await expect(page.locator('[data-cell="auto-mae"]')).toHaveText(String(auto.train.stats.mae));
  expect(auto.train.stats.mae).toBeLessThanOrEqual(rough.train.stats.mae);
  // 手一动旋钮就改回手调
  await setKnob(page, 'slope', 1);
  await expect(page.locator('[data-auto]')).toHaveAttribute('data-auto', 'off');
  await expect(page.locator('[data-compare-lines]')).toHaveCount(0);
  await tap(autofit);
  await snap(page, 'e03-auto');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'E03')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-debrief]')).toContainText('最小二乘');

  // 通关之后可以看送检的那一批班次
  await tap(page.locator('[data-view="test"]'));
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-batch', 'test');
  expect(await stat(page, 'mae')).toBe(auto.test.stats.mae);
  await expect(page.locator('[data-point]')).toHaveCount(auto.test.rows.length);

  // “重做这一关”：先表态从头来
  await tap(page.locator('[data-action="restart"]'));
  await tap(page.locator('[data-action="confirm-restart"]'));
  await start(page);
  await expect(autofit).toBeDisabled();
});

test('E04 一步一步调：步长太小走不到，太大越走越远，合适的步长几步就到', async ({ page }) => {
  const level = loadEnergy('E04');
  const task = energyTasks(level)[0];
  const tiny = kernel(level, 'main', level.plans.tiny);
  const wild = kernel(level, 'main', level.plans.wild);
  const steady = kernel(level, 'main', level.plans['steady-6']);
  const bowl = descentBowl(task.data.train, task.feature);
  const groove = page.locator('[data-bowl]');
  /** 小车在槽里的位置和内核算的一致 */
  const expectCart = async (result: EnergyResult) => {
    const last = result.path[result.path.length - 1];
    const cart = cartAt(last, bowl);
    await expect(groove).toHaveAttribute('data-cart-step', String(last.step));
    await expect(groove).toHaveAttribute('data-cart-offset', String(cart.offset));
    await expect(groove).toHaveAttribute('data-cart-height', String(cart.height));
    await expect(groove.locator('[data-bowl-line]')).toContainText(`离槽底 ${Math.round(Math.abs(cart.offset) * 10) / 10}`);
  };

  await openOnly(page, 'E04');
  await start(page);
  // 出厂设置：小车在出发的这一侧，还没有走过的位置
  await expect(groove).toHaveAttribute('data-cart-step', '0');
  await expect(groove).toHaveAttribute('data-cart-side', 'start');
  await expect(groove.locator('[data-cart]')).toHaveCount(1);
  await expect(groove.locator('[data-trail]')).toHaveCount(0);
  await expect(groove).toContainText('偏差平方的平均数');
  await choose(page, 'rate', 0.02);
  await tap(page.locator('[data-action="step-all"]'));
  await expect(page.locator('[data-steps]')).toHaveAttribute('data-steps', '10');
  await expect(page.locator('[data-action="step"]')).toBeDisabled();
  await expectHistory(page, tiny);
  // 步长太小：小车一直在出发的这一侧，10 步还离槽底很远
  await expectCart(tiny);
  await expect(groove).toHaveAttribute('data-cart-side', 'start');
  await expect(groove.locator('[data-trail]')).toHaveCount(10);
  // 量的是历史班次，所以不用送检就知道够不够
  await expect(page.locator('[data-constraint="maxTrainMae"]')).toHaveAttribute('data-ok', 'false');
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  // 步长太大：每一步的偏差都比上一步大
  await choose(page, 'rate', 1.1);
  await expect(page.locator('[data-steps]')).toHaveAttribute('data-steps', '0');
  await tap(page.locator('[data-action="step-all"]'));
  await expectHistory(page, wild);
  await expect(page.locator('[data-path] [data-worse="true"]')).toHaveCount(10);
  // 越冲越高：小车冲出了画面，图上说一声，数字照样写着
  await expectCart(wild);
  await expect(groove).toHaveAttribute('data-cart-off', /left|right/);
  await expect(groove.locator('[data-cart]')).toHaveCount(0);
  await expect(groove.locator('[data-cart-out]')).toContainText('小车冲出这张图了');
  await expect(speech(page)).toContainText('越冲越高');
  expect(Math.abs(wild.path[10].offset)).toBeGreaterThan(Math.abs(wild.path[0].offset) * 5);
  // 线跑到图外面去了：图上要说一声，不能只剩一张没有线的图
  await expect(page.locator('[data-line-off]')).toHaveCount(1);
  await snap(page, 'e04-wild');

  await choose(page, 'rate', 0.3);
  for (let i = 0; i < 6; i++) await tap(page.locator('[data-action="step"]'));
  await expect(page.locator('[data-path] [data-step]')).toHaveCount(7);
  await expectCart(steady);
  await expect(groove.locator('[data-cart]')).toHaveCount(1);
  await expect(groove.locator('[data-trail]')).toHaveCount(6);
  await expect(groove).not.toHaveAttribute('data-cart-off', /./);
  await expect(page.locator('[data-path] [data-worse="true"]')).toHaveCount(0);
  await expect(page.locator('[data-line-off]')).toHaveCount(0);
  await expectHistory(page, steady);
  await expect(page.locator('[data-constraint="maxTrainMae"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'e04-steady');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeEnergy(level, task, steady).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('梯度下降');
});

test('E05 该装哪些表：只装负载表不够；无关的表帮不上忙；超出预算不能运行', async ({ page }) => {
  const level = loadEnergy('E05');
  const task = energyTasks(level)[0];
  const loadOnly = kernel(level, 'main', level.plans['load-only']);
  const both = kernel(level, 'main', level.plans['load-speed']);
  const meter = (key: string) => page.locator(`[data-meter="${key}"]`);
  /** 复选框：鼠标点，键盘聚焦后按空格 */
  const toggle = async (key: string) => {
    if (keyboardOnly()) {
      await meter(key).focus();
      await page.keyboard.press('Space');
    } else await meter(key).click();
  };

  await openOnly(page, 'E05');
  await start(page);
  await expect(meter('load')).toBeChecked();
  await expectHistory(page, loadOnly);
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  // 四块全装：超出预算
  for (const key of ['speed', 'temp', 'crew']) await toggle(key);
  await expect(page.locator('[data-spent]')).toHaveAttribute('data-spent', '11');
  await expect(page.locator('[data-halted]')).toContainText('超过了预算');
  expect(await submit(page)).toBe('halted');
  await proceed(page);

  await toggle('temp');
  await toggle('crew');
  await expect(meter('speed')).toBeChecked();
  await expectHistory(page, both);
  // 每块表一个系数；转速的系数小，影响并不小
  await expect(page.locator('[data-weights] [data-weight]')).toHaveCount(2);
  const impact = Number(await page.locator('[data-weight="speed"] [data-impact]').innerText());
  expect(impact).toBeGreaterThan(30);
  await snap(page, 'e05-meters');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  const rating = judgeEnergy(level, task, both).rating!;
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', rating.cost!);
  await expect(page.locator('[data-rating] [data-dim="simplicity"]')).toHaveAttribute('data-grade', rating.simplicity!);
  await expect(page.locator('[data-debrief]')).toContainText('无关特征');
});

test('E06 一次大失误：自己找出该放到一边的班次再校准；加安全余量到不跳闸', async ({ page }) => {
  const level = loadEnergy('E06');
  const [mainTask, marginTask] = energyTasks(level);
  const keep = kernel(level, 'main', level.plans.keep);
  const drop = kernel(level, 'main', level.plans['pick-right']);
  const wrong = kernel(level, 'main', level.plans['pick-wrong']);
  const both = kernel(level, 'main', level.plans['pick-both']);
  const [outlier, decoy] = level.plans['pick-both'].exclude!;
  const other = mainTask.data.train.find((x) => x.id !== outlier && x.id !== decoy)!.id;
  const count = page.locator('[data-aside-count]');
  const none = kernel(level, 'margin', level.plans['no-margin']);
  const safe = kernel(level, 'margin', level.plans['by-history']);

  await openOnly(page, 'E06');
  await start(page);
  await expect(root(page, 'E06')).toHaveAttribute('data-mode', 'clean');
  await expectHistory(page, keep);
  // 没有人说哪个班次异常：图上、开关上、数据表里都没有标
  await expect(page.locator('[data-chart]')).not.toContainText('异常');
  await expect(page.locator('[data-chart]')).not.toContainText('卡滞');
  for (const label of await page.locator('[data-breaker]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))) expect(label).not.toMatch(/异常|卡滞/);
  await expect(page.locator('[data-point][data-aside]')).toHaveCount(0);
  await expect(count).toHaveAttribute('data-aside-count', '0');
  await expect(page.locator('[data-kept-stats]')).toHaveCount(0);
  await expect(page.locator('[data-no-aside]')).toBeVisible();
  await snap(page, 'e06-keep');
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  // 放错了：一个正常班次。偏差降不下来，过不了
  await toggleShift(page, decoy);
  await expect(count).toHaveAttribute('data-aside', decoy);
  await expect(page.locator(`[data-breaker="${decoy}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`[data-breaker="${decoy}"]`)).toHaveAttribute('aria-label', /已经放到一边/);
  await expect(page.locator('[data-point][data-aside]')).toHaveCount(1);
  await expectHistory(page, wrong);
  expect(Number(await page.locator('[data-cell="kept-rmse"]').innerText())).toBe(wrong.trainKept!.rmse);
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  // 再放一个：这回是那个异常班次。最多放两个，第三个放不进去
  await toggleShift(page, outlier);
  await expect(count).toHaveAttribute('data-aside-count', '2');
  await expectHistory(page, both);
  await toggleShift(page, other);
  await expect(count).toHaveAttribute('data-aside-count', '2');
  await expect(speech(page)).toContainText('最多放 2 个');
  await expect(page.locator(`[data-breaker="${other}"]`)).toHaveAttribute('aria-pressed', 'false');

  // 把放错的那个放回来：只剩异常班次。同一条线，两种算法：含它时，均方根偏差被拉高得多
  await toggleShift(page, decoy);
  await expect(count).toHaveAttribute('data-aside', outlier);
  await expectHistory(page, drop);
  expect(Number(await page.locator('[data-cell="all-rmse"]').innerText())).toBe(drop.train.stats.rmse);
  expect(Number(await page.locator('[data-cell="kept-rmse"]').innerText())).toBe(drop.trainKept!.rmse);
  expect(Number(await page.locator('[data-cell="kept-mae"]').innerText())).toBe(drop.trainKept!.mae);
  expect(drop.train.stats.rmse - drop.trainKept!.rmse).toBeGreaterThan(drop.train.stats.mae - drop.trainKept!.mae + 10);
  await snap(page, 'e06-aside');
  // “全部放回来”再放一次，结果一样
  await tap(page.locator('[data-action="clear-aside"]'));
  await expectHistory(page, keep);
  await toggleShift(page, outlier);
  await expectHistory(page, drop);
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  await proceed(page);

  // 第二张订单：不加余量，下周有班次跳闸
  await expect(root(page, 'E06')).toHaveAttribute('data-task', 'margin');
  await start(page);
  // 沿用上一张订单上自己放到一边的班次
  await expect(count).toHaveAttribute('data-aside', outlier);
  await expect(page.locator(`[data-breaker="${outlier}"]`)).toHaveAttribute('aria-pressed', 'true');
  expect(await stat(page, 'trips')).toBe(none.train.stats.trips);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxTrips"]')).toContainText(`有 ${none.test.stats.trips} 个班次跳闸了`);
  await proceed(page);

  await setKnob(page, 'margin', level.plans['by-history'].margin!);
  expect(await stat(page, 'trips')).toBe(1);
  await expect(page.locator('[data-aside-trips]')).toHaveAttribute('data-aside-trips', '1');
  expect(await stat(page, 'avgWaste')).toBe(safe.train.stats.avgWaste);
  await snap(page, 'e06-margin');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'E06')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeEnergy(level, marginTask, safe).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('安全余量');
});

test('E07 新设备进厂：老预估器伸出去全跳闸；先按铭牌订，再用新数据重新校准', async ({ page }) => {
  const level = loadEnergy('E07');
  const [, second] = energyTasks(level);
  const oldAll = kernel(level, 'main', level.plans['old-all']);
  const oldRange = kernel(level, 'main', level.plans['old-range']);
  const fresh = kernel(level, 'recalibrate', level.plans['new-all']);
  const n = oldAll.test.rows.length;

  await openOnly(page, 'E07');
  await start(page);
  // 先表态：还没猜，送检按了不走
  await expect(speech(page)).toContainText(`${n} 个班次会跳闸几个`);
  await expect(page.locator('[data-choice="guess"]')).toHaveCount(4);
  await tap(page.locator('[data-action="submit"]'));
  await expect(speech(page)).toContainText('先回答我的问题');
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  await expect(page.locator('[data-guess-result]')).toHaveCount(0);
  await choose(page, 'guess', 'few');
  await choose(page, 'guess', 'half');
  // 第一张订单只能用老数据；校准没覆盖到的范围打了底纹
  await expect(page.locator('[data-choice="source"]')).toHaveCount(1);
  await expect(page.locator('[data-out-of-range]')).toHaveCount(1);
  expect(await stat(page, 'r2')).toBe(oldAll.train.stats.r2);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxTrips"]')).toContainText(`有 ${oldAll.test.stats.trips} 个班次跳闸了`);
  await proceed(page);
  // 开过工了：说猜中没有，猜的不能再改。猜错了不影响后面通关
  expect(tripsIfExtended(energyTasks(level)[0])).toBe(oldAll.test.stats.trips);
  const hit = tripBandOf(oldAll.test.stats.trips, n) === 'half';
  await expect(page.locator('[data-guess-result]')).toHaveAttribute('data-hit', String(hit));
  await expect(page.locator('[data-guess-result]')).toContainText(`实际跳闸 ${oldAll.test.stats.trips} 个：${hit ? '猜中了' : '没猜中'}`);
  await expect(speech(page)).toContainText(`实际跳闸 ${oldAll.test.stats.trips} 个`);
  await expect(page.locator('[data-choice="guess"][data-value="most"]')).toBeDisabled();
  await expect(page.locator('[data-choice="guess"][data-value="half"]')).toHaveAttribute('aria-pressed', 'true');

  await choose(page, 'scope', 'range');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  expect(oldRange.test.stats.trips).toBe(0);

  await start(page);
  await expect(root(page, 'E07')).toHaveAttribute('data-task', 'recalibrate');
  // 第二张订单不用再猜
  await expect(page.locator('[data-choice="guess"]')).toHaveCount(0);
  await expect(page.locator('[data-choice="source"]')).toHaveCount(3);
  // 新设备试运行的班次也画在图上，按铭牌订的是短横线
  await expect(page.locator('[data-point][data-rated="true"]')).toHaveCount(second.data.extra.length);
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  await choose(page, 'source', 'new');
  await choose(page, 'scope', 'all');
  await snap(page, 'e07-new');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'E07')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', judgeEnergy(level, second, fresh).rating!.quality!);
  expect(energyMetric('mae', fresh)).toBe(fresh.test.stats.mae);
  await expect(page.locator('[data-debrief]')).toContainText('外推');
  await backToMap(page);
  await expect(levelCard(page, 'E07')).toHaveAttribute('data-status', 'passed');
  await expect(page.locator('[data-workshop="energy"]')).toContainText('已接通 1/7 路供电');
});

test('能源站：提示一层一层看；“重做这一关”回到第一张订单', async ({ page }) => {
  const level = loadEnergy('E06');
  await openOnly(page, 'E06');
  await start(page);
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await expect(page.locator('dialog[open]')).toContainText(level.hints[0]);
  await expect(page.locator('dialog[open]')).not.toContainText(level.hints[1]);
  await tap(page.getByRole('button', { name: '知道了' }));
  await expect(page.locator('[data-action="hints"]')).toContainText('1/3');

  await tap(page.locator(`[data-breaker="${level.plans['pick-right'].exclude![0]}"]`));
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'E06')).toHaveAttribute('data-task', 'margin');
  await start(page);
  await tap(page.locator('[data-action="restart"]'));
  await tap(page.locator('[data-action="confirm-restart"]'));
  await expect(root(page, 'E06')).toHaveAttribute('data-task', 'main');
  await expect(root(page, 'E06')).toHaveAttribute('data-phase', 'intro');
  // 从头来：放到一边的班次都放回去了
  await start(page);
  await expect(page.locator('[data-aside-count]')).toHaveAttribute('data-aside-count', '0');
});

test('能源站：教师模式可以直接进任意一关，验收结果先不显示，通关不记入进度', async ({ page }) => {
  await openMap(page);
  await expect(levelCard(page, 'E05')).toHaveAttribute('data-access', 'locked');
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await setSetting(page, 'hideResults', true);
  await closeSettings(page);
  await tap(levelCard(page, 'E05'));
  await expect(root(page, 'E05')).toContainText('教师模式：不记入进度');
  await start(page);
  await page.locator('[data-meter="speed"]').check();
  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('dialog', { hasText: '先请大家猜一猜' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  // 还没揭晓：下周的班次一个也没有亮出来
  await expect(page.locator('[data-replay]')).toHaveCount(0);
  await tap(page.locator('[data-action="reveal"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
  await proceed(page);
  await backToMap(page);
  await expect(levelCard(page, 'E05')).toHaveAttribute('data-status', 'new');
});

test('E02 在图上拖线：拖线的一头，旋钮跟着变，和拧旋钮是同一个数', async ({ page }) => {
  test.skip(keyboardOnly(), '把手只给鼠标和触摸用；键盘用控制台上的旋钮');
  const level = loadEnergy('E02');
  await openOnly(page, 'E02');
  await start(page);
  await expect(page.locator('[data-knob-input="slope"]')).toHaveValue('0');
  const box = (await page.locator('[data-handle="right"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 80, { steps: 5 });
  await page.mouse.up();
  const slope = Number(await page.locator('[data-knob-input="slope"]').inputValue());
  const intercept = Number(await page.locator('[data-knob-input="intercept"]').inputValue());
  // 右头往上拉：线变陡了；左头不动，所以截距跟着降
  expect(slope).toBeGreaterThan(0);
  expect(intercept).toBeLessThan(level.plans.flat.intercept!);
  await expectHistory(page, kernel(level, 'main', { slope, intercept }));
  // 送检之后在看下周那一批：线不能拖
  expect(await submit(page)).toBe('fail');
  await proceed(page);
  await tap(page.locator('[data-view="test"]'));
  await expect(page.locator('[data-handle]')).toHaveCount(0);
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('E02 开工回放：下周的班次一个一个过，订少了跳闸；可以暂停、单步、跳到结尾', async ({ page }) => {
    const level = loadEnergy('E02');
    const flat = kernel(level, 'main', level.plans.flat);
    const n = flat.test.rows.length;
    /** 回放放到第 pos 小步时，结果已经亮出来的班次有几个：一个班次四小步，后两步亮出结果 */
    const revealedAt = (pos: number) => Math.min(n, Math.floor(pos / 4) + (pos % 4 >= 2 ? 1 : 0));

    await openOnly(page, 'E02');
    await start(page);
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    const room = page.locator('[data-power-room]');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('data-total', String(n * 4));
    await tap(controls.getByRole('button', { name: '暂停' }));
    // 回放期间：验收结果还没出来，方案不能改，看板上不报成绩
    await expect(page.locator('[data-verdict]')).toHaveCount(0);
    await expect(page.locator('[data-knob-input="slope"]')).toBeDisabled();
    await expect(page.locator('[data-action="submit"]')).toBeDisabled();
    await expect(page.locator('[data-summary]')).toHaveCount(0);
    await expect(page.locator('[data-replaying]')).toBeVisible();

    const check = async () => {
      const pos = Number(await controls.getAttribute('data-pos'));
      const seen = revealedAt(pos);
      await expect(room).toHaveAttribute('data-revealed', String(seen));
      await expect(page.locator('[data-point]')).toHaveCount(seen);
      await expect(page.locator('[data-breaker][data-state="pending"]')).toHaveCount(n - seen);
      await expect(room).toHaveAttribute('data-stops', String(flat.test.rows.slice(0, seen).filter((r) => r.trip).length));
      return pos;
    };
    let pos = await check();
    expect(pos).toBeLessThan(n * 4);
    // 单步走到最后一小步之前：十二个班次都亮出来了，跳闸的开关数和内核算的一致
    while (pos < n * 4 - 1) {
      await tap(controls.getByRole('button', { name: '单步' }));
      await expect(controls).toHaveAttribute('data-pos', String(pos + 1));
      pos += 1;
      if (pos % 4 === 2) await check();
    }
    await check();
    await expect(page.locator('[data-breaker][data-state="tripped"]')).toHaveCount(flat.test.stats.trips);
    await snap(page, 'e02-replay');
    // 走完最后一步，验收结果才出来
    await tap(controls.getByRole('button', { name: '单步' }));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await proceed(page);

    // 再送检一次：可以直接跳到结尾
    await tap(page.locator('[data-action="submit"]'));
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toBeVisible();
  });

  test('E07 先猜再开工：回放里开关一个接一个跳下来，放完才说猜中没有', async ({ page }) => {
    const level = loadEnergy('E07');
    const oldAll = kernel(level, 'main', level.plans['old-all']);
    const n = oldAll.test.rows.length;
    await openOnly(page, 'E07');
    await start(page);
    await choose(page, 'guess', tripBandOf(oldAll.test.stats.trips, n));
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    await expect(controls).toBeVisible();
    await tap(controls.getByRole('button', { name: '暂停' }));
    // 还在开工：猜中没有先不说，猜的也不能改了
    await expect(page.locator('[data-guess-result]')).toHaveCount(0);
    await expect(page.locator('[data-choice="guess"]').first()).toBeDisabled();
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await proceed(page);
    await expect(page.locator('[data-guess-result]')).toHaveAttribute('data-hit', 'true');
    await expect(page.locator('[data-guess-result]')).toContainText('猜中了');
    // 回头看新设备那一批：跳下来的开关数和内核算的一致
    await tap(page.locator('[data-view="test"]'));
    await expect(page.locator('[data-breaker][data-state="tripped"]')).toHaveCount(oldAll.test.stats.trips);
  });
});
