/**
 * 物流区的地面：一张方格地图。
 *
 * 关卡 JSON 里把地图写成几行文字，一个字符一格：
 *   .  空地      #  货架（不能通过）      ~  油污（能通过，但更费时）
 *   S  AGV 的起点                         G  终点（装配线）
 *
 * 格子用一个整数编号：编号 = 行号 × 宽度 + 列号，左上角是 0。
 */

export type Cell = number;

export type Terrain = 'floor' | 'wall' | 'oil';

export interface GridMap {
  width: number;
  height: number;
  /** 按格子编号排列 */
  terrain: Terrain[];
  start: Cell;
  goal: Cell;
  /** 开进一格油污要花的时间；开进空地是 1 */
  oilCost: number;
}

export type Move = 'U' | 'R' | 'D' | 'L';

/**
 * 四个方向。这个顺序就是所有芯片查看邻格的顺序：上、右、下、左。
 * 并列时谁先谁后由它决定，所以它是算法约定的一部分，不能随意改。
 */
export const MOVES: readonly { move: Move; dx: number; dy: number; name: string }[] = [
  { move: 'U', dx: 0, dy: -1, name: '上' },
  { move: 'R', dx: 1, dy: 0, name: '右' },
  { move: 'D', dx: 0, dy: 1, name: '下' },
  { move: 'L', dx: -1, dy: 0, name: '左' },
];

const TERRAIN_OF: Record<string, Terrain> = { '.': 'floor', '#': 'wall', '~': 'oil', S: 'floor', G: 'floor' };
const CHAR_OF: Record<Terrain, string> = { floor: '.', wall: '#', oil: '~' };

/** 把几行文字读成地图。写得不对时抛出异常，说明哪里不对。 */
export function parseMap(rows: readonly string[], oilCost = 3): GridMap {
  if (rows.length === 0) throw new Error('地图是空的');
  const width = rows[0].length;
  if (width === 0) throw new Error('地图的第 1 行是空的');
  const terrain: Terrain[] = [];
  let start = -1;
  let goal = -1;
  rows.forEach((row, y) => {
    if (row.length !== width) throw new Error(`地图的第 ${y + 1} 行有 ${row.length} 格，第 1 行有 ${width} 格`);
    for (let x = 0; x < width; x++) {
      const ch = row[x];
      const kind = TERRAIN_OF[ch];
      if (!kind) throw new Error(`地图的第 ${y + 1} 行第 ${x + 1} 格是“${ch}”，不认识这个字符`);
      if (ch === 'S') {
        if (start >= 0) throw new Error('地图上有不止一个起点 S');
        start = terrain.length;
      }
      if (ch === 'G') {
        if (goal >= 0) throw new Error('地图上有不止一个终点 G');
        goal = terrain.length;
      }
      terrain.push(kind);
    }
  });
  if (start < 0) throw new Error('地图上没有起点 S');
  if (goal < 0) throw new Error('地图上没有终点 G');
  if (!Number.isInteger(oilCost) || oilCost < 1) throw new Error('油污的耗时必须是不小于 1 的整数');
  return { width, height: rows.length, terrain, start, goal, oilCost };
}

/** 把地图写回几行文字 */
export function mapRows(map: GridMap): string[] {
  const rows: string[] = [];
  for (let y = 0; y < map.height; y++) {
    let row = '';
    for (let x = 0; x < map.width; x++) {
      const cell = y * map.width + x;
      row += cell === map.start ? 'S' : cell === map.goal ? 'G' : CHAR_OF[map.terrain[cell]];
    }
    rows.push(row);
  }
  return rows;
}

export function cellAt(map: GridMap, x: number, y: number): Cell | null {
  return x >= 0 && y >= 0 && x < map.width && y < map.height ? y * map.width + x : null;
}

export function xyOf(map: GridMap, cell: Cell): { x: number; y: number } {
  return { x: cell % map.width, y: Math.floor(cell / map.width) };
}

export function inMap(map: GridMap, cell: Cell): boolean {
  return Number.isInteger(cell) && cell >= 0 && cell < map.terrain.length;
}

export function passable(map: GridMap, cell: Cell): boolean {
  return inMap(map, cell) && map.terrain[cell] !== 'wall';
}

