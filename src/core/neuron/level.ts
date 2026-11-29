import { z } from 'zod';
import { roundTo } from '../data/types';
import type { ContractOutcome } from '../level/contract';
import type { Verdict } from '../level/judge';
import type { Rng } from '../rng';
import { evaluate, forward, trainChip, unflatten } from './backprop';
import { checkStationContract, judgeStation, MAIN, stationFollowUpFields, stationLevelFields, stationMetric, type StationDef, type StationResult, type StationTask } from '../station/kit';

/**
 * 拆机关（kind 为 neuron）。字段说明见《技术架构与开发规划》第 4.12 节。
 *
 * 情境：轴承和轴配套出货，传感器给出孔径和轴径两个读数（0 到 10），间隙 = 孔径 − 轴径。
 * 三种玩法：
 * - cut   一个元件切一刀。普通闸门只看一个读数；软闸门是“加权和不小于 0 时放行”，
 *         可以再把硬判定换成平滑输出，拿不准的送复核。
 * - chip  双层芯片：两个中间软闸门各切一刀，第三个软闸门把两个结果合起来。
 * - train 让双层芯片自己调：三个闸门都是平滑输出，九个数是连续的；学生定步长、起点和训练几轮，
 *         九个数由 backprop.ts 里的训练算出来。训练出来的数不在第 2 关的档位上，两关各用各的数据。
 *
 * 学生调的时候看到的是试产批上的结果；送检时按没见过的验收批判定。
 */

export const NEURON_MODES = ['cut', 'chip', 'train'] as const;
export type NeuronMode = (typeof NEURON_MODES)[number];
export const NEURON_READINGS = ['hole', 'shaft'] as const;
export type NeuronReading = (typeof NEURON_READINGS)[number];

/** 权重有五档，偏置取 −8 到 +8 的整数（方案文档第 4.6 节） */
export const WEIGHT_STEPS = [-2, -1, 0, 1, 2] as const;
export const BIAS_RANGE = { min: -8, max: 8, step: 1 } as const;
export const PLAIN_RANGE = { min: 0, max: 10, step: 0.5 } as const;

const PartSchema = z.object({ id: z.string(), hole: z.number(), shaft: z.number(), ok: z.union([z.literal(0), z.literal(1)]), tags: z.array(z.string()).optional() }).strict();
export type Part = z.infer<typeof PartSchema>;

const DataSchema = z.object({ train: z.array(PartSchema).min(4), test: z.array(PartSchema).min(4) }).strict();

/** 一个软闸门：孔径的权重、轴径的权重、偏置 */
const GateSchema = z.tuple([z.number(), z.number(), z.number()]);
export type SoftGate = z.infer<typeof GateSchema>;

/** train：可以选的步长和起点，一次训练几轮，最多几轮，每隔几轮记一帧 */
const TrainSetupSchema = z
  .object({
    rates: z.array(z.number().positive()).min(1),
    /** 编好号的起点：九个数，顺序同 backprop.ts 的 KNOB_NAMES */
    starts: z.array(z.object({ id: z.number().int().positive(), knobs: z.array(z.number()).length(9) }).strict()).min(1),
    /** 点一次“训练”走几轮 */
    batch: z.number().int().positive(),
    maxEpochs: z.number().int().positive(),
    /** 每隔几轮记下九个数，回放用 */
    every: z.number().int().positive(),
  })
  .strict()
  .refine((t) => t.batch % t.every === 0 && t.maxEpochs % t.batch === 0, { message: 'batch 应当是 every 的整数倍，maxEpochs 应当是 batch 的整数倍' });
export type TrainSetup = z.infer<typeof TrainSetupSchema>;

export const NeuronPlanSchema = z
  .object({
    /** cut：用哪种元件 */
    unit: z.enum(['plain', 'soft']).optional(),
    /** 普通闸门：看哪个读数、阈值。孔径是“不小于阈值放行”，轴径是“不大于阈值放行” */
    reading: z.enum(NEURON_READINGS).optional(),
    threshold: z.number().optional(),
    /** 软闸门 */
    gate: GateSchema.optional(),
    /** 平滑输出：不直接判，输出一个 0 到 1 的分数 */
    smooth: z.boolean().optional(),
    /** 打分表：分数离 0.5 不到这么多的送复核 */
    band: z.number().optional(),
    /** chip：两个中间闸门和合并用的第三个闸门（它的两个权重乘的是两个中间闸门的输出） */
    h1: GateSchema.optional(),
    h2: GateSchema.optional(),
    out: GateSchema.optional(),
    /** chip：去掉中间闸门的判定，只保留加权求和（“先猜再看”用，界面上不能送检） */
    linear: z.boolean().optional(),
    /** train：步长、起点的编号、一共训练几轮（batch 的整数倍，0 是还没有训练） */
    rate: z.number().optional(),
    start: z.number().optional(),
    epochs: z.number().optional(),
  })
  .strict();
