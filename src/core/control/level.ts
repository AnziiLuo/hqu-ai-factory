import { z } from 'zod';
import type { DatasetMap } from '../data/types';
import { energyViolationText } from '../energy/describe';
import { describeEnergyResult, energyTasks, judgeEnergy, parseEnergyLevel, runEnergy } from '../energy/level';
import { gridViolationText } from '../grid/describe';
import { gridTasks, judgeGrid, parseGridLevel, runPlan } from '../grid/level';
import { batchByKey, levelBatches } from '../level/batches';
import { presetLine, type ContractOutcome } from '../level/contract';
import { judge, type Verdict } from '../level/judge';
import { ConstraintSchema, parseLevel } from '../level/schema';
import { runLine } from '../line/run';
import { checkStationContract, judgeStation, MAIN, stationLevelFields, stationMetric, type StationDef, type StationResult, type StationTask } from '../station/kit';

/**
 * 控制中心的关卡（kind 为 control）。字段说明见《技术架构与开发规划》第 4.14 节。
 *
 * 一张综合订单分成几个环节（质检、能源、物流……）。每个环节有一张现成的蓝图，学生三选一：
 * - reuse       直接沿用：不花钱，也不知道它在新条件下行不行。
 * - revalidate  用新数据重验：花一点钱，当场看到它在新条件下的结果。
 * - rebuild     从元件库重搭：最贵；有几种搭法时还要选一种。
 * 每个选项背后都是别的关卡里的一份预置方案，由那一关自己的内核真实运行、按订单的要求判定。
 * 条件变了的环节，不经重验直接沿用，算“没有验证”，不管它碰巧行不行。
 * 订单不给提示的关卡（askType）还要学生先说出每个环节是哪一类问题。
 */

export const CONTROL_ACTIONS = ['reuse', 'revalidate', 'rebuild'] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];
export const ACTION_COST: Record<ControlAction, number> = { reuse: 0, revalidate: 1, rebuild: 3 };

export const PROBLEM_TYPES = ['classification', 'regression', 'search'] as const;
export type ProblemType = (typeof PROBLEM_TYPES)[number];

/** 指向别的关卡里的一份预置方案（生产线关卡是预置生产线） */
const RefSchema = z
  .object({
    /** 学生看到的名称 */
    label: z.string(),
    note: z.string().optional(),
    level: z.string(),
    /** 哪张订单；不写是主任务。生产线关卡不用 */
    task: z.string().optional(),
    plan: z.string(),
    /** 生产线关卡：先用试产批训练；在哪个批次上运行（不写是第一个验收批） */
    fit: z.boolean().optional(),
    on: z.string().optional(),
    /** 新订单的要求；不写就按那一关原来的要求 */
    require: z.array(ConstraintSchema).optional(),
  })
  .strict();
export type ControlRef = z.infer<typeof RefSchema>;

const StageSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    /** 新订单对这个环节说了什么 */
    brief: z.string(),
    /** 这个环节的条件变了没有（学生要自己从订单里读出来） */
    changed: z.boolean(),
    type: z.enum(PROBLEM_TYPES),
    blueprint: RefSchema,
    rebuild: z.array(RefSchema).min(1),
  })
  .strict();

export const ControlPlanSchema = z
  .object({
    choices: z.record(z.string(), z.object({ action: z.enum(CONTROL_ACTIONS).optional(), pick: z.number().int().min(0).optional(), type: z.enum(PROBLEM_TYPES).optional() }).strict()),
  })
  .strict();
export type ControlPlan = z.infer<typeof ControlPlanSchema>;

export const ControlLevelSchema = z
  .object({
    ...stationLevelFields,
    kind: z.literal('control'),
    stages: z.array(StageSchema).min(1),
    /** 要不要学生先判断每个环节是哪一类问题 */
    askType: z.boolean().default(false),
    /** 通关后并排显示的参考方案 */
    references: z.array(z.object({ plan: z.string(), label: z.string() }).strict()).default([]),
    /** 通关后可以导出工厂改造记录 */
    record: z.boolean().default(false),
    plans: z.record(z.string(), ControlPlanSchema).default({}),
  })
  .strict();
export type ControlLevel = z.infer<typeof ControlLevelSchema>;
export type ControlLevelInput = z.input<typeof ControlLevelSchema>;

export function parseControlLevel(json: unknown): ControlLevel {
  return ControlLevelSchema.parse(json);
}

// ---------- 真实运行被引用的方案 ----------

/** 全部关卡的原始 JSON 和数据集：控制中心要到别的关卡里去运行方案 */
export interface Library {
  levels: Record<string, unknown>;
  datasets: DatasetMap;
}

export interface RefOutcome {
  status: 'pass' | 'fail' | 'halted';
  /** 一句话的结果 */
  summary: string;
  /** 没通过时差在哪里 */
  why: string[];
}

