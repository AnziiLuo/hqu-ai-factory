import { z } from 'zod';
import { roundTo } from '../data/types';
import type { ContractOutcome } from '../level/contract';
import type { Verdict } from '../level/judge';
import { createRng } from '../rng';
import { checkStationContract, judgeStation, MAIN, stationFollowUpFields, stationLevelFields, type StationDef, type StationResult, type StationTask } from '../station/kit';
import { FUTURE_HOURS, SERIES_HOURS, type Card } from './data';
import { nearestKnown, piiCount, READERS, readText, trainText, type Reader, type TextConfig } from './text';
import { investigate, traceMachines, type TraceConfig, type TraceInfo } from './trace';
import { countSplits, growTree, predictCard, splitsOf, type Candidate, type Sample, type CardTree } from './tree';

/**
 * 维修站的关卡（kind 为 repair）。字段说明见《技术架构与开发规划》第 4.11 节。
 *
 * 情境：每个班次结束，每台设备出一张体检卡（振动、温度、电流）。学生搭一条诊断线，决定哪些设备停机检修。
 * 漏掉的故障设备会真的停机；误报的设备白白停产一个班次。一关由一张或几张订单组成，订单有八种玩法：
 * - rule      亲手搭闸门：读数超过阈值走一边，没超过走另一边，末端是“停机检修”或“放行”。
 * - guess     学习机要长闸门了：猜它在每个位置会选哪个读数。
 * - ensemble  几台学习机各抓一把数据、各学一棵树，再投票（Bagging）。
 * - boost     几台只会切一刀的小学习机：各自为政地投票，或者一台接一台、专攻前面判错的（Boosting）。
 * - trend     只看现在的温度，还是看一段时间里的变化；看多长的一段。
 * - text      读工单：要不要先脱敏；只看词、看词组，还是用词向量认近义词。
 * - trace     追查一批缺陷件的源头：线索只是相关，检修之后重新生产一批才算证实。
 */

export const REPAIR_MODES = ['rule', 'guess', 'ensemble', 'boost', 'trend', 'text', 'trace'] as const;
export type RepairMode = (typeof REPAIR_MODES)[number];

/** 手搭的诊断线：stop 停机检修，run 放行，或者一道闸门 */
export type Rule = 'stop' | 'run' | { reading: string; threshold: number; yes: Rule; no: Rule };

const RuleSchema: z.ZodType<Rule> = z.lazy(() => z.union([z.enum(['stop', 'run']), z.object({ reading: z.string(), threshold: z.number(), yes: RuleSchema, no: RuleSchema }).strict()]));

const TokenSchema = z.object({ t: z.string(), pii: z.boolean().optional() }).strict();
const CardSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    x: z.record(z.string(), z.number()),
    fault: z.union([z.literal(0), z.literal(1)]),
    series: z.array(z.number()).optional(),
    future: z.array(z.number()).nullable().optional(),
    tokens: z.array(TokenSchema).optional(),
  })
  .strict();

const DataSchema = z
  .object({
    /** 历史体检卡：学生看得到，学习机用它训练 */
    train: z.array(CardSchema),
    /** 送检时用的那一批 */
    test: z.array(CardSchema),
  })
  .strict();

export const RepairPlanSchema = z
  .object({
    /** rule：手搭的诊断线 */
    tree: RuleSchema.optional(),
    /** guess：依次猜的读数 */
    picks: z.array(z.string()).optional(),
    /** ensemble：几台学习机投票 */
    size: z.number().int().min(1).optional(),
    /** ensemble：每台学习机抓的是第几把数据（-1 是还没抓）。写了它就不看 size，有几项就是几台 */
    grabs: z.array(z.number().int().min(-1)).min(1).optional(),
    /** boost：怎样合起来、用几台 */
    method: z.enum(['vote', 'relay']).optional(),
    rounds: z.number().int().min(1).optional(),
    /** trend：看现在的温度还是看趋势；窗口几个小时；窗口全在过去，还是以现在为中心 */
    probe: z.enum(['now', 'trend']).optional(),
    window: z.number().int().min(2).optional(),
    align: z.enum(['past', 'centered']).optional(),
    /** text：先脱敏；用哪种读法 */
    scrub: z.boolean().optional(),
    reader: z.enum(READERS).optional(),
    /** text：先表态。marks 是学生在样张上点出的隐私词（“工单编号:第几个词”）；twins 是学生给新词配的近义词 */
    marks: z.array(z.string()).optional(),
    twins: z.record(z.string(), z.string()).optional(),
    /** trace：依次检修了哪几台；点名哪一台是源头 */
    repairs: z.array(z.string()).optional(),
    cause: z.string().optional(),
  })
  .strict();
export type RepairPlan = z.infer<typeof RepairPlanSchema>;

