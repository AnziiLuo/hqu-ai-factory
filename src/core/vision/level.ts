import { z } from 'zod';
import { roundTo } from '../data/types';
import type { ContractOutcome } from '../level/contract';
import type { Verdict } from '../level/judge';
import { createRng } from '../rng';
import { checkStationContract, judgeStation, MAIN, stationFollowUpFields, stationLevelFields, stationMetric, type StationDef, type StationResult, type StationTask } from '../station/kit';
import { convolve, learnKernel, litBox, normalize, overlap, peak, SIZE, type Box, type Kernel, type Learned, type Picture } from './image';

/** 一张图实际是哪一种：竖划痕、横划痕、斑点（麻点），或者合格 */
export const DEFECT_CLASSES = ['v', 'h', 'spot', 'ok'] as const;
export type DefectClass = (typeof DEFECT_CLASSES)[number];
/** 三个探头各管一种缺陷 */
export const PROBE_CLASSES = ['v', 'h', 'spot'] as const;
export type ProbeClass = (typeof PROBE_CLASSES)[number];
/** classify：竖、横两个现成的探头在关卡的 probes 里叫什么 */
export const CLASS_PROBE_KEYS = { v: 'vertical', h: 'horizontal' } as const;

export function classOf(p: Picture): DefectClass {
  return p.scratch ?? (p.spot || p.dot ? 'spot' : 'ok');
}

/**
 * 视觉工位的关卡（kind 为 vision）。字段说明见《技术架构与开发规划》第 4.13 节。
 *
 * 两种玩法：
 * - detect  判断一张图上有没有某个方向的划痕：3×3 的探头在图上滑一遍，最亮的一格不低于阈值就报“有”。
 *           探头可以手填，订单允许时也可以让学习机从试产批学一个；可以先做亮度归一化。
 * - locate  框出划痕在哪：特征图上够亮的格子框成一个矩形，和真实的区域比重叠程度。
 * - classify 分出是哪一种缺陷：竖、横两个探头是现成的，斑点探头由学生填；三个探头各滑一遍，
 *           哪个探头最亮的一格最大就判成哪一种，都低于阈值就是合格。
 *
 * detect 另有两样可选的东西（第 4 关用）：given 是关卡给定的探头（学生只调阈值），
 * prices 是漏检、误检一张各多少钱（有它才算“代价”）。
 */

export const VISION_MODES = ['detect', 'locate', 'classify'] as const;
export type VisionMode = (typeof VISION_MODES)[number];

/** 手填的探头：九个整数，每个在 −2 到 2 之间 */
export const KERNEL_RANGE = { min: -2, max: 2 } as const;

const PictureSchema = z
  .object({
    id: z.string(),
    /** 16 行，每行 16 个像素，用空格隔开 */
    rows: z.array(z.string()).length(SIZE),
    scratch: z.enum(['v', 'h']).nullable(),
    box: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
    spot: z.boolean(),
    light: z.enum(['old', 'new']),
    faint: z.number().optional(),
    glare: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    dot: z.tuple([z.number(), z.number()]).optional(),
  })
  .strict();
export type PictureFile = z.infer<typeof PictureSchema>;

export function packPicture(p: Picture): PictureFile {
  const rows = Array.from({ length: SIZE }, (_, y) => p.px.slice(y * SIZE, (y + 1) * SIZE).join(' '));
  // 后加的三项只在有的时候写出来：老关卡的文件一个字也不变
  return { id: p.id, rows, scratch: p.scratch, box: p.box, spot: p.spot, light: p.light, ...(p.faint !== undefined ? { faint: p.faint } : {}), ...(p.glare ? { glare: p.glare } : {}), ...(p.dot ? { dot: p.dot } : {}) };
}

