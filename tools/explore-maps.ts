/**
 * 物流区定地图时用的探索脚本，不进入 package.json。
 *
 * 用法：
 *   npx tsx tools/explore-maps.ts show <关卡编号>      打印一关每个任务上各种芯片的结果
 *   npx tsx tools/explore-maps.ts trap <关卡编号> <任务> [障碍数]
 *                                                       在一个任务的地图上找障碍的摆法，让“直奔目标”多走尽量多的步数
 *   npx tsx tools/explore-maps.ts screen [张数]         随机摆货架，统计有多大比例的地图能同时难住三种旧芯片（第 5 关用）
 */
import {
  createRng,
  gridTasks,
  mapRows,
  parseGridLevel,
  parseMap,
  search,
  shortestSteps,
  bestCost,
  withWalls,
  type Cell,
  type Chip,
  type GridMap,
} from '../src/core';
import { join } from 'node:path';
import { LEVEL_DIR, readJson } from './lib';

export const CHIPS: { label: string; chip: Chip }[] = [
  { label: '铺开找 bfs', chip: { type: 'bfs' } },
  { label: '走到黑 dfs', chip: { type: 'dfs' } },
  { label: '直奔目标 greedy', chip: { type: 'greedy' } },
  { label: 'A* 不估计', chip: { type: 'astar', heuristic: 'zero' } },
  { label: 'A* 按格数', chip: { type: 'astar', heuristic: 'manhattan' } },
  { label: 'A* 按油污', chip: { type: 'astar', heuristic: 'manhattanOil' } },
];

export function report(map: GridMap): void {
  const least = shortestSteps(map);
  const best = bestCost(map);
  console.log(mapRows(map).join('\n'));
  console.log(`最少 ${least} 步，最省时 ${best}`);
  for (const { label, chip } of CHIPS) {
    const r = search(map, chip);
    console.log(
      `  ${label.padEnd(18)} ${r.found ? `${String(r.steps).padStart(3)} 步  耗时 ${String(r.cost).padStart(3)}  探查 ${String(r.expanded).padStart(3)} 格` : '没有找到路'}`,
    );
  }
}

/**
 * 找障碍的摆法，让“直奔目标”比最短路多走尽量多的步数。
 * 单个障碍几乎都不起作用，要几个配合起来才行，所以不能一个一个地加；这里用随机重启的爬山：
 * 每次挪动一个障碍，结果不变差就接受。找到的不保证是最多的。
 */
export function trap(map: GridMap, count: number, restarts = 300, moves = 2500): void {
  const rng = createRng('trap');
  const free = map.terrain.map((t, cell) => (t !== 'wall' && cell !== map.start && cell !== map.goal ? cell : -1)).filter((c) => c >= 0);
  const extra = (walls: Cell[]): number => {
    const m = withWalls(map, walls);
    const least = shortestSteps(m);
    if (least === null) return -1;
    return search(m, { type: 'greedy' }).steps - least;
  };
  const bestBySize = new Map<number, { walls: Cell[]; extra: number }>();
  const note = (walls: Cell[], e: number) => {
    const known = bestBySize.get(walls.length);
    if (!known || e > known.extra) bestBySize.set(walls.length, { walls: walls.slice().sort((a, b) => a - b), extra: e });
  };
  for (let size = 1; size <= count; size++) {
    for (let r = 0; r < restarts; r++) {
      let walls = rng.shuffle(free).slice(0, size);
      let score = extra(walls);
      for (let i = 0; i < moves; i++) {
        const next = walls.slice();
        let cell = rng.pick(free);
        while (next.includes(cell)) cell = rng.pick(free);
        next[rng.int(size)] = cell;
        const s = extra(next);
        if (s >= score) {
          walls = next;
          score = s;
        }
      }
      note(walls, score);
    }
    const top = bestBySize.get(size)!;
    console.log(`${size} 个障碍：找到的最多多走 ${top.extra} 步，例如 [${top.walls.join(', ')}]`);
    console.log(mapRows(withWalls(map, top.walls)).join('\n'));
  }
}
/** 随机摆几排货架：起点在左边中间，终点在右边中间 */
function randomFloor(seed: string, width: number, height: number, shelves: number): GridMap {
  const rng = createRng(seed);
  const grid = Array.from({ length: height }, () => Array.from({ length: width }, () => '.'));
  const mid = Math.floor(height / 2);
  for (let k = 0; k < shelves; k++) {
    const horizontal = rng.chance(0.5);
    const length = 2 + rng.int(3);
    const x = 1 + rng.int(width - 2);
    const y = rng.int(height);
    for (let i = 0; i < length; i++) {
      const cx = horizontal ? x + i : x;
      const cy = horizontal ? y : y + i;
      if (cx >= 1 && cx < width - 1 && cy >= 0 && cy < height) grid[cy][cx] = '#';
    }
  }
  grid[mid][0] = 'S';
  grid[mid][width - 1] = 'G';
  return parseMap(grid.map((row) => row.join('')));
}

/** 第 5 关要的现象：铺开找探查得多；走到黑和直奔目标都走了远路；A* 路最短，探查得明显比铺开找少 */
function screen(count: number): void {
  const hits: { seed: string; map: GridMap; margin: number; line: string }[] = [];
  let reachable = 0;
  for (let k = 0; k < count; k++) {
    const seed = `floor-${k}`;
    const map = randomFloor(seed, 11, 7, 7);
    const least = shortestSteps(map);
    if (least === null) continue;
    reachable++;
    const bfs = search(map, { type: 'bfs' });
    const dfs = search(map, { type: 'dfs' });
    const greedy = search(map, { type: 'greedy' });
    const astar = search(map, { type: 'astar', heuristic: 'manhattan' });
    const ok = greedy.steps - least >= 2 && dfs.steps - least >= 2 && bfs.expanded - astar.expanded >= 15;
    if (!ok) continue;
    hits.push({
      seed,
      map,
      margin: bfs.expanded - astar.expanded + 3 * (greedy.steps - least),
      line: `最少 ${least} 步；铺开找探查 ${bfs.expanded}；走到黑 ${dfs.steps} 步；直奔目标 ${greedy.steps} 步、探查 ${greedy.expanded}；A* 探查 ${astar.expanded}`,
    });
  }
  console.log(`${count} 张地图里，${reachable} 张走得通，${hits.length} 张同时出现三种现象（${((100 * hits.length) / Math.max(1, reachable)).toFixed(1)}%）。`);
  hits.sort((a, b) => b.margin - a.margin);
  for (const hit of hits.slice(0, 6)) {
    console.log(`\n${hit.seed}：${hit.line}`);
    console.log(mapRows(hit.map).join('\n'));
  }
}

const [command, id, taskId, countText] = process.argv.slice(2);
if (command === 'screen') screen(Number(id ?? 2000));
if (command === 'show' || command === 'trap') {
  const level = parseGridLevel(readJson(join(LEVEL_DIR, `${id}.json`)));
  for (const task of gridTasks(level)) {
    if (command === 'show') {
      console.log(`\n== ${level.id} ${task.id}：${task.order[0]}`);
      report(task.map);
    } else if (task.id === (taskId ?? 'main')) {
      trap(task.map, Number(countText ?? task.maxWalls));
    }
  }
}