const taskFields = {
  data: DataSchema,
  /** rule：闸门可以用哪些读数，最多几道 */
  gates: z.object({ readings: z.array(z.string()).min(1), max: z.number().int().min(0) }).strict(),
  /** guess、ensemble、boost：学习机能用哪些读数、树最多几层；guess 要猜前几道闸门 */
  learner: z.object({ readings: z.array(z.string()).min(1), depth: z.number().int().min(1), guess: z.number().int().min(1).optional() }).strict(),
  /** ensemble：可以选几台；同一个方案换几把数据重新训练；种子 */
  ensemble: z.object({ sizes: z.array(z.number().int().min(1)).min(1), draws: z.number().int().min(1), seed: z.string() }).strict(),
  /** boost：最多几台；投票时抓数据用的种子 */
  boost: z.object({ maxRounds: z.number().int().min(1), seed: z.string() }).strict(),
  /** trend：可以选的窗口；能不能选“以现在为中心”；图上重点画哪两台 */
  trend: z.object({ windows: z.array(z.number().int().min(2)).min(1), centered: z.boolean(), spotlight: z.array(z.string()) }).strict(),
  /** text：可以选的读法、词向量 */
  text: z
    .object({
      readers: z.array(z.enum(READERS)).min(1),
      embedding: z.record(z.string(), z.tuple([z.number(), z.number()])),
      radius: z.number().positive(),
      /** 先表态用的样张：历史工单里的几张，学生在上面点出隐私词 */
      sample: z.array(z.string()).optional(),
      /** 先表态要配的新词：每个词给几个候选 */
      ask: z.array(z.object({ word: z.string(), options: z.array(z.string()).min(2) }).strict()).optional(),
    })
    .strict(),
};

const TraceSchema = z
  .object({
    stages: z.array(z.object({ name: z.string(), machines: z.array(z.object({ id: z.string(), name: z.string() }).strict()).min(1) }).strict()).min(1),
    follow: z.record(z.string(), z.record(z.string(), z.number())),
    culprit: z.string(),
    parts: z.number().int().min(1),
    baseRate: z.number().min(0).max(1),
    faultRate: z.number().min(0).max(1),
    seed: z.string(),
    budget: z.number().int().min(1),
    clues: z.array(z.object({ machine: z.string(), text: z.string() }).strict()),
    curves: z.record(z.string(), z.array(z.number())),
  })
  .strict();

const RepairFollowUpSchema = z
  .object({
    ...stationFollowUpFields,
    mode: z.enum(REPAIR_MODES).optional(),
    data: taskFields.data.optional(),
    gates: taskFields.gates.optional(),
    learner: taskFields.learner.optional(),
    ensemble: taskFields.ensemble.optional(),
    boost: taskFields.boost.optional(),
    trend: taskFields.trend.optional(),
    text: taskFields.text.optional(),
  })
  .strict();

const ReadingSchema = z.object({ name: z.string(), unit: z.string().optional(), min: z.number(), max: z.number(), step: z.number().positive() }).strict();
export type RepairReading = z.infer<typeof ReadingSchema>;

export const RepairLevelSchema = z
  .object({
    ...stationLevelFields,
    kind: z.literal('repair'),
    mode: z.enum(REPAIR_MODES),
    data: taskFields.data.default({ train: [], test: [] }),
    gates: taskFields.gates.optional(),
    learner: taskFields.learner.optional(),
    ensemble: taskFields.ensemble.optional(),
    boost: taskFields.boost.optional(),
    trend: taskFields.trend.optional(),
    text: taskFields.text.optional(),
    trace: TraceSchema.optional(),
    /** 各个读数叫什么、单位、阈值旋钮的范围 */
    readings: z.record(z.string(), ReadingSchema).default({}),
    /** 两批体检卡在这一关叫什么 */
    batchNames: z.object({ train: z.string(), test: z.string() }).strict(),
    followUps: z.array(RepairFollowUpSchema).default([]),
    plans: z.record(z.string(), RepairPlanSchema).default({}),
  })
  .strict();

export type RepairLevel = z.infer<typeof RepairLevelSchema>;
export type RepairLevelInput = z.input<typeof RepairLevelSchema>;

export function parseRepairLevel(json: unknown): RepairLevel {
  return RepairLevelSchema.parse(json);
}

// ---------- 订单 ----------

export interface RepairTask extends StationTask {
  mode: RepairMode;
  data: { train: Card[]; test: Card[] };
  gates: { readings: string[]; max: number } | null;
  learner: { readings: string[]; depth: number; guess?: number } | null;
  ensemble: { sizes: number[]; draws: number; seed: string } | null;
  boost: { maxRounds: number; seed: string } | null;
  trend: { windows: number[]; centered: boolean; spotlight: string[] } | null;
  text: TextConfig | null;
  trace: TraceConfig | null;
}

export function repairTasks(level: RepairLevel): RepairTask[] {
  const count = level.followUps.length + 1;
  const main: RepairTask = {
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
    gates: level.gates ?? null,
    learner: level.learner ?? null,
    ensemble: level.ensemble ?? null,
    boost: level.boost ?? null,
    trend: level.trend ?? null,
    text: level.text ?? null,
    trace: level.trace ?? null,
  };
  return [
    main,
    ...level.followUps.map(
      (f, i): RepairTask => ({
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
        gates: f.gates ?? main.gates,
        learner: f.learner ?? main.learner,
        ensemble: f.ensemble ?? main.ensemble,
        boost: f.boost ?? main.boost,
        trend: f.trend ?? main.trend,
        text: f.text ?? main.text,
        trace: main.trace,
      }),
    ),
  ];
}

/** 进入一张订单时界面上的方案 */
export function initialRepairPlan(level: RepairLevel, task: RepairTask): RepairPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  switch (task.mode) {
    case 'rule':
      return { tree: 'run' };
    case 'guess':
      return { picks: [] };
    case 'ensemble':
      return { size: task.ensemble?.sizes[0] ?? 1 };
    case 'boost':
      return { method: 'relay', rounds: 1 };
    case 'trend':
      return { probe: 'now' };
    case 'text':
      return { scrub: false, reader: task.text?.readers[0] ?? 'word' };
    case 'trace':
      return { repairs: [] };
  }
}

