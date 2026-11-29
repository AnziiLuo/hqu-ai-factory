import type { RunResult } from '../line/run';
import type { Constraint, Level } from './schema';

export interface Violation {
  /** 约束类型，例如 maxMissed */
  type: string;
  /** 实际值 */
  value: number;
  /** 允许的上限 */
  limit: number;
}

export type Grade = 'pass' | 'good' | 'excellent';

export type RatingDim = 'quality' | 'cost' | 'simplicity';
export const RATING_DIMS: readonly RatingDim[] = ['quality', 'cost', 'simplicity'];

export interface Verdict {
  status: 'pass' | 'fail' | 'halted';
  violations: Violation[];
  /** 通关后才有；关卡没有设参考线的那一项不出现 */
  rating?: Partial<Record<RatingDim, Grade>>;
}

/** 约束：每种约束量一个数，不超过上限即满足 */
const CONSTRAINTS: Record<string, (r: RunResult) => number> = {
  maxMissed: (r) => r.summary.fn,
  maxFalseAlarm: (r) => r.summary.fp,
  maxErrors: (r) => r.summary.fn + r.summary.fp,
  maxReview: (r) => r.summary.reviewed,
  maxTotalCost: (r) => r.cost.total,
};

export function isKnownConstraint(type: string): boolean {
  return type in CONSTRAINTS;
}

/** 某项约束在这次运行里量到的值 */
export function constraintValue(type: string, result: RunResult): number {
  const measure = CONSTRAINTS[type];
  return measure ? measure(result) : Number.NaN;
}

/** 指标：评级和关卡契约按名称引用 */
const METRICS: Record<string, (r: RunResult) => number> = {
  errors: (r) => r.summary.fn + r.summary.fp,
  missed: (r) => r.summary.fn,
  falseAlarm: (r) => r.summary.fp,
  reviewed: (r) => r.summary.reviewed,
  totalCost: (r) => r.cost.total,
  elementCost: (r) => r.cost.elements,
  elementCount: (r) => r.size,
  // 复核的对象按真实结果处理，算作判对
  accuracy: (r) => (r.summary.n === 0 ? 0 : (r.summary.tp + r.summary.tn + r.summary.reviewed) / r.summary.n),
};

export function isKnownMetric(name: string): boolean {
  return name in METRICS;
}

export function metricValue(name: string, result: RunResult): number {
  const fn = METRICS[name];
  return fn ? fn(result) : Number.NaN;
}

export function checkConstraints(result: RunResult, constraints: Constraint[]): Violation[] {
  const out: Violation[] = [];
  for (const c of constraints) {
    const measure = CONSTRAINTS[c.type];
    const value = measure ? measure(result) : Number.NaN;
    if (!(value <= c.value)) out.push({ type: c.type, value, limit: c.value });
  }
  return out;
}

function grade(value: number, dim: { good: number; excellent: number }): Grade {
  if (value <= dim.excellent) return 'excellent';
  if (value <= dim.good) return 'good';
  return 'pass';
}

/** 判定一次运行是否通关，并给出三项评级。三项指标都是越小越好。 */
export function judge(level: Level, result: RunResult): Verdict {
  if (result.status === 'halted') return { status: 'halted', violations: [] };
  const violations = checkConstraints(result, level.pass);
  if (violations.length > 0) return { status: 'fail', violations };
  if (!level.rating) return { status: 'pass', violations };
  const rating: Partial<Record<RatingDim, Grade>> = {};
  for (const dim of RATING_DIMS) {
    const target = level.rating[dim];
    if (target) rating[dim] = grade(metricValue(target.metric, result), target);
  }
  return { status: 'pass', violations, rating };
}
