import { enterCost, inMap, neighbors, passable, stepFrom, type Cell, type GridMap, type Move } from './map';
import { stepDistances, type ChipType, type OpenItem } from './search';

/**
 * 由学生亲手完成的几种任务：
 * - 手动驾驶（第 1 关）：用方向键把 AGV 开到终点。
 * - 当一回算法（第 2 关）：按“铺开找”的规矩，依次点出下一个该探查的格子。
 * - 接手几步（第 3 关起）：芯片找路找到一半停下，学生按这种芯片的规矩替它点几格。
 */

// ---------- 手动驾驶 ----------

export interface DriveResult {
  /** 依次经过的格子，起点在内 */
  path: Cell[];
  /** 走了几格。撞上货架或边界的那一下不算 */
  steps: number;
  /** 路上花的时间 */
  cost: number;
  /** 撞了几次 */
  bumps: number;
  arrived: boolean;
}

/**
 * 按一串方向（例如 "RRDD"）开车。
 * 撞上货架或边界时原地不动，记一次碰撞；到达终点后，后面的方向不再执行。
 */
export function driveRoute(map: GridMap, route: string): DriveResult {
  const path: Cell[] = [map.start];
  let at = map.start;
  let cost = 0;
  let bumps = 0;
  for (const ch of route) {
    if (at === map.goal) break;
    const next = stepFrom(map, at, ch as Move);
    if (next === null) {
      bumps++;
      continue;
    }
    at = next;
    cost += enterCost(map, at);
    path.push(at);
  }
  return { path, steps: path.length - 1, cost, bumps, arrived: at === map.goal };
}

// ---------- 当一回算法 ----------

export type PickError =
  /** 点的是货架，或者在地图外面 */
  | 'wall'
  /** 这一格已经探查过了 */
  | 'already'
  /** 这一格还没有被发现：它不挨着任何探查过的格子 */
  | 'undiscovered'
  /** 还有离起点更近的格子没探查 */
  | 'tooFar';

export type PickCheck =
  | { ok: true; /** 点中的是终点，任务完成 */ done: boolean }
  | {
      ok: false;
      error: PickError;
      /** tooFar 时：点的这一格离起点几步 */
      depth?: number;
      /** tooFar 时：名单里最近的格子离起点几步 */
      nearest?: number;
    };

/**
 * 待探查名单：已经被发现、还没有探查的格子。
 * 一开始名单里只有起点；探查一个格子，它的邻格就被发现了。
 */