// ---------- 诊断结果 ----------

export interface DiagRow {
  id: string;
  fault: 0 | 1;
  /** 1 是判为停机检修 */
  pred: 0 | 1;
  /** 这张卡在诊断线上依次走了哪个口：y 是“是”、n 是“否”，例如 ny。没有闸门可走的是空串 */
  path: string;
}

export interface DiagStats {
  n: number;
  /** 故障，抓住了；正常，被误报；正常，放行了；故障，漏掉了 */
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  errors: number;
  /** 准确率，百分数，一位小数 */
  accuracy: number;
  /** 故障里抓住了百分之几（Recall）；没有故障时没有定义 */
  recall: number | null;
  /** 判为检修的里面真有故障的占百分之几（Precision）；一台也没判时没有定义 */
  precision: number | null;
}

export interface Diagnosis {
  rows: DiagRow[];
  stats: DiagStats;
}

const percent = (part: number, whole: number): number | null => (whole === 0 ? null : roundTo((part / whole) * 100, 1));

export function diagnose(cards: readonly Card[], predict: (card: Card) => 0 | 1, pathOf?: (card: Card) => string): Diagnosis {
  const rows = cards.map((card): DiagRow => ({ id: card.id, fault: card.fault, pred: predict(card), path: pathOf ? pathOf(card) : '' }));
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const r of rows) {
    if (r.fault === 1 && r.pred === 1) tp++;
    else if (r.fault === 0 && r.pred === 1) fp++;
    else if (r.fault === 0) tn++;
    else fn++;
  }
  const n = rows.length;
  return { rows, stats: { n, tp, fp, tn, fn, errors: fp + fn, accuracy: percent(tp + tn, n) ?? 0, recall: percent(tp, tp + fn), precision: percent(tp, tp + fp) } };
}

// ---------- 各种玩法的结果 ----------

/** rule：诊断线上的一个位置，以及历史体检卡里有多少张流到这里 */
export interface RuleSpot {
  /** r 是最上面；y、n 是“是”“否”的一边，例如 rn 是第一道闸门“否”的一边 */
  path: string;
  kind: 'gate' | 'stop' | 'run';
  reading?: string;
  threshold?: number;
  n: number;
  faults: number;
}

export interface GuessNode {
  path: string;
  n: number;
  faults: number;
  candidates: Candidate[];
  /** 学习机选的读数 */
  chosen: string;
}

export interface GuessInfo {
  /** 要猜的几道闸门，按学习机长出它们的先后 */
  nodes: GuessNode[];
  /** 已经猜对了几道 */
  solved: number;
  mistakes: number;
  /** 最近一次是不是猜错了：猜的是哪个读数 */
  lastWrong: string | null;
  tree: CardTree;
}

/** 投票的一台学习机：它抓到了什么、长成了什么样、对每张卡投的票 */
export interface BagMachine {
  /** 抓的是第几把 */
  grab: number;
  /** 每张历史体检卡被它抓到几次（有放回：有的好几次，有的一次也没有） */
  counts: number[];
  /** 一次也没抓到的有几张；在这些它没学过的卡上判错几张 */
  unseen: number;
  unseenErrors: number;
  /** 第一道闸门切的是什么；一道也没长出来时为 null */
  reading: string | null;
  threshold: number | null;
  gates: number;
  /** 它长出来的树，写成诊断线 */
  line: Rule;
  /** 对两批里每张卡投的票：1 是停机检修 */
  trainVotes: (0 | 1)[];
  testVotes: (0 | 1)[];
  /** 它自己在送检那一批上判错几台 */
  errors: number;
}

export interface BagInfo {
  size: number;
  /** 每台都换一把数据重新训练（第 d 次每台用自己的第 d 把），每一次在送检那一批上判错几台 */
  perDraw: number[];
  worst: number;
  best: number;
  /** 方案里的每一台 */
  machines: BagMachine[];
}

export interface BoostRound {
  /** 这一台切的那一刀；一刀都切不出来时 reading 为 null */
  reading: string | null;
  threshold: number | null;
  /** 超过阈值、没超过阈值各判成什么 */
  yes: 0 | 1;
  no: 0 | 1;
  /** 这一台说话的分量（接力时才有） */
  alpha: number;
  /** 到这一台为止，合起来在两批上各判错几台 */
  trainErrors: number;
  testErrors: number;
  /** 这一台眼里每张历史体检卡的分量（平均是 1）：接力时前面判错的更重，投票时都是 1 */
  seen: number[];
  /** 这一台自己判错了哪几张历史体检卡（第几张，从 0 起） */
  wrong: number[];
  /** 这一台自己对两批里每张卡的判断：1 是停机检修 */
  trainVotes: (0 | 1)[];
  testVotes: (0 | 1)[];
}

export interface BoostInfo {
  method: 'vote' | 'relay';
  rounds: BoostRound[];
  /** 接力：下一台眼里每张历史体检卡的分量（平均是 1）。投票时都是 1 */
  weights: number[];
}

export interface TrendInfo {
  probe: 'now' | 'trend';
  window: number;
  align: 'past' | 'centered';
  /** 探头给每台设备读出的数 */
  values: Record<string, number>;
  /** 学到的那一刀；切不出来时为 null */
  threshold: number | null;
}

