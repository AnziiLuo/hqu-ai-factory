import { z } from 'zod';
import type { ContractOutcome } from '../level/contract';
import { RATING_DIMS, type Grade, type RatingDim, type Verdict, type Violation } from '../level/judge';
import { ConstraintSchema, RatingDimSchema, type Constraint } from '../level/schema';
import { NO_STICKERS, plannedPolicy, STICKER_KEYS, testPolicy, train, type LearnConfig, type Policy, type StickerKey, type Stickers, type TestResult } from './learn';
import { driveRoute, tracePicks, type DriveResult, type Handover, type TraceResult } from './manual';
import { oilIssues, parseMap, wallIssues, withOil, withWalls, type Cell, type GridMap, type OilIssue, type WallIssue } from './map';
import {
  bestCost,
  CHIP_TYPES,
  HEURISTIC_NAMES,
  search,
  shortestSteps,
  type Chip,
  type HeuristicName,
  type SearchResult,
} from './search';

/**
 * 物流区的关卡（kind 为 grid）。字段说明见《技术架构与开发规划》第 4.9 节。
 *
 * 一关由一个主任务和若干后续任务组成，按顺序做。后续任务没有写的字段（地图、玩法、芯片、障碍数）沿用主任务的。
 * 任务有三种玩法：
 * - drive  手动驾驶：学生交上来的是一串方向。
 * - trace  当一回算法：学生交上来的是依次点过的格子。
 * - plan   选芯片、摆障碍，然后让 AGV 自己跑。
 * - learn  贴奖励贴纸，让 AGV 学徒反复试跑，再照着学到的箭头试送几趟（第 3.13 节）。
 */

const ChipTypeSchema = z.enum(CHIP_TYPES as [string, ...string[]]) as z.ZodType<Chip['type']>;
const HeuristicSchema = z.enum(HEURISTIC_NAMES as [string, ...string[]]) as z.ZodType<HeuristicName>;

const ChipSchema = z.object({ type: ChipTypeSchema, heuristic: HeuristicSchema.optional() }).strict();

/** 任务里可以选的一种芯片；heuristics 列出可以换用的估计办法，第一个是默认的 */
const ChipEntrySchema = z.object({ type: ChipTypeSchema, heuristics: z.array(HeuristicSchema).min(1).optional() }).strict();
export type ChipEntry = z.infer<typeof ChipEntrySchema>;

const CellSchema = z.number().int().min(0);

/** 一份方案：学生交上来的东西，也是预置方案和蓝图码的内容 */
export const GridPlanSchema = z
  .object({
    chip: ChipSchema.optional(),
    /** 学生加的障碍，格子编号 */
    walls: z.array(CellSchema).optional(),
    /** 学生倒的油污，格子编号 */
    oils: z.array(CellSchema).optional(),
    /** 手动驾驶的一串方向，例如 "RRDD" */
    route: z
      .string()
      .regex(/^[URDL]*$/)
      .optional(),
    /** 当一回算法时依次点过的格子 */
    picks: z.array(CellSchema).optional(),
    /** 学徒的奖励贴纸：前三张按事件给分，charge、zone 贴在充电桩和禁行区上（没有的关卡不写） */
    stickers: z
      .object({ goal: z.number(), step: z.number(), bump: z.number(), charge: z.number().optional(), zone: z.number().optional() })
      .strict()
      .optional(),
    /** 学徒一共试跑了几趟 */
    episodes: z.number().int().min(0).optional(),
    /** 给禁行区装上护栏：装了之后禁行区和货架一样开不进去 */
    fence: z.boolean().optional(),
    /** planned：不让学徒学，直接用只看地图规划出的箭头（对照用，学生选不到） */
    policy: z.enum(['planned']).optional(),
  })
  .strict();
export type GridPlan = z.infer<typeof GridPlanSchema>;

const MapSchema = z.object({ rows: z.array(z.string()).min(1), oilCost: z.number().int().min(1).optional() }).strict();

const ModeSchema = z.enum(['drive', 'trace', 'plan', 'learn']);

const unit = z.number().min(0).max(1);
const count = z.number().int().min(1);
const options = z.array(z.number()).min(1);
const LearnSchema = z
  .object({
    slick: z.array(CellSchema),
    slipChance: unit,
    /** 充电桩所在的格子（第 8 关） */
    charger: z.array(CellSchema).optional(),
    /** 禁行区的格子（第 9 关） */
    zone: z.array(CellSchema).optional(),
    alpha: unit,
    gamma: unit,
    epsilon: unit,
    batch: count,
    maxEpisodes: count,
    episodeCap: count,
    frameEvery: count,
    trips: count,
    tripCap: count,
    seed: z.string(),
    /** 每张贴纸可以选的分值。只有一档（只有“不贴”）的贴纸界面上不出现；charge、zone 不写表示没有这张贴纸 */
    stickers: z.object({ goal: options, step: options, bump: options, charge: options.optional(), zone: options.optional() }).strict(),
  })
  .strict();