export type NeuronPlan = z.infer<typeof NeuronPlanSchema>;

const taskFields = {
  data: DataSchema,
  /** cut：可以用哪几种元件 */
  units: z.array(z.enum(['plain', 'soft'])).min(1),
  /** cut：能不能换成平滑输出；可以选的复核带宽 */
  bands: z.array(z.number().min(0).max(0.5)),
};

const NeuronFollowUpSchema = z
  .object({ ...stationFollowUpFields, mode: z.enum(NEURON_MODES).optional(), data: taskFields.data.optional(), units: taskFields.units.optional(), bands: taskFields.bands.optional(), train: TrainSetupSchema.optional() })
  .strict();

export const NeuronLevelSchema = z
  .object({
    ...stationLevelFields,
    kind: z.literal('neuron'),
    mode: z.enum(NEURON_MODES),
    data: taskFields.data,
    units: taskFields.units.default(['plain', 'soft']),
    bands: taskFields.bands.default([]),
    /** train 玩法的设置；别的玩法不写 */
    train: TrainSetupSchema.optional(),
    /** 合格的间隙范围，只用来画图上的说明和通关后的讲解；判定只看每个零件的标签 */
    spec: z.object({ min: z.number(), max: z.number().optional() }).strict(),
    followUps: z.array(NeuronFollowUpSchema).default([]),
    plans: z.record(z.string(), NeuronPlanSchema).default({}),
  })
  .strict();

export type NeuronLevel = z.infer<typeof NeuronLevelSchema>;
export type NeuronLevelInput = z.input<typeof NeuronLevelSchema>;

export function parseNeuronLevel(json: unknown): NeuronLevel {
  return NeuronLevelSchema.parse(json);
}

// ---------- 数据 ----------

export interface PartSpec {
  n: number;
  prefix: string;
  /** 合格的间隙范围 */
  min: number;
  max?: number;
  /** 零件离分界线至少这么远 */
  margin: number;
  /** 另加几个贴着下限的边界件：读数带测量误差，标签按真实尺寸定 */
  edge?: { count: number; spread: number; noise: number };
}

/** 生成一批轴承：沿着分界线两侧铺开，并与分界线留出间隔 */
export function makeParts(rng: Rng, spec: PartSpec): Part[] {
  const out: Part[] = [];
  const lines = spec.max === undefined ? [spec.min] : [spec.min, spec.max];
  const okOf = (gap: number): 0 | 1 => (gap >= spec.min && (spec.max === undefined || gap <= spec.max) ? 1 : 0);
  let guard = 0;
  while (out.length < spec.n && guard++ < 10000) {
    // 轮流贴着每条线的两侧取间隙，免得某一侧没有零件
    const line = lines[out.length % lines.length];
    const side = Math.floor(out.length / lines.length) % 2 === 0 ? 1 : -1;
    const gap = line + side * rng.range(spec.margin, 2.6);
    const shaft = rng.range(0.5, 9.5);
    const hole = shaft + gap;
    if (hole < 0.5 || hole > 9.5) continue;
    if (lines.some((l) => Math.abs(gap - l) < spec.margin)) continue;
    const h = roundTo(hole, 1);
    const s = roundTo(shaft, 1);
    if (lines.some((l) => Math.abs(h - s - l) < spec.margin - 0.05)) continue;
    out.push({ id: `${spec.prefix}${String(out.length + 1).padStart(2, '0')}`, hole: h, shaft: s, ok: okOf(h - s) });
  }
  if (out.length < spec.n) throw new Error('零件生成不出来：间隔留得太大了');
  const edge = spec.edge;
  for (let i = 0; edge && i < edge.count; i++) {
    const gap = spec.min + (i % 2 === 0 ? 1 : -1) * rng.range(0.05, edge.spread);
    const shaft = rng.range(1, 7);
    out.push({
      id: `${spec.prefix}e${i + 1}`,
      hole: roundTo(shaft + gap + rng.normal() * edge.noise, 2),
      shaft: roundTo(shaft + rng.normal() * edge.noise, 2),
      ok: okOf(gap),
      tags: ['edge'],
    });
  }
  return out;
}