export interface TextInfo {
  reader: Reader;
  scrub: boolean;
  /** 交给读法的人名、工号一共几个 */
  piiLeaks: number;
  /** 偏向最强的几个特征 */
  top: { feature: string; weight: number }[];
  /** 训练时见过的词 */
  known: string[];
  /** 每张工单：得分、起作用最大的特征、有几个不认识的词 */
  cards: Record<string, { score: number; top: string | null; unknown: number }>;
  /** 先表态：学生点的、配的，和脱敏器、词向量探头实际做的对照 */
  stated: TextStated;
}

export interface TextStated {
  /** 样张上的每个词：是不是隐私、学生点了没有 */
  marks: { key: string; card: string; index: number; word: string; pii: boolean; marked: boolean }[];
  /** 要配的每个新词：学生配的、词向量探头换成的 */
  twins: { word: string; guess: string | null; actual: string; ok: boolean }[];
  /** 还差几处没有表态：样张上一个词都没点算 1 处；每个没配的新词算 1 处 */
  missing: number;
  /** 表态和实际对不上的有几处：漏点的隐私词、错点的普通词、配错的新词 */
  errors: number;
}

export type RepairIssueCode =
  | 'badConfig'
  /** 闸门超过了这张订单允许的数量 */
  | 'tooManyGates'
  /** 用了这张订单不提供的读数 */
  | 'badReading'
  | 'badSize'
  /** 有学习机还没有抓数据 */
  | 'emptyMachine'
  | 'badRounds'
  | 'badWindow'
  /** 这张订单上不能把窗口伸到现在之后 */
  | 'alignNotAllowed'
  /** 探头要读的是现在之后的温度：待诊断的设备还没有这些读数 */
  | 'futureReading'
  | 'badReader'
  | 'badMachine';

export interface RepairResult extends StationResult {
  issues: RepairIssueCode[];
  mode: RepairMode;
  /** 历史体检卡上的诊断；trace 玩法没有 */
  train: Diagnosis | null;
  /** 送检那一批上的诊断；探头读不到数时没有 */
  test: Diagnosis | null;
  /** 诊断线上有几道闸门（手搭的，或者学习机长出来的） */
  gates: number;
  /** 体检卡流过的那条诊断线：手搭的、学习机长出来的，或者探头后面学到的那一刀。rows 里的 path 就是在它上面走的 */
  line?: Rule;
  spots?: RuleSpot[];
  guess?: GuessInfo;
  bag?: BagInfo;
  boost?: BoostInfo;
  trend?: TrendInfo;
  text?: TextInfo;
  trace?: TraceInfo;
}

const halted = (task: RepairTask, issues: RepairIssueCode[], train: Diagnosis | null = null): RepairResult => ({ status: 'halted', issues, mode: task.mode, train, test: null, gates: 0 });

const sampleOf = (card: Card): Sample => ({ x: card.x, y: card.fault, w: 1 });

// ---------- rule ----------

export function applyRule(rule: Rule, x: Record<string, number>): 0 | 1 {
  let at = rule;
  while (typeof at !== 'string') at = (x[at.reading] ?? 0) > at.threshold ? at.yes : at.no;
  return at === 'stop' ? 1 : 0;
}

/** 一张卡在诊断线上依次走了哪个口 */
export function rulePath(rule: Rule, x: Record<string, number>): string {
  let at = rule;
  let path = '';
  while (typeof at !== 'string') {
    const yes = (x[at.reading] ?? 0) > at.threshold;
    path += yes ? 'y' : 'n';
    at = yes ? at.yes : at.no;
  }
  return path;
}

/** 学习机长出来的树写成诊断线：闸门照原样，叶子是“停机检修”或“放行” */
export function ruleOfTree(tree: CardTree): Rule {
  return tree.leaf ? (tree.pred === 1 ? 'stop' : 'run') : { reading: tree.reading, threshold: tree.threshold, yes: ruleOfTree(tree.yes), no: ruleOfTree(tree.no) };
}

/** 沿着走过的口，诊断线上经过的每个位置：r、ry、ryn…… 最后一个是末端 */
export function spotsOnPath(path: string): string[] {
  return Array.from({ length: path.length + 1 }, (_, i) => `r${path.slice(0, i)}`);
}

export function ruleGates(rule: Rule): number {
  return typeof rule === 'string' ? 0 : 1 + ruleGates(rule.yes) + ruleGates(rule.no);
}

function ruleReadings(rule: Rule): string[] {
  return typeof rule === 'string' ? [] : [rule.reading, ...ruleReadings(rule.yes), ...ruleReadings(rule.no)];
}

/** 诊断线上的每个位置，以及这些体检卡里有多少张流到那里 */
export function ruleSpots(rule: Rule, cards: readonly Card[], path = 'r'): RuleSpot[] {
  const here = { path, n: cards.length, faults: cards.filter((c) => c.fault === 1).length };
  if (typeof rule === 'string') return [{ ...here, kind: rule }];
  const yes = cards.filter((c) => (c.x[rule.reading] ?? 0) > rule.threshold);
  const no = cards.filter((c) => !((c.x[rule.reading] ?? 0) > rule.threshold));
  return [{ ...here, kind: 'gate', reading: rule.reading, threshold: rule.threshold }, ...ruleSpots(rule.yes, yes, `${path}y`), ...ruleSpots(rule.no, no, `${path}n`)];
}

