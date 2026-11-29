import { z } from 'zod';
import { roundTo } from '../data/types';
import type { ContractOutcome } from '../level/contract';
import type { Verdict } from '../level/judge';
import {
  checkStationContract,
  judgeStation,
  MAIN,
  stationFollowUpFields,
  stationLevelFields,
  stationMetric,
  type StationDef,
  type StationResult,
  type StationTask,
} from '../station/kit';
import { descend, fitLeastSquares, meanPower, predict, statsOf, type DescentStep, type EnergyStats, type Predictor, type Shift, type ShiftRow } from './model';

/**
 * 能源站的关卡（kind 为 energy）。字段说明见《技术架构与开发规划》第 4.10 节。
 *
 * 情境：每个班次开工前要向电站预订电量。订少了跳闸，订多了浪费。学生做一个“预估器”，按班次的读数预估功率。
 * 一关由一张或几张订单组成。订单有六种玩法：
 * - constant  所有班次订同一个数。
 * - line      一个读数，手调斜率和截距；允许时可以“一键校准”（最小二乘）。
 * - descent   一步一步校准（梯度下降）：选步长，走若干步。
 * - meters    选装哪几块仪表，预估器按装上的读数自动校准。
 * - clean     历史班次里有一个异常班次，没有人说是哪一个：学生自己挑出要放到一边的班次，校准时不算它们；允许时还可以加安全余量。
 * - transfer  新设备超出了以往的范围：用哪些数据校准，超出范围的班次要不要改按铭牌功率订。
 *
 * 学生调的时候看到的是历史班次上的结果；送检时按没见过的那一批班次判定。
 *
 * “先表态”（stake）是界面上的次序，不进方案、不改判定：
 * - line   先交一条自己拉的线（送检一次，不要求通过），“一键校准”才能按。
 * - trips  先猜“照样预估，送检的那一批会跳闸几个”，才能送检。
 */

export const ENERGY_MODES = ['constant', 'line', 'descent', 'meters', 'clean', 'transfer'] as const;
export type EnergyMode = (typeof ENERGY_MODES)[number];
export const ENERGY_SOURCES = ['old', 'new', 'both'] as const;
export type EnergySource = (typeof ENERGY_SOURCES)[number];
export const ENERGY_STAKES = ['line', 'trips'] as const;
export type EnergyStake = (typeof ENERGY_STAKES)[number];

const ShiftSchema = z
  .object({ id: z.string(), name: z.string(), x: z.record(z.string(), z.number()), power: z.number(), tags: z.array(z.string()).optional() })
  .strict();

const DataSchema = z
  .object({
    /** 历史班次：学生看得到，校准用它 */
    train: z.array(ShiftSchema).min(2),
    /** 送检时用的班次：通关前只给出统计，不逐个显示 */
    test: z.array(ShiftSchema).min(1),
    /** transfer 玩法：新设备试运行的班次 */
    extra: z.array(ShiftSchema).optional(),
  })
  .strict();

const SliderSchema = z.object({ min: z.number(), max: z.number(), step: z.number().positive() }).strict();
export type Slider = z.infer<typeof SliderSchema>;

const SlidersSchema = z.object({ value: SliderSchema, slope: SliderSchema, intercept: SliderSchema, margin: SliderSchema }).partial().strict();

const DescentSchema = z
  .object({
    /** 可以选的步长 */
    rates: z.array(z.number().positive()).min(1),
    maxSteps: z.number().int().min(1),
    /** 出厂设置 */
    start: z.object({ slope: z.number(), intercept: z.number() }).strict(),
  })
  .strict();

const MeterSchema = z.object({ key: z.string(), cost: z.number().min(0) }).strict();