// ---------- 订单 ----------

export interface NeuronTask extends StationTask {
  mode: NeuronMode;
  data: { train: Part[]; test: Part[] };
  units: ('plain' | 'soft')[];
  bands: number[];
  train: TrainSetup | null;
}

export function neuronTasks(level: NeuronLevel): NeuronTask[] {
  const count = level.followUps.length + 1;
  const main: NeuronTask = {
    id: MAIN,
    index: 0,
    last: count === 1,
    order: level.order,
    intro: level.intro ?? [],
    hints: level.hints,
    pass: level.pass,
    startPlan: level.start?.plan ?? null,
    mode: level.mode,
    data: level.data,
    units: level.units,
    bands: level.bands,
    train: level.train ?? null,
  };
  return [
    main,
    ...level.followUps.map(
      (f, i): NeuronTask => ({
        id: f.id,
        index: i + 1,
        last: i + 2 === count,
        order: f.order,
        intro: f.intro ?? [],
        hints: f.hints ?? [],
        pass: f.pass,
        startPlan: f.start?.plan ?? null,
        mode: f.mode ?? main.mode,
        data: f.data ?? main.data,
        units: f.units ?? main.units,
        bands: f.bands ?? main.bands,
        train: f.train ?? main.train,
      }),
    ),
  ];
}

const ZERO: SoftGate = [0, 0, 0];

export function initialNeuronPlan(level: NeuronLevel, task: NeuronTask): NeuronPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  if (task.mode === 'chip') return { h1: ZERO, h2: ZERO, out: ZERO };
  if (task.mode === 'train') return { rate: task.train?.rates[0], start: task.train?.starts[0]?.id, epochs: 0 };
  return task.units[0] === 'plain' ? { unit: 'plain', reading: 'hole', threshold: 5 } : { unit: 'soft', gate: ZERO };
}

// ---------- 运行 ----------

export type NeuronIssueCode =
  /** 这张订单上没有这种元件 */
  | 'unitNotAllowed'
  /** 旋钮的位置不在档位上 */
  | 'badKnob'
  /** 这张订单上不能用平滑输出，或者复核带宽不在可选的几档里 */
  | 'smoothNotAllowed'
  /** 方案没有填完 */
  | 'incomplete';

export type PartVerdict = 'pass' | 'reject' | 'review';

export interface PartRow {
  id: string;
  ok: 0 | 1;
  /** 两个读数 */
  hole: number;
  shaft: number;
  /** 最后那个闸门的加权和 */
  z: number;
  /** 平滑输出的分数；硬判定时是 0 或 1 */
  score: number;
  /** chip、train：两个中间闸门的输出（硬判定时是 0 或 1；train 是 0 到 1 的分数；去掉判定时就是加权和） */
  hidden: [number, number] | null;
  /** chip、train：两个中间闸门各自的加权和 */
  zs: [number, number] | null;
  verdict: PartVerdict;
  wrong: boolean;
}

export interface NeuronStats {
  n: number;
  /** 判错的件数：放行了不合格的，加上拦下了合格的。送复核的不算错 */
  errors: number;
  /** 放行了不合格的 */
  missed: number;
  /** 拦下了合格的 */
  falseReject: number;
  reviewed: number;
}

export interface NeuronBatch {
  rows: PartRow[];
  stats: NeuronStats;
}

/** 训练过程里的一帧：训练到第几轮、当时的九个数、试产批上的平均损失和判错件数 */
export interface TrainFrame {
  epoch: number;
  /** 九个数，保留三位小数，顺序同 KNOB_NAMES */
  knobs: number[];
  loss: number;
  errors: number;
}

export interface ChipTraining {
  rate: number;
  start: number;
  epochs: number;
  maxEpochs: number;
  /** 从起点到现在的各帧，第一帧是起点 */
  frames: TrainFrame[];
  /** 最后的九个数：判定用的就是它 */
  knobs: number[];
}

export interface NeuronResult extends StationResult {
  issues: NeuronIssueCode[];
  mode: NeuronMode;
  train: NeuronBatch;
  test: NeuronBatch;
  /** 用了几个软闸门 */
  gates: number;
  /** train：训练的过程；别的玩法是 null */
  training: ChipTraining | null;
}