function runRule(task: RepairTask, plan: RepairPlan): RepairResult {
  if (!task.gates) return halted(task, ['badConfig']);
  const rule = plan.tree ?? 'run';
  const issues: RepairIssueCode[] = [];
  if (ruleGates(rule) > task.gates.max) issues.push('tooManyGates');
  if (ruleReadings(rule).some((r) => !task.gates!.readings.includes(r))) issues.push('badReading');
  if (issues.length > 0) return halted(task, issues);
  const predict = (card: Card) => applyRule(rule, card.x);
  const pathOf = (card: Card) => rulePath(rule, card.x);
  return { status: 'done', issues: [], mode: 'rule', train: diagnose(task.data.train, predict, pathOf), test: diagnose(task.data.test, predict, pathOf), gates: ruleGates(rule), line: rule, spots: ruleSpots(rule, task.data.train) };
}

// ---------- guess ----------

function runGuess(task: RepairTask, plan: RepairPlan): RepairResult {
  if (!task.learner) return halted(task, ['badConfig']);
  const tree = growTree(task.data.train.map(sampleOf), task.learner.readings, task.learner.depth);
  const nodes = splitsOf(tree)
    .slice(0, task.learner.guess ?? Number.POSITIVE_INFINITY)
    .map(({ path, node }): GuessNode => ({ path, n: node.n, faults: node.pos, candidates: node.candidates, chosen: node.reading }));
  let solved = 0;
  let mistakes = 0;
  let lastWrong: string | null = null;
  for (const pick of plan.picks ?? []) {
    if (solved >= nodes.length) break;
    if (pick === nodes[solved].chosen) {
      solved++;
      lastWrong = null;
    } else {
      mistakes++;
      lastWrong = pick;
    }
  }
  const predict = (card: Card) => predictCard(tree, card.x);
  const line = ruleOfTree(tree);
  const pathOf = (card: Card) => rulePath(line, card.x);
  return {
    status: 'done',
    issues: [],
    mode: 'guess',
    train: diagnose(task.data.train, predict, pathOf),
    test: diagnose(task.data.test, predict, pathOf),
    gates: countSplits(tree),
    line,
    guess: { nodes, solved, mistakes, lastWrong, tree },
  };
}

// ---------- ensemble ----------

/** 有放回地抓一把：抓出来的和原来一样多，有的重复、有的没抓到 */
export function bootstrap<T>(items: readonly T[], seed: string): T[] {
  const rng = createRng(seed);
  return items.map(() => items[rng.int(items.length)]);
}

const majority = (votes: readonly (0 | 1)[]): 0 | 1 => (votes.reduce((s: number, v) => s + v, 0) * 2 > votes.length ? 1 : 0);

/** 第 k 台学习机抓的第 grab 把数据：只由这两个编号决定，所以加一台机器、别的机器换一把，都不会改变它 */
export function bagIndices(n: number, seed: string, k: number, grab: number): number[] {
  return bootstrap(
    Array.from({ length: n }, (_, i) => i),
    `${seed}/draw${grab}/m${k}`,
  );
}

function runEnsemble(task: RepairTask, plan: RepairPlan): RepairResult {
  const config = task.ensemble;
  const learner = task.learner;
  if (!config || !learner) return halted(task, ['badConfig']);
  // 没有逐台写出抓的是第几把时，每台都用自己的第 0 把
  const grabs = plan.grabs ?? Array.from({ length: plan.size ?? config.sizes[0] }, () => 0);
  const size = grabs.length;
  if (!config.sizes.includes(size)) return halted(task, ['badSize']);
  if (grabs.some((g) => g < 0)) return halted(task, ['emptyMachine']);
  const { train, test } = task.data;
  const samples = train.map(sampleOf);
  const grow = (k: number, grab: number) => {
    const picked = bagIndices(samples.length, config.seed, k, grab);
    return {
      picked,
      tree: growTree(
        picked.map((i) => samples[i]),
        learner.readings,
        learner.depth,
      ),
    };
  };
  const predictWith = (trees: CardTree[]) => (card: Card) => majority(trees.map((t) => predictCard(t, card.x)));
  const mine = grabs.map((grab, k) => grow(k, grab));
  const trees = mine.map((m) => m.tree);
  // 稳不稳：每台都换一把重新学，第 d 次每台用自己的第 d 把。这个数不随学生眼下抓的是哪一把变
  const perDraw = Array.from({ length: config.draws }, (_, draw) => diagnose(test, predictWith(grabs.map((_, k) => grow(k, draw).tree))).stats.errors);
  const machines = mine.map(({ picked, tree }, k): BagMachine => {
    const counts = samples.map(() => 0);
    for (const i of picked) counts[i]++;
    const trainVotes = train.map((card) => predictCard(tree, card.x));
    const testVotes = test.map((card) => predictCard(tree, card.x));
    return {
      grab: grabs[k],
      counts,
      unseen: counts.filter((c) => c === 0).length,
      unseenErrors: train.filter((card, i) => counts[i] === 0 && trainVotes[i] !== card.fault).length,
      reading: tree.leaf ? null : tree.reading,
      threshold: tree.leaf ? null : tree.threshold,
      gates: countSplits(tree),
      line: ruleOfTree(tree),
      trainVotes,
      testVotes,
      errors: test.filter((card, i) => testVotes[i] !== card.fault).length,
    };
  });
  return {
    status: 'done',
    issues: [],
    mode: 'ensemble',
    train: diagnose(train, predictWith(trees)),
    test: diagnose(test, predictWith(trees)),
    gates: trees.reduce((sum, t) => sum + countSplits(t), 0),
    bag: { size, perDraw, worst: Math.max(...perDraw), best: Math.min(...perDraw), machines },
  };
}

