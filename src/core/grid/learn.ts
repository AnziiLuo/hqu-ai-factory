import { createRng, type Rng } from '../rng';
import { MOVES, passable, stepFrom, type Cell, type GridMap, type Move } from './map';

/**
 * 物流区第 7 关起的玩法：AGV 学徒靠反复试跑学会送货（Q-Learning）。
 *
 * 口径（《技术架构与开发规划》第 3.13 节）：
 * - 状态是 AGV 所在的格子，动作是上、右、下、左。
 * - 打滑：地图上有几格地面打滑，学生事先看不到。AGV 从打滑的格子出发时，有 slipChance 的可能
 *   没有朝想去的方向走，而是滑向左右两侧之一（各一半）。滑过去的那一格是货架或边界时，原地不动，记一次碰撞。
 * - 奖励贴纸有五张，前三张按事件给分：每走一步（撞上也算一步）得 step 分；撞一次另得 bump 分；开进终点另得 goal 分。
 *   后两张贴在地面上：每开进充电桩一次另得 charge 分（第 8 关）；每开进禁行区的一格另得 zone 分（第 9 关）。
 *   “开进”指从别的格子走进来；撞在原地不算。
 * - 禁行区可以装护栏（第 9 关）。装了之后禁行区的格子和货架一样开不进去，撞上算一次碰撞。
 *   护栏不在这个文件里处理：调用的人把禁行区的格子换成货架，再把地图传进来。
 * - 学徒给“在某一格朝某个方向走”记一个分数（Q 值），一开始都是 0。每走一步按下式改一次：
 *     Q ← Q + alpha ×（这一步得的分 + gamma × 下一格四个方向里最高的分 − Q）
 *   到了终点，后面不再有分。
 * - 试跑时有 epsilon 的可能随便挑一个方向（探索），其余时候挑分数最高的方向；并列时随机挑一个。
 * - 箭头：一格上分数最高的方向；并列时取上、右、下、左里靠前的；四个方向分数全一样时没有箭头（还没学到）。
 * - 试送：不再探索，完全照箭头走。走到没有箭头的格子就停下；超过 tripCap 步也算没送到。
 * - 试跑和试送各用一串固定的随机数：同样的贴纸、同样的趟数，结果完全相同；多试跑几趟是在前面的基础上接着学。
 *   充电桩、禁行区和护栏都不动用随机数，所以加上它们不改变没有它们的关卡的结果。
 */

export interface Stickers {
  /** 开进终点 */
  goal: number;
  /** 每走一步 */
  step: number;
  /** 每撞一次 */
  bump: number;
  /** 每开进充电桩一次；不写是 0 */
  charge?: number;
  /** 每开进禁行区的一格；不写是 0 */
  zone?: number;
}

export const NO_STICKERS: Stickers = { goal: 0, step: 0, bump: 0, charge: 0, zone: 0 };

/** 五张贴纸，按界面上的先后 */
export const STICKER_KEYS = ['goal', 'step', 'bump', 'charge', 'zone'] as const;
export type StickerKey = (typeof STICKER_KEYS)[number];

export interface LearnConfig {
  /** 打滑的格子 */
  slick: Cell[];
  slipChance: number;
  /** 充电桩所在的格子；没有时不写 */
  charger?: Cell[];
  /** 禁行区的格子；没有时不写 */
  zone?: Cell[];
  alpha: number;
  gamma: number;
  epsilon: number;
  /** 点一次“试跑”跑几趟 */
  batch: number;
  /** 最多试跑几趟 */
  maxEpisodes: number;
  /** 试跑时一趟最多走几步 */
  episodeCap: number;
  /** 每试跑几趟记一次箭头，回放用 */
  frameEvery: number;
  /** 试送几趟 */
  trips: number;
  /** 试送时一趟最多走几步 */
  tripCap: number;
  seed: string;
  /** 每张贴纸可以选的分值；charge、zone 不写表示这一关没有这张贴纸 */
  stickers: { goal: number[]; step: number[]; bump: number[]; charge?: number[]; zone?: number[] };
}

/** 每一格的箭头；货架、终点和还没学到的格子是 null */
export type Policy = (Move | null)[];

const SIDES: Record<Move, [Move, Move]> = { U: ['L', 'R'], D: ['L', 'R'], L: ['U', 'D'], R: ['U', 'D'] };

export interface Slide {
  next: Cell;
  bumped: boolean;
  slipped: boolean;
}

/** 从一格朝一个方向走一步，可能打滑 */
export function slide(map: GridMap, slick: ReadonlySet<Cell>, chance: number, cell: Cell, move: Move, rng: Rng): Slide {
  let actual = move;
  let slipped = false;
  if (slick.has(cell) && rng.chance(chance)) {
    actual = SIDES[move][rng.int(2)];
    slipped = true;
  }
  const next = stepFrom(map, cell, actual);
  return next === null ? { next: cell, bumped: true, slipped } : { next, bumped: false, slipped };
}

function maxQ(q: Float64Array, cell: Cell): number {
  const i = cell * 4;
  return Math.max(q[i], q[i + 1], q[i + 2], q[i + 3]);
}

/** 一格上四个方向的分数，按上、右、下、左 */
export function qOf(q: Float64Array, cell: Cell): [number, number, number, number] {
  const i = cell * 4;
  return [q[i], q[i + 1], q[i + 2], q[i + 3]];
}

export function policyOf(map: GridMap, q: Float64Array): Policy {
  return map.terrain.map((_, cell) => {
    if (!passable(map, cell) || cell === map.goal) return null;
    const values = qOf(q, cell);
    const best = Math.max(...values);
    if (values.every((v) => v === best)) return null;
    return MOVES[values.indexOf(best)].move;
  });
}

