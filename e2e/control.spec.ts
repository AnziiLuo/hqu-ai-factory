import { expect, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { controlTasks, judgeControl, parseControlLevel, runControl, type ControlLevel, type ControlPlan, type Dataset, type Library } from '../src/core';
import { backToMap, choose, goOn, levelCard, openMap, openOnly, ROOT, send, snap, start, stat, tap, test } from './helpers';

/**
 * 控制中心三关（C01—C03）的主流程。每个选项的结果由测试进程用同一份内核到被引用的关卡里算出来，再和界面对照。
 * mouse、keyboard 两个项目各跑一遍。
 */

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;
const dir = (name: string) => join(ROOT, 'src/content', name);
const LIBRARY: Library = {
  levels: Object.fromEntries(readdirSync(dir('levels')).map((f) => [f.replace(/\.json$/, ''), read(join(dir('levels'), f))])),
  datasets: Object.fromEntries(readdirSync(dir('datasets')).map((f) => read(join(dir('datasets'), f)) as Dataset).map((d) => [d.id, d])),
};

function load(id: string) {
  const level: ControlLevel = parseControlLevel(LIBRARY.levels[id]);
  const task = controlTasks(level, LIBRARY)[0];
  return { level, task, run: (name: string) => runControl(task, level.plans[name]) };
}

const root = (page: Page, id: string) => page.locator(`[data-level="${id}"]`);

/** 按一份预置方案把每个环节选好 */
async function apply(page: Page, plan: ControlPlan): Promise<void> {
  for (const [id, choice] of Object.entries(plan.choices)) {
    if (choice.type) await choose(page, `type-${id}`, choice.type);
    await choose(page, `action-${id}`, choice.action!);
    if (choice.pick !== undefined) await choose(page, `pick-${id}`, choice.pick);
  }
}

test('工厂地图：控制中心三关按顺序解锁', async ({ page }) => {
  await openMap(page);
  const section = page.locator('[data-workshop="control"]');
  await expect(section.locator('[data-level-card]')).toHaveCount(3);
  await expect(section).toContainText('已交付 0/3 张综合订单');
  await expect(levelCard(page, 'C01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'C02')).toHaveAttribute('data-access', 'locked');
});

test('C01 换产品：全部沿用不行；重验当场看到旧蓝图不达标；只重搭质检线通过', async ({ page }) => {
  const { level, task, run } = load('C01');
  const lazy = run('reuse-all');
  const solved = run('reference');
  const quality = task.stages[0];

  await openOnly(page, 'C01');
  await start(page);
  await expect(root(page, 'C01')).toHaveAttribute('data-mode', 'control');
  await expect(page.locator('[data-stage]')).toHaveCount(3);
  // 没选完不能交付
  expect(await send(page)).toBe('halted');
  await goOn(page);

  await apply(page, level.plans['reuse-all']);
  expect(await stat(page, 'cost')).toBe(0);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxUnverified"]')).toContainText(`有 ${lazy.unverified} 个环节`);
  await expect(page.locator('[data-violation="maxFailed"]')).toBeVisible();
  await goOn(page);
  await expect(page.locator('[data-delivered="quality"]')).toHaveAttribute('data-ok', 'false');
  await expect(page.locator('[data-delivered="energy"]')).toHaveAttribute('data-ok', 'true');

  // 重验：不用交付就看到结果
  await choose(page, 'action-quality', 'revalidate');
  await expect(page.locator('[data-revalidated="quality"] [data-outcome]')).toHaveAttribute('data-outcome', quality.blueprint.outcome.status);
  await expect(page.locator('[data-revalidated="quality"]')).toContainText(quality.blueprint.outcome.summary);
  expect(quality.blueprint.outcome.status).toBe('fail');
  await snap(page, 'c01-revalidate');

  await choose(page, 'action-quality', 'rebuild');
  // 只有一种搭法时不用选
  await expect(page.locator('[data-choice="pick-quality"]')).toHaveCount(0);
  expect(await stat(page, 'cost')).toBe(solved.cost);
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(root(page, 'C01')).toHaveAttribute('data-phase', 'rate');
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeControl(level, task, solved).rating!.cost!);
  // 和参考方案并排
  await expect(page.locator('[data-references] [data-reference]')).toHaveCount(1 + level.references.length);
  await expect(page.locator('[data-reference="2"] [data-cost]')).toHaveAttribute('data-cost', String(run('rebuild-all').cost));
  await expect(page.locator('[data-debrief]')).toContainText('分布变化');
  await expect(page.locator('[data-action="export-record"]')).toHaveCount(0);
  await snap(page, 'c01-done');
  await backToMap(page);
  await expect(levelCard(page, 'C01')).toHaveAttribute('data-status', 'passed');
});

test('C02 扩产：两个变了的环节都重验，一个还能用，一个要重搭', async ({ page }) => {
  const { level, task, run } = load('C02');
  const checked = run('check-both');

  await openOnly(page, 'C02');
  await start(page);
  await apply(page, level.plans['check-both']);
  for (const id of ['energy', 'logistics']) {
    const stage = task.stages.find((s) => s.id === id)!;
    await expect(page.locator(`[data-revalidated="${id}"] [data-outcome]`)).toHaveAttribute('data-outcome', stage.blueprint.outcome.status);
  }
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxFailed"]')).toContainText(`有 ${checked.failed} 个环节`);
  await expect(page.locator('[data-violation="maxUnverified"]')).toHaveCount(0);
  await goOn(page);

  await choose(page, 'action-energy', 'rebuild');
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', 'excellent');
  await expect(page.locator('[data-debrief]')).toContainText('外推');
});

test('C03 独立交付：类型判断错了不行；用了复检单的搭法停线；都选对了通过，可以导出改造记录', async ({ page }) => {
  const { level, task, run } = load('C03');
  const solved = run('reference');

  await openOnly(page, 'C03');
  await start(page);
  await apply(page, level.plans['wrong-types']);
  expect(await send(page)).toBe('fail');
  await expect(page.locator('[data-violation="maxMistyped"]')).toContainText(`有 ${run('wrong-types').mistyped} 个环节`);
  await goOn(page);

  await apply(page, level.plans['post-hoc']);
  expect(await send(page)).toBe('fail');
  await goOn(page);
  await expect(page.locator('[data-delivered="inspect"]')).toContainText('出厂以后才有');
  await snap(page, 'c03-posthoc');

  await apply(page, level.plans.reference);
  expect(await stat(page, 'cost')).toBe(solved.cost);
  expect(await send(page)).toBe('pass');
  await goOn(page);
  await expect(page.locator('[data-rating] [data-dim="cost"]')).toHaveAttribute('data-grade', judgeControl(level, task, solved).rating!.cost!);
  await expect(page.locator('[data-debrief]')).toContainText('哪一类问题');

  const [download] = await Promise.all([page.waitForEvent('download'), tap(page.locator('[data-action="export-record"]'))]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(download.suggestedFilename()).toContain('工厂改造记录');
  expect(text).toContain('C03 独立交付');
  for (const row of solved.rows) expect(text).toContain(row.label);
  expect(text).toContain(`改造成本 ${solved.cost}`);
});