// ---------- boost ----------

function runBoost(task: RepairTask, plan: RepairPlan): RepairResult {
  const config = task.boost;
  const learner = task.learner;
  if (!config || !learner) return halted(task, ['badConfig']);
  const method = plan.method ?? 'relay';
  const count = plan.rounds ?? 1;
  if (count > config.maxRounds) return halted(task, ['badRounds']);
  const train = task.data.train;
  const n = train.length;
  let weights = train.map(() => 1 / Math.max(1, n));
  const flat = train.map(() => 1);
  const stumps: { tree: CardTree; alpha: number }[] = [];
  const rounds: BoostRound[] = [];

  /** 到目前为止合起来的判断：接力按分量加权，投票一台一票；打平时判为正常 */
  const combined = (card: Card): 0 | 1 => {
    let score = 0;
    for (const { tree, alpha } of stumps) score += (method === 'relay' ? alpha : 1) * (predictCard(tree, card.x) === 1 ? 1 : -1);
    return score > 1e-9 ? 1 : 0;
  };

  for (let k = 0; k < count; k++) {
    let tree: CardTree;
    let alpha = 1;
    const seen = method === 'relay' ? weights.map((w) => roundTo(w * n, 3)) : flat;
    if (method === 'relay') {
      // 接力（AdaBoost）：这一台看到的每张体检卡带着分量，前面判错的分量重
      tree = growTree(
        train.map((card, i) => ({ x: card.x, y: card.fault, w: weights[i] })),
        learner.readings,
        1,
      );
      const wrong = train.map((card) => predictCard(tree, card.x) !== card.fault);
      const err = weights.reduce((s, w, i) => s + (wrong[i] ? w : 0), 0);
      alpha = roundTo(0.5 * Math.log((1 - err + 1e-9) / (err + 1e-9)), 4);
      const next = weights.map((w, i) => w * Math.exp(wrong[i] ? alpha : -alpha));
      const total = next.reduce((s, w) => s + w, 0);
      weights = next.map((w) => w / total);
    } else {
      // 投票（Bagging）：每一台各抓一把数据，互不相干
      tree = growTree(bootstrap(train.map(sampleOf), `${config.seed}/m${k}`), learner.readings, 1);
    }
    stumps.push({ tree, alpha });
    const trainVotes = train.map((card) => predictCard(tree, card.x));
    rounds.push({
      reading: tree.leaf ? null : tree.reading,
      threshold: tree.leaf ? null : tree.threshold,
      yes: tree.leaf ? tree.pred : predictCard(tree.yes, {}),
      no: tree.leaf ? tree.pred : predictCard(tree.no, {}),
      alpha: method === 'relay' ? alpha : 1,
      trainErrors: diagnose(train, combined).stats.errors,
      testErrors: diagnose(task.data.test, combined).stats.errors,
      seen,
      wrong: train.flatMap((card, i) => (trainVotes[i] !== card.fault ? [i] : [])),
      trainVotes,
      testVotes: task.data.test.map((card) => predictCard(tree, card.x)),
    });
  }
  return {
    status: 'done',
    issues: [],
    mode: 'boost',
    train: diagnose(train, combined),
    test: diagnose(task.data.test, combined),
    gates: stumps.reduce((s, t) => s + countSplits(t.tree), 0),
    boost: { method, rounds, weights: method === 'relay' ? weights.map((w) => roundTo(w * n, 3)) : train.map(() => 1) },
  };
}

// ---------- trend ----------

/** 一串数的走势：每小时变多少（最小二乘的斜率） */
export function slopeOf(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const tMean = (n - 1) / 2;
  const vMean = values.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((v, t) => {
    num += (t - tMean) * (v - vMean);
    den += (t - tMean) ** 2;
  });
  return num / den;
}

/** 趋势探头给一台设备读出的数；要读的温度还不存在时返回 null */
export function probeValue(card: Card, probe: 'now' | 'trend', window: number, align: 'past' | 'centered'): number | null {
  const series = card.series ?? [];
  if (probe === 'now') return series.length > 0 ? series[series.length - 1] : (card.x.temp ?? 0);
  if (align === 'past') return roundTo(slopeOf(series.slice(-window)), 3);
  // 以现在为中心：往前、往后各取一半
  const half = Math.floor(window / 2);
  if (!card.future || card.future.length < half) return null;
  return roundTo(slopeOf([...series.slice(-(half + 1)), ...card.future.slice(0, half)]), 3);
}

