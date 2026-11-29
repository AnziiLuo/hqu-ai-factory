/**
 * 定物流区强化学习关（L07 起）的地图、参数和随机种子时用的探索脚本，不进入 package.json。
 * 学徒的学习带随机性：同一套贴纸换一个种子，学到的箭头可能不同。这个脚本回答三个问题：
 * 关卡用的种子上，学生能交上来的每一种方案各是什么结果；关卡契约在多大比例的种子上成立；
 * 某一种做法在许多种子上平均是什么表现。
 *
 * 用法（关卡先用 tools/author-grid.ts 写成 JSON）：
 *   npx tsx tools/explore-learn.ts show <关卡编号>            按关卡里定下的种子，列出每种贴纸、每档试跑趟数在各张订单上的结果
 *   npx tsx tools/explore-learn.ts seeds <关卡编号> [个数]     换种子（agv-0、agv-1……），看契约在多大比例的种子上全部成立，并列出可用的种子
 *   npx tsx tools/explore-learn.ts stats <关卡编号> [个数]     换种子，统计每种贴纸、每档趟数的平均表现
 */
import { join } from 'node:path';
import {
  checkGridContract,
  gridTasks,
  judgeGrid,
  parseGridLevel,
  runPlan,
  stickersTitle,
  studentPlans,
  type GridLevel,
  type GridPlan,
  type GridTask,
} from '../src/core';
import { LEVEL_DIR, readJson } from './lib';

const [command, id, countText] = process.argv.slice(2);
if (!command || !id || !['show', 'seeds', 'stats'].includes(command)) {
  console.log('用法：npx tsx tools/explore-learn.ts <show|seeds|stats> <关卡编号> [种子个数]');
  process.exit(1);
}

const raw = readJson(join(LEVEL_DIR, `${id}.json`)) as { learn?: { seed: string } };
const level = parseGridLevel(raw);
if (!level.learn) throw new Error(`${level.id} 没有学徒试跑的订单`);

/** 同一关，换一个随机种子 */
function reseeded(seed: string): GridLevel {
  return parseGridLevel({ ...raw, learn: { ...raw.learn, seed } });
}

const learnTasks = (l: GridLevel): GridTask[] => gridTasks(l).filter((task) => task.mode === 'learn' && task.learn);

/** 一份方案除了试跑趟数之外的部分，写成一行 */
function planTitle(plan: GridPlan): string {
  return `${stickersTitle(plan.stickers ?? { goal: 0, step: 0, bump: 0 })}${plan.fence ? '，装了护栏' : ''}`;
}

/** 把一张订单上的全部方案按“贴纸和护栏”分组，组内按试跑趟数排 */
function grouped(task: GridTask): Map<string, GridPlan[]> {
  const groups = new Map<string, GridPlan[]>();
  for (const plan of studentPlans(task)) {
    const key = planTitle(plan);
    groups.set(key, [...(groups.get(key) ?? []), plan]);
  }
  return groups;
}

const pad = (value: unknown, width: number): string => String(value).padStart(width);

if (command === 'show') {
  const tasks = learnTasks(level);
  const learn = level.learn;
  console.log(`${level.id} ${level.title}（种子 ${learn.seed}）：学生能交上来的每一种方案在各张订单上的结果`);
  for (const task of tasks) {
    console.log(`\n==== 第 ${task.index + 1} 张订单（${task.id}）：${task.order.join(' ')}`);
    console.log(`  趟数 |  送到 | 平均步数 | 平均碰撞${learn.charger ? ' | 平均充电' : ''}${learn.zone ? ' | 闯入(试跑/试送)' : ''} | 结果`);
    for (const [title, plans] of grouped(task)) {
      console.log(`\n${title}`);
      for (const plan of plans) {
        const result = runPlan(task, plan);
        const run = result.learn!;
        const verdict = judgeGrid(level, task, result);
        const mark = verdict.status !== 'pass' ? `不通过（${verdict.violations.map((v) => v.type).join('、')}）` : `通过${verdict.rating ? `（${Object.values(verdict.rating).join('、')}）` : ''}`;
        const cells = [pad(plan.episodes, 6), pad(`${run.test.arrivals}/${run.test.trips.length}`, 5), pad(run.test.avgSteps, 8), pad(run.test.avgBumps, 8)];
        if (learn.charger) cells.push(pad(run.test.avgCharges, 8));
        if (learn.zone) cells.push(pad(`${run.trainZoneTrips}/${run.test.zoneTrips}`, 15));
        console.log(`${cells.join(' | ')} | ${mark}`);
      }
    }
  }
}

if (command === 'seeds') {
  const count = Number(countText ?? 100);
  const good: string[] = [];
  const broken = new Map<string, number>();
  for (let s = 0; s < count; s++) {
    const seed = `agv-${s}`;
    const failed = checkGridContract(reseeded(seed)).filter((outcome) => !outcome.ok);
    if (failed.length === 0) good.push(seed);
    for (const outcome of failed) broken.set(outcome.name, (broken.get(outcome.name) ?? 0) + 1);
  }
  console.log(`${level.id}：${count} 个种子里有 ${good.length} 个（${((good.length / count) * 100).toFixed(0)}%）契约全部成立。关卡现在用的是 ${level.learn.seed}。`);
  console.log(`可用的种子：${good.slice(0, 40).join(' ')}${good.length > 40 ? ' ……' : ''}`);
  if (broken.size > 0) {
    console.log('各条契约在多少个种子上不成立：');
    for (const [name, n] of [...broken].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(n, 4)}  ${name}`);
  }
}

if (command === 'stats') {
  const count = Number(countText ?? 40);
  const levels = Array.from({ length: count }, (_, s) => reseeded(`s${s}`));
  const first = learnTasks(level)[0];
  // 订单之间只有护栏和通关要求不同；用允许装护栏的那一张来列方案，没有就用第一张
  const index = (learnTasks(level).find((task) => task.fence) ?? first).index;
  const learn = level.learn;
  console.log(`${level.id}：${count} 个种子上的平均表现（平均步数、碰撞只在全部送到的种子上统计）`);
  console.log(`  趟数 | 全送到的比例 | 平均到达率 | 平均步数 | 平均碰撞${learn.charger ? ' | 平均充电' : ''}${learn.zone ? ' | 闯入(试跑/试送)' : ''}`);
  for (const [title, plans] of grouped(gridTasks(level)[index])) {
    console.log(`\n${title}`);
    for (const plan of plans) {
      let all = 0;
      let rate = 0;
      let steps = 0;
      let bumps = 0;
      let charges = 0;
      let trainZone = 0;
      let testZone = 0;
      for (const variant of levels) {
        const run = runPlan(gridTasks(variant)[index], plan).learn!;
        rate += run.test.arrivals / run.test.trips.length;
        charges += run.test.avgCharges;
        trainZone += run.trainZoneTrips;
        testZone += run.test.zoneTrips;
        if (run.test.arrivals === run.test.trips.length) {
          all++;
          steps += run.test.avgSteps;
          bumps += run.test.avgBumps;
        }
      }
      const cells = [pad(plan.episodes, 6), pad(`${((all / count) * 100).toFixed(0)}%`, 12), pad(`${((rate / count) * 100).toFixed(0)}%`, 10), pad(all ? (steps / all).toFixed(1) : '—', 8), pad(all ? (bumps / all).toFixed(2) : '—', 8)];
      if (learn.charger) cells.push(pad((charges / count).toFixed(1), 8));
      if (learn.zone) cells.push(pad(`${(trainZone / count).toFixed(0)}/${(testZone / count).toFixed(1)}`, 15));
      console.log(cells.join(' | '));
    }
  }
}