const statsOf = (rows: PartRow[]): NeuronStats => ({
  n: rows.length,
  errors: rows.filter((r) => r.wrong).length,
  missed: rows.filter((r) => r.verdict === 'pass' && r.ok === 0).length,
  falseReject: rows.filter((r) => r.verdict === 'reject' && r.ok === 1).length,
  reviewed: rows.filter((r) => r.verdict === 'review').length,
});

const EMPTY: NeuronBatch = { rows: [], stats: statsOf([]) };

export const sigmoid = (v: number): number => 1 / (1 + Math.exp(-v));
/** 一个软闸门在一个零件上的加权和 */
export const weighted = (g: SoftGate, a: number, b: number): number => g[0] * a + g[1] * b + g[2];

/** 一个闸门在一个零件上的算式：两个输入各乘权重得多少、偏置、加起来是多少。界面上“拆开看”显示的就是这几个数 */
export function gateSteps(g: readonly number[], a: number, b: number): { products: [number, number]; bias: number; z: number } {
  return { products: [roundTo(g[0] * a, 4), roundTo(g[1] * b, 4)], bias: g[2], z: roundTo(g[0] * a + g[1] * b + g[2], 4) };
}

/** 用九个连续的数（三个闸门都是平滑输出）判一批零件：最后的分数不低于 0.5 放行 */
export function judgeChip(knobs: readonly number[], parts: readonly Part[]): NeuronBatch {
  const chip = unflatten(knobs);
  const rows = parts.map((p): PartRow => {
    const f = forward(chip, p.hole, p.shaft, p.ok);
    const verdict: PartVerdict = f.y >= 0.5 ? 'pass' : 'reject';
    return { id: p.id, ok: p.ok, hole: p.hole, shaft: p.shaft, z: roundTo(f.z, 4), score: roundTo(f.y, 3), hidden: [roundTo(f.h1, 3), roundTo(f.h2, 3)], zs: [roundTo(f.z1, 4), roundTo(f.z2, 4)], verdict, wrong: (verdict === 'pass') !== (p.ok === 1) };
  });
  return { rows, stats: statsOf(rows) };
}

/** 同一批零件、同一个起点、同一个步长的训练只算一次：再训练几轮、换回来再看，都是取前面一段 */
const TRAINED = new WeakMap<readonly Part[], Map<string, TrainFrame[]>>();

/** 从一个起点训练满上限，记下各帧。纯函数（带缓存）。 */
export function trainFrames(parts: readonly Part[], setup: TrainSetup, rate: number, startId: number): TrainFrame[] {
  const start = setup.starts.find((s) => s.id === startId);
  if (!start) return [];
  const key = [rate, start.knobs.join(','), setup.maxEpochs, setup.every].join('|');
  let cache = TRAINED.get(parts);
  if (!cache) TRAINED.set(parts, (cache = new Map()));
  let frames = cache.get(key);
  if (!frames) {
    const run = trainChip(unflatten(start.knobs), parts, rate, setup.maxEpochs, setup.every, true);
    // 每一帧的损失和判错件数按记下来的九个数（三位小数）重算：界面上看到的数和判定用的数是同一份
    frames = (run.frames ?? []).map((knobs, i) => ({ epoch: run.curve[i].epoch, knobs, ...evaluate(unflatten(knobs), parts) }));
    cache.set(key, frames);
  }
  return frames;
}

export type TrainTrend =
  /** 还没有训练 */
  | 'start'
  /** 试产批一件不错了 */
  | 'learned'
  /** 损失忽高忽低 */
  | 'bouncing'
  /** 损失几乎不动了，还有判错的 */
  | 'flat'
  /** 损失还在往下走 */
  | 'falling';

/** 训练到最后一帧时是什么情形：看最近 window 帧的损失。给师傅的话用 */
export function trainTrend(frames: readonly TrainFrame[], window = 20): TrainTrend {
  if (frames.length <= 1) return 'start';
  const last = frames[frames.length - 1];
  if (last.errors === 0) return 'learned';
  const recent = frames.slice(-window - 1);
  let rises = 0;
  for (let i = 1; i < recent.length; i++) if (recent[i].loss > recent[i - 1].loss + 0.0005) rises++;
  if (rises >= 3) return 'bouncing';
  return recent[0].loss - last.loss < 0.002 ? 'flat' : 'falling';
}