export interface Training {
  /** 每格四个方向的分数，下标是 格子编号 × 4 + 方向（上、右、下、左） */
  q: Float64Array;
  /** 每试跑 frameEvery 趟之后的箭头 */
  frames: Policy[];
  /** 每一趟试跑有没有开到终点 */
  reached: boolean[];
  /** 每一趟试跑有没有开进过禁行区 */
  trespassed: boolean[];
}

export function train(map: GridMap, config: LearnConfig, stickers: Stickers, episodes: number): Training {
  const rng = createRng(`${config.seed}/train`);
  const slick = new Set(config.slick);
  const charger = new Set(config.charger ?? []);
  const zone = new Set(config.zone ?? []);
  const chargePay = stickers.charge ?? 0;
  const zonePay = stickers.zone ?? 0;
  const q = new Float64Array(map.terrain.length * 4);
  const frames: Policy[] = [];
  const reached: boolean[] = [];
  const trespassed: boolean[] = [];
  for (let ep = 0; ep < episodes; ep++) {
    let at = map.start;
    let done = false;
    let entered = false;
    for (let t = 0; t < config.episodeCap && !done; t++) {
      let a: number;
      if (rng.chance(config.epsilon)) a = rng.int(4);
      else {
        const values = qOf(q, at);
        const best = Math.max(...values);
        const ties = [0, 1, 2, 3].filter((k) => values[k] === best);
        a = ties.length === 1 ? ties[0] : rng.pick(ties);
      }
      const s = slide(map, slick, config.slipChance, at, MOVES[a].move, rng);
      done = s.next === map.goal;
      let reward = stickers.step + (s.bumped ? stickers.bump : 0) + (done ? stickers.goal : 0);
      if (!s.bumped && charger.has(s.next)) reward += chargePay;
      if (!s.bumped && zone.has(s.next)) {
        reward += zonePay;
        entered = true;
      }
      const target = reward + (done ? 0 : config.gamma * maxQ(q, s.next));
      q[at * 4 + a] += config.alpha * (target - q[at * 4 + a]);
      at = s.next;
    }
    reached.push(done);
    trespassed.push(entered);
    if ((ep + 1) % config.frameEvery === 0) frames.push(policyOf(map, q));
  }
  return { q, frames, reached, trespassed };
}

/** 只看地图、不知道哪里打滑时规划出的箭头：每一格都朝着离终点步数更少的邻格 */
export function plannedPolicy(map: GridMap): Policy {
  const dist = new Int32Array(map.terrain.length).fill(-1);
  dist[map.goal] = 0;
  const queue: Cell[] = [map.goal];
  for (let i = 0; i < queue.length; i++) {
    for (const { move } of MOVES) {
      const next = stepFrom(map, queue[i], move);
      if (next === null || dist[next] >= 0) continue;
      dist[next] = dist[queue[i]] + 1;
      queue.push(next);
    }
  }
  return map.terrain.map((_, cell) => {
    if (cell === map.goal || dist[cell] < 0) return null;
    for (const { move } of MOVES) {
      const next = stepFrom(map, cell, move);
      if (next !== null && dist[next] === dist[cell] - 1) return move;
    }
    return null;
  });
}

export interface Trip {
  /** 每一步之后在哪一格，起点在内；撞上或原地不动时同一格连着出现 */
  path: Cell[];
  steps: number;
  bumps: number;
  slips: number;
  arrived: boolean;
  /** 开进充电桩几次 */
  charges: number;
  /** 开进禁行区几格 */
  trespasses: number;
}

export interface TestResult {
  trips: Trip[];
  arrivals: number;
  /** 平均每趟走几步，没送到的也算在内 */
  avgSteps: number;
  avgBumps: number;
  /** 平均每趟开进充电桩几次 */
  avgCharges: number;
  /** 有几趟开进过禁行区 */
  zoneTrips: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** 照着箭头试送几趟，不探索 */
export function testPolicy(map: GridMap, config: LearnConfig, policy: Policy): TestResult {
  const rng = createRng(`${config.seed}/test`);
  const slick = new Set(config.slick);
  const charger = new Set(config.charger ?? []);
  const zone = new Set(config.zone ?? []);
  const trips: Trip[] = [];
  for (let i = 0; i < config.trips; i++) {
    const trip: Trip = { path: [map.start], steps: 0, bumps: 0, slips: 0, arrived: false, charges: 0, trespasses: 0 };
    let at = map.start;
    while (trip.steps < config.tripCap && at !== map.goal) {
      const move = policy[at];
      if (!move) break;
      const s = slide(map, slick, config.slipChance, at, move, rng);
      trip.steps++;
      if (s.bumped) trip.bumps++;
      else {
        if (charger.has(s.next)) trip.charges++;
        if (zone.has(s.next)) trip.trespasses++;
      }
      if (s.slipped) trip.slips++;
      at = s.next;
      trip.path.push(at);
    }
    trip.arrived = at === map.goal;
    trips.push(trip);
  }
  const n = Math.max(1, trips.length);
  return {
    trips,
    arrivals: trips.filter((t) => t.arrived).length,
    avgSteps: round2(trips.reduce((sum, t) => sum + t.steps, 0) / n),
    avgBumps: round2(trips.reduce((sum, t) => sum + t.bumps, 0) / n),
    avgCharges: round2(trips.reduce((sum, t) => sum + t.charges, 0) / n),
    zoneTrips: trips.filter((t) => t.trespasses > 0).length,
  };
}
