import { enterCost, manhattan, neighbors, type Cell, type GridMap } from './map';

/**
 * 四种导航芯片，同一套口径：
 *
 * - “探查”一个格子：把它从待探查名单里取出来，查看它的邻格。探查格数把起点和终点都算在内。
 * - 取出终点时搜索结束。四种芯片都在“取出时”判断是否到达，不在“发现时”判断。
 * - 每个格子最多探查一次。
 * - 查看邻格的顺序固定为上、右、下、左。
 * - 路径步数是走了几格；路径耗时是开进每一格所花时间之和（空地 1，油污按地图的设定）。
 *
 * | 芯片   | 待探查名单里先取谁                                   |
 * | ------ | ---------------------------------------------------- |
 * | bfs    | 最早放进去的（队列）                                 |
 * | dfs    | 最晚放进去的（栈）；效果等同于“先一路走到底，走不通再退回” |
 * | greedy | 估计离终点最近的；并列时取先放进去的                 |
 * | astar  | 已花时间加估计剩余时间最小的；并列时取估计剩余时间小的，再取先放进去的 |
 */

export type ChipType = 'bfs' | 'dfs' | 'greedy' | 'astar';

export const CHIP_TYPES: readonly ChipType[] = ['bfs', 'dfs', 'greedy', 'astar'];

/**
 * 估计“从这一格到终点还要多久”的办法：
 * - zero         不估计，一律当作 0。
 * - manhattan    横竖相差的格数，每格按 1 算。真实耗时不会比它少，所以它不会估过头。
 * - manhattanOil 横竖相差的格数，每格都按油污算。地上大部分不是油污，所以它会估过头。
 */
export type HeuristicName = 'zero' | 'manhattan' | 'manhattanOil';

export const HEURISTIC_NAMES: readonly HeuristicName[] = ['zero', 'manhattan', 'manhattanOil'];

export interface Chip {
  type: ChipType;
  /** 只有 greedy 和 astar 用得上；不写时是 manhattan */
  heuristic?: HeuristicName;
}

export function heuristicOf(chip: Chip): HeuristicName {
  return chip.type === 'greedy' || chip.type === 'astar' ? (chip.heuristic ?? 'manhattan') : 'zero';
}

export function estimate(map: GridMap, name: HeuristicName, cell: Cell): number {
  if (name === 'zero') return 0;
  const d = manhattan(map, cell, map.goal);
  return name === 'manhattanOil' ? d * map.oilCost : d;
}

/** 待探查名单里的一项 */
export interface OpenItem {
  cell: Cell;
  /** 到这一格已经花的时间 */
  g: number;
  /** 估计从这一格到终点还要花的时间 */
  h: number;
  /** 沿着找到它的那条路，从起点走到这一格要几步 */
  d: number;
  /** 放进名单的先后 */
  seq: number;
}

export interface SearchStep {
  /** 这一步探查的格子 */
  cell: Cell;
  /** 到这一格已经花的时间 */
  g: number;
  /** 估计从这一格到终点还要花的时间 */
  h: number;
  /** 这一步新发现的格子，按上、右、下、左的顺序 */
  found: Cell[];
  /**
   * 取这一格之前名单的样子，按这种芯片取的先后排：排在最前面的就是这一步探查的格子。
   * 已经探查过的格子和被顶替的旧记录不在里面。只有 search 的 open 选项打开时才有。
   */
  open?: OpenItem[];
}

export interface SearchOptions {
  /** 每一步都记下名单的样子：回放时画名单、让学生接手几步时用 */
  open?: boolean;
}

export interface SearchResult {
  chip: Chip;
  /** 有没有找到去终点的路 */
  found: boolean;
  /** 从起点到终点的格子，两端都在内；没找到时为空 */
  path: Cell[];
  /** 路径步数 */
  steps: number;
  /** 路径耗时 */
  cost: number;
  /** 探查格数 */
  expanded: number;
  /** 逐步的探查过程，界面按它回放 */
  trace: SearchStep[];
}

interface Entry {
  cell: Cell;
  g: number;
  h: number;
  /** 从起点沿这条路走到这里要几步 */
  d: number;
  parent: Cell;
  /** 放进名单的先后 */
  seq: number;
}

/** 两项谁先取：负数是 a 先。与 pick 的规矩相同 */
function takenBefore(a: Entry, b: Entry, type: ChipType): number {
  if (type === 'bfs') return a.seq - b.seq;
  if (type === 'dfs') return b.seq - a.seq;
  const ka = type === 'astar' ? a.g + a.h : a.h;
  const kb = type === 'astar' ? b.g + b.h : b.h;
  return ka - kb || a.h - b.h || a.seq - b.seq;
}

/**
 * 名单现在的样子：去掉已经探查过的格子；同一格有几条记录时只留会先被取到的那一条。
 * 按取的先后排。
 */