function runTrain(task: NeuronTask, plan: NeuronPlan): NeuronResult {
  const halted = (issue: NeuronIssueCode): NeuronResult => ({ status: 'halted', issues: [issue], mode: task.mode, train: EMPTY, test: EMPTY, gates: 0, training: null });
  const setup = task.train;
  if (!setup || plan.rate === undefined || plan.start === undefined) return halted('incomplete');
  const epochs = plan.epochs ?? 0;
  if (!setup.rates.includes(plan.rate) || !setup.starts.some((s) => s.id === plan.start)) return halted('badKnob');
  if (!Number.isInteger(epochs) || epochs < 0 || epochs > setup.maxEpochs || epochs % setup.batch !== 0) return halted('badKnob');
  const frames = trainFrames(task.data.train, setup, plan.rate, plan.start).slice(0, epochs / setup.every + 1);
  const knobs = frames[frames.length - 1].knobs;
  return {
    status: 'done',
    issues: [],
    mode: task.mode,
    train: judgeChip(knobs, task.data.train),
    test: judgeChip(knobs, task.data.test),
    gates: 3,
    training: { rate: plan.rate, start: plan.start, epochs, maxEpochs: setup.maxEpochs, frames, knobs },
  };
}

const onGrid = (g: SoftGate): boolean => (WEIGHT_STEPS as readonly number[]).includes(g[0]) && (WEIGHT_STEPS as readonly number[]).includes(g[1]) && Number.isInteger(g[2]) && g[2] >= BIAS_RANGE.min && g[2] <= BIAS_RANGE.max;

/** 在一张订单上运行一份方案。纯函数。 */
export function runNeuron(task: NeuronTask, plan: NeuronPlan): NeuronResult {
  if (task.mode === 'train') return runTrain(task, plan);
  const issues: NeuronIssueCode[] = [];
  let score: (p: Part) => { z: number; score: number; hidden: [number, number] | null; zs?: [number, number] };
  let band = 0;
  let gates = 0;

  if (task.mode === 'chip') {
    const { h1, h2, out } = plan;
    if (!h1 || !h2 || !out) issues.push('incomplete');
    else if (![h1, h2, out].every(onGrid)) issues.push('badKnob');
    gates = 3;
    score = (p) => {
      const z1 = weighted(h1 ?? ZERO, p.hole, p.shaft);
      const z2 = weighted(h2 ?? ZERO, p.hole, p.shaft);
      const hidden: [number, number] = plan.linear ? [z1, z2] : [z1 >= 0 ? 1 : 0, z2 >= 0 ? 1 : 0];
      const zz = weighted(out ?? ZERO, hidden[0], hidden[1]);
      return { z: zz, score: zz >= 0 ? 1 : 0, hidden, zs: [roundTo(z1, 4), roundTo(z2, 4)] };
    };
  } else {
    const unit = plan.unit ?? task.units[0];
    if (!task.units.includes(unit)) issues.push('unitNotAllowed');
    if (unit === 'plain') {
      const reading = plan.reading ?? 'hole';
      const t = plan.threshold;
      if (t === undefined) issues.push('incomplete');
      else if (t < PLAIN_RANGE.min || t > PLAIN_RANGE.max) issues.push('badKnob');
      if (plan.smooth) issues.push('smoothNotAllowed');
      score = (p) => {
        const zz = reading === 'hole' ? p.hole - (t ?? 0) : (t ?? 0) - p.shaft;
        return { z: roundTo(zz, 4), score: zz >= 0 ? 1 : 0, hidden: null };
      };
    } else {
      const gate = plan.gate;
      if (!gate) issues.push('incomplete');
      else if (!onGrid(gate)) issues.push('badKnob');
      gates = 1;
      if (plan.smooth) {
        band = plan.band ?? 0;
        if (task.bands.length === 0 || !task.bands.includes(band)) issues.push('smoothNotAllowed');
      } else if (plan.band) issues.push('smoothNotAllowed');
      score = (p) => {
        const zz = roundTo(weighted(gate ?? ZERO, p.hole, p.shaft), 4);
        return { z: zz, score: plan.smooth ? roundTo(sigmoid(zz), 3) : zz >= 0 ? 1 : 0, hidden: null };
      };
    }
  }
  if (issues.length > 0) return { status: 'halted', issues, mode: task.mode, train: EMPTY, test: EMPTY, gates: 0, training: null };

  const batch = (parts: Part[]): NeuronBatch => {
    const rows = parts.map((p): PartRow => {
      const s = score(p);
      const verdict: PartVerdict = band > 0 && Math.abs(s.score - 0.5) < band ? 'review' : s.z >= 0 ? 'pass' : 'reject';
      return { id: p.id, ok: p.ok, hole: p.hole, shaft: p.shaft, zs: null, ...s, verdict, wrong: verdict !== 'review' && (verdict === 'pass') !== (p.ok === 1) };
    });
    return { rows, stats: statsOf(rows) };
  };
  return { status: 'done', issues: [], mode: task.mode, train: batch(task.data.train), test: batch(task.data.test), gates, training: null };
}