/** 一份方案：学生交上来的东西，也是预置方案的内容。用得上哪几项由玩法决定 */
export const EnergyPlanSchema = z
  .object({
    /** constant：所有班次都订这个数 */
    value: z.number().optional(),
    /** line：手调的斜率和截距 */
    slope: z.number().optional(),
    intercept: z.number().optional(),
    /** line：一键校准，不用手调的数 */
    auto: z.boolean().optional(),
    /** descent：步长和走了几步 */
    rate: z.number().optional(),
    steps: z.number().int().min(0).optional(),
    /** meters：装了哪几块仪表 */
    meters: z.array(z.string()).optional(),
    /** clean：校准时不带标着异常的班次。预置方案和契约用；学生用的是 exclude */
    drop: z.boolean().optional(),
    /** clean：学生放到一边的班次（历史班次的编号），校准时不算它们。最多几个由订单的 maxExclude 定 */
    exclude: z.array(z.string()).optional(),
    /** 安全余量：每个班次在预估的基础上多订这么多 */
    margin: z.number().optional(),
    /** transfer：用哪些数据校准；超出这些数据范围的班次是照样预估（all）还是改按铭牌功率订（range） */
    source: z.enum(ENERGY_SOURCES).optional(),
    scope: z.enum(['all', 'range']).optional(),
  })
  .strict();
export type EnergyPlan = z.infer<typeof EnergyPlanSchema>;

/** 各张订单可以各写各的字段；后续订单没写的沿用主任务的 */
const taskFields = {
  data: DataSchema,
  /** 只用一个读数的玩法用哪个读数 */
  feature: z.string(),
  /** line：能不能一键校准 */
  autofit: z.boolean(),
  sliders: SlidersSchema,
  descent: DescentSchema,
  /** meters：可以装的仪表和价钱 */
  meters: z.array(MeterSchema),
  /** meters：仪表预算 */
  budget: z.number(),
  /** clean：预估器用哪几个读数 */
  fixedMeters: z.array(z.string()),
  /** transfer：可以选哪些数据来校准 */
  sources: z.array(z.enum(ENERGY_SOURCES)).min(1),
  /** transfer：设备的铭牌功率，超出适用范围的班次按它订 */
  nameplate: z.number(),
  /** clean：最多可以把几个班次放到一边 */
  maxExclude: z.number().int().min(0),
  /** 这张订单上的“先表态”。后续订单不沿用主任务的，要用就自己写 */
  stake: z.enum(ENERGY_STAKES),
};

const EnergyFollowUpSchema = z
  .object({
    ...stationFollowUpFields,
    mode: z.enum(ENERGY_MODES).optional(),
    data: taskFields.data.optional(),
    feature: taskFields.feature.optional(),
    autofit: taskFields.autofit.optional(),
    sliders: taskFields.sliders.optional(),
    descent: taskFields.descent.optional(),
    meters: taskFields.meters.optional(),
    budget: taskFields.budget.optional(),
    fixedMeters: taskFields.fixedMeters.optional(),
    sources: taskFields.sources.optional(),
    nameplate: taskFields.nameplate.optional(),
    maxExclude: taskFields.maxExclude.optional(),
    stake: taskFields.stake.optional(),
  })
  .strict();

const ReadingInfoSchema = z.object({ name: z.string(), meter: z.string().optional(), unit: z.string().optional() }).strict();
export type ReadingInfo = z.infer<typeof ReadingInfoSchema>;

export const EnergyLevelSchema = z
  .object({
    ...stationLevelFields,
    kind: z.literal('energy'),
    mode: z.enum(ENERGY_MODES),
    data: taskFields.data,
    feature: taskFields.feature.default('load'),
    autofit: taskFields.autofit.default(false),
    sliders: taskFields.sliders.default({}),
    descent: taskFields.descent.optional(),
    meters: taskFields.meters.default([]),
    budget: taskFields.budget.optional(),
    fixedMeters: taskFields.fixedMeters.default([]),
    sources: taskFields.sources.default(['old']),
    nameplate: taskFields.nameplate.optional(),
    maxExclude: taskFields.maxExclude.default(2),
    stake: taskFields.stake.optional(),
    /** 各个读数叫什么、哪块仪表读它、单位 */
    readings: z.record(z.string(), ReadingInfoSchema),
    /** 几批班次在这一关叫什么 */
    batchNames: z.object({ train: z.string(), test: z.string(), extra: z.string().optional() }).strict(),
    followUps: z.array(EnergyFollowUpSchema).default([]),
    /** 预置方案：参考解、对照、进入时先摆好的那一份 */
    plans: z.record(z.string(), EnergyPlanSchema).default({}),
  })
  .strict();

export type EnergyLevel = z.infer<typeof EnergyLevelSchema>;
export type EnergyLevelInput = z.input<typeof EnergyLevelSchema>;