export type GridMode = z.infer<typeof ModeSchema>;

const StartSchema = z.object({ /** 进入任务时先跑一遍这份预置方案 */ plan: z.string() }).strict();

/** 接手几步：回放放过 after 步之后停下，学生按芯片的规矩替它点 picks 格。只用于 plan 玩法 */
const HandoverSchema = z.object({ after: z.number().int().min(1), picks: z.number().int().min(1) }).strict();

const GridFollowUpSchema = z
  .object({
    id: z.string(),
    order: z.array(z.string()).min(1).max(3),
    intro: z.array(z.string()).optional(),
    hints: z.array(z.string()).max(3).optional(),
    map: MapSchema.optional(),
    mode: ModeSchema.optional(),
    chips: z.array(ChipEntrySchema).optional(),
    maxWalls: z.number().int().min(0).optional(),
    maxOils: z.number().int().min(0).optional(),
    fence: z.boolean().optional(),
    /** 不写沿用主任务的；写 null 表示这张订单不接手 */
    handover: HandoverSchema.nullable().optional(),
    pass: z.array(ConstraintSchema),
    start: StartSchema.optional(),
  })
  .strict();

const RangeSchema = z.object({ min: z.number().optional(), max: z.number().optional() });
const GradeSchema = z.enum(['pass', 'good', 'excellent']);

/**
 * “学生能交上来的每一份方案”里的一部分：贴纸取这几个分值的、装没装护栏的、试跑趟数在这个范围里的。
 * 没写的项不限。只用于 learn 玩法。
 */
const EverySchema = z
  .object({
    stickers: z.record(z.string(), z.number()).optional(),
    fence: z.boolean().optional(),
    minEpisodes: z.number().int().min(0).optional(),
    maxEpisodes: z.number().int().min(0).optional(),
  })
  .strict();
export type GridEvery = z.infer<typeof EverySchema>;