// ---------- 指标、约束与判定 ----------

export const NEURON: StationDef<NeuronTask, NeuronPlan, NeuronResult> = {
  metrics: {
    errors: (r) => r.test.stats.errors,
    missed: (r) => r.test.stats.missed,
    falseReject: (r) => r.test.stats.falseReject,
    reviewed: (r) => r.test.stats.reviewed,
    trainErrors: (r) => r.train.stats.errors,
    trainReviewed: (r) => r.train.stats.reviewed,
    gates: (r) => r.gates,
    /** train：训练了几轮 */
    epochs: (r) => r.training?.epochs ?? 0,
  },
  constraints: {
    maxErrors: { metric: 'errors', bound: 'max' },
    maxMissed: { metric: 'missed', bound: 'max' },
    maxReviewed: { metric: 'reviewed', bound: 'max' },
    /** 出题的订单：训练之后试产批上还判错这么多件 */
    minTrainErrors: { metric: 'trainErrors', bound: 'min' },
    /** 出题的订单：训练满这么多轮 */
    minEpochs: { metric: 'epochs', bound: 'min' },
  },
  run: runNeuron,
  describe: describeNeuronResult,
};

export function describeNeuronResult(r: NeuronResult): string {
  if (r.status === 'halted') return `没有运行（${r.issues.join('、')}）`;
  const part = (name: string, s: NeuronStats) => `${name}：判错 ${s.errors}（放错 ${s.missed}、错拦 ${s.falseReject}）、复核 ${s.reviewed}，共 ${s.n} 件`;
  const t = r.training;
  const trained = t ? `；步长 ${t.rate}、起点 ${t.start}，训练 ${t.epochs} 轮，损失 ${t.frames[t.frames.length - 1].loss}` : '';
  return `${part('试产', r.train.stats)}；${part('验收', r.test.stats)}${trained}`;
}

export function neuronMetric(name: string, result: NeuronResult): number {
  return stationMetric(NEURON, name, result);
}

export function judgeNeuron(level: NeuronLevel, task: NeuronTask, result: NeuronResult): Verdict {
  return judgeStation(NEURON, level, task, result);
}

export function checkNeuronContract(level: NeuronLevel): ContractOutcome[] {
  return checkStationContract(NEURON, level, neuronTasks(level));
}

// ---------- 离线检查：穷举 ----------

/** 所有档位上的普通闸门里，在两批零件上合计判错最少的是几件 */
export function bestPlainErrors(task: NeuronTask): number {
  let best = Infinity;
  for (const reading of NEURON_READINGS) {
    for (let t = PLAIN_RANGE.min; t <= PLAIN_RANGE.max + 1e-9; t += PLAIN_RANGE.step) {
      const r = runNeuron({ ...task, units: ['plain'] }, { unit: 'plain', reading, threshold: t });
      best = Math.min(best, r.train.stats.errors + r.test.stats.errors);
    }
  }
  return best;
}

/** 所有档位上的单个软闸门里，在两批零件上合计判错最少的是几件 */
export function bestSoftErrors(task: NeuronTask): number {
  let best = Infinity;
  const single = { ...task, mode: 'cut' as const, units: ['soft' as const] };
  for (const w1 of WEIGHT_STEPS) {
    for (const w2 of WEIGHT_STEPS) {
      for (let b = BIAS_RANGE.min; b <= BIAS_RANGE.max; b++) {
        const r = runNeuron(single, { unit: 'soft', gate: [w1, w2, b] });
        best = Math.min(best, r.train.stats.errors + r.test.stats.errors);
      }
    }
  }
  return best;
}