export function parseEnergyLevel(json: unknown): EnergyLevel {
  return EnergyLevelSchema.parse(json);
}

// ---------- 订单 ----------

export interface EnergyTask extends StationTask {
  mode: EnergyMode;
  data: { train: Shift[]; test: Shift[]; extra: Shift[] };
  feature: string;
  autofit: boolean;
  sliders: { value?: Slider; slope?: Slider; intercept?: Slider; margin?: Slider };
  descent: { rates: number[]; maxSteps: number; start: { slope: number; intercept: number } } | null;
  meters: { key: string; cost: number }[];
  budget: number | null;
  fixedMeters: string[];
  sources: EnergySource[];
  nameplate: number | null;
  maxExclude: number;
  stake: EnergyStake | null;
}

/** 一关的全部订单，按顺序 */
export function energyTasks(level: EnergyLevel): EnergyTask[] {
  const count = level.followUps.length + 1;
  const main: EnergyTask = {
    id: MAIN,
    index: 0,
    last: count === 1,
    order: level.order,
    intro: level.intro ?? [],
    hints: level.hints,
    pass: level.pass,
    startPlan: level.start?.plan ?? null,
    mode: level.mode,
    data: { train: level.data.train, test: level.data.test, extra: level.data.extra ?? [] },
    feature: level.feature,
    autofit: level.autofit,
    sliders: level.sliders,
    descent: level.descent ?? null,
    meters: level.meters,
    budget: level.budget ?? null,
    fixedMeters: level.fixedMeters,
    sources: level.sources,
    nameplate: level.nameplate ?? null,
    maxExclude: level.maxExclude,
    stake: level.stake ?? null,
  };
  return [
    main,
    ...level.followUps.map(
      (f, i): EnergyTask => ({
        id: f.id,
        index: i + 1,
        last: i + 2 === count,
        order: f.order,
        intro: f.intro ?? [],
        hints: f.hints ?? [],
        pass: f.pass,
        startPlan: f.start?.plan ?? null,
        mode: f.mode ?? main.mode,
        data: f.data ? { train: f.data.train, test: f.data.test, extra: f.data.extra ?? [] } : main.data,
        feature: f.feature ?? main.feature,
        autofit: f.autofit ?? main.autofit,
        sliders: f.sliders ?? main.sliders,
        descent: f.descent ?? main.descent,
        meters: f.meters ?? main.meters,
        budget: f.budget ?? main.budget,
        fixedMeters: f.fixedMeters ?? main.fixedMeters,
        sources: f.sources ?? main.sources,
        nameplate: f.nameplate ?? main.nameplate,
        maxExclude: f.maxExclude ?? main.maxExclude,
        stake: f.stake ?? null,
      }),
    ),
  ];
}

/** 进入一张订单时界面上的方案：有预置的用预置的，否则是这种玩法的起点 */
export function initialEnergyPlan(level: EnergyLevel, task: EnergyTask): EnergyPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  switch (task.mode) {
    case 'constant':
      return { value: task.sliders.value?.min ?? 0 };
    case 'line':
      return { slope: task.sliders.slope?.min ?? 0, intercept: task.sliders.intercept?.min ?? 0 };
    case 'descent':
      return { rate: task.descent?.rates[0], steps: 0 };
    case 'meters':
      return { meters: [] };
    case 'clean':
      return { exclude: [] };
    case 'transfer':
      return { source: task.sources[0], scope: 'all' };
  }
}

// ---------- 运行 ----------

export type EnergyIssueCode =
  /** 这种玩法要填的数没有填 */
  | 'incomplete'
  /** 填的数超出了旋钮的范围 */
  | 'outOfRange'
  /** 这张订单上不能一键校准 */
  | 'autoNotAllowed'
  /** 步长不在可选的几档里 */
  | 'badRate'
  /** 走的步数超过了上限 */
  | 'badSteps'
  /** 装了这张订单不提供的仪表 */
  | 'badMeter'
  /** 仪表的花费超过了预算 */
  | 'overBudget'
  /** 这张订单上不能加安全余量 */
  | 'marginNotAllowed'
  /** 这张订单上不能用这批数据来校准 */
  | 'sourceNotAllowed'
  /** 放到一边的班次不在历史班次里 */
  | 'badExclude'
  /** 放到一边的班次太多了 */
  | 'tooManyExcluded'
  /** 关卡缺少这种玩法需要的设定 */
  | 'badConfig';

