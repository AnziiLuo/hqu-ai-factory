import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardOutcome, judgeRepair, parseRepairLevel, repairTasks, runRepair, type RepairLevel, type RepairPlan, type RepairResult } from '../src/core';
import { floorTimeline } from '../src/app/repair/timeline';
import { backToMap, closeSettings, keyboardOnly, levelCard, openMap, openOnly, openSettings, ROOT, setSetting, snap, start, reloadSaved, tap, test } from './helpers';

/**
 * 维修站八关（M01—M08）的主流程。每个测试用课程码只开放要用的关卡，互不依赖。
 * 预期的数字不写死：测试进程用同一份内核把方案算一遍，再和界面上显示的对照。
 * mouse、keyboard 两个项目各跑一遍。
 *
 * 默认在“系统要求减少动态效果”的设置下跑：送检之后诊断车间的回放直接到结尾，点完送检就等验收结果。
 * 回放本身的测试在文件末尾，另开动效。
 */

function loadRepair(id: string): RepairLevel {
  return parseRepairLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

function kernel(level: RepairLevel, taskId: string, plan: RepairPlan): RepairResult {
  const task = repairTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`关卡 ${level.id} 没有订单 ${taskId}`);
  return runRepair(task, plan);
}

function gradeOf(level: RepairLevel, taskId: string, result: RepairResult) {
  const task = repairTasks(level).find((t) => t.id === taskId)!;
  return judgeRepair(level, task, result).rating!;
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

/** 结果区里的一个数（历史体检卡上的） */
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

/** 诊断车间里摆着的是这一次送检的结果：两个去处各几台，漏掉的冒烟、白停的挂牌 */
async function expectFloor(page: Page, expected: RepairResult): Promise<void> {
  const stats = expected.test!.stats;
  const floor = page.locator('[data-floor]');
  await expect(floor).toHaveAttribute('data-state', 'done');
  await expect(floor).toHaveAttribute('data-revealed', String(stats.n));
  await expect(floor.locator('[data-bin="stop"]')).toHaveAttribute('data-count', String(stats.tp + stats.fp));
  await expect(floor.locator('[data-bin="run"]')).toHaveAttribute('data-count', String(stats.tn + stats.fn));
  await expect(floor.locator('[data-unit][data-outcome="missed"]')).toHaveCount(stats.fn);
  await expect(floor.locator('[data-unit][data-outcome="missed"] .rf-smoke')).toHaveCount(stats.fn);
  await expect(floor.locator('[data-unit][data-outcome="falseStop"]')).toHaveCount(stats.fp);
  await expect(floor.locator('[data-unit][data-outcome="falseStop"] [data-sprite="repair:unit-tag"]')).toHaveCount(stats.fp);
}

async function proceed(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
}

/** 界面上历史体检卡的漏掉和误报与内核算出的一致 */
async function expectHistory(page: Page, expected: RepairResult): Promise<void> {
  await expect(page.locator('[data-summary]')).toHaveAttribute('data-batch', 'train');
  await expect(page.locator('[data-summary] [data-stat="missed"]')).toHaveAttribute('data-value', String(expected.train!.stats.fn));
  await expect(page.locator('[data-summary] [data-stat="falseAlarm"]')).toHaveAttribute('data-value', String(expected.train!.stats.fp));
}

/** 在诊断线的一个位置上加一道闸门，选好读数和阈值 */
async function addGate(page: Page, path: string, reading: string, threshold: number): Promise<void> {
  await tap(page.locator(`[data-action="add-gate-${path}"]`));
  await expect(page.locator(`[data-spot="${path}"]`)).toHaveAttribute('data-kind', 'gate');
  // 新闸门出现之后，焦点落在它的读数上，不会丢
  if (keyboardOnly()) await expect(page.locator(`[data-choice="reading-${path}"][aria-pressed="true"]`)).toBeFocused();
  await choose(page, `reading-${path}`, reading);
  await setKnob(page, `threshold-${path}`, threshold);
}

test('工厂地图：维修站八关按顺序解锁，与别的车间互不影响', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="repair"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(8);
  await expect(section).toContainText('已启用 0/8 个诊断台');
  await expect(levelCard(page, 'M01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'M02')).toHaveAttribute('data-access', 'locked');
  await tap(levelCard(page, 'M01'));
  await expect(root(page, 'M01')).toContainText('维修站 第 1 关');
});

test('M01 九成准确率：全部放行就有九成；换成抓故障，要装一道振动闸门', async ({ page }) => {
  const level = loadRepair('M01');
  const lazy = kernel(level, 'main', level.plans['all-run']);
  const gate = level.plans['vib-gate'].tree as { reading: string; threshold: number };
  const caught = kernel(level, 'catch', level.plans['vib-gate']);

  await openOnly(page, 'M01');
  await expect(page.locator('[data-order]').first()).toContainText('准确率不低于');
  await start(page);
  await expect(root(page, 'M01')).toHaveAttribute('data-mode', 'rule');
  // 一道闸门也没有：准确率九成，故障一台没抓到
  await expectHistory(page, lazy);
  expect(await stat(page, 'accuracy')).toBe(lazy.train!.stats.accuracy);
  expect(lazy.test!.stats.tp).toBe(0);
  await snap(page, 'm01-lazy');
  // 送检之前，诊断车间里只有排着队的体检卡
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'idle');
  await expect(page.locator('[data-floor] [data-unit]')).toHaveCount(0);
  expect(await submit(page)).toBe('pass');
  await expect(page.locator('[data-verdict]')).toContainText('还有下一张');
  // 全部放行：故障设备一台不落地都在“放行”那边冒烟
  await expectFloor(page, lazy);
  await proceed(page);

  await expect(root(page, 'M01')).toHaveAttribute('data-task', 'catch');
  await start(page);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxMissed"]')).toContainText(`漏掉了 ${lazy.test!.stats.fn} 台故障设备`);
  await proceed(page);
  await expect(page.locator('[data-submitted]')).toBeVisible();

  await addGate(page, 'r', gate.reading, gate.threshold);
  await expect(page.locator('[data-gates]')).toHaveAttribute('data-gates', '1');
  await expectHistory(page, caught);
  // 每个位置都写着流到那里的有几台、其中故障几台
  const yes = caught.spots!.find((s) => s.path === 'ry')!;
  await expect(page.locator('[data-spot="ry"]')).toHaveAttribute('data-n', String(yes.n));
  await expect(page.locator('[data-spot="ry"]')).toHaveAttribute('data-faults', String(yes.faults));
  // 这张订单只许装一道
  await expect(page.locator('[data-action="add-gate-rn"]')).toBeDisabled();
  await snap(page, 'm01-gate');
  expect(await submit(page)).toBe('pass');
  await expectFloor(page, caught);
  // 诊断线上每个位置流过几张，和内核给的路径对得上
  for (const spot of ['r', 'ry', 'rn']) {
    const n = caught.test!.rows.filter((r) => `r${r.path}`.startsWith(spot)).length;
    await expect(page.locator(`[data-floor-spot="${spot}"]`)).toHaveAttribute('data-n', String(n));
  }
  await proceed(page);
  await expect(root(page, 'M01')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', gradeOf(level, 'catch', caught).quality!);
  await expect(page.locator('[data-debrief]')).toContainText('召回率');
  await snap(page, 'm01-done');

  await tap(page.getByRole('button', { name: '回到工厂地图' }));
  await expect(levelCard(page, 'M01')).toHaveAttribute('data-status', 'passed');
  await expect(levelCard(page, 'M01')).toContainText('判错');
  await reloadSaved(page);
  await expect(levelCard(page, 'M01')).toHaveAttribute('data-status', 'passed');
});

test('M02 师傅的口诀：只装振动漏掉过热的；加上温度误报多了；再接一道电流才对', async ({ page }) => {
  const level = loadRepair('M02');
  const vibOnly = kernel(level, 'main', level.plans['vib-only']);
  const vibTemp = kernel(level, 'main', level.plans['vib-temp']);
  const mantra = kernel(level, 'main', level.plans.mantra);

  await openOnly(page, 'M02');
  await start(page);
  await addGate(page, 'r', 'vib', 6);
  await expectHistory(page, vibOnly);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxMissed"]')).toBeVisible();
  await proceed(page);

  await addGate(page, 'rn', 'temp', 80);
  await expectHistory(page, vibTemp);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxFalseAlarm"]')).toContainText(`误报了 ${vibTemp.test!.stats.fp} 台`);
  await expectFloor(page, vibTemp);
  await proceed(page);

  // 温度闸门“是”的一边再接一道电流闸门
  await addGate(page, 'rny', 'cur', 30);
  await expect(page.locator('[data-gates]')).toHaveAttribute('data-gates', '3');
  await expectHistory(page, mantra);
  await expect(page.locator('[data-action^="add-gate-"]:not(:disabled)')).toHaveCount(0);
  await snap(page, 'm02-mantra');

  // 拆掉一道再装回来：拆掉之后焦点落在“加一道闸门”上
  await tap(page.locator('[data-action="remove-gate-rny"]'));
  await expect(page.locator('[data-gates]')).toHaveAttribute('data-gates', '2');
  if (keyboardOnly()) await expect(page.locator('[data-action="add-gate-rny"]')).toBeFocused();
  await addGate(page, 'rny', 'cur', 30);

  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', mantra).quality!);
  await expect(page.locator('[data-debrief]')).toContainText('决策树');
});

test('M03 让机器自己分：猜错了有说明，三道都猜出来才能通过', async ({ page }) => {
  const level = loadRepair('M03');
  const info = kernel(level, 'main', { picks: [] }).guess!;
  const order = info.nodes.map((n) => n.chosen);
  const wrongFirst = level.learner!.readings.find((r) => r !== order[0])!;
  const played = kernel(level, 'main', { picks: [wrongFirst, ...order] });

  await openOnly(page, 'M03');
  await start(page);
  await expect(root(page, 'M03')).toHaveAttribute('data-mode', 'guess');
  await expect(page.locator('[data-solved][data-mistakes]')).toHaveAttribute('data-solved', '0');
  // 一道都没猜就送检：不放回放，学习机的树还不能亮出来
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxUnguessed"]')).toContainText(`还有 ${order.length} 道`);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'idle');
  await expect(page.locator('[data-floor-line]')).toHaveCount(0);
  await proceed(page);

  await tap(page.locator(`[data-pick="${wrongFirst}"]`));
  await expect(page.locator('[data-guess-wrong]')).toHaveAttribute('data-guess-wrong', wrongFirst);
  await expect(page.locator('[data-solved][data-mistakes]')).toHaveAttribute('data-mistakes', '1');
  await snap(page, 'm03-wrong');
  for (const [i, reading] of order.entries()) {
    await tap(page.locator(`[data-pick="${reading}"]`));
    await expect(page.locator(`[data-guess-node="${i}"]`)).toHaveAttribute('data-solved', 'true');
  }
  await expect(page.locator('[data-guess-done]')).toBeVisible();
  await expect(page.locator('[data-constraint="maxUnguessed"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'm03-done');
  expect(await submit(page)).toBe('pass');
  // 猜完了才放：今天的卡从学习机长出来的树上流过去
  await expectFloor(page, played);
  await expect(page.locator('[data-floor-spot][data-kind="gate"]')).toHaveCount(played.gates);
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', played).quality!);
  await expect(page.locator('[data-debrief]')).toContainText('贪心');
});

test('M04 三个臭皮匠：一台换一把就变，最差的一次过不了；一台一台加到够，投票稳下来', async ({ page }) => {
  const level = loadRepair('M04');
  const limit = level.pass[0].value;
  const one = kernel(level, 'main', { grabs: [0] });
  const again = kernel(level, 'main', { grabs: [1] });
  const enough = level.rating!.cost!.excellent;
  const grabs = [1, ...Array.from({ length: enough - 1 }, () => 0)];
  const voted = kernel(level, 'main', { grabs });
  const machine = (k: number) => page.locator(`[data-machine="${k}"]`);

  await openOnly(page, 'M04');
  await start(page);
  await expect(root(page, 'M04')).toHaveAttribute('data-mode', 'ensemble');
  await expect(machine(0)).toHaveAttribute('data-grab', '0');
  await expect(machine(0)).toHaveAttribute('data-unseen', String(one.bag!.machines[0].unseen));
  await expect(machine(0)).toHaveAttribute('data-unseen-errors', String(one.bag!.machines[0].unseenErrors));
  await expect(page.locator('[data-stat="unseen-0"]')).toHaveAttribute('data-value', String(one.bag!.machines[0].unseenErrors));
  // 送检之前，今天这一批上的成绩一个数也不显示
  await expect(page.locator('[data-stat="worstErrors"]')).toHaveCount(0);
  await expect(page.locator('[data-draws]')).toHaveCount(0);
  await expect(page.locator('[data-constraint="maxWorstErrors"]')).toHaveAttribute('data-ok', 'unknown');
  // 先看到一台换一把会变，才让加
  await expect(page.locator('[data-action="add-machine"]')).toBeDisabled();
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxWorstErrors"]')).toContainText(`最差的一次判错了 ${one.bag!.worst} 台`);
  await expectFloor(page, one);
  await proceed(page);
  // 送检之后才有：每台都换一把重新学的十次，最差和最好
  await expect(page.locator('[data-draws] [data-draw]')).toHaveCount(one.bag!.perDraw.length);
  await expect(page.locator('[data-draws] [data-worst="true"]').first()).toHaveAttribute('data-errors', String(one.bag!.worst));
  await expect(page.locator('[data-submitted] [data-stat="worstErrors"]')).toHaveAttribute('data-value', String(one.bag!.worst));
  await expect(page.locator('[data-submitted] [data-stat="bestErrors"]')).toHaveAttribute('data-value', String(one.bag!.best));
  await expect(page.locator('[data-constraint="maxWorstErrors"]')).toHaveAttribute('data-ok', 'false');
  expect(one.bag!.worst).toBeGreaterThan(limit);

  // 换一把：样本变了，树和没学过的卡上的成绩跟着变；上一把留在纸上
  await tap(page.locator('[data-action="grab-0"]'));
  await expect(machine(0)).toHaveAttribute('data-grab', '1');
  await expect(machine(0)).toHaveAttribute('data-unseen-errors', String(again.bag!.machines[0].unseenErrors));
  await expect(machine(0).locator('[data-tried]')).toHaveAttribute('data-tried', '2');
  expect(again.bag!.machines[0].counts).not.toEqual(one.bag!.machines[0].counts);
  await snap(page, 'm04-regrab');

  // 一台一台加：新加的是空的，要给它抓一把
  for (let k = 1; k < enough; k++) {
    await tap(page.locator('[data-action="add-machine"]'));
    await expect(machine(k)).toHaveAttribute('data-grab', '-1');
    await expect(page.locator('[role="status"][data-status="warn"]')).toContainText('还空着');
    if (keyboardOnly()) await expect(page.locator(`[data-action="grab-${k}"]`)).toBeFocused();
    await tap(page.locator(`[data-action="grab-${k}"]`));
    await expect(machine(k)).toHaveAttribute('data-grab', '0');
  }
  await expect(page.locator('[data-machine-count]')).toHaveAttribute('data-machine-count', String(enough));
  for (const [k, m] of voted.bag!.machines.entries()) await expect(machine(k)).toHaveAttribute('data-unseen-errors', String(m.unseenErrors));
  await snap(page, 'm04-enough');
  expect(await submit(page)).toBe('pass');
  await expectFloor(page, voted);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-kind', 'vote');
  await expect(page.locator('[data-floor] [data-vote-machine]')).toHaveCount(enough);
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', voted).cost!);
  await expect(page.locator('[data-debrief]')).toContainText('Bagging');
});

test('M05 专攻疑难：投票的几台切的是同一刀；接力一台一台接，判错的卡变大传下去', async ({ page }) => {
  const level = loadRepair('M05');
  const single = kernel(level, 'main', level.plans.single);
  const vote = kernel(level, 'main', level.plans['vote-3']);
  const enough = level.plans['relay-enough'];
  const relay = kernel(level, 'main', enough);
  const rounds = relay.boost!.rounds;

  await openOnly(page, 'M05');
  await start(page);
  await expectHistory(page, single);
  await expect(page.locator('[data-rounds="relay"] [data-round]')).toHaveCount(1);
  expect(await submit(page)).toBe('fail');
  await proceed(page);

  await choose(page, 'method', 'vote');
  await tap(page.locator('[data-action="add-round"]'));
  await tap(page.locator('[data-action="add-round"]'));
  await expect(page.locator('[data-rounds="vote"] [data-round]')).toHaveCount(3);
  await expectHistory(page, vote);
  await snap(page, 'm05-vote');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(`判错了 ${vote.test!.stats.errors} 台`);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-kind', 'vote');
  await proceed(page);

  // 接力：一台一台往后接。每接一台，到这一台为止判错几台都写在它上面
  await choose(page, 'method', 'relay');
  for (let n = 4; n <= enough.rounds!; n++) {
    await tap(page.locator('[data-action="add-round"]'));
    await expect(page.locator('[data-rounds="relay"] [data-round]')).toHaveCount(n);
    await expect(page.locator(`[data-round="${n}"]`)).toHaveAttribute('data-train-errors', String(rounds[n - 1].trainErrors));
  }
  await expect(page.locator('[data-round-count]')).toHaveAttribute('data-round-count', String(enough.rounds));
  // 图上是最后一台：它切的刀都在，它自己判错的套着方框
  const build = page.locator('[data-build]');
  await expect(build).toHaveAttribute('data-build-focus', String(rounds.length));
  await expect(page.locator('[data-scatter] [data-cut]')).toHaveCount(rounds.filter((r) => r.reading !== null).length);
  await expect(page.locator('[data-scatter] [data-wrong]')).toHaveCount(rounds[rounds.length - 1].wrong.length);
  // 点第 1 台：看它眼里的卡，只有它那一刀
  await tap(page.locator('[data-focus="1"]'));
  await expect(build).toHaveAttribute('data-build-focus', '1');
  await expect(page.locator('[data-scatter] [data-cut]')).toHaveCount(1);
  await expect(page.locator('[data-scatter] [data-wrong]')).toHaveCount(rounds[0].wrong.length);
  await expectHistory(page, relay);
  await snap(page, 'm05-relay');
  // 撤一台再接回来：焦点不丢
  await tap(page.locator('[data-action="remove-round"]'));
  await expect(page.locator('[data-rounds="relay"] [data-round]')).toHaveCount(enough.rounds! - 1);
  if (keyboardOnly()) await expect(page.locator('[data-action="add-round"]')).toBeFocused();
  await tap(page.locator('[data-action="add-round"]'));
  expect(await submit(page)).toBe('pass');
  await expectFloor(page, relay);
  // 和投票的画面不是一套：串成一串
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-kind', 'relay');
  await expect(page.locator('[data-floor] [data-relay-machine]')).toHaveCount(enough.rounds!);
  await expect(page.locator('[data-floor] [data-vote-machine]')).toHaveCount(0);
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', relay).cost!);
  await expect(page.locator('[data-debrief]')).toContainText('Boosting');
});

test('M06 看趋势：只看现在分不开；伸到“之后”的窗口在今天的设备上读不到数；在曲线上把窗口拖到合适的长度才通过', async ({ page }) => {
  const level = loadRepair('M06');
  const now = kernel(level, 'main', level.plans.now);
  const centered = kernel(level, 'main', level.plans['centered-4']);
  const bestPlan = level.plans['trend-best'];
  const best = kernel(level, 'main', bestPlan);
  const [spotA] = level.trend!.spotlight;

  await openOnly(page, 'M06');
  await start(page);
  await expect(page.locator('[data-series] [data-line]')).toHaveCount(2);
  await expectHistory(page, now);
  // 只看现在：窗口没有把手可拖
  await expect(page.locator('[data-window-handle]')).toHaveCount(0);
  expect(await submit(page)).toBe('fail');
  await expectFloor(page, now);
  await proceed(page);

  // 以现在为中心：历史记录上显得很准，送检时探头读不到数
  await choose(page, 'probe', 'trend');
  await setKnob(page, 'window', 4);
  await choose(page, 'align', 'centered');
  await expectHistory(page, centered);
  expect(centered.train!.stats.errors).toBeLessThan(now.train!.stats.errors);
  await snap(page, 'm06-centered');
  expect(await submit(page)).toBe('halted');
  await expect(page.locator('[data-verdict]')).toContainText('之后的温度还没有发生');
  await proceed(page);

  await choose(page, 'align', 'past');
  const shaded = page.locator('[data-series] [data-window]');
  await expect(shaded).toHaveAttribute('data-from', '-3');
  if (keyboardOnly()) {
    // 键盘：拧“窗口多长”的旋钮，和拖把手是同一个数
    await setKnob(page, 'window', bestPlan.window!);
  } else {
    // 鼠标：在温度曲线上拖窗口的左边沿。先拖到最左（12 小时），探头的读数跟着变；再拖到要的长度
    const box = (await page.locator('[data-series]').boundingBox())!;
    const xOf = (hour: number) => box.x + ((40 + ((hour + 11) / 14) * (560 - 40 - 124)) / 560) * box.width;
    const y = box.y + box.height / 2;
    const reading = page.locator(`[data-probe-reading="${spotA}"]`);
    const before = await reading.getAttribute('data-value');
    await page.mouse.move(xOf(-3), y);
    await page.mouse.down();
    await page.mouse.move(xOf(-11), y, { steps: 8 });
    await expect(page.locator('[data-knob-input="window"]')).toHaveValue('12');
    await expect(shaded).toHaveAttribute('data-from', '-11');
    expect(await reading.getAttribute('data-value')).not.toBe(before);
    await page.mouse.move(xOf(1 - bestPlan.window!), y, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('[data-knob-input="window"]')).toHaveValue(String(bestPlan.window));
  }
  await expect(shaded).toHaveAttribute('data-from', String(1 - bestPlan.window!));
  // 探头在图上那两台设备上读出的数，就是内核算的
  for (const id of level.trend!.spotlight) await expect(page.locator(`[data-probe-reading="${id}"]`)).toHaveAttribute('data-value', String(best.trend!.values[id]));
  await expectHistory(page, best);
  await snap(page, 'm06-past');
  expect(await submit(page)).toBe('pass');
  await expectFloor(page, best);
  await expect(page.locator('[data-floor-spot="r"]')).toHaveAttribute('data-kind', 'gate');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', best).quality!);
  await expect(page.locator('[data-debrief]')).toContainText('时间窗口');
});

test('M07 读工单：先在样张上点出隐私词，再装脱敏器对照；关键词分不开词序；换了说法先配近义词，再用词向量', async ({ page }) => {
  const level = loadRepair('M07');
  const raw = kernel(level, 'main', level.plans['raw-word']);
  const exact = level.plans.pair.marks!;
  const sloppy = level.plans['pair-sloppy'].marks!;
  const sloppyWord = kernel(level, 'main', { scrub: true, reader: 'word', marks: sloppy });
  const word = kernel(level, 'main', level.plans.word);
  const pair = kernel(level, 'main', level.plans.pair);
  const pairNight = kernel(level, 'synonyms', level.plans.pair);
  const twins = level.plans.vector.twins!;
  const offTwins = level.plans['vector-off'].twins!;
  const vector = kernel(level, 'synonyms', level.plans.vector);
  const scrubOn = page.locator('[data-choice="scrub"][data-value="true"]');

  await openOnly(page, 'M07');
  await start(page);
  await expect(root(page, 'M07')).toHaveAttribute('data-mode', 'text');
  await expect(page.locator('[data-pii-leaks]')).toHaveAttribute('data-pii-leaks', String(raw.text!.piiLeaks));
  await expect(page.locator('[data-tickets="train"] [data-pii="shown"]').first()).toBeVisible();
  // 第一张订单上还没有词向量探头
  await expect(page.locator('[data-choice="reader"]')).toHaveCount(2);
  // 还没表态：脱敏器装不上；直接送检，两条都不过
  await expect(scrubOn).toBeDisabled();
  await expect(page.locator('[data-constraint="maxUnstated"]')).toHaveAttribute('data-ok', 'false');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxPiiLeaks"]')).toContainText('合规不通过');
  await expect(page.locator('[data-violation="maxUnstated"]')).toBeVisible();
  await proceed(page);

  // 先表态：故意漏一个、多点一个，再装脱敏器对照
  for (const key of sloppy) await tap(page.locator(`[data-mark="${key}"]`));
  await expect(page.locator('[data-marks]')).toHaveAttribute('data-marks', String(sloppy.length));
  await expect(page.locator('[data-constraint="maxUnstated"]')).toHaveAttribute('data-ok', 'true');
  await choose(page, 'scrub', true);
  await expect(page.locator('[data-pii="shown"]')).toHaveCount(0);
  await expect(page.locator('[data-pii-leaks]')).toHaveCount(0);
  await expect(page.locator('[data-mark-summary]')).toHaveAttribute('data-errors', String(sloppyWord.text!.stated.errors));
  await expect(page.locator('[data-mark][data-compare="missed"]')).toHaveCount(1);
  await expect(page.locator('[data-mark][data-compare="extra"]')).toHaveCount(1);
  await expect(page.locator('[data-mark][data-compare="hit"]')).toHaveCount(exact.length - 1);
  // 装着脱敏器的时候不能改
  await expect(page.locator('[data-mark]').first()).toBeDisabled();
  await snap(page, 'm07-compare');
  // 拆下来改对，再装上
  await choose(page, 'scrub', false);
  for (const key of sloppy.filter((k) => !exact.includes(k))) await tap(page.locator(`[data-mark="${key}"]`));
  for (const key of exact.filter((k) => !sloppy.includes(k))) await tap(page.locator(`[data-mark="${key}"]`));
  await choose(page, 'scrub', true);
  await expect(page.locator('[data-mark-summary]')).toHaveAttribute('data-errors', '0');
  await expectHistory(page, word);
  await snap(page, 'm07-word');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toBeVisible();
  await expectFloor(page, word);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-kind', 'plain');
  await proceed(page);

  await choose(page, 'reader', 'pair');
  expect(await submit(page)).toBe('pass');
  await expectFloor(page, pair);
  await proceed(page);

  // 第二张订单：夜班换了说法，双词探头不认识这些词
  await expect(root(page, 'M07')).toHaveAttribute('data-task', 'synonyms');
  await start(page);
  await expect(page.locator('[data-marks]')).toHaveCount(0);
  await expect(page.locator('[data-tickets="test"] [data-word-unknown="true"]').first()).toBeVisible();
  await expect(page.locator('[data-word-map] [data-known="false"]').first()).toBeVisible();
  // 新词还没配：词向量探头用不了
  await expect(page.locator('[data-choice="reader"]')).toHaveCount(2);
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxErrors"]')).toContainText(String(pairNight.test!.stats.errors));
  await expect(page.locator('[data-violation="maxUnstated"]')).toContainText(`${Object.keys(twins).length} 处`);
  await proceed(page);

  // 先表态：配错一个，换上词向量探头对照
  for (const [w, guess] of Object.entries(offTwins)) await choose(page, `twin-${w}`, guess);
  await expect(page.locator('[data-choice="reader"]')).toHaveCount(3);
  await choose(page, 'reader', 'vector');
  const wrong = Object.keys(twins).filter((w) => offTwins[w] !== twins[w]);
  expect(wrong).toHaveLength(1);
  await expect(page.locator(`[data-twin="${wrong[0]}"] [data-twin-ok]`)).toHaveAttribute('data-twin-ok', 'false');
  await expect(page.locator('[data-twin-ok="true"]')).toHaveCount(Object.keys(twins).length - 1);
  await expect(page.locator(`[data-choice="twin-${wrong[0]}"]`).first()).toBeDisabled();
  // 换回去改对
  await choose(page, 'reader', 'pair');
  await choose(page, `twin-${wrong[0]}`, twins[wrong[0]]);
  await choose(page, 'reader', 'vector');
  await expect(page.locator('[data-twin-ok="true"]')).toHaveCount(Object.keys(twins).length);
  await expect(page.locator('[data-tickets="test"] [data-word-unknown="true"]')).toHaveCount(0);
  await snap(page, 'm07-vector');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'M07')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="quality"]')).toHaveAttribute('data-grade', gradeOf(level, 'synonyms', vector).quality!);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', gradeOf(level, 'synonyms', vector).cost!);
  await expect(page.locator('[data-debrief]')).toContainText('词袋');
});

test('M08 追查批次：只凭线索点名不算；检修错了缺陷不降；检修对了才算证实', async ({ page }) => {
  const level = loadRepair('M08');
  const culprit = level.trace!.culprit;
  const decoy = 'L2';
  const wrong = kernel(level, 'main', level.plans['fix-l2']);
  const right = kernel(level, 'main', level.plans['fix-g2']);

  await openOnly(page, 'M08');
  await start(page);
  await expect(root(page, 'M08')).toHaveAttribute('data-mode', 'trace');
  await expect(page.locator('[data-tally] [data-machine]')).toHaveCount(6);
  for (const m of right.trace!.original.machines) await expect(page.locator(`[data-tally] [data-machine="${m.id}"]`)).toHaveAttribute('data-rate', String(m.rate));

  // 只点名、不检修：猜对了也不算
  await choose(page, 'cause', culprit);
  await expect(page.locator('[data-cause]')).toHaveAttribute('data-verified', 'false');
  expect(await submit(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxUnverified"]')).toBeVisible();
  await proceed(page);

  // 检修“看上去也可疑”的那一台：缺陷没有降
  await tap(page.locator(`[data-repair="${decoy}"]`));
  await expect(page.locator(`[data-run="${decoy}"]`)).toHaveAttribute('data-dropped', 'false');
  await expect(page.locator(`[data-run="${decoy}"]`)).toHaveAttribute('data-defects', String(wrong.trace!.runs[0].batch.defects));
  await expect(page.locator(`[data-repair="${decoy}"]`)).toBeDisabled();
  await snap(page, 'm08-decoy');

  // 从头再查，这一回检修真正的源头
  await tap(page.locator('[data-action="reset-repairs"]'));
  await expect(page.locator('[data-repairs]')).toHaveAttribute('data-repairs', '0');
  await tap(page.locator(`[data-repair="${culprit}"]`));
  await expect(page.locator(`[data-run="${culprit}"]`)).toHaveAttribute('data-dropped', 'true');
  await choose(page, 'cause', culprit);
  await expect(page.locator('[data-cause]')).toHaveAttribute('data-verified', 'true');
  await expect(page.locator('[data-constraint="maxUnverified"]')).toHaveAttribute('data-ok', 'true');
  await snap(page, 'm08-verified');
  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', gradeOf(level, 'main', right).cost!);
  await expect(page.locator('[data-debrief]')).toContainText('相关不等于因果');
  await backToMap(page);
  await expect(levelCard(page, 'M08')).toHaveAttribute('data-status', 'passed');
  await expect(page.locator('[data-workshop="repair"]')).toContainText('已启用 1/8 个诊断台');
});

test('维修站：提示一层一层看；“重做这一关”回到第一张订单', async ({ page }) => {
  const level = loadRepair('M01');
  await openOnly(page, 'M01');
  await start(page);
  await tap(page.locator('[data-action="hints"]'));
  await tap(page.locator('[data-action="more-hint"]'));
  await expect(page.locator('dialog[open]')).toContainText(level.hints[0]);
  await expect(page.locator('dialog[open]')).not.toContainText(level.hints[1]);
  await tap(page.getByRole('button', { name: '知道了' }));
  await expect(page.locator('[data-action="hints"]')).toContainText('1/3');

  expect(await submit(page)).toBe('pass');
  await proceed(page);
  await expect(root(page, 'M01')).toHaveAttribute('data-task', 'catch');
  await start(page);
  await tap(page.locator('[data-action="restart"]'));
  await tap(page.locator('[data-action="confirm-restart"]'));
  await expect(root(page, 'M01')).toHaveAttribute('data-task', 'main');
  await expect(root(page, 'M01')).toHaveAttribute('data-phase', 'intro');
});

test('维修站：教师模式可以直接进任意一关，先猜一猜、揭晓了才开诊，通关不记入进度', async ({ page }) => {
  const level = loadRepair('M03');
  const order = kernel(level, 'main', { picks: [] }).guess!.nodes.map((n) => n.chosen);
  await openMap(page);
  await expect(levelCard(page, 'M04')).toHaveAttribute('data-access', 'locked');
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await setSetting(page, 'hideResults', true);
  await closeSettings(page);
  await tap(levelCard(page, 'M04'));
  await expect(root(page, 'M04')).toContainText('教师模式：不记入进度');
  await start(page);
  await tap(page.locator('[data-action="submit"]'));
  // 结果先不显示：车间里的卡也先不动
  await expect(page.locator('dialog', { hasText: '先请大家猜一猜' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'idle');
  await tap(page.locator('[data-action="reveal"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
  await expect(page.locator('[data-floor]')).toHaveAttribute('data-state', 'done');
  await proceed(page);
  await backToMap(page);

  await tap(levelCard(page, 'M03'));
  await start(page);
  for (const reading of order) await tap(page.locator(`[data-pick="${reading}"]`));
  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="reveal"]'));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
  await proceed(page);
  await expect(root(page, 'M03')).toHaveAttribute('data-phase', 'rate');
  await backToMap(page);
  await expect(levelCard(page, 'M03')).toHaveAttribute('data-status', 'new');
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('M02 开诊回放：今天的体检卡一张一张沿诊断线流过去，漏掉的冒烟；可以暂停、单步、跳到结尾', async ({ page }) => {
    const level = loadRepair('M02');
    const result = kernel(level, 'main', level.plans['vib-temp']);
    const rows = result.test!.rows;
    const timeline = floorTimeline(result);
    const floor = page.locator('[data-floor]');

    await openOnly(page, 'M02');
    await start(page);
    await addGate(page, 'r', 'vib', 6);
    await addGate(page, 'rn', 'temp', 80);
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('data-total', String(timeline.total));
    await tap(controls.getByRole('button', { name: '暂停' }));
    // 回放期间：验收结果还没出来，方案不能改，看板上不报成绩
    await expect(page.locator('[data-verdict]')).toHaveCount(0);
    await expect(page.locator('[data-action="submit"]')).toBeDisabled();
    await expect(page.locator('[data-action="remove-gate-rn"]')).toBeDisabled();
    await expect(page.locator('[data-summary]')).toHaveCount(0);
    await expect(page.locator('[data-submitted]')).toHaveCount(0);
    await expect(page.locator('[data-replaying]')).toBeVisible();
    await expect(floor).toHaveAttribute('data-state', 'replaying');

    /** 界面上这一小步的样子，和时间表、内核给的路径一致 */
    const check = async () => {
      const pos = Number(await controls.getAttribute('data-pos'));
      const at = timeline.at(pos);
      const row = rows[at.index!];
      await expect(floor).toHaveAttribute('data-card', row.id);
      await expect(floor).toHaveAttribute('data-stage', String(at.stage));
      await expect(floor).toHaveAttribute('data-revealed', String(at.revealed));
      await expect(floor.locator('[data-unit]')).toHaveCount(at.revealed);
      // 这张卡走到了哪里：路径上已经过的位置都亮着，卡停在最后一个上；落箱之后卡不在线上了
      const reached = Math.min(at.stage, row.path.length);
      await expect(floor.locator('[data-floor-spot][data-lit="true"]')).toHaveCount(reached + 1);
      await expect(floor.locator(`[data-floor-spot="r${row.path.slice(0, reached)}"]`)).toHaveAttribute('data-lit', 'true');
      await expect(floor.locator('[data-floor-card]')).toHaveCount(at.landed ? 0 : 1);
      const seen = rows.slice(0, at.revealed);
      await expect(floor).toHaveAttribute('data-false-stops', String(seen.filter((r) => cardOutcome(r) === 'falseStop').length));
      await expect(floor).toHaveAttribute('data-missed', String(seen.filter((r) => cardOutcome(r) === 'missed').length));
      return pos;
    };
    let pos = await check();
    expect(pos).toBeLessThan(timeline.cards);
    // 单步走过三四张卡
    for (let i = 0; i < 14; i++) {
      await tap(controls.getByRole('button', { name: '单步' }));
      await expect(controls).toHaveAttribute('data-pos', String(pos + 1));
      pos = await check();
    }
    await snap(page, 'm02-replay');
    // 跳到结尾，验收结果才出来；车间里是全部落箱之后的样子
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await expectFloor(page, result);
    await proceed(page);
    await expect(page.locator('[data-replay]')).toHaveCount(0);
  });

  test('M04 投票的回放：同一张卡每台各看一遍、票数汇总；过完之后十把数据一把一把亮出来', async ({ page }) => {
    const level = loadRepair('M04');
    const one = kernel(level, 'main', { grabs: [0] });
    const timeline = floorTimeline(one);
    const draws = one.bag!.perDraw.length;
    const floor = page.locator('[data-floor]');

    await openOnly(page, 'M04');
    await start(page);
    await tap(page.locator('[data-action="submit"]'));
    const controls = page.locator('[data-replay]');
    await expect(controls).toHaveAttribute('data-total', String(timeline.total));
    await tap(controls.getByRole('button', { name: '暂停' }));
    await expect(floor).toHaveAttribute('data-kind', 'vote');
    // 走到这张卡亮出票的那一小步
    let pos = Number(await controls.getAttribute('data-pos'));
    while (timeline.at(pos).stage !== 1) {
      await tap(controls.getByRole('button', { name: '单步' }));
      pos += 1;
      await expect(controls).toHaveAttribute('data-pos', String(pos));
    }
    const index = timeline.at(pos).index!;
    const vote = one.bag!.machines[0].testVotes[index];
    await expect(floor.locator('[data-vote-machine="0"]')).toHaveAttribute('data-vote', vote === 1 ? 'stop' : 'run');
    await expect(floor.locator('[data-tally]')).toHaveAttribute('data-tally', String(vote));
    // 卡还没过完：十把数据的结果一把也不亮
    await expect(page.locator('[data-draws]')).toHaveCount(0);

    // 放快，放到还剩十几张卡时停下，剩下的一步一步走到第一把数据亮出来：
    // 亮十把数据一共只有 20 小步，快放的时候等它亮了再去点“暂停”，机器一忙就来不及（回放已经放完了）
    const cards = one.test!.rows.length;
    await tap(page.locator('[data-speed="4"]'));
    await tap(controls.getByRole('button', { name: '播放' }));
    await expect.poll(async () => Number(await floor.getAttribute('data-revealed')), { timeout: 30_000 }).toBeGreaterThanOrEqual(cards - 15);
    await tap(controls.getByRole('button', { name: '暂停' }));
    pos = Number(await controls.getAttribute('data-pos'));
    while (pos < timeline.cards + 1) {
      await tap(controls.getByRole('button', { name: '单步' }));
      pos += 1;
      await expect(controls).toHaveAttribute('data-pos', String(pos));
    }
    await expect(page.locator('[data-draws] [data-draw]').first()).toBeVisible();
    await expect(floor).toHaveAttribute('data-revealed', String(cards));
    await expect(page.locator('[data-draws] [data-draw]')).toHaveCount(timeline.at(pos).draws);
    // 还没亮完：不标哪一次最差
    expect(timeline.at(pos).draws).toBeLessThan(draws);
    await expect(page.locator('[data-draws] [data-worst="true"]')).toHaveCount(0);
    await expect(page.locator('[data-verdict]')).toHaveCount(0);
    await snap(page, 'm04-replay');
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await expect(page.locator('[data-draws] [data-draw]')).toHaveCount(draws);
  });

  test('M05 接力的回放：新接的一台先看卡、再切一刀、判错的套框变大；送检时卡一台一台传下去', async ({ page }) => {
    const level = loadRepair('M05');
    const two = kernel(level, 'main', { method: 'relay', rounds: 2 });
    const rounds = two.boost!.rounds;
    const timeline = floorTimeline(two);
    const build = page.locator('[data-build]');
    const floor = page.locator('[data-floor]');

    await openOnly(page, 'M05');
    await start(page);
    await tap(page.locator('[data-action="add-round"]'));
    // 新接的第 2 台：一段一段放。先停下来，一步一步看
    const bar = page.locator('[data-build-replay] [data-replay]');
    await expect(bar).toBeVisible();
    await tap(bar.getByRole('button', { name: '暂停' }));
    await expect(build).toHaveAttribute('data-build-focus', '2');
    let phase = Number(await build.getAttribute('data-build-phase'));
    const total = Number(await bar.getAttribute('data-total'));
    let pos = Number(await bar.getAttribute('data-pos'));
    const seen = new Set<number>();
    while (pos < total - 1) {
      phase = Number(await build.getAttribute('data-build-phase'));
      seen.add(phase);
      // 第 0 段：只有前面那一台的刀；第 1 段起多了它自己的；第 2 段起它判错的套上方框
      await expect(page.locator('[data-scatter] [data-cut]')).toHaveCount(phase >= 1 ? 2 : 1);
      await expect(page.locator('[data-scatter] [data-wrong]')).toHaveCount(phase >= 2 ? rounds[1].wrong.length : 0);
      await tap(bar.getByRole('button', { name: '单步' }));
      pos += 1;
      await expect(bar).toHaveAttribute('data-pos', String(pos));
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
    await snap(page, 'm05-build');
    await tap(bar.getByRole('button', { name: '单步' }));
    await expect(page.locator('[data-build-replay]')).toHaveCount(0);
    await expect(page.locator('[data-round="2"]')).toHaveAttribute('data-train-errors', String(rounds[1].trainErrors));

    // 送检：今天的卡沿着这一串一台一台传下去
    await tap(page.locator('[data-action="submit"]'));
    const controls = floor.locator('xpath=..').locator('[data-replay]');
    await expect(controls).toHaveAttribute('data-total', String(timeline.total));
    await tap(controls.getByRole('button', { name: '暂停' }));
    await expect(floor).toHaveAttribute('data-kind', 'relay');
    pos = Number(await controls.getAttribute('data-pos'));
    // 走到一张卡刚过完两台的那一小步
    while (timeline.at(pos).stage !== 2) {
      await tap(controls.getByRole('button', { name: '单步' }));
      pos += 1;
      await expect(controls).toHaveAttribute('data-pos', String(pos));
    }
    const index = timeline.at(pos).index!;
    await expect(floor.locator('[data-floor-relay]')).toHaveAttribute('data-spoken', '2');
    for (const [k, r] of rounds.entries()) await expect(floor.locator(`[data-relay-machine="${k}"]`)).toHaveAttribute('data-say', r.testVotes[index] === 1 ? 'stop' : 'run');
    const score = rounds.reduce((sum, r) => sum + (r.testVotes[index] === 1 ? r.alpha : -r.alpha), 0);
    await expect(floor.locator('[data-score]')).toHaveAttribute('data-score', score.toFixed(2));
    await snap(page, 'm05-replay');
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'fail');
    await expectFloor(page, two);
  });
});