function unpackPicture(f: PictureFile): Picture {
  const px = f.rows.flatMap((row) => row.trim().split(/\s+/).map(Number));
  if (px.length !== SIZE * SIZE || px.some((v) => !Number.isFinite(v))) throw new Error(`图 ${f.id} 的像素不是 ${SIZE}×${SIZE}`);
  return { id: f.id, px, scratch: f.scratch, box: f.box, spot: f.spot, light: f.light, ...(f.faint !== undefined ? { faint: f.faint } : {}), ...(f.glare ? { glare: f.glare } : {}), ...(f.dot ? { dot: f.dot } : {}) };
}

const DataSchema = z.object({ train: z.array(PictureSchema).min(2), test: z.array(PictureSchema).min(2) }).strict();
const SliderSchema = z.object({ min: z.number(), max: z.number(), step: z.number().positive() }).strict();
const KernelSchema = z.array(z.number()).length(9);
const PricesSchema = z.object({ /** 漏检一张多少钱 */ missed: z.number().min(0), /** 误检一张多少钱 */ falseAlarm: z.number().min(0) }).strict();
const KernelRangeSchema = z.object({ min: z.number().int(), max: z.number().int() }).strict();
const LearnerSchema = z.object({ epochs: z.number().int().min(1), rate: z.number().positive(), seed: z.number().int(), restarts: z.number().int().min(1).optional(), spread: z.number().positive().optional() }).strict();

export const VisionPlanSchema = z
  .object({
    /** detect：探头从哪来 */
    source: z.enum(['hand', 'learned']).optional(),
    /** 手填的探头 */
    kernel: KernelSchema.optional(),
    threshold: z.number().optional(),
    /** 先做亮度归一化 */
    normalize: z.boolean().optional(),
    /** locate：用哪几个现成的探头，亮到多少算数 */
    probes: z.array(z.string()).optional(),
    spark: z.number().optional(),
  })
  .strict();
export type VisionPlan = z.infer<typeof VisionPlanSchema>;

const taskFields = {
  data: DataSchema,
  /** detect：要找的是竖的还是横的划痕 */
  target: z.enum(['v', 'h']),
  threshold: SliderSchema,
  /** detect：有没有预处理元件 */
  canNormalize: z.boolean(),
  /** detect：有没有学习机 */
  learner: LearnerSchema,
  /** locate：亮点阈值的旋钮 */
  spark: SliderSchema,
  /** detect：漏检、误检一张各多少钱 */
  prices: PricesSchema,
};

const VisionFollowUpSchema = z
  .object({
    ...stationFollowUpFields,
    mode: z.enum(VISION_MODES).optional(),
    data: taskFields.data.optional(),
    target: taskFields.target.optional(),
    threshold: taskFields.threshold.optional(),
    canNormalize: taskFields.canNormalize.optional(),
    learner: taskFields.learner.optional(),
    spark: taskFields.spark.optional(),
    prices: taskFields.prices.optional(),
  })
  .strict();

export const VisionLevelSchema = z
  .object({
    ...stationLevelFields,
    kind: z.literal('vision'),
    mode: z.enum(VISION_MODES),
    data: taskFields.data,
    target: taskFields.target.default('v'),
    threshold: taskFields.threshold.default({ min: 0, max: 40, step: 1 }),
    canNormalize: taskFields.canNormalize.default(false),
    learner: taskFields.learner.optional(),
    spark: taskFields.spark.default({ min: 1, max: 24, step: 1 }),
    /** locate：现成的探头，名称到九个数 */
    probes: z.record(z.string(), z.object({ name: z.string(), kernel: KernelSchema }).strict()).default({}),
    /** detect：关卡给定的探头。有它时学生不填探头，只调阈值 */
    given: KernelSchema.optional(),
    prices: taskFields.prices.optional(),
    /** 手填的探头里每个数的范围。不写是 −2 到 2 */
    kernelRange: KernelRangeSchema.optional(),
    followUps: z.array(VisionFollowUpSchema).default([]),
    plans: z.record(z.string(), VisionPlanSchema).default({}),
  })
  .strict();

export type VisionLevel = z.infer<typeof VisionLevelSchema>;
export type VisionLevelInput = z.input<typeof VisionLevelSchema>;