export interface BatchResult {
  rows: ShiftRow[];
  stats: EnergyStats;
}

export interface EnergyResult extends StationResult {
  issues: EnergyIssueCode[];
  mode: EnergyMode;
  /** 预估器；没有运行时为 null */
  predictor: Predictor | null;
  /** 预估器用到的读数 */
  features: string[];
  margin: number;
  train: BatchResult;
  test: BatchResult;
  /** transfer 玩法：新设备试运行的那批班次 */
  extra: BatchResult | null;
  /** 历史班次里去掉标着异常的班次之后的统计；没有这样的班次时为 null。它认的是标记，不给还在找异常班次的学生看 */
  trainClean: EnergyStats | null;
  /** 校准时没有算进去的历史班次（学生放到一边的，加上 drop 去掉的），按班次的先后 */
  excluded: string[];
  /** 同一条线，在历史班次里去掉 excluded 之后的统计；一个也没放到一边时为 null */
  trainKept: EnergyStats | null;
  /** 校准用了多少个班次，以及预估器在这些班次上的统计 */
  fitCount: number;
  fit: EnergyStats;
  /** 校准数据里那个读数的范围（transfer 玩法）；超出它就是外推 */
  range: [number, number] | null;
  meterCost: number;
  /** descent 玩法：走了几步，每一步之后的位置 */
  steps: number;
  path: DescentStep[];
}

const EMPTY: BatchResult = { rows: [], stats: statsOf([]) };

function halted(task: EnergyTask, issues: EnergyIssueCode[]): EnergyResult {
  return { status: 'halted', issues, mode: task.mode, predictor: null, features: [], margin: 0, train: EMPTY, test: EMPTY, extra: null, trainClean: null, excluded: [], trainKept: null, fitCount: 0, fit: EMPTY.stats, range: null, meterCost: 0, steps: 0, path: [] };
}

const within = (value: number, slider: Slider | undefined): boolean => !slider || (value >= slider.min - 1e-9 && value <= slider.max + 1e-9);

