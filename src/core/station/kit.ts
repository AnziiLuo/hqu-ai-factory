import { z } from 'zod';
import type { ContractOutcome } from '../level/contract';
import { RATING_DIMS, type Grade, type RatingDim, type Verdict, type Violation } from '../level/judge';
import { ConstraintSchema, RatingDimSchema, type Constraint } from '../level/schema';

/**
 * 能源站和维修站共用的一层：一关由几张订单组成，学生交上来一份“方案”，内核算出结果，再按订单的要求判定。
 * 每个车间只需要说明三件事：方案怎样运行、有哪些指标、有哪些约束。判定、评级和关卡契约的检查都在这里。
 * 物流区（core/grid）是先写的，有自己的一套；做法相同。
 */

export interface StationResult {
  /** halted：方案本身不合规矩，没有运行 */
  status: 'done' | 'halted';
  issues: string[];
}

/** 约束量的是哪个指标，要求它不超过上限（max）还是不低于下限（min） */
export interface Bound {
  metric: string;
  bound: 'max' | 'min';
}

export interface StationDef<Task extends StationTask, Plan, Result extends StationResult> {
  metrics: Record<string, (r: Result) => number>;
  constraints: Record<string, Bound>;
  run(task: Task, plan: Plan): Result;
  /** 一次运行的结果写成一句话，契约报告和快照用 */
  describe(r: Result): string;
}

export const MAIN = 'main';

/** 一张订单里与车间无关的部分 */
export interface StationTask {
  /** 主任务是 main，后续任务用它自己的编号 */
  id: string;
  index: number;
  /** 是不是最后一张订单：做完它这一关才算通关 */
  last: boolean;
  order: string[];
  intro: string[];
  hints: string[];
  pass: Constraint[];
  /** 进入这张订单时，界面上先摆好的预置方案 */
  startPlan: string | null;
}

// ---------- 关卡格式里共用的字段 ----------

const RangeSchema = z.object({ min: z.number().optional(), max: z.number().optional() });
const GradeSchema = z.enum(['pass', 'good', 'excellent']);

export const StationStartSchema = z.object({ /** 进入时界面上先摆好这份预置方案 */ plan: z.string() }).strict();

export const StationContractSchema = z
  .object({
    name: z.string(),
    /** 哪张订单；不写是主任务 */
    task: z.string().optional(),
    /** 预置方案的名称 */
    plan: z.string().optional(),
    expect: z
      .object({
        pass: z.boolean().optional(),
        halted: z.boolean().optional(),
        violates: z.array(z.string()).optional(),
        issues: z.array(z.string()).optional(),
        rating: z.object({ quality: GradeSchema, cost: GradeSchema, simplicity: GradeSchema }).partial().optional(),
      })
      .optional(),
    expectMetric: z.record(z.string(), RangeSchema).optional(),
    compare: z.object({ a: z.string(), b: z.string(), metric: z.string(), aMinusB: RangeSchema }).optional(),
  })
  .strict();
export type StationContractEntry = z.infer<typeof StationContractSchema>;

/** 每个车间的关卡格式都带着这些字段 */
export const stationLevelFields = {
  id: z.string().regex(/^[A-Z]\d{2}$/),
  version: z.number().int().positive(),
  workshop: z.string(),
  title: z.string(),
  /** 订单卡，不超过三行 */
  order: z.array(z.string()).min(1).max(3),
  intro: z.array(z.string()).optional(),
  debrief: z.array(z.string()).optional(),
  terms: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  labs: z.array(z.string()).optional(),
  /** 这一关的数据是用哪个种子生成的（由出题脚本筛出来，只作记录） */
  seed: z.number().int().optional(),
  hints: z.array(z.string()).max(3).default([]),
  pass: z.array(ConstraintSchema).default([]),
  start: StationStartSchema.optional(),
  /** 三项评级的参考线，按最后一张订单的结果评 */
  rating: z.object({ quality: RatingDimSchema, cost: RatingDimSchema, simplicity: RatingDimSchema }).partial().optional(),
  /** 评级各项在这一关叫什么 */
  ratingNames: z.object({ quality: z.string(), cost: z.string(), simplicity: z.string() }).partial().optional(),
  contract: z.array(StationContractSchema).default([]),
};

/** 后续订单都带着这些字段；其余的由各车间自己加 */
export const stationFollowUpFields = {
  id: z.string(),
  order: z.array(z.string()).min(1).max(3),
  intro: z.array(z.string()).optional(),
  hints: z.array(z.string()).max(3).optional(),
  pass: z.array(ConstraintSchema),
  start: StationStartSchema.optional(),
};

/** 关卡里与车间无关的部分：判定和契约只用到这些 */
export interface StationLevel<Plan> {
  id: string;
  plans: Record<string, Plan>;
  rating?: Partial<Record<RatingDim, { metric: string; good: number; excellent: number }>>;
  contract: StationContractEntry[];
}

// ---------- 指标、约束与判定 ----------

export function stationMetric<R extends StationResult>(def: StationDef<never, never, R>, name: string, result: R): number {
  return name in def.metrics && result.status === 'done' ? def.metrics[name](result) : Number.NaN;
}