const GridContractSchema = z
  .object({
    name: z.string(),
    /** 哪个任务；不写是主任务 */
    task: z.string().optional(),
    /** 预置方案的名称 */
    plan: z.string().optional(),
    /** 不指定某一份预置方案，而是要求学生能交上来的每一份符合条件的方案都满足 expect 和 expectMetric */
    every: EverySchema.optional(),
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
export type GridContractEntry = z.infer<typeof GridContractSchema>;

export const GridLevelSchema = z
  .object({
    id: z.string().regex(/^[A-Z]\d{2}$/),
    version: z.number().int().positive(),
    kind: z.literal('grid'),
    workshop: z.string(),
    title: z.string(),
    /** 订单卡，不超过三行 */
    order: z.array(z.string()).min(1).max(3),
    intro: z.array(z.string()).optional(),
    debrief: z.array(z.string()).optional(),
    terms: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
    labs: z.array(z.string()).optional(),
    map: MapSchema,
    mode: ModeSchema,
    chips: z.array(ChipEntrySchema).default([]),
    /** 学生最多可以加几个障碍；0 表示不能改地图 */
    maxWalls: z.number().int().min(0).default(0),
    /** 学生最多可以倒几格油污；0 表示不能倒 */
    maxOils: z.number().int().min(0).default(0),
    /** plan 玩法：不直接选芯片，用两个旋钮（名单里先取谁、分数怎么算）拼出来。各张订单共用 */
    compose: z.boolean().default(false),
    /** learn 玩法的设定：哪里打滑、学徒怎样学、试送几趟。各张订单共用 */
    learn: LearnSchema.optional(),
    /** learn 玩法：这张订单上能不能给禁行区装护栏 */
    fence: z.boolean().default(false),
    /** plan 玩法：回放到一半让学生接手几步 */
    handover: HandoverSchema.optional(),
    pass: z.array(ConstraintSchema).default([]),
    start: StartSchema.optional(),
    followUps: z.array(GridFollowUpSchema).default([]),
    /** 预置方案：参考解、对照、进入任务时先跑的那一份 */
    plans: z.record(z.string(), GridPlanSchema).default({}),
    /** 三项评级的参考线，按最后一个任务的结果评 */
    rating: z.object({ quality: RatingDimSchema, cost: RatingDimSchema, simplicity: RatingDimSchema }).partial().optional(),
    /** 评级各项在这一关叫什么，例如 { quality: '路线' } */
    ratingNames: z.object({ quality: z.string(), cost: z.string(), simplicity: z.string() }).partial().optional(),
    hints: z.array(z.string()).max(3).default([]),
    contract: z.array(GridContractSchema).default([]),
  })
  .strict();

export type GridLevel = z.infer<typeof GridLevelSchema>;
export type GridLevelInput = z.input<typeof GridLevelSchema>;

export function parseGridLevel(json: unknown): GridLevel {
  return GridLevelSchema.parse(json);
}

// ---------- 任务 ----------

export const MAIN_TASK = 'main';

export interface GridTask {
  /** 主任务是 main，后续任务用它自己的编号 */
  id: string;
  index: number;
  /** 是不是最后一个任务：做完它这一关才算通关 */
  last: boolean;
  order: string[];
  intro: string[];
  hints: string[];
  map: GridMap;
  mode: GridMode;
  chips: ChipEntry[];
  maxWalls: number;
  maxOils: number;
  /** plan 玩法：芯片由两个旋钮拼出来 */
  compose: boolean;
  /** learn 玩法的设定；别的玩法是 null */
  learn: LearnConfig | null;
  /** learn 玩法：能不能给禁行区装护栏 */
  fence: boolean;
  /** plan 玩法：回放到一半让学生接手几步；没有时是 null */
  handover: Handover | null;
  pass: Constraint[];
  /** 进入任务时先跑的预置方案 */
  startPlan: string | null;
}

/** 一关的全部任务，按顺序。地图写得不对时抛出异常。 */
export function gridTasks(level: GridLevel): GridTask[] {
  const count = level.followUps.length + 1;
  const main: GridTask = {
    id: MAIN_TASK,
    index: 0,
    last: count === 1,
    order: level.order,
    intro: level.intro ?? [],
    hints: level.hints,
    map: parseMap(level.map.rows, level.map.oilCost),
    mode: level.mode,
    chips: level.chips,
    maxWalls: level.maxWalls,
    maxOils: level.maxOils,
    compose: level.compose,
    learn: level.learn ?? null,
    fence: level.fence,
    handover: level.handover ?? null,
    pass: level.pass,
    startPlan: level.start?.plan ?? null,
  };
  return [
    main,
    ...level.followUps.map((f, i): GridTask => ({
      id: f.id,
      index: i + 1,
      last: i + 2 === count,
      order: f.order,
      intro: f.intro ?? [],
      hints: f.hints ?? [],
      map: f.map ? parseMap(f.map.rows, f.map.oilCost) : main.map,
      mode: f.mode ?? main.mode,
      chips: f.chips ?? main.chips,
      maxWalls: f.maxWalls ?? main.maxWalls,
      maxOils: f.maxOils ?? main.maxOils,
      compose: main.compose,
      learn: main.learn,
      fence: f.fence ?? main.fence,
      handover: f.handover === undefined ? main.handover : f.handover,
      pass: f.pass,
      startPlan: f.start?.plan ?? null,
    })),
  ];
}

export function gridTask(level: GridLevel, id: string): GridTask | null {
  return gridTasks(level).find((t) => t.id === id) ?? null;
}

/** 把芯片补全：没写估计办法的，用任务里给它定的默认办法 */
export function resolveChip(task: GridTask, chip: Chip): Chip | null {
  const entry = task.chips.find((e) => e.type === chip.type);
  if (!entry) return null;
  if (chip.type !== 'greedy' && chip.type !== 'astar') return { type: chip.type };
  const allowed = entry.heuristics ?? ['manhattan'];
  const heuristic = chip.heuristic ?? allowed[0];
  return allowed.includes(heuristic) ? { type: chip.type, heuristic } : null;
}

// ---------- 运行 ----------

export type GridIssueCode =
  /** 还没有选芯片 */
  | 'noChip'
  /** 这个任务不提供这种芯片或这种估计办法 */
  | 'chipNotAllowed'
  /** learn 玩法的关卡没有写 learn 设定 */
  | 'noLearnConfig'
  /** 贴纸的分值不在可选的范围里 */
  | 'badStickers'
  /** 试跑趟数超过上限，或者不是整批 */
  | 'badEpisodes'
  /** 这张订单上不能装护栏，或者这一关没有禁行区 */
  | 'fenceNotAllowed'
  | WallIssue
  | OilIssue;

export interface GridResult {
  /** halted：方案本身不合规矩，没有运行 */
  status: 'done' | 'halted';
  issues: GridIssueCode[];
  mode: GridMode;
  /** 实际运行用的地图，学生加的障碍已经在里面 */
  map: GridMap;
  arrived: boolean;
  /** AGV 走过的格子，起点在内 */
  path: Cell[];
  steps: number;
  cost: number;
  /** 探查格数。手动驾驶时为 0 */
  expanded: number;
  bumps: number;
  mistakes: number;
  /** 学生加了几个障碍 */
  walls: number;
  /** 学生倒了几格油污 */
  oils: number;
  /** 这张地图上最少要走几步、最少要花多少时间；到不了时为 null */
  shortestSteps: number | null;
  bestCost: number | null;
  search?: SearchResult;
  drive?: DriveResult;
  trace?: TraceResult;
  learn?: LearnRun;
}

/** learn 玩法的结果：学徒学到了什么，照着箭头试送得怎么样 */
export interface LearnRun {
  stickers: Stickers;
  episodes: number;
  /** 箭头是按地图规划出来的，不是学出来的 */
  planned: boolean;
  /** 禁行区装了护栏 */
  fence: boolean;
  policy: Policy;
  /** 每格四个方向的分数；按地图规划时没有 */
  q: Float64Array | null;
  /** 试跑过程中每隔几趟记下的箭头 */
  frames: Policy[];
  /** 最近一批试跑里有几趟开到了终点（带着探索） */
  reachedLately: number;
  /** 这一关有没有充电桩、有没有禁行区：决定结果里要不要报充电次数和闯入次数 */
  hasCharger: boolean;
  hasZone: boolean;
  /** 从头学到现在，有几趟试跑闯进过禁行区（带着探索）；最近一批里有几趟 */
  trainZoneTrips: number;
  zoneLately: number;
  test: TestResult;
}

function halted(task: GridTask, issues: GridIssueCode[]): GridResult {
  return {
    status: 'halted',
    issues,
    mode: task.mode,
    map: task.map,
    arrived: false,
    path: [],
    steps: 0,
    cost: 0,
    expanded: 0,
    bumps: 0,
    mistakes: 0,
    walls: 0,
    oils: 0,
    shortestSteps: shortestSteps(task.map),
    bestCost: bestCost(task.map),
  };
}

/** 一关里有哪几张贴纸、各能选哪些分值，按界面上的先后。只有一档的也在里面 */
export function stickerOptions(config: LearnConfig): { key: StickerKey; values: number[] }[] {
  return STICKER_KEYS.flatMap((key) => {
    const values = config.stickers[key];
    return values ? [{ key, values }] : [];
  });
}

/** 贴纸写全：没写的两张按 0 算 */
function fullStickers(stickers: Stickers): Required<Stickers> {
  return { goal: stickers.goal, step: stickers.step, bump: stickers.bump, charge: stickers.charge ?? 0, zone: stickers.zone ?? 0 };
}

function runLearn(task: GridTask, plan: GridPlan): GridResult {
  const config = task.learn;
  if (!config) return halted(task, ['noLearnConfig']);
  const stickers = fullStickers(plan.stickers ?? NO_STICKERS);
  const episodes = plan.episodes ?? 0;
  const planned = plan.policy === 'planned';
  const fence = plan.fence === true;
  const zone = config.zone ?? [];
  const issues: GridIssueCode[] = [];
  if (!STICKER_KEYS.every((k) => stickers[k] === 0 || (config.stickers[k] ?? []).includes(stickers[k]))) issues.push('badStickers');
  if (episodes > config.maxEpisodes || episodes % config.batch !== 0) issues.push('badEpisodes');
  if (fence && (!task.fence || zone.length === 0)) issues.push('fenceNotAllowed');
  if (issues.length > 0) return halted(task, issues);

  // 装了护栏：禁行区的格子和货架一样开不进去
  const map = fence ? withWalls(task.map, zone) : task.map;
  const training = planned ? null : train(map, config, stickers, episodes);
  const policy = training ? (training.frames.at(-1) ?? map.terrain.map(() => null)) : plannedPolicy(map);
  const test = testPolicy(map, config, policy);
  return {
    status: 'done',
    issues: [],
    mode: 'learn',
    map,
    arrived: test.arrivals === config.trips,
    path: test.trips[0]?.path ?? [],
    steps: test.avgSteps,
    cost: test.avgSteps,
    expanded: 0,
    bumps: test.avgBumps,
    mistakes: 0,
    walls: 0,
    oils: 0,
    shortestSteps: shortestSteps(map),
    bestCost: bestCost(map),
    learn: {
      stickers,
      episodes: planned ? 0 : episodes,
      planned,
      fence,
      policy,
      q: training?.q ?? null,
      frames: training?.frames ?? [],
      reachedLately: training ? training.reached.slice(-config.batch).filter(Boolean).length : 0,
      hasCharger: (config.charger ?? []).length > 0,
      hasZone: zone.length > 0,
      trainZoneTrips: training ? training.trespassed.filter(Boolean).length : 0,
      zoneLately: training ? training.trespassed.slice(-config.batch).filter(Boolean).length : 0,
      test,
    },
  };
}

/**
 * learn 玩法里学生能交上来的全部方案：每张贴纸各选一个分值，装不装护栏（这张订单允许时），试跑若干整批。
 * 契约里的 every、定参数和筛种子的工具都用它。
 */
export function studentPlans(task: GridTask): GridPlan[] {
  const config = task.learn;
  if (task.mode !== 'learn' || !config) return [];
  let combos: Stickers[] = [{ ...NO_STICKERS }];
  for (const { key, values } of stickerOptions(config)) combos = combos.flatMap((s) => values.map((value) => ({ ...s, [key]: value })));
  const fences = task.fence && (config.zone ?? []).length > 0 ? [false, true] : [false];
  const plans: GridPlan[] = [];
  for (const stickers of combos) {
    for (const fence of fences) {
      for (let episodes = config.batch; episodes <= config.maxEpisodes; episodes += config.batch) {
        plans.push(fence ? { stickers, episodes, fence } : { stickers, episodes });
      }
    }
  }
  return plans;
}

/** 一份学生的方案符不符合 every 里写的条件 */
export function matchesEvery(plan: GridPlan, every: GridEvery): boolean {
  const stickers = fullStickers(plan.stickers ?? NO_STICKERS);
  for (const [key, value] of Object.entries(every.stickers ?? {})) {
    if (stickers[key as StickerKey] !== value) return false;
  }
  if (every.fence !== undefined && (plan.fence === true) !== every.fence) return false;
  const episodes = plan.episodes ?? 0;
  if (every.minEpisodes !== undefined && episodes < every.minEpisodes) return false;
  if (every.maxEpisodes !== undefined && episodes > every.maxEpisodes) return false;
  return true;
}

/** 在一个任务上运行一份方案。纯函数：同样的任务和方案，结果完全相同。 */
export function runPlan(task: GridTask, plan: GridPlan): GridResult {
  if (task.mode === 'learn') return runLearn(task, plan);
  const walls = plan.walls ?? [];
  const oils = plan.oils ?? [];
  const issues: GridIssueCode[] = [...wallIssues(task.map, walls, task.maxWalls)];
  // 油污不能倒在障碍上，所以对着摆好障碍的地图查
  issues.push(...oilIssues(withWalls(task.map, walls), oils, task.maxOils));
  let chip: Chip | null = null;
  if (task.mode === 'plan') {
    if (!plan.chip) issues.push('noChip');
    else {
      chip = resolveChip(task, plan.chip);
      if (!chip) issues.push('chipNotAllowed');
    }
  }
  if (issues.length > 0) return halted(task, issues);

  const map = withOil(withWalls(task.map, walls), oils);
  const base = {
    status: 'done' as const,
    issues: [],
    mode: task.mode,
    map,
    bumps: 0,
    mistakes: 0,
    walls: walls.length,
    oils: oils.length,
    shortestSteps: shortestSteps(map),
    bestCost: bestCost(map),
  };

  if (task.mode === 'drive') {
    const drive = driveRoute(map, plan.route ?? '');
    return { ...base, arrived: drive.arrived, path: drive.path, steps: drive.steps, cost: drive.cost, expanded: 0, bumps: drive.bumps, drive };
  }

  if (task.mode === 'trace') {
    const trace = tracePicks(map, plan.picks ?? []);
    // 点到终点之后，AGV 沿“铺开找”找到的路开过去
    const found = search(map, { type: 'bfs' });
    const arrived = trace.arrived && found.found;
    return {
      ...base,
      arrived,
      path: arrived ? found.path : [],
      steps: arrived ? found.steps : 0,
      cost: arrived ? found.cost : 0,
      expanded: trace.explored.length,
      mistakes: trace.mistakes,
      trace,
    };
  }

  // 每一步的名单一并记下：回放时画名单、让学生接手几步都要用
  const result = search(map, chip!, { open: true });
  return { ...base, arrived: result.found, path: result.path, steps: result.steps, cost: result.cost, expanded: result.expanded, search: result };
}

// ---------- 指标、约束与判定 ----------

const NOT_ARRIVED = Number.NaN;

const METRICS: Record<string, (r: GridResult) => number> = {
  steps: (r) => (r.arrived ? r.steps : NOT_ARRIVED),
  cost: (r) => (r.arrived ? r.cost : NOT_ARRIVED),
  expanded: (r) => r.expanded,
  /** 比最少步数多走了几步 */
  extraSteps: (r) => (r.arrived && r.shortestSteps !== null ? r.steps - r.shortestSteps : NOT_ARRIVED),
  /** 比最省时的走法多花了多少时间 */
  extraCost: (r) => (r.arrived && r.bestCost !== null ? r.cost - r.bestCost : NOT_ARRIVED),
  mistakes: (r) => r.mistakes,
  bumps: (r) => r.bumps,
  walls: (r) => r.walls,
  oils: (r) => r.oils,
  /** learn 玩法：试送送到了几趟、平均每趟几步、平均每趟撞几次、学徒试跑了几趟 */
  arrivals: (r) => r.learn?.test.arrivals ?? NOT_ARRIVED,
  avgSteps: (r) => r.learn?.test.avgSteps ?? NOT_ARRIVED,
  avgBumps: (r) => r.learn?.test.avgBumps ?? NOT_ARRIVED,
  episodes: (r) => r.learn?.episodes ?? NOT_ARRIVED,
  /** 试送时平均每趟开进充电桩几次 */
  avgCharges: (r) => r.learn?.test.avgCharges ?? NOT_ARRIVED,
  /** 试送的到达率，百分数，取整；试送没送到的趟数 */
  successRate: (r) => (r.learn ? successRate(r.learn.test) : NOT_ARRIVED),
  misses: (r) => (r.learn ? r.learn.test.trips.length - r.learn.test.arrivals : NOT_ARRIVED),
  /** 闯进过禁行区的趟数：试送时的，试跑时的（从头学到现在，带着探索） */
  testZoneTrips: (r) => r.learn?.test.zoneTrips ?? NOT_ARRIVED,
  trainZoneTrips: (r) => r.learn?.trainZoneTrips ?? NOT_ARRIVED,
};

/** 到达率：送到的趟数占试送趟数的百分之几，取整 */
export function successRate(test: TestResult): number {
  return test.trips.length === 0 ? 0 : Math.round((test.arrivals / test.trips.length) * 100);
}

export function isKnownGridMetric(name: string): boolean {
  return name in METRICS;
}

export function gridMetric(name: string, result: GridResult): number {
  const fn = METRICS[name];
  return fn ? fn(result) : Number.NaN;
}

/** 约束：量的是哪个指标，要求它不超过上限（max）还是不低于下限（min） */
const CONSTRAINTS: Record<string, { metric: string; bound: 'max' | 'min' }> = {
  maxSteps: { metric: 'steps', bound: 'max' },
  maxExtraSteps: { metric: 'extraSteps', bound: 'max' },
  /** 给算法出题：让它比最短路多走至少这么多步 */
  minExtraSteps: { metric: 'extraSteps', bound: 'min' },
  maxExpanded: { metric: 'expanded', bound: 'max' },
  /** 给算法出题：让它至少探查这么多格 */
  minExpanded: { metric: 'expanded', bound: 'min' },
  maxCost: { metric: 'cost', bound: 'max' },
  maxExtraCost: { metric: 'extraCost', bound: 'max' },
  /** 给算法出题：让它比最省时的走法至少慢这么多 */
  minExtraCost: { metric: 'extraCost', bound: 'min' },
  maxMistakes: { metric: 'mistakes', bound: 'max' },
  maxBumps: { metric: 'bumps', bound: 'max' },
  maxAvgSteps: { metric: 'avgSteps', bound: 'max' },
  maxAvgBumps: { metric: 'avgBumps', bound: 'max' },
  /** 试送的到达率不低于百分之几。写了它，就不再要求每一趟都送到 */
  minSuccessRate: { metric: 'successRate', bound: 'min' },
  /** 试送时、试跑时闯进禁行区的趟数上限；写 0 就是一趟也不行 */
  maxTestZoneTrips: { metric: 'testZoneTrips', bound: 'max' },
  maxTrainZoneTrips: { metric: 'trainZoneTrips', bound: 'max' },
};

/** 写了这条约束的 learn 任务按到达率算，不要求试送的每一趟都送到 */
export const RATE_CONSTRAINT = 'minSuccessRate';

export function isKnownGridConstraint(type: string): boolean {
  return type in CONSTRAINTS;
}

/** 约束量的是哪个指标、是上限还是下限；界面按它组织文字 */
export function gridConstraintInfo(type: string): { metric: string; bound: 'max' | 'min' } | null {
  return CONSTRAINTS[type] ?? null;
}

export function gridConstraintValue(type: string, result: GridResult): number {
  const info = CONSTRAINTS[type];
  return info ? gridMetric(info.metric, result) : Number.NaN;
}

/** 没有到达终点时固定出现的一条违反 */
export const ARRIVE = 'arrive';

export function checkGridConstraints(result: GridResult, constraints: Constraint[]): Violation[] {
  // learn 玩法里写了到达率的任务：到达率够就行，不要求每一趟都送到
  const byRate = !!result.learn && constraints.some((c) => c.type === RATE_CONSTRAINT);
  if (!result.arrived && !byRate) {
    // learn 玩法：试送的每一趟都要送到
    const test = result.learn?.test;
    return [test ? { type: ARRIVE, value: test.arrivals, limit: test.trips.length } : { type: ARRIVE, value: 0, limit: 1 }];
  }
  const out: Violation[] = [];
  for (const c of constraints) {
    const info = CONSTRAINTS[c.type];
    const value = info ? gridMetric(info.metric, result) : Number.NaN;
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

/** 判定一个任务是否完成。评级只在最后一个任务上给，三项指标都是越小越好。 */
export function judgeGrid(level: GridLevel, task: GridTask, result: GridResult): Verdict {
  if (result.status === 'halted') return { status: 'halted', violations: [] };
  const violations = checkGridConstraints(result, task.pass);
  if (violations.length > 0) return { status: 'fail', violations };
  if (!task.last || !level.rating) return { status: 'pass', violations };
  const rating: Partial<Record<RatingDim, Grade>> = {};
  for (const dim of RATING_DIMS) {
    const target = level.rating[dim];
    if (target) rating[dim] = grade(gridMetric(target.metric, result), target);
  }
  return { status: 'pass', violations, rating };
}

// ---------- 契约 ----------

function inRange(value: number, range: { min?: number; max?: number }): boolean {
  if (range.min !== undefined && !(value >= range.min)) return false;
  if (range.max !== undefined && !(value <= range.max)) return false;
  return true;
}

export function describeGridResult(r: GridResult): string {
  if (r.status === 'halted') return `没有运行（${r.issues.join('、')}）`;
  if (r.learn) {
    const t = r.learn.test;
    const how = r.learn.planned ? '按地图规划' : `试跑 ${r.learn.episodes} 趟`;
    const parts = [`${how}${r.learn.fence ? '（装了护栏）' : ''}`, `送到 ${t.arrivals}/${t.trips.length} 趟`, `平均 ${t.avgSteps} 步`, `平均碰撞 ${t.avgBumps} 次`];
    if (r.learn.hasCharger) parts.push(`平均充电 ${t.avgCharges} 次`);
    if (r.learn.hasZone) parts.push(`闯进禁行区：试跑时 ${r.learn.trainZoneTrips} 趟、试送时 ${t.zoneTrips} 趟`);
    return parts.join('、');
  }
  if (!r.arrived) return `没有到达；探查 ${r.expanded} 格`;
  const parts = [`${r.steps} 步`, `耗时 ${r.cost}`, `探查 ${r.expanded} 格`];
  if (r.shortestSteps !== null) parts.push(`最少 ${r.shortestSteps} 步`);
  if (r.bestCost !== null) parts.push(`最省时 ${r.bestCost}`);
  if (r.mistakes > 0) parts.push(`点错 ${r.mistakes} 次`);
  if (r.bumps > 0) parts.push(`碰撞 ${r.bumps} 次`);
  if (r.walls > 0) parts.push(`障碍 ${r.walls} 个`);
  if (r.oils > 0) parts.push(`倒油污 ${r.oils} 格`);
  return parts.join('、');
}

/** 一份学生的方案写成一句话，报告契约不成立时用 */
function planLabel(plan: GridPlan): string {
  const s = fullStickers(plan.stickers ?? NO_STICKERS);
  const stickers = STICKER_KEYS.filter((k) => s[k] !== 0)
    .map((k) => `${k} ${s[k]}`)
    .join('，');
  return `${stickers || '没贴贴纸'}${plan.fence ? '，装护栏' : ''}，试跑 ${plan.episodes ?? 0} 趟`;
}

/** 一份方案的运行结果是否符合契约里写的预期；不符合时返回原因 */
function unmet(level: GridLevel, task: GridTask, entry: GridContractEntry, result: GridResult): string | null {
  const verdict = judgeGrid(level, task, result);
  const e = entry.expect;
  if (e?.halted !== undefined && (verdict.status === 'halted') !== e.halted) return `预期${e.halted ? '不能运行' : '能运行'}`;
  if (e?.pass !== undefined && (verdict.status === 'pass') !== e.pass) return `预期${e.pass ? '通过' : '不通过'}`;
  for (const type of e?.violates ?? []) {
    if (!verdict.violations.some((v) => v.type === type)) return `预期违反 ${type}`;
  }
  for (const code of e?.issues ?? []) {
    if (!result.issues.includes(code as GridIssueCode)) return `预期的问题 ${code} 没有出现`;
  }
  for (const [dim, want] of Object.entries(e?.rating ?? {})) {
    const got = verdict.rating?.[dim as RatingDim];
    if (got !== want) return `${dim} 的评级是 ${got ?? '（没有）'}，预期是 ${want}`;
  }
  for (const [metric, range] of Object.entries(entry.expectMetric ?? {})) {
    const value = gridMetric(metric, result);
    if (!inRange(value, range)) return `${metric} 为 ${value}，不在要求的范围内`;
  }
  return null;
}

type RunCache = Map<string, GridResult>;

function checkEntry(level: GridLevel, tasks: GridTask[], entry: GridContractEntry, cache: RunCache): ContractOutcome {
  const fail = (detail: string): ContractOutcome => ({ name: entry.name, ok: false, detail });
  const task = tasks.find((t) => t.id === (entry.task ?? MAIN_TASK));
  if (!task) return fail(`没有名为 ${entry.task} 的任务`);
  const planOf = (name: string): GridPlan | null => level.plans[name] ?? null;
  /** 同一份方案在同一张订单上只算一次：every 的几条契约会反复用到同一批方案 */
  const run = (plan: GridPlan): GridResult => {
    const key = `${task.id}|${JSON.stringify(plan)}`;
    let result = cache.get(key);
    if (!result) {
      result = runPlan(task, plan);
      cache.set(key, result);
    }
    return result;
  };

  if (entry.compare) {
    const c = entry.compare;
    const a = planOf(c.a);
    const b = planOf(c.b);
    if (!a || !b) return fail(`没有名为 ${!a ? c.a : c.b} 的预置方案`);
    const ra = run(a);
    const rb = run(b);
    const diff = gridMetric(c.metric, ra) - gridMetric(c.metric, rb);
    const detail = `${c.a}：${describeGridResult(ra)}；${c.b}：${describeGridResult(rb)}`;
    if (!inRange(diff, c.aMinusB)) return fail(`${detail}；${c.metric} 之差为 ${diff}，不在要求的范围内`);
    return { name: entry.name, ok: true, detail };
  }

  if (entry.every) {
    const every = entry.every;
    const plans = studentPlans(task).filter((plan) => matchesEvery(plan, every));
    if (plans.length === 0) return fail('没有一份学生能交上来的方案符合 every 写的条件');
    const bad: string[] = [];
    for (const plan of plans) {
      const result = run(plan);
      const why = unmet(level, task, entry, result);
      if (why) bad.push(`${planLabel(plan)}（${describeGridResult(result)}；${why}）`);
    }
    if (bad.length > 0) return fail(`${plans.length} 份方案里有 ${bad.length} 份不符合：${bad.slice(0, 3).join('；')}${bad.length > 3 ? '；……' : ''}`);
    return { name: entry.name, ok: true, detail: `${plans.length} 份方案都符合` };
  }

  if (!entry.plan) return fail('契约没有指定预置方案');
  const plan = planOf(entry.plan);
  if (!plan) return fail(`没有名为 ${entry.plan} 的预置方案`);
  const result = run(plan);
  const where = describeGridResult(result);
  const why = unmet(level, task, entry, result);
  return why ? fail(`${where}；${why}`) : { name: entry.name, ok: true, detail: where };
}

/** 逐条检查关卡契约 */
export function checkGridContract(level: GridLevel): ContractOutcome[] {
  let tasks: GridTask[];
  try {
    tasks = gridTasks(level);
  } catch (err) {
    return [{ name: '地图', ok: false, detail: err instanceof Error ? err.message : String(err) }];
  }
  const cache: RunCache = new Map();
  return level.contract.map((entry) => checkEntry(level, tasks, entry, cache));
}