function runTrend(task: RepairTask, plan: RepairPlan): RepairResult {
  const config = task.trend;
  if (!config) return halted(task, ['badConfig']);
  const probe = plan.probe ?? 'now';
  const window = plan.window ?? config.windows[0];
  const align = plan.align ?? 'past';
  if (probe === 'trend' && !config.windows.includes(window)) return halted(task, ['badWindow']);
  if (probe === 'trend' && align === 'centered' && (!config.centered || Math.floor(window / 2) > FUTURE_HOURS || window > SERIES_HOURS)) return halted(task, ['alignNotAllowed']);

  const values: Record<string, number> = {};
  const read = (cards: readonly Card[]): boolean => {
    let complete = true;
    for (const card of cards) {
      const v = probeValue(card, probe, window, align);
      if (v === null) complete = false;
      else values[card.id] = v;
    }
    return complete;
  };
  // 历史记录里总是读得到的
  if (!read(task.data.train)) return halted(task, ['badConfig']);
  const tree = growTree(
    task.data.train.map((card) => ({ x: { f: values[card.id] }, y: card.fault, w: 1 })),
    ['f'],
    1,
  );
  const predict = (card: Card) => predictCard(tree, { f: values[card.id] });
  // 探头后面学到的那一刀，写成只有一道闸门的诊断线；读数的名字叫 probe
  const line: Rule = tree.leaf ? ruleOfTree(tree) : { reading: 'probe', threshold: tree.threshold, yes: ruleOfTree(tree.yes), no: ruleOfTree(tree.no) };
  const pathOf = (card: Card) => rulePath(line, { probe: values[card.id] });
  const train = diagnose(task.data.train, predict, pathOf);
  const trend: TrendInfo = { probe, window, align, values, threshold: tree.leaf ? null : tree.threshold };
  // 送检的是今天的设备：之后几个小时的温度还没有发生
  if (!read(task.data.test)) return { ...halted(task, ['futureReading'], train), gates: countSplits(tree), line, trend };
  return { status: 'done', issues: [], mode: 'trend', train, test: diagnose(task.data.test, predict, pathOf), gates: countSplits(tree), line, trend };
}

// ---------- text ----------

/** 先表态：把学生点的隐私词、配的近义词，和脱敏器、词向量探头实际做的对上 */
function statedOf(task: RepairTask, plan: RepairPlan, config: TextConfig, knownWords: readonly string[]): TextStated {
  const marked = new Set(plan.marks ?? []);
  const marks = (config.sample ?? []).flatMap((id) => {
    const card = task.data.train.find((c) => c.id === id);
    return (card?.tokens ?? []).map((token, index) => {
      const key = `${id}:${index}`;
      return { key, card: id, index, word: token.t, pii: token.pii === true, marked: marked.has(key) };
    });
  });
  const known = new Set(knownWords);
  const twins = (config.ask ?? []).map(({ word }) => {
    const guess = plan.twins?.[word] ?? null;
    const actual = nearestKnown(word, known, config);
    return { word, guess, actual, ok: guess === actual };
  });
  const missing = (marks.length > 0 && !marks.some((m) => m.marked) ? 1 : 0) + twins.filter((t) => t.guess === null).length;
  const errors = marks.filter((m) => m.pii !== m.marked).length + twins.filter((t) => t.guess !== null && !t.ok).length;
  return { marks, twins, missing, errors };
}

function runText(task: RepairTask, plan: RepairPlan): RepairResult {
  const config = task.text;
  if (!config) return halted(task, ['badConfig']);
  const reader = plan.reader ?? config.readers[0];
  const scrub = plan.scrub === true;
  if (!config.readers.includes(reader)) return halted(task, ['badReader']);
  const model = trainText(task.data.train, reader, scrub, config);
  const cards: TextInfo['cards'] = {};
  const predict = (card: Card) => {
    const r = readText(model, card, reader, scrub, config);
    cards[card.id] = { score: r.score, top: r.top, unknown: r.unknown };
    return r.pred;
  };
  const top = Object.entries(model.weights)
    .map(([feature, weight]) => ({ feature, weight }))
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || (a.feature < b.feature ? -1 : 1))
    .slice(0, 8);
  return {
    status: 'done',
    issues: [],
    mode: 'text',
    train: diagnose(task.data.train, predict),
    test: diagnose(task.data.test, predict),
    gates: 0,
    text: { reader, scrub, piiLeaks: scrub ? 0 : piiCount(task.data.train) + piiCount(task.data.test), top, known: model.known, cards, stated: statedOf(task, plan, config, model.known) },
  };
}

// ---------- trace ----------

function runTrace(task: RepairTask, plan: RepairPlan): RepairResult {
  const config = task.trace;
  if (!config) return halted(task, ['badConfig']);
  const ids = traceMachines(config).map((m) => m.id);
  const repairs = plan.repairs ?? [];
  if (repairs.some((id) => !ids.includes(id)) || new Set(repairs).size !== repairs.length || (plan.cause !== undefined && !ids.includes(plan.cause))) return halted(task, ['badMachine']);
  return { status: 'done', issues: [], mode: 'trace', train: null, test: null, gates: 0, trace: investigate(config, repairs, plan.cause ?? null) };
}

/** 在一张订单上运行一份方案。纯函数：同样的订单和方案，结果完全相同。 */
export function runRepair(task: RepairTask, plan: RepairPlan): RepairResult {
  switch (task.mode) {
    case 'rule':
      return runRule(task, plan);
    case 'guess':
      return runGuess(task, plan);
    case 'ensemble':
      return runEnsemble(task, plan);
    case 'boost':
      return runBoost(task, plan);
    case 'trend':
      return runTrend(task, plan);
    case 'text':
      return runText(task, plan);
    case 'trace':
      return runTrace(task, plan);
  }
}

// ---------- 指标、约束与判定 ----------

const NONE = Number.NaN;
const onTest = (pick: (s: DiagStats) => number) => (r: RepairResult) => (r.test ? pick(r.test.stats) : NONE);
const onTrain = (pick: (s: DiagStats) => number) => (r: RepairResult) => (r.train ? pick(r.train.stats) : NONE);