export function stationConstraintValue<R extends StationResult>(def: StationDef<never, never, R>, type: string, result: R): number {
  return type in def.constraints ? stationMetric(def, def.constraints[type].metric, result) : Number.NaN;
}

export function checkStationConstraints<R extends StationResult>(def: StationDef<never, never, R>, result: R, constraints: Constraint[]): Violation[] {
  const out: Violation[] = [];
  for (const c of constraints) {
    const info: Bound | undefined = c.type in def.constraints ? def.constraints[c.type] : undefined;
    const value = info ? stationMetric(def, info.metric, result) : Number.NaN;
    const ok = info?.bound === 'min' ? value >= c.value : value <= c.value;
    if (!ok) out.push({ type: c.type, value, limit: c.value });
  }
  return out;
}

function grade(value: number, dim: { good: number; excellent: number }): Grade {
  if (value <= dim.excellent) return 'excellent';
  if (value <= dim.good) return 'good';
  return 'pass';
}

/** 判定一张订单是否完成。评级只在最后一张订单上给，三项指标都是越小越好。 */
export function judgeStation<P, R extends StationResult>(def: StationDef<never, never, R>, level: StationLevel<P>, task: StationTask, result: R): Verdict {
  if (result.status === 'halted') return { status: 'halted', violations: [] };
  const violations = checkStationConstraints(def, result, task.pass);
  if (violations.length > 0) return { status: 'fail', violations };
  if (!task.last || !level.rating) return { status: 'pass', violations };
  const rating: Partial<Record<RatingDim, Grade>> = {};
  for (const dim of RATING_DIMS) {
    const target = level.rating[dim];
    if (target) rating[dim] = grade(stationMetric(def, target.metric, result), target);
  }
  return { status: 'pass', violations, rating };
}

// ---------- 契约 ----------

function inRange(value: number, range: { min?: number; max?: number }): boolean {
  if (range.min !== undefined && !(value >= range.min)) return false;
  if (range.max !== undefined && !(value <= range.max)) return false;
  return true;
}

/** 逐条检查关卡契约。同一份方案在同一张订单上只算一次。 */
export function checkStationContract<T extends StationTask, P, R extends StationResult>(def: StationDef<T, P, R>, level: StationLevel<P>, tasks: T[]): ContractOutcome[] {
  const loose = def as unknown as StationDef<never, never, R>;
  const cache = new Map<string, R>();
  return level.contract.map((entry): ContractOutcome => {
    const fail = (detail: string): ContractOutcome => ({ name: entry.name, ok: false, detail });
    const task = tasks.find((t) => t.id === (entry.task ?? MAIN));
    if (!task) return fail(`没有名为 ${entry.task} 的订单`);
    const run = (name: string): R | null => {
      const plan = level.plans[name];
      if (plan === undefined) return null;
      const key = `${task.id}|${name}`;
      let result = cache.get(key);
      if (!result) {
        result = def.run(task, plan);
        cache.set(key, result);
      }
      return result;
    };

    if (entry.compare) {
      const c = entry.compare;
      const ra = run(c.a);
      const rb = run(c.b);
      if (!ra || !rb) return fail(`没有名为 ${!ra ? c.a : c.b} 的预置方案`);
      const diff = stationMetric(loose, c.metric, ra) - stationMetric(loose, c.metric, rb);
      const detail = `${c.a}：${def.describe(ra)}；${c.b}：${def.describe(rb)}`;
      if (!inRange(diff, c.aMinusB)) return fail(`${detail}；${c.metric} 之差为 ${diff}，不在要求的范围内`);
      return { name: entry.name, ok: true, detail };
    }

    if (!entry.plan) return fail('契约没有指定预置方案');
    const result = run(entry.plan);
    if (!result) return fail(`没有名为 ${entry.plan} 的预置方案`);
    const where = def.describe(result);
    const verdict = judgeStation(loose, level, task, result);
    const e = entry.expect;
    if (e?.halted !== undefined && (verdict.status === 'halted') !== e.halted) return fail(`${where}；预期${e.halted ? '不能运行' : '能运行'}`);
    if (e?.pass !== undefined && (verdict.status === 'pass') !== e.pass) return fail(`${where}；预期${e.pass ? '通过' : '不通过'}`);
    for (const type of e?.violates ?? []) {
      if (!verdict.violations.some((v) => v.type === type)) return fail(`${where}；预期违反 ${type}`);
    }
    for (const code of e?.issues ?? []) {
      if (!result.issues.includes(code)) return fail(`${where}；预期的问题 ${code} 没有出现`);
    }
    for (const [dim, want] of Object.entries(e?.rating ?? {})) {
      const got = verdict.rating?.[dim as RatingDim];
      if (got !== want) return fail(`${where}；${dim} 的评级是 ${got ?? '（没有）'}，预期是 ${want}`);
    }
    for (const [metric, range] of Object.entries(entry.expectMetric ?? {})) {
      const value = stationMetric(loose, metric, result);
      if (!inRange(value, range)) return fail(`${where}；${metric} 为 ${value}，不在要求的范围内`);
    }
    return { name: entry.name, ok: true, detail: where };
  });
}