function snapshot(open: readonly Entry[], explored: Uint8Array, type: ChipType): OpenItem[] {
  const first = new Map<Cell, Entry>();
  for (const entry of open) {
    if (explored[entry.cell]) continue;
    const seen = first.get(entry.cell);
    if (!seen || takenBefore(entry, seen, type) < 0) first.set(entry.cell, entry);
  }
  return [...first.values()].sort((a, b) => takenBefore(a, b, type)).map(({ cell, g, h, d, seq }) => ({ cell, g, h, d, seq }));
}

/** 名单里下一个该取谁：返回下标 */
function pick(open: Entry[], type: ChipType): number {
  if (type === 'bfs') return 0;
  if (type === 'dfs') return open.length - 1;
  let best = 0;
  for (let i = 1; i < open.length; i++) {
    const a = open[i];
    const b = open[best];
    const ka = type === 'astar' ? a.g + a.h : a.h;
    const kb = type === 'astar' ? b.g + b.h : b.h;
    if (ka < kb || (ka === kb && (a.h < b.h || (a.h === b.h && a.seq < b.seq)))) best = i;
  }
  return best;
}

export function search(map: GridMap, chip: Chip, options: SearchOptions = {}): SearchResult {
  const type = chip.type;
  const hName = heuristicOf(chip);
  const size = map.terrain.length;
  const explored = new Uint8Array(size);
  const discovered = new Uint8Array(size);
  const bestG = new Array<number>(size).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(size).fill(-1);
  const trace: SearchStep[] = [];

  let seq = 0;
  const open: Entry[] = [{ cell: map.start, g: 0, h: estimate(map, hName, map.start), d: 0, parent: -1, seq: seq++ }];
  discovered[map.start] = 1;
  bestG[map.start] = 0;
  let goalG = -1;

  while (open.length > 0) {
    const at = pick(open, type);
    // 名单里可能有同一格的旧记录（dfs 会重复放入；astar 找到更省时的走法后会再放一次）
    if (explored[open[at].cell]) {
      open.splice(at, 1);
      continue;
    }
    const listed = options.open ? snapshot(open, explored, type) : undefined;
    const [entry] = open.splice(at, 1);
    explored[entry.cell] = 1;
    parent[entry.cell] = entry.parent;
    const step: SearchStep = { cell: entry.cell, g: entry.g, h: entry.h, found: [], ...(listed ? { open: listed } : {}) };
    trace.push(step);
    if (entry.cell === map.goal) {
      goalG = entry.g;
      break;
    }

    const around = neighbors(map, entry.cell);
    // dfs 取最晚放进去的，所以倒着放，取出来才是上、右、下、左的顺序
    const order = type === 'dfs' ? around.slice().reverse() : around;
    for (const next of order) {
      if (explored[next]) continue;
      const g = entry.g + enterCost(map, next);
      if (type === 'bfs' || type === 'greedy') {
        if (discovered[next]) continue;
      } else if (type === 'astar') {
        if (!(g < bestG[next])) continue;
      }
      if (g < bestG[next]) bestG[next] = g;
      open.push({ cell: next, g, h: estimate(map, hName, next), d: entry.d + 1, parent: entry.cell, seq: seq++ });
      if (!discovered[next]) {
        discovered[next] = 1;
        step.found.push(next);
      }
    }
    if (type === 'dfs') step.found.reverse();
  }

  const path: Cell[] = [];
  if (goalG >= 0) {
    for (let cell = map.goal; cell !== -1; cell = parent[cell]) path.push(cell);
    path.reverse();
  }
  return {
    chip: { type, ...(type === 'greedy' || type === 'astar' ? { heuristic: hName } : {}) },
    found: goalG >= 0,
    path,
    steps: Math.max(0, path.length - 1),
    cost: Math.max(0, goalG),
    expanded: trace.length,
    trace,
  };
}

/** 从起点到每一格最少要走几步；到不了的格子是 -1 */
export function stepDistances(map: GridMap): Int32Array {
  const dist = new Int32Array(map.terrain.length).fill(-1);
  dist[map.start] = 0;
  const queue: Cell[] = [map.start];
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighbors(map, queue[i])) {
      if (dist[next] >= 0) continue;
      dist[next] = dist[queue[i]] + 1;
      queue.push(next);
    }
  }
  return dist;
}

/** 到终点最少要走几步；到不了时为 null */
export function shortestSteps(map: GridMap): number | null {
  const d = stepDistances(map)[map.goal];
  return d >= 0 ? d : null;
}

/** 到终点最少要花多少时间；到不了时为 null */
export function bestCost(map: GridMap): number | null {
  const result = search(map, { type: 'astar', heuristic: 'zero' });
  return result.found ? result.cost : null;
}