export function parseVisionLevel(json: unknown): VisionLevel {
  return VisionLevelSchema.parse(json);
}

// ---------- 订单 ----------

export interface VisionTask extends StationTask {
  mode: VisionMode;
  data: { train: Picture[]; test: Picture[] };
  target: 'v' | 'h';
  threshold: { min: number; max: number; step: number };
  canNormalize: boolean;
  learner: { epochs: number; rate: number; seed: number; restarts?: number; spread?: number } | null;
  spark: { min: number; max: number; step: number };
  probes: Record<string, { name: string; kernel: Kernel }>;
  /** 给定的探头；没有是 null */
  given: Kernel | null;
  prices: { missed: number; falseAlarm: number } | null;
  kernelRange: { min: number; max: number };
}

const unpackData = (d: { train: PictureFile[]; test: PictureFile[] }) => ({ train: d.train.map(unpackPicture), test: d.test.map(unpackPicture) });

export function visionTasks(level: VisionLevel): VisionTask[] {
  const count = level.followUps.length + 1;
  const main: VisionTask = {
    id: MAIN,
    index: 0,
    last: count === 1,
    order: level.order,
    intro: level.intro ?? [],
    hints: level.hints,
    pass: level.pass,
    startPlan: level.start?.plan ?? null,
    mode: level.mode,
    data: unpackData(level.data),
    target: level.target,
    threshold: level.threshold,
    canNormalize: level.canNormalize,
    learner: level.learner ?? null,
    spark: level.spark,
    probes: level.probes,
    given: level.given ?? null,
    prices: level.prices ?? null,
    kernelRange: level.kernelRange ?? KERNEL_RANGE,
  };
  return [
    main,
    ...level.followUps.map(
      (f, i): VisionTask => ({
        id: f.id,
        index: i + 1,
        last: i + 2 === count,
        order: f.order,
        intro: f.intro ?? [],
        hints: f.hints ?? [],
        pass: f.pass,
        startPlan: f.start?.plan ?? null,
        mode: f.mode ?? main.mode,
        data: f.data ? unpackData(f.data) : main.data,
        target: f.target ?? main.target,
        threshold: f.threshold ?? main.threshold,
        canNormalize: f.canNormalize ?? main.canNormalize,
        learner: f.learner ?? main.learner,
        spark: f.spark ?? main.spark,
        probes: main.probes,
        given: main.given,
        prices: f.prices ?? main.prices,
        kernelRange: main.kernelRange,
      }),
    ),
  ];
}

export const BLANK_KERNEL: Kernel = [0, 0, 0, 0, 0, 0, 0, 0, 0];

export function initialVisionPlan(level: VisionLevel, task: VisionTask): VisionPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  if (task.mode === 'locate') return { probes: [], spark: task.spark.max };
  if (task.given) return { source: 'hand', kernel: task.given, threshold: task.threshold.min };
  return { source: 'hand', kernel: BLANK_KERNEL, threshold: task.threshold.min };
}

// ---------- 运行 ----------

export type VisionIssueCode =
  /** 方案没有填完 */
  | 'incomplete'
  /** 探头里的数不在档位上，或者旋钮超出了范围 */
  | 'badKnob'
  /** 这张订单上没有预处理元件 */
  | 'normalizeNotAllowed'
  /** 这张订单上没有学习机 */
  | 'learnerNotAllowed'
  /** 用了这一关没有的探头 */
  | 'badProbe'
  /** 一个探头也没有装 */
  | 'noProbe';

export interface PictureRow {
  id: string;
  /** detect：这张图上到底有没有要找的划痕 */
  truth: 0 | 1;
  pred: 0 | 1;
  wrong: boolean;
  /** 特征图上最亮的一格：值，和它在 14×14 里的位置 */
  score: number;
  at: number;
  /** locate：框出来的区域和重叠程度 */
  box: Box | null;
  iou: number;
}