const LINE_VIOLATION: Record<string, (v: number, limit: number) => string> = {
  maxMissed: (v, l) => `漏放 ${v} 件，上限是 ${l} 件`,
  maxFalseAlarm: (v, l) => `错杀 ${v} 件，上限是 ${l} 件`,
  maxReview: (v, l) => `复核 ${v} 件，名额只有 ${l} 件`,
};

const done = (verdict: Verdict, summary: string, why: string[]): RefOutcome => ({ status: verdict.status, summary, why: verdict.status === 'pass' ? [] : why });

/** 运行一份被引用的方案。出错（关卡不存在、方案不存在）时抛异常：那是关卡写错了 */
export function evaluateRef(ref: ControlRef, library: Library): RefOutcome {
  const json = library.levels[ref.level];
  if (!json) throw new Error(`控制中心引用了不存在的关卡 ${ref.level}`);
  const kind = (json as { kind?: string }).kind;
  const taskId = ref.task ?? MAIN;

  if (kind === 'grid') {
    const level = parseGridLevel(json);
    const task = gridTasks(level).find((t) => t.id === taskId);
    const plan = level.plans[ref.plan];
    if (!task || !plan) throw new Error(`${ref.level} 没有订单 ${taskId} 或方案 ${ref.plan}`);
    const result = runPlan(task, plan);
    const verdict = judgeGrid(level, { ...task, pass: ref.require ?? task.pass }, result);
    const summary = result.status === 'halted' ? '方案不能运行' : `${result.arrived ? '送到了' : '没送到'}，走了 ${result.steps} 步、耗时 ${result.cost}，探查 ${result.expanded} 格`;
    return done(verdict, summary, verdict.violations.map(gridViolationText));
  }
  if (kind === 'energy') {
    const level = parseEnergyLevel(json);
    const task = energyTasks(level).find((t) => t.id === taskId);
    const plan = level.plans[ref.plan];
    if (!task || !plan) throw new Error(`${ref.level} 没有订单 ${taskId} 或方案 ${ref.plan}`);
    const result = runEnergy(task, plan);
    const verdict = judgeEnergy(level, { ...task, pass: ref.require ?? task.pass }, result);
    const s = result.test.stats;
    const summary = result.status === 'halted' ? describeEnergyResult(result) : `平均偏差 ${s.mae} 千瓦，跳闸 ${s.trips} 个班次，平均每班多订 ${s.avgWaste} 千瓦`;
    return done(verdict, summary, result.status === 'halted' ? ['方案不合规矩，没有运行（例如超出了仪表预算）'] : verdict.violations.map(energyViolationText));
  }
  if (kind === undefined || kind === 'line') {
    const level = parseLevel(json);
    const batches = levelBatches(level, library.datasets);
    const { root, error } = presetLine(level, batches, ref.plan, !!ref.fit);
    const batch = batchByKey(batches, ref.on ?? 'test');
    if (error || !batch) throw new Error(`${ref.level}：${error ?? `没有批次 ${ref.on}`}`);
    const result = runLine(level, root, batch);
    const verdict = judge(ref.require ? { ...level, pass: ref.require } : level, result);
    if (result.status === 'halted') {
      const missing = result.halt?.code === 'missingReading';
      return done(verdict, '停线了', [missing ? '有一个读数在这批零件上读不到：它是零件出厂以后才有的信息' : `生产线不能运行（${result.halt?.code ?? '未知原因'}）`]);
    }
    const s = result.summary;
    return done(verdict, `漏放 ${s.fn} 件、错杀 ${s.fp} 件、复核 ${s.reviewed} 件，共 ${s.n} 件`, verdict.violations.map((v) => LINE_VIOLATION[v.type]?.(v.value, v.limit) ?? `${v.type}：${v.value}（要求 ${v.limit}）`));
  }
  throw new Error(`控制中心还不能引用 ${kind} 类型的关卡 ${ref.level}`);
}

// ---------- 订单 ----------

export interface ControlOption {
  label: string;
  note: string;
  outcome: RefOutcome;
}

export interface ControlStage {
  id: string;
  name: string;
  brief: string;
  changed: boolean;
  type: ProblemType;
  blueprint: ControlOption;
  rebuild: ControlOption[];
}

export interface ControlTask extends StationTask {
  mode: 'control';
  stages: ControlStage[];
  askType: boolean;
}