/** 朝一个方向走一格会到哪里；出界或撞上货架时返回 null */
export function stepFrom(map: GridMap, cell: Cell, move: Move): Cell | null {
  const dir = MOVES.find((m) => m.move === move)!;
  const { x, y } = xyOf(map, cell);
  const next = cellAt(map, x + dir.dx, y + dir.dy);
  return next !== null && passable(map, next) ? next : null;
}

/** 能走到的邻格，按上、右、下、左的顺序 */
export function neighbors(map: GridMap, cell: Cell): Cell[] {
  const out: Cell[] = [];
  for (const { move } of MOVES) {
    const next = stepFrom(map, cell, move);
    if (next !== null) out.push(next);
  }
  return out;
}

/** 开进这一格要花的时间 */
export function enterCost(map: GridMap, cell: Cell): number {
  return map.terrain[cell] === 'oil' ? map.oilCost : 1;
}

/** 横向和纵向相差的格数之和，不管中间有没有货架 */
export function manhattan(map: GridMap, a: Cell, b: Cell): number {
  const p = xyOf(map, a);
  const q = xyOf(map, b);
  return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
}

/** 从一格到相邻的另一格是朝哪个方向；不相邻时返回 null */
export function moveBetween(map: GridMap, from: Cell, to: Cell): Move | null {
  const p = xyOf(map, from);
  const q = xyOf(map, to);
  return MOVES.find((m) => p.x + m.dx === q.x && p.y + m.dy === q.y)?.move ?? null;
}

/** 把一条路径（一串格子）写成一串方向，例如 "RRDD" */
export function routeOf(map: GridMap, path: readonly Cell[]): string {
  let route = '';
  for (let i = 1; i < path.length; i++) route += moveBetween(map, path[i - 1], path[i]) ?? '';
  return route;
}

export type WallIssue =
  /** 超过了允许摆放的数量 */
  | 'tooManyWalls'
  /** 摆在了地图外面、起点或终点上、已有的货架上，或者同一格摆了两次 */
  | 'badWall';

/** 检查学生加的障碍能不能摆 */
export function wallIssues(map: GridMap, walls: readonly Cell[], maxWalls: number): WallIssue[] {
  const issues: WallIssue[] = [];
  if (walls.length > maxWalls) issues.push('tooManyWalls');
  const seen = new Set<Cell>();
  for (const cell of walls) {
    const bad = !inMap(map, cell) || cell === map.start || cell === map.goal || map.terrain[cell] === 'wall' || seen.has(cell);
    seen.add(cell);
    if (bad) {
      issues.push('badWall');
      break;
    }
  }
  return issues;
}

/** 在地图上加几个障碍，得到一张新地图。不检查能不能摆，先用 wallIssues 检查。 */
export function withWalls(map: GridMap, walls: readonly Cell[]): GridMap {
  if (walls.length === 0) return map;
  const terrain = map.terrain.slice();
  for (const cell of walls) if (inMap(map, cell)) terrain[cell] = 'wall';
  return { ...map, terrain };
}

export type OilIssue =
  /** 超过了允许倒的格数 */
  | 'tooManyOils'
  /** 倒在了地图外面、起点或终点上、货架或障碍上、本来就有油污的格子上，或者同一格倒了两次 */
  | 'badOil';

/** 检查学生倒的油污能不能倒。map 是已经加上学生障碍的地图 */
export function oilIssues(map: GridMap, oils: readonly Cell[], maxOils: number): OilIssue[] {
  const issues: OilIssue[] = [];
  if (oils.length > maxOils) issues.push('tooManyOils');
  const seen = new Set<Cell>();
  for (const cell of oils) {
    const bad = !inMap(map, cell) || cell === map.start || cell === map.goal || map.terrain[cell] !== 'floor' || seen.has(cell);
    seen.add(cell);
    if (bad) {
      issues.push('badOil');
      break;
    }
  }
  return issues;
}

/** 在地图上倒几格油污，得到一张新地图。不检查能不能倒，先用 oilIssues 检查。 */
export function withOil(map: GridMap, oils: readonly Cell[]): GridMap {
  if (oils.length === 0) return map;
  const terrain = map.terrain.slice();
  for (const cell of oils) if (inMap(map, cell) && terrain[cell] === 'floor') terrain[cell] = 'oil';
  return { ...map, terrain };
}