/** classify 的一行：三个探头各自最亮的一格、判成了哪一种、实际是哪一种 */
export interface ClassRow {
  id: string;
  truth: DefectClass;
  pred: DefectClass;
  wrong: boolean;
  /** 三个探头各自最亮的一格的值 */
  scores: Record<ProbeClass, number>;
  /** 和它们在 14×14 里的位置 */
  at: Record<ProbeClass, number>;
}

/** 混淆矩阵：matrix[实际][判成] 是张数，行和列都按 DEFECT_CLASSES 的次序 */
export type ClassMatrix = number[][];

export function confusionOf(rows: readonly ClassRow[]): ClassMatrix {
  const matrix = DEFECT_CLASSES.map(() => DEFECT_CLASSES.map(() => 0));
  for (const r of rows) matrix[DEFECT_CLASSES.indexOf(r.truth)][DEFECT_CLASSES.indexOf(r.pred)]++;
  return matrix;
}

export interface VisionStats {
  n: number;
  errors: number;
  /** 有划痕却没报 */
  missed: number;
  /** 没有划痕却报了 */
  falseAlarm: number;
  /** locate */
  meanIou: number;
  worstIou: number;
  unlocated: number;
  /** 订单上写了价钱时：漏检数×价钱 + 误检数×价钱；没写是 0 */
  cost: number;
}

export interface VisionBatch {
  /** detect、locate 的逐张结果；classify 时是空的 */
  rows: PictureRow[];
  stats: VisionStats;
  /** classify 的逐张结果和混淆矩阵；别的玩法是空的、null */
  classRows: ClassRow[];
  confusion: ClassMatrix | null;
}

export interface VisionResult extends StationResult {
  issues: VisionIssueCode[];
  mode: VisionMode;
  /** 实际用的探头和阈值（学到的也在这里） */
  kernel: Kernel | null;
  threshold: number;
  normalized: boolean;
  learned: Learned | null;
  /** 这张订单上写了漏检、误检的价钱：stats.cost 算数 */
  priced: boolean;
  train: VisionBatch;
  test: VisionBatch;
  probeCount: number;
}

function statsOf(rows: PictureRow[], locate: boolean, prices: VisionTask['prices'] = null): VisionStats {
  const ious = rows.map((r) => r.iou);
  const missed = rows.filter((r) => r.truth === 1 && r.pred === 0).length;
  const falseAlarm = rows.filter((r) => r.truth === 0 && r.pred === 1).length;
  return {
    n: rows.length,
    errors: rows.filter((r) => r.wrong).length,
    missed,
    falseAlarm,
    cost: prices ? missed * prices.missed + falseAlarm * prices.falseAlarm : 0,
    meanIou: locate && rows.length > 0 ? roundTo(ious.reduce((s, v) => s + v, 0) / rows.length, 2) : 0,
    worstIou: locate && rows.length > 0 ? roundTo(Math.min(...ious), 2) : 0,
    unlocated: locate ? rows.filter((r) => !r.box).length : 0,
  };
}

const EMPTY: VisionBatch = { rows: [], stats: statsOf([], false), classRows: [], confusion: null };

function halted(task: VisionTask, issues: VisionIssueCode[]): VisionResult {
  return { status: 'halted', issues, mode: task.mode, kernel: null, threshold: 0, normalized: false, learned: null, priced: false, train: EMPTY, test: EMPTY, probeCount: 0 };
}

const inSlider = (v: number, s: { min: number; max: number }): boolean => v >= s.min - 1e-9 && v <= s.max + 1e-9;

/** 学习机的结果只和订单、要不要归一化有关：算一次就记住，调别的旋钮时不重算 */
const learnedCache = new WeakMap<VisionTask, Map<boolean, Learned>>();