export function frontierOf(map: GridMap, explored: ReadonlySet<Cell>): Cell[] {
  if (explored.size === 0) return [map.start];
  const out = new Set<Cell>();
  for (const cell of explored) {
    for (const next of neighbors(map, cell)) if (!explored.has(next)) out.add(next);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * 按“铺开找”的规矩，现在可以点哪些格子：名单里离起点最近的那一批。
 * 同样近的格子先点哪个都算对——队列里它们本来就挨在一起，先后只取决于查看邻格的顺序。
 */
export function validPicks(map: GridMap, explored: ReadonlySet<Cell>, dist: Int32Array = stepDistances(map)): Cell[] {
  const frontier = frontierOf(map, explored);
  if (frontier.length === 0) return [];
  const nearest = Math.min(...frontier.map((c) => dist[c]));
  return frontier.filter((c) => dist[c] === nearest);
}

export function checkPick(
  map: GridMap,
  explored: ReadonlySet<Cell>,
  cell: Cell,
  dist: Int32Array = stepDistances(map),
): PickCheck {
  if (!inMap(map, cell) || !passable(map, cell)) return { ok: false, error: 'wall' };
  if (explored.has(cell)) return { ok: false, error: 'already' };
  const frontier = frontierOf(map, explored);
  if (!frontier.includes(cell)) return { ok: false, error: 'undiscovered' };
  const nearest = Math.min(...frontier.map((c) => dist[c]));
  if (dist[cell] > nearest) return { ok: false, error: 'tooFar', depth: dist[cell], nearest };
  return { ok: true, done: cell === map.goal };
}

export interface TraceResult {
  /** 点对的格子，按先后 */
  explored: Cell[];
  /** 点错的次数 */
  mistakes: number;
  /** 每次点错的位置和原因 */
  errors: { index: number; cell: Cell; error: PickError }[];
  /** 有没有点到终点 */
  arrived: boolean;
}

/** 把学生点过的格子从头走一遍：点错的记一次错，不算数；点到终点后结束 */
export function tracePicks(map: GridMap, picks: readonly Cell[]): TraceResult {
  const dist = stepDistances(map);
  const done = new Set<Cell>();
  const explored: Cell[] = [];
  const errors: TraceResult['errors'] = [];
  let arrived = false;
  picks.forEach((cell, index) => {
    if (arrived) return;
    const check = checkPick(map, done, cell, dist);
    if (!check.ok) {
      errors.push({ index, cell, error: check.error });
      return;
    }
    done.add(cell);
    explored.push(cell);
    arrived = check.done;
  });
  return { explored, mistakes: errors.length, errors, arrived };
}

// ---------- 接手几步 ----------

/** 订单上写的接手：回放放过 after 步之后停下，学生替芯片点 picks 格 */
export interface Handover {
  after: number;
  picks: number;
}

/**
 * 这一次运行里学生接手的是第几步到第几步（from 在内，to 不在内，从 0 数）。
 * 探查的步数不够接手完再留下至少一步时不接手：最后一步是终点，留给芯片自己走到。
 */
export function handoverRange(handover: Handover | null, traceLength: number): { from: number; to: number } | null {
  if (!handover) return null;
  const to = handover.after + handover.picks;
  return to < traceLength ? { from: handover.after, to } : null;
}

/** 名单里的一项排在第几档：数小的先取 */
function rankOf(type: ChipType, item: OpenItem): number {
  // 铺开找：离起点近的先取；同样近的在队列里挨在一起，先后只取决于查看邻格的顺序
  if (type === 'bfs') return item.d;
  // 走到黑：最晚放进去的先取，没有并列
  if (type === 'dfs') return -item.seq;
  return type === 'astar' ? item.g + item.h : item.h;
}

/**
 * 按这种芯片的规矩，名单里现在可以取哪几格：排在最前面的那一档。
 * open 是 search 记下的名单（已经按取的先后排好），所以第一项总在里面，它就是芯片自己取的那一格。
 */
export function nextChoices(type: ChipType, open: readonly OpenItem[]): Cell[] {
  if (open.length === 0) return [];
  const best = rankOf(type, open[0]);
  return open.filter((item) => rankOf(type, item) === best).map((item) => item.cell);
}

export type NextError =
  /** 点的是货架，或者在地图外面 */
  | 'wall'
  /** 这一格已经探查过了 */
  | 'already'
  /** 这一格不在名单里 */
  | 'notListed'
  /** 在名单里，但按这种芯片的规矩还轮不到它 */
  | 'notFirst';

export type NextCheck =
  | { ok: true; /** 点的正好是芯片自己取的那一格；false 表示点的是和它并列的另一格 */ exact: boolean }
  | {
      ok: false;
      error: NextError;
      type: ChipType;
      /** notFirst 时：点的这一项，和名单里排在最前面的那一项 */
      picked?: OpenItem;
      first?: OpenItem;
    };

/** 接手时学生点的这一格对不对 */
export function checkNext(map: GridMap, type: ChipType, open: readonly OpenItem[], explored: ReadonlySet<Cell>, cell: Cell): NextCheck {
  if (!inMap(map, cell) || !passable(map, cell)) return { ok: false, error: 'wall', type };
  if (explored.has(cell)) return { ok: false, error: 'already', type };
  const picked = open.find((item) => item.cell === cell);
  if (!picked) return { ok: false, error: 'notListed', type };
  if (!nextChoices(type, open).includes(cell)) return { ok: false, error: 'notFirst', type, picked, first: open[0] };
  return { ok: true, exact: open[0].cell === cell };
}
