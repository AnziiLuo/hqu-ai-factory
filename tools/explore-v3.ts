/**
 * 第三版定题用的探查脚本。
 *
 * 用法：
 *   npx tsx tools/explore-v3.ts l03      L03 的出题订单：摆几个货架能让“走到黑”探查多少格
 *   npx tsx tools/explore-v3.ts handover L04 L05 L06   接手几步：每种芯片探查几步，每一步名单里有几格、可以取的有几格
 *   npx tsx tools/explore-v3.ts l06      L06 的出题订单：倒几格油污能让“铺开找”比最省时的慢多少
 */
import { bestCost, chipTitle, gridTasks, handoverRange, nextChoices, oilIssues, parseMap, resolveChip, runPlan, search, withOil, withWalls, wallIssues, type Cell, type Chip, type GridMap } from '../src/core';
import { loadGridLevels } from './lib';

const MAP_L03 = ['.........', '.##.###..', '.#.....#.', 'S..#.#..G', '.#.....#.', '.##.###..', '.........'];

function show(map: GridMap, walls: Cell[]): string {
  const rows: string[] = [];
  for (let y = 0; y < map.height; y++) {
    let row = '';
    for (let x = 0; x < map.width; x++) {
      const cell = y * map.width + x;
      row += cell === map.start ? 'S' : cell === map.goal ? 'G' : walls.includes(cell) ? 'X' : map.terrain[cell] === 'wall' ? '#' : '.';
    }
    rows.push(row);
  }
  return rows.join('\n');
}

function l03(): void {
  const map = parseMap(MAP_L03);
  const free = map.terrain.map((t, cell) => (t !== 'wall' && cell !== map.start && cell !== map.goal ? cell : -1)).filter((c) => c >= 0);
  const base = { dfs: search(map, { type: 'dfs' }), bfs: search(map, { type: 'bfs' }) };
  console.log(`不摆：走到黑 探查 ${base.dfs.expanded}、${base.dfs.steps} 步；铺开找 探查 ${base.bfs.expanded}、${base.bfs.steps} 步；空地 ${free.length + 2} 格`);

  const run = (walls: Cell[]) => {
    if (wallIssues(map, walls, walls.length).length > 0) return null;
    const m = withWalls(map, walls);
    const dfs = search(m, { type: 'dfs' });
    if (!dfs.found) return null;
    const bfs = search(m, { type: 'bfs' });
    return { walls, dfs: dfs.expanded, bfs: bfs.expanded, steps: dfs.steps, shortest: bfs.steps };
  };

  for (const k of [1, 2, 3]) {
    const all: NonNullable<ReturnType<typeof run>>[] = [];
    const rec = (from: number, picked: Cell[]) => {
      if (picked.length === k) {
        const r = run(picked);
        if (r) all.push(r);
        return;
      }
      for (let i = from; i < free.length; i++) rec(i + 1, [...picked, free[i]]);
    };
    rec(0, []);
    all.sort((a, b) => b.dfs - a.dfs);
    const hist = new Map<number, number>();
    for (const r of all) hist.set(r.dfs, (hist.get(r.dfs) ?? 0) + 1);
    const top = [...hist.entries()].sort((a, b) => b[0] - a[0]).slice(0, 12);
    console.log(`\n摆 ${k} 个：能到终点的摆法 ${all.length} 种。探查格数从大到小（格数×摆法数）：${top.map(([v, n]) => `${v}×${n}`).join(' ')}`);
    const more = all.filter((r) => r.dfs > r.bfs).length;
    console.log(`  其中“走到黑”探查得比“铺开找”多的：${more} 种`);
    for (const r of all.slice(0, 2)) console.log(`  例：${JSON.stringify(r)}\n${show(map, r.walls)}`);
  }
}

/**
 * 接手几步：一关里每张选芯片的订单、每种可选的芯片，探查一共几步；
 * 每一步名单里有几格、按规矩可以取的有几格（写成 名单/可取）。挑 after、picks 时看这张表：
 * 接手的那几步名单里要不止一格才有的选，而且 after + picks 要小于每种芯片的探查步数。
 */
function handover(ids: string[]): void {
  for (const level of loadGridLevels().filter((l) => ids.includes(l.id))) {
    for (const task of gridTasks(level)) {
      if (task.mode !== 'plan') continue;
      console.log(`\n${level.id} ${task.id}：接手 ${task.handover ? `第 ${task.handover.after} 步之后 ${task.handover.picks} 格` : '不接手'}`);
      const chips: Chip[] = task.chips.flatMap((e) => (e.heuristics ?? [undefined]).map((heuristic) => resolveChip(task, heuristic ? { type: e.type, heuristic } : { type: e.type })!));
      for (const chip of chips) {
        const result = runPlan(task, { chip });
        const trace = result.search!.trace;
        const range = handoverRange(task.handover, trace.length);
        const cells = trace
          .slice(0, 14)
          .map((step, i) => `${range && i >= range.from && i < range.to ? '*' : ''}${step.open!.length}/${nextChoices(chip.type, step.open!).length}`)
          .join(' ');
        console.log(`  ${chipTitle(chip).padEnd(12, '　')} 探查 ${String(trace.length).padStart(2)} 步${task.handover && !range ? '（不够，不接手）' : ''}  前 14 步的名单/可取：${cells}`);
      }
    }
  }
}

/** L06 出题订单的地图：和这一关前两张订单同一个车间，中间那片油污擦掉了 */
const MAP_L06_CLEAN = ['...........', '.##.....##.', '...........', 'S.........G', '...........', '.##.....##.', '...........'];

/** 倒 k 格油污的所有倒法里，“铺开找”比最省时的慢多少：每个差值各有几种倒法 */
function l06(): void {
  const map = parseMap(MAP_L06_CLEAN, 3);
  const free = map.terrain.map((t, cell) => (t === 'floor' && cell !== map.start && cell !== map.goal ? cell : -1)).filter((c) => c >= 0);
  const path = search(map, { type: 'bfs' }).path;
  console.log(`不倒：铺开找走 ${path.length - 1} 步，路是 ${path.join(' ')}；最省时 ${bestCost(map)}；能倒的格子 ${free.length} 个`);
  for (const k of [1, 2, 3, 4]) {
    const hist = new Map<number, number>();
    let onPathOnly = 0;
    const rec = (from: number, picked: Cell[]) => {
      if (picked.length === k) {
        if (oilIssues(map, picked, k).length > 0) return;
        const m = withOil(map, picked);
        const extra = search(m, { type: 'bfs' }).cost - bestCost(m)!;
        hist.set(extra, (hist.get(extra) ?? 0) + 1);
        if (extra === 2 * k - 2 && picked.every((c) => path.includes(c))) onPathOnly++;
        return;
      }
      for (let i = from; i < free.length; i++) rec(i + 1, [...picked, free[i]]);
    };
    rec(0, []);
    const total = [...hist.values()].reduce((a, b) => a + b, 0);
    const rows = [...hist.entries()].sort((a, b) => b[0] - a[0]).map(([v, n]) => `慢 ${v}×${n}`);
    console.log(`倒 ${k} 格：${total} 种倒法。${rows.join(' ')}；其中全倒在它路上、慢 ${2 * k - 2} 的 ${onPathOnly} 种`);
  }
}

const what = process.argv[2];
if (what === 'l03') l03();
else if (what === 'handover') handover(process.argv.slice(3));
else if (what === 'l06') l06();
else console.log('用法：npx tsx tools/explore-v3.ts l03 | handover L04 L05 L06 | l06');