export function learnedFor(task: VisionTask, normalized: boolean): Learned | null {
  if (!task.learner) return null;
  let byNorm = learnedCache.get(task);
  if (!byNorm) {
    byNorm = new Map();
    learnedCache.set(task, byNorm);
  }
  let learned = byNorm.get(normalized);
  if (!learned) {
    const images = task.data.train.map((p) => (normalized ? normalize(p.px) : p.px));
    const labels = task.data.train.map((p): 0 | 1 => (p.scratch === task.target ? 1 : 0));
    learned = learnKernel(images, labels, task.learner, createRng(`vision-learner-${task.learner.seed}`));
    byNorm.set(normalized, learned);
  }
  return learned;
}

/** 一张图在一份方案下看到的样子：归一化之后的像素 */
export function seenPixels(picture: Picture, normalized: boolean): number[] {
  return normalized ? normalize(picture.px) : picture.px;
}

/** 在一张订单上运行一份方案。纯函数。 */
export function runVision(task: VisionTask, plan: VisionPlan): VisionResult {
  const normalized = plan.normalize === true;
  if (normalized && !task.canNormalize) return halted(task, ['normalizeNotAllowed']);

  if (task.mode === 'locate') {
    const names = plan.probes ?? [];
    if (names.some((name) => !task.probes[name])) return halted(task, ['badProbe']);
    if (names.length === 0) return halted(task, ['noProbe']);
    if (plan.spark === undefined) return halted(task, ['incomplete']);
    if (!inSlider(plan.spark, task.spark)) return halted(task, ['badKnob']);
    const spark = plan.spark;
    const batch = (pictures: Picture[]): VisionBatch => {
      const rows = pictures.map((p): PictureRow => {
        const px = seenPixels(p, normalized);
        const maps = names.map((name) => convolve(px, task.probes[name].kernel));
        const box = litBox(maps, spark);
        const top = Math.max(...maps.map((m) => peak(m).value));
        return { id: p.id, truth: 1, pred: box ? 1 : 0, wrong: false, score: top, at: 0, box, iou: overlap(box, p.box) };
      });
      return { rows, stats: statsOf(rows, true), classRows: [], confusion: null };
    };
    return { status: 'done', issues: [], mode: 'locate', kernel: null, threshold: spark, normalized, learned: null, priced: false, train: batch(task.data.train), test: batch(task.data.test), probeCount: names.length };
  }

  if (task.mode === 'classify') {
    const fixed = { v: task.probes[CLASS_PROBE_KEYS.v]?.kernel, h: task.probes[CLASS_PROBE_KEYS.h]?.kernel };
    if (!fixed.v || !fixed.h) return halted(task, ['badProbe']);
    if (!plan.kernel || plan.threshold === undefined) return halted(task, ['incomplete']);
    if (plan.kernel.some((v) => !Number.isInteger(v) || v < task.kernelRange.min || v > task.kernelRange.max) || !inSlider(plan.threshold, task.threshold)) return halted(task, ['badKnob']);
    const kernels: Record<ProbeClass, Kernel> = { v: fixed.v, h: fixed.h, spot: plan.kernel };
    const floor = plan.threshold;
    const batch = (pictures: Picture[]): VisionBatch => {
      const classRows = pictures.map((p): ClassRow => {
        const px = seenPixels(p, normalized);
        const tops = { v: peak(convolve(px, kernels.v)), h: peak(convolve(px, kernels.h)), spot: peak(convolve(px, kernels.spot)) };
        // 哪个探头最亮就判成哪一种；一样亮时按竖、横、斑点的次序取前面的；都低于阈值就是合格
        let best: ProbeClass = 'v';
        for (const c of PROBE_CLASSES) if (tops[c].value > tops[best].value) best = c;
        const pred: DefectClass = tops[best].value >= floor ? best : 'ok';
        const truth = classOf(p);
        return { id: p.id, truth, pred, wrong: truth !== pred, scores: { v: tops.v.value, h: tops.h.value, spot: tops.spot.value }, at: { v: tops.v.at, h: tops.h.at, spot: tops.spot.at } };
      });
      const stats: VisionStats = {
        ...statsOf([], false),
        n: classRows.length,
        errors: classRows.filter((r) => r.wrong).length,
        missed: classRows.filter((r) => r.truth !== 'ok' && r.pred === 'ok').length,
        falseAlarm: classRows.filter((r) => r.truth === 'ok' && r.pred !== 'ok').length,
      };
      return { rows: [], stats, classRows, confusion: confusionOf(classRows) };
    };
    return { status: 'done', issues: [], mode: 'classify', kernel: plan.kernel, threshold: floor, normalized, learned: null, priced: false, train: batch(task.data.train), test: batch(task.data.test), probeCount: 3 };
  }

  let kernel: Kernel;
  let threshold: number;
  let learned: Learned | null = null;
  if (task.given) {
    // 探头是关卡给的：学生只调阈值，方案里写的探头不算数
    if (plan.source === 'learned') return halted(task, ['learnerNotAllowed']);
    if (plan.threshold === undefined) return halted(task, ['incomplete']);
    if (!inSlider(plan.threshold, task.threshold)) return halted(task, ['badKnob']);
    kernel = task.given;
    threshold = plan.threshold;
  } else if (plan.source === 'learned') {
    learned = learnedFor(task, normalized);
    if (!learned) return halted(task, ['learnerNotAllowed']);
    kernel = learned.kernel;
    threshold = learned.threshold;
  } else {
    if (!plan.kernel || plan.threshold === undefined) return halted(task, ['incomplete']);
    if (plan.kernel.some((v) => !Number.isInteger(v) || v < task.kernelRange.min || v > task.kernelRange.max) || !inSlider(plan.threshold, task.threshold)) return halted(task, ['badKnob']);
    kernel = plan.kernel;
    threshold = plan.threshold;
  }
  const batch = (pictures: Picture[]): VisionBatch => {
    const rows = pictures.map((p): PictureRow => {
      const top = peak(convolve(seenPixels(p, normalized), kernel));
      const truth: 0 | 1 = p.scratch === task.target ? 1 : 0;
      const pred: 0 | 1 = top.value >= threshold ? 1 : 0;
      return { id: p.id, truth, pred, wrong: truth !== pred, score: top.value, at: top.at, box: null, iou: 0 };
    });
    return { rows, stats: statsOf(rows, false, task.prices), classRows: [], confusion: null };
  };
  return { status: 'done', issues: [], mode: 'detect', kernel, threshold, normalized, learned, priced: !!task.prices, train: batch(task.data.train), test: batch(task.data.test), probeCount: 1 };
}