/** 一关只有一张订单。每个选项背后的方案在这里真实运行一次，结果记在订单上 */
export function controlTasks(level: ControlLevel, library: Library): ControlTask[] {
  const option = (ref: ControlRef): ControlOption => ({ label: ref.label, note: ref.note ?? '', outcome: evaluateRef(ref, library) });
  return [
    {
      id: MAIN,
      index: 0,
      last: true,
      order: level.order,
      intro: level.intro ?? [],
      hints: level.hints,
      pass: level.pass,
      startPlan: level.start?.plan ?? null,
      mode: 'control',
      askType: level.askType,
      stages: level.stages.map((s) => ({ id: s.id, name: s.name, brief: s.brief, changed: s.changed, type: s.type, blueprint: option(s.blueprint), rebuild: s.rebuild.map(option) })),
    },
  ];
}

export function initialControlPlan(level: ControlLevel, task: ControlTask): ControlPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  return { choices: {} };
}

// ---------- 运行 ----------

export type ControlIssueCode =
  /** 有环节还没有选 */
  | 'incomplete'
  /** 选了不存在的搭法 */
  | 'badPick';

export interface StageRow {
  id: string;
  action: ControlAction;
  /** 实际交付的是哪一份方案 */
  label: string;
  outcome: RefOutcome;
  ok: boolean;
  /** 条件变了，却没有重验就沿用 */
  unverified: boolean;
  /** 问题类型判断错了 */
  mistyped: boolean;
  cost: number;
}

export interface ControlResult extends StationResult {
  issues: ControlIssueCode[];
  rows: StageRow[];
  failed: number;
  unverified: number;
  mistyped: number;
  cost: number;
  rebuilt: number;
}

const HALTED = (issues: ControlIssueCode[]): ControlResult => ({ status: 'halted', issues, rows: [], failed: 0, unverified: 0, mistyped: 0, cost: 0, rebuilt: 0 });

/** 一个环节现在选的是哪个选项；还没选全时是 null */
export function chosenOption(stage: ControlStage, choice: ControlPlan['choices'][string] | undefined): ControlOption | null {
  if (!choice?.action) return null;
  if (choice.action !== 'rebuild') return stage.blueprint;
  if (stage.rebuild.length === 1) return stage.rebuild[0];
  return choice.pick === undefined ? null : (stage.rebuild[choice.pick] ?? null);
}

export function runControl(task: ControlTask, plan: ControlPlan): ControlResult {
  const rows: StageRow[] = [];
  for (const stage of task.stages) {
    const choice = plan.choices[stage.id];
    if (!choice?.action || (task.askType && !choice.type)) return HALTED(['incomplete']);
    if (choice.action === 'rebuild' && choice.pick !== undefined && !stage.rebuild[choice.pick]) return HALTED(['badPick']);
    const option = chosenOption(stage, choice);
    if (!option) return HALTED(['incomplete']);
    rows.push({
      id: stage.id,
      action: choice.action,
      label: option.label,
      outcome: option.outcome,
      ok: option.outcome.status === 'pass',
      unverified: stage.changed && choice.action === 'reuse',
      mistyped: task.askType && choice.type !== stage.type,
      cost: ACTION_COST[choice.action],
    });
  }
  const count = (pick: (r: StageRow) => boolean) => rows.filter(pick).length;
  return {
    status: 'done',
    issues: [],
    rows,
    failed: count((r) => !r.ok),
    unverified: count((r) => r.unverified),
    mistyped: count((r) => r.mistyped),
    cost: rows.reduce((s, r) => s + r.cost, 0),
    rebuilt: count((r) => r.action === 'rebuild'),
  };
}

// ---------- 指标、约束与判定 ----------

export const CONTROL: StationDef<ControlTask, ControlPlan, ControlResult> = {
  metrics: {
    failed: (r) => r.failed,
    unverified: (r) => r.unverified,
    mistyped: (r) => r.mistyped,
    cost: (r) => r.cost,
    rebuilt: (r) => r.rebuilt,
  },
  constraints: {
    maxFailed: { metric: 'failed', bound: 'max' },
    maxUnverified: { metric: 'unverified', bound: 'max' },
    maxMistyped: { metric: 'mistyped', bound: 'max' },
  },
  run: runControl,
  describe: describeControlResult,
};

export function describeControlResult(r: ControlResult): string {
  if (r.status === 'halted') return `没有运行（${r.issues.join('、')}）`;
  const rows = r.rows.map((row) => `${row.id}:${row.action}${row.ok ? '✓' : '✗'}`).join(' ');
  return `${rows}；不达标 ${r.failed}、没验证 ${r.unverified}、类型判错 ${r.mistyped}、改造成本 ${r.cost}`;
}

export function controlMetric(name: string, result: ControlResult): number {
  return stationMetric(CONTROL, name, result);
}

export function judgeControl(level: ControlLevel, task: ControlTask, result: ControlResult): Verdict {
  return judgeStation(CONTROL, level, task, result);
}

export function checkControlContract(level: ControlLevel, library: Library): ContractOutcome[] {
  return checkStationContract(CONTROL, level, controlTasks(level, library));
}