/** 在一张订单上运行一份方案。纯函数：同样的订单和方案，结果完全相同。 */
export function runEnergy(task: EnergyTask, plan: EnergyPlan): EnergyResult {
  const issues: EnergyIssueCode[] = [];
  const margin = plan.margin ?? 0;
  if (margin !== 0 && !task.sliders.margin) issues.push('marginNotAllowed');
  else if (!within(margin, task.sliders.margin)) issues.push('outOfRange');

  let predictor: Predictor | null = null;
  let features: string[] = [];
  let fitData: Shift[] = task.data.train;
  let path: DescentStep[] = [];
  let meterCost = 0;
  let scoped = false;

  switch (task.mode) {
    case 'constant': {
      if (plan.value === undefined) issues.push('incomplete');
      else if (!within(plan.value, task.sliders.value)) issues.push('outOfRange');
      else predictor = { intercept: plan.value, weights: {} };
      break;
    }
    case 'line': {
      features = [task.feature];
      if (plan.auto) {
        if (!task.autofit) issues.push('autoNotAllowed');
        else predictor = fitLeastSquares(fitData, features);
      } else if (plan.slope === undefined || plan.intercept === undefined) issues.push('incomplete');
      else if (!within(plan.slope, task.sliders.slope) || !within(plan.intercept, task.sliders.intercept)) issues.push('outOfRange');
      else predictor = { intercept: plan.intercept, weights: { [task.feature]: plan.slope } };
      break;
    }
    case 'descent': {
      features = [task.feature];
      const config = task.descent;
      const steps = plan.steps ?? 0;
      if (!config) issues.push('badConfig');
      else if (plan.rate === undefined) issues.push('incomplete');
      else if (!config.rates.includes(plan.rate)) issues.push('badRate');
      else if (steps > config.maxSteps) issues.push('badSteps');
      else {
        path = descend(fitData, task.feature, plan.rate, steps, config.start);
        const last = path[path.length - 1];
        predictor = { intercept: last.intercept, weights: { [task.feature]: last.slope } };
      }
      break;
    }
    case 'meters': {
      const chosen = plan.meters ?? [];
      // 按订单里列出的先后排：并列时“排在前面的读数优先”才有确定的含义
      features = task.meters.map((m) => m.key).filter((key) => chosen.includes(key));
      meterCost = task.meters.filter((m) => chosen.includes(m.key)).reduce((s, m) => s + m.cost, 0);
      if (chosen.some((key) => !task.meters.some((m) => m.key === key))) issues.push('badMeter');
      else if (task.budget !== null && meterCost > task.budget) issues.push('overBudget');
      else predictor = fitLeastSquares(fitData, features);
      break;
    }
    case 'clean': {
      features = task.fixedMeters.length > 0 ? task.fixedMeters : [task.feature];
      const aside = [...new Set(plan.exclude ?? [])];
      if (aside.some((id) => !task.data.train.some((s) => s.id === id))) issues.push('badExclude');
      else if (aside.length > task.maxExclude) issues.push('tooManyExcluded');
      else {
        fitData = fitData.filter((s) => !aside.includes(s.id) && !(plan.drop && s.tags?.includes('outlier')));
        predictor = fitLeastSquares(fitData, features);
      }
      break;
    }
    case 'transfer': {
      features = [task.feature];
      const source = plan.source ?? task.sources[0];
      if (!task.sources.includes(source)) issues.push('sourceNotAllowed');
      else if (task.nameplate === null || (source !== 'old' && task.data.extra.length === 0)) issues.push('badConfig');
      else {
        fitData = source === 'old' ? task.data.train : source === 'new' ? task.data.extra : [...task.data.train, ...task.data.extra];
        predictor = fitLeastSquares(fitData, features);
        scoped = plan.scope === 'range';
      }
      break;
    }
  }
  if (issues.length > 0 || !predictor) return halted(task, issues.length > 0 ? issues : ['incomplete']);

  const model = predictor;
  const xs = fitData.map((s) => s.x[task.feature] ?? 0);
  const range: [number, number] | null = task.mode === 'transfer' ? [Math.min(...xs), Math.max(...xs)] : null;
  const rowsOf = (shifts: readonly Shift[]): BatchResult => {
    const rows = shifts.map((shift): ShiftRow => {
      const x = shift.x[task.feature] ?? 0;
      const rated = scoped && range !== null && task.nameplate !== null && (x < range[0] || x > range[1]);
      const predicted = roundTo(rated ? task.nameplate! : predict(model, shift), 2);
      const reserved = roundTo(rated ? predicted : predicted + margin, 2);
      return { id: shift.id, actual: shift.power, predicted, reserved, gap: roundTo(reserved - shift.power, 2), trip: shift.power > reserved, rated };
    });
    return { rows, stats: statsOf(rows) };
  };

  const train = rowsOf(task.data.train);
  const outliers = new Set(task.data.train.filter((s) => s.tags?.includes('outlier')).map((s) => s.id));
  const used = new Set(fitData.map((s) => s.id));
  const excluded = task.mode === 'clean' ? task.data.train.filter((s) => !used.has(s.id)).map((s) => s.id) : [];
  return {
    status: 'done',
    issues: [],
    mode: task.mode,
    predictor,
    features,
    margin,
    train,
    test: rowsOf(task.data.test),
    extra: task.data.extra.length > 0 ? rowsOf(task.data.extra) : null,
    trainClean: outliers.size > 0 ? statsOf(train.rows.filter((r) => !outliers.has(r.id))) : null,
    excluded,
    trainKept: excluded.length > 0 ? statsOf(train.rows.filter((r) => used.has(r.id))) : null,
    fitCount: fitData.length,
    fit: rowsOf(fitData).stats,
    range,
    meterCost,
    steps: task.mode === 'descent' ? (plan.steps ?? 0) : 0,
    path,
  };
}

// ---------- 指标、约束与判定 ----------

const r2 = (stats: EnergyStats): number => stats.r2 ?? Number.NaN;