// ---------- 指标、约束与判定 ----------

/** 探头中间一列（找竖划痕时）比两边高出多少：九个数里看得出“中间亮、两边暗”的程度 */
function centerContrast(kernel: Kernel | null): number {
  if (!kernel) return Number.NaN;
  const col = (j: number) => kernel[j] + kernel[3 + j] + kernel[6 + j];
  return roundTo(col(1) - (col(0) + col(2)) / 2, 2);
}

export const VISION: StationDef<VisionTask, VisionPlan, VisionResult> = {
  metrics: {
    errors: (r) => r.test.stats.errors,
    missed: (r) => r.test.stats.missed,
    falseAlarm: (r) => r.test.stats.falseAlarm,
    trainErrors: (r) => r.train.stats.errors,
    cost: (r) => r.test.stats.cost,
    trainCost: (r) => r.train.stats.cost,
    meanIou: (r) => r.test.stats.meanIou,
    worstIou: (r) => r.test.stats.worstIou,
    unlocated: (r) => r.test.stats.unlocated,
    /** 评级用：平均重叠程度离 1 还差多少，越小越好 */
    overlapGap: (r) => roundTo(1 - r.test.stats.meanIou, 2),
    trainMeanIou: (r) => r.train.stats.meanIou,
    probes: (r) => r.probeCount,
    centerContrast: (r) => centerContrast(r.kernel),
  },
  constraints: {
    maxErrors: { metric: 'errors', bound: 'max' },
    maxMissed: { metric: 'missed', bound: 'max' },
    maxFalseAlarm: { metric: 'falseAlarm', bound: 'max' },
    maxCost: { metric: 'cost', bound: 'max' },
    minMeanIou: { metric: 'meanIou', bound: 'min' },
    minWorstIou: { metric: 'worstIou', bound: 'min' },
    maxUnlocated: { metric: 'unlocated', bound: 'max' },
  },
  run: runVision,
  describe: describeVisionResult,
};