export const REPAIR: StationDef<RepairTask, RepairPlan, RepairResult> = {
  metrics: {
    /** 送检那一批上的：漏掉的故障、误报、合计、准确率（百分数）、抓住了百分之几的故障 */
    missed: onTest((s) => s.fn),
    falseAlarm: onTest((s) => s.fp),
    errors: onTest((s) => s.errors),
    accuracy: onTest((s) => s.accuracy),
    recall: onTest((s) => s.recall ?? NONE),
    /** 历史体检卡上的 */
    trainMissed: onTrain((s) => s.fn),
    trainFalseAlarm: onTrain((s) => s.fp),
    trainErrors: onTrain((s) => s.errors),
    trainAccuracy: onTrain((s) => s.accuracy),
    gates: (r) => r.gates,
    /** guess：还有几道没猜出来、猜错了几次 */
    unguessed: (r) => (r.guess ? r.guess.nodes.length - r.guess.solved : NONE),
    mistakes: (r) => r.guess?.mistakes ?? NONE,
    /** ensemble：几台机器；换数据重新训练，最差的一次判错几台、最好和最差相差几台 */
    machines: (r) => r.bag?.size ?? r.boost?.rounds.length ?? NONE,
    worstErrors: (r) => r.bag?.worst ?? NONE,
    spread: (r) => (r.bag ? r.bag.worst - r.bag.best : NONE),
    /** text：交给读法的人名和工号 */
    piiLeaks: (r) => r.text?.piiLeaks ?? NONE,
    /** text：先表态还差几处；表态和实际对不上的有几处 */
    unstated: (r) => r.text?.stated.missing ?? NONE,
    statedErrors: (r) => r.text?.stated.errors ?? NONE,
    /** trace：检修了几台；点名的设备有没有被证实（没有是 1） */
    repairs: (r) => r.trace?.runs.length ?? NONE,
    unverified: (r) => (r.trace ? (r.trace.verified ? 0 : 1) : NONE),
  },
  constraints: {
    maxMissed: { metric: 'missed', bound: 'max' },
    maxFalseAlarm: { metric: 'falseAlarm', bound: 'max' },
    maxErrors: { metric: 'errors', bound: 'max' },
    minAccuracy: { metric: 'accuracy', bound: 'min' },
    maxUnguessed: { metric: 'unguessed', bound: 'max' },
    maxWorstErrors: { metric: 'worstErrors', bound: 'max' },
    maxPiiLeaks: { metric: 'piiLeaks', bound: 'max' },
    maxUnstated: { metric: 'unstated', bound: 'max' },
    maxUnverified: { metric: 'unverified', bound: 'max' },
    maxRepairs: { metric: 'repairs', bound: 'max' },
  },
  run: runRepair,
  describe: describeRepairResult,
};

export function describeRepairResult(r: RepairResult): string {
  const part = (name: string, d: Diagnosis | null) => (d ? `${name}：漏 ${d.stats.fn}、误报 ${d.stats.fp}、准确率 ${d.stats.accuracy}%` : `${name}：没有结果`);
  const parts: string[] = [];
  if (r.status === 'halted') parts.push(`没有运行（${r.issues.join('、')}）`);
  if (r.mode !== 'trace' && (r.status === 'done' || r.train)) parts.push(part('历史', r.train), part('送检', r.test));
  if (r.spots) parts.push(`${r.gates} 道闸门`);
  if (r.guess) parts.push(`猜对 ${r.guess.solved}/${r.guess.nodes.length} 道，猜错 ${r.guess.mistakes} 次，学习机选的是 ${r.guess.nodes.map((n) => n.chosen).join('→')}`);
  if (r.bag) parts.push(`${r.bag.size} 台投票（各抓第 ${r.bag.machines.map((m) => m.grab).join('、')} 把），换数据重新训练各判错 ${r.bag.perDraw.join('/')} 台`);
  if (r.boost) parts.push(`${r.boost.method === 'relay' ? '接力' : '投票'} ${r.boost.rounds.length} 台，逐台之后送检判错 ${r.boost.rounds.map((b) => b.testErrors).join('/')}`);
  if (r.trend) parts.push(r.trend.probe === 'now' ? '看现在的温度' : `看 ${r.trend.window} 小时的趋势${r.trend.align === 'centered' ? '（以现在为中心）' : ''}`);
  if (r.text) parts.push(`读法 ${r.text.reader}${r.text.scrub ? '，已脱敏' : `，没有脱敏（${r.text.piiLeaks} 处）`}`, `表态还差 ${r.text.stated.missing} 处、对不上 ${r.text.stated.errors} 处`);
  if (r.trace) {
    const t = r.trace;
    parts.push(`原来 ${t.original.defects}/${t.original.n} 件缺陷`, ...t.runs.map((run) => `检修 ${run.repaired} 后 ${run.batch.defects} 件${run.dropped ? '（降下来了）' : ''}`), `点名 ${t.cause ?? '（没有）'}：${t.verified ? '已证实' : '没有证实'}`);
  }
  return parts.join('；');
}

export function repairMetric(name: string, result: RepairResult): number {
  // 探头读不到数的那一次也有历史体检卡上的结果，所以这里不看 status
  return name in REPAIR.metrics ? REPAIR.metrics[name](result) : NONE;
}

export function judgeRepair(level: RepairLevel, task: RepairTask, result: RepairResult): Verdict {
  return judgeStation(REPAIR, level, task, result);
}

export function checkRepairContract(level: RepairLevel): ContractOutcome[] {
  return checkStationContract(REPAIR, level, repairTasks(level));
}