export const ENERGY: StationDef<EnergyTask, EnergyPlan, EnergyResult> = {
  metrics: {
    /** 送检的那批班次上的 */
    mae: (r) => r.test.stats.mae,
    rmse: (r) => r.test.stats.rmse,
    r2: (r) => r2(r.test.stats),
    trips: (r) => r.test.stats.trips,
    avgWaste: (r) => r.test.stats.avgWaste,
    /** 历史班次上的 */
    trainMae: (r) => r.train.stats.mae,
    trainRmse: (r) => r.train.stats.rmse,
    trainR2: (r) => r2(r.train.stats),
    trainTrips: (r) => r.train.stats.trips,
    trainAvgWaste: (r) => r.train.stats.avgWaste,
    meterCost: (r) => r.meterCost,
    meterCount: (r) => r.features.length,
    steps: (r) => r.steps,
    margin: (r) => r.margin,
  },
  constraints: {
    maxMae: { metric: 'mae', bound: 'max' },
    maxRmse: { metric: 'rmse', bound: 'max' },
    minR2: { metric: 'r2', bound: 'min' },
    maxTrips: { metric: 'trips', bound: 'max' },
    maxAvgWaste: { metric: 'avgWaste', bound: 'max' },
    /** 校准关：量的是历史班次上的平均偏差 */
    maxTrainMae: { metric: 'trainMae', bound: 'max' },
  },
  run: runEnergy,
  describe: describeEnergyResult,
};

export function describeEnergyResult(r: EnergyResult): string {
  if (r.status === 'halted') return `没有运行（${r.issues.join('、')}）`;
  const part = (name: string, s: EnergyStats) => `${name}：平均偏差 ${s.mae}、均方根偏差 ${s.rmse}、R² ${s.r2 ?? '—'}、跳闸 ${s.trips}、平均多订 ${s.avgWaste}`;
  const extras = [r.steps > 0 ? `走了 ${r.steps} 步` : '', r.meterCost > 0 ? `仪表花费 ${r.meterCost}` : '', r.margin !== 0 ? `余量 ${r.margin}` : ''].filter(Boolean);
  return [part('历史', r.train.stats), part('送检', r.test.stats), ...extras].join('；');
}

export function energyMetric(name: string, result: EnergyResult): number {
  return stationMetric(ENERGY, name, result);
}

export function isKnownEnergyMetric(name: string): boolean {
  return name in ENERGY.metrics;
}

export function isKnownEnergyConstraint(type: string): boolean {
  return type in ENERGY.constraints;
}

export function judgeEnergy(level: EnergyLevel, task: EnergyTask, result: EnergyResult): Verdict {
  return judgeStation(ENERGY, level, task, result);
}

export function checkEnergyContract(level: EnergyLevel): ContractOutcome[] {
  return checkStationContract(ENERGY, level, energyTasks(level));
}

/** 只报平均数的预订值（历史班次的平均功率） */
export function trainMean(task: EnergyTask): number {
  return meanPower(task.data.train);
}

// ---------- 先表态：猜会跳闸几个 ----------

/** 猜跳闸的班次数时可以选的几档 */
export const TRIP_BANDS = ['none', 'few', 'half', 'most'] as const;
export type TripBand = (typeof TRIP_BANDS)[number];

/** 每一档是几个到几个（n 是这一批一共几个班次）：一个也不跳；不超过四分之一；不超过三分之二；再往上 */
export function tripBandRange(band: TripBand, n: number): [number, number] {
  const few = Math.max(1, Math.floor(n / 4));
  const half = Math.max(few + 1, Math.floor((n * 2) / 3));
  switch (band) {
    case 'none':
      return [0, 0];
    case 'few':
      return [1, few];
    case 'half':
      return [few + 1, half];
    case 'most':
      return [half + 1, n];
  }
}

/** 跳闸 trips 个，落在哪一档 */
export function tripBandOf(trips: number, n: number): TripBand {
  return TRIP_BANDS.find((band) => trips <= tripBandRange(band, n)[1]) ?? 'most';
}

/** “照样预估”时送检的那一批会跳闸几个：先表态要对照的那个数。订单不是 transfer 玩法、或者方案不能运行时为 null */
export function tripsIfExtended(task: EnergyTask): number | null {
  if (task.mode !== 'transfer') return null;
  const result = runEnergy(task, { source: task.sources[0], scope: 'all' });
  return result.status === 'done' ? result.test.stats.trips : null;
}