export function describeVisionResult(r: VisionResult): string {
  if (r.status === 'halted') return `没有运行（${r.issues.join('、')}）`;
  if (r.mode === 'locate') {
    const part = (name: string, s: VisionStats) => `${name}：平均重叠 ${s.meanIou}、最差 ${s.worstIou}、没框出来 ${s.unlocated} 张，共 ${s.n} 张`;
    return `${part('试产', r.train.stats)}；${part('验收', r.test.stats)}`;
  }
  if (r.mode === 'classify') {
    const part = (name: string, b: VisionBatch) => `${name}：判错 ${b.stats.errors}，共 ${b.stats.n} 张，混淆矩阵 ${(b.confusion ?? []).map((row) => row.join(' ')).join(' / ')}`;
    return `${part('试产', r.train)}；${part('验收', r.test)}`;
  }
  const part = (name: string, s: VisionStats) => `${name}：判错 ${s.errors}（漏报 ${s.missed}、误报 ${s.falseAlarm}），共 ${s.n} 张${r.priced ? `，代价 ${s.cost}` : ''}`;
  const probe = r.learned ? `；学到的探头 [${r.kernel?.join(', ')}]，阈值 ${r.threshold}` : '';
  return `${part('试产', r.train.stats)}；${part('验收', r.test.stats)}${probe}`;
}

export function visionMetric(name: string, result: VisionResult): number {
  return stationMetric(VISION, name, result);
}

export function judgeVision(level: VisionLevel, task: VisionTask, result: VisionResult): Verdict {
  return judgeStation(VISION, level, task, result);
}

export function checkVisionContract(level: VisionLevel): ContractOutcome[] {
  return checkStationContract(VISION, level, visionTasks(level));
}

/** 离线检查：一个手填的探头，不论阈值取多少，在两批图上合计最少判错几张 */
export function bestThresholdErrors(task: VisionTask, kernel: Kernel, normalized: boolean): { errors: number; threshold: number } {
  let best = { errors: Infinity, threshold: task.threshold.min };
  for (let t = task.threshold.min; t <= task.threshold.max + 1e-9; t += task.threshold.step) {
    const r = runVision({ ...task, canNormalize: true }, { source: 'hand', kernel, threshold: t, normalize: normalized });
    const errors = r.train.stats.errors + r.test.stats.errors;
    if (errors < best.errors) best = { errors, threshold: roundTo(t, 2) };
  }
  return best;
}

/** 一个阈值下的漏检、误检和代价 */
export interface SweepPoint {
  threshold: number;
  train: { missed: number; falseAlarm: number; cost: number };
  test: { missed: number; falseAlarm: number; cost: number };
}

/** 把阈值旋钮从头拧到尾，每一档各运行一次（别的选项照方案里的）：出题脚本和测试用它找“最好的阈值” */
export function sweepThreshold(task: VisionTask, plan: VisionPlan): SweepPoint[] {
  const out: SweepPoint[] = [];
  const steps = Math.round((task.threshold.max - task.threshold.min) / task.threshold.step);
  for (let i = 0; i <= steps; i++) {
    const threshold = roundTo(task.threshold.min + i * task.threshold.step, 4);
    const r = runVision(task, { ...plan, threshold });
    if (r.status !== 'done') continue;
    const pick = (s: VisionStats) => ({ missed: s.missed, falseAlarm: s.falseAlarm, cost: s.cost });
    out.push({ threshold, train: pick(r.train.stats), test: pick(r.test.stats) });
  }
  return out;
}
