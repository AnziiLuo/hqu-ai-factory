import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeBlueprint, encodeBlueprint } from '../blueprint/code';
import {
  bestCost,
  checkGridContract,
  checkNext,
  checkPick,
  CHIP_TYPES,
  composeChip,
  composedTitle,
  decodeGridBlueprint,
  driveRoute,
  encodeGridBlueprint,
  enterCost,
  frontierOf,
  gridMetric,
  gridTasks,
  handoverRange,
  judgeGrid,
  KNOB_SCORES,
  KNOB_TAKES,
  knobsOf,
  mapRows,
  neighbors,
  nextChoices,
  nextErrorText,
  oilIssues,
  parseGridLevel,
  parseMap,
  passable,
  routeOf,
  runPlan,
  search,
  shortestSteps,
  spentOnly,
  stepDistances,
  tracePicks,
  validPicks,
  wallIssues,
  withOil,
  withWalls,
  type Cell,
  type Chip,
  type GridLevelInput,
  type GridMap,
  type GridPlan,
} from './index';

const ALL_CHIPS: Chip[] = [
  { type: 'bfs' },
  { type: 'dfs' },
  { type: 'greedy' },
  { type: 'astar', heuristic: 'zero' },
  { type: 'astar', heuristic: 'manhattan' },
  { type: 'astar', heuristic: 'manhattanOil' },
];

/** 随机地图：货架约四分之一，油污约一成半，起点和终点不重合 */
const mapArb: fc.Arbitrary<GridMap> = fc
  .record({
    width: fc.integer({ min: 2, max: 8 }),
    height: fc.integer({ min: 2, max: 7 }),
    oilCost: fc.integer({ min: 2, max: 4 }),
    cells: fc.array(fc.integer({ min: 0, max: 19 }), { minLength: 56, maxLength: 56 }),
    ends: fc.tuple(fc.nat(), fc.nat()),
  })
  .map(({ width, height, oilCost, cells, ends }) => {
    const size = width * height;
    const start = ends[0] % size;
    const goal = (start + 1 + (ends[1] % (size - 1))) % size;
    const rows: string[] = [];
    for (let y = 0; y < height; y++) {
      let row = '';
      for (let x = 0; x < width; x++) {
        const cell = y * width + x;
        const v = cells[cell];
        row += cell === start ? 'S' : cell === goal ? 'G' : v < 5 ? '#' : v < 8 ? '~' : '.';
      }
      rows.push(row);
    }
    return parseMap(rows, oilCost);
  });

/** 独立的参照：反复松弛，算出到每一格最少要花的时间 */
function referenceCosts(map: GridMap): number[] {
  const best = new Array<number>(map.terrain.length).fill(Number.POSITIVE_INFINITY);
  best[map.start] = 0;
  for (let changed = true; changed; ) {
    changed = false;
    for (let cell = 0; cell < best.length; cell++) {
      if (!Number.isFinite(best[cell]) || !passable(map, cell)) continue;
      for (const next of neighbors(map, cell)) {
        const g = best[cell] + enterCost(map, next);
        if (g < best[next]) {
          best[next] = g;
          changed = true;
        }
      }
    }
  }
  return best;
}

/** 独立的参照：用递归写的“一路走到底，走不通再退回” */
function referenceDfs(map: GridMap): Cell[] {
  const seen = new Set<Cell>();
  const order: Cell[] = [];
  let done = false;
  const visit = (cell: Cell): void => {
    if (done || seen.has(cell)) return;
    seen.add(cell);
    order.push(cell);
    if (cell === map.goal) {
      done = true;
      return;
    }
    for (const next of neighbors(map, cell)) visit(next);
  };
  visit(map.start);
  return order;
}

describe('地图', () => {
  it('读进来再写回去是原样', () => {
    const rows = ['S.#.', '.~~.', '#..G'];
    const map = parseMap(rows);
    expect(mapRows(map)).toEqual(rows);
    expect(map.width).toBe(4);
    expect(map.height).toBe(3);
    expect(map.start).toBe(0);
    expect(map.goal).toBe(11);
    expect(map.oilCost).toBe(3);
  });

  it('写得不对时说明哪里不对', () => {
    expect(() => parseMap([])).toThrow('空的');
    expect(() => parseMap(['S.', 'G'])).toThrow('第 2 行');
    expect(() => parseMap(['S?G'])).toThrow('不认识');
    expect(() => parseMap(['..G'])).toThrow('没有起点');
    expect(() => parseMap(['S..'])).toThrow('没有终点');
    expect(() => parseMap(['SSG'])).toThrow('不止一个起点');
    expect(() => parseMap(['SGG'])).toThrow('不止一个终点');
    expect(() => parseMap(['SG'], 0)).toThrow('油污');
  });

  it('邻格按上、右、下、左的顺序，货架和边界不算', () => {
    const map = parseMap(['...', '.S#', '..G']);
    expect(neighbors(map, map.start)).toEqual([1, 7, 3]);
    expect(neighbors(map, 0)).toEqual([1, 3]);
  });

  it('开进油污更费时', () => {
    const map = parseMap(['S~G'], 4);
    expect(enterCost(map, 1)).toBe(4);
    expect(enterCost(map, 2)).toBe(1);
  });

  it('学生加的障碍：数量、位置都要合规矩', () => {
    const map = parseMap(['S.#', '..G']);
    expect(wallIssues(map, [1, 3], 2)).toEqual([]);
    expect(wallIssues(map, [1, 3, 4], 2)).toEqual(['tooManyWalls']);
    expect(wallIssues(map, [0], 2)).toEqual(['badWall']);
    expect(wallIssues(map, [5], 2)).toEqual(['badWall']);
    expect(wallIssues(map, [2], 2)).toEqual(['badWall']);
    expect(wallIssues(map, [1, 1], 2)).toEqual(['badWall']);
    expect(wallIssues(map, [99], 2)).toEqual(['badWall']);
    expect(wallIssues(map, [1], 0)).toEqual(['tooManyWalls']);
    expect(mapRows(withWalls(map, [1]))).toEqual(['S##', '..G']);
    // 原来的地图不动
    expect(mapRows(map)).toEqual(['S.#', '..G']);
  });
});

describe('四种芯片', () => {
  // 起点在左上，终点在右下，中间一排货架留了一个口子
  const map = parseMap(['S....', '.###.', '.....', '.#.#G']);

  it('铺开找：一圈一圈地探查，找到的路步数最少', () => {
    const r = search(map, { type: 'bfs' });
    expect(r.found).toBe(true);
    expect(r.steps).toBe(7);
    expect(r.steps).toBe(shortestSteps(map));
    // 探查的先后按离起点的步数不减
    const dist = stepDistances(map);
    const depths = r.trace.map((s) => dist[s.cell]);
    expect(depths).toEqual(depths.slice().sort((a, b) => a - b));
    expect(r.trace[0]).toMatchObject({ cell: map.start, g: 0, found: [1, 5] });
    expect(r.trace.at(-1)!.cell).toBe(map.goal);
    expect(r.expanded).toBe(r.trace.length);
  });

  it('走到黑：先往上，再往右，走不通才退回', () => {
    const r = search(map, { type: 'dfs' });
    expect(r.found).toBe(true);
    expect(r.trace.map((s) => s.cell)).toEqual(referenceDfs(map));
    // 起点上面是边界，于是一路向右，再沿右边向下
    expect(routeOf(map, r.path)).toBe('RRRRDDD');
  });

  it('直奔目标：只看离终点还有多远，不保证步数最少', () => {
    // 三个障碍就能让它多走两步：它被挡住后朝着“看起来更近”的方向绕，绕到终点跟前又被挡一次
    const trap = parseMap(['.......', '#......', 'S#...#G', '.......', '.......']);
    const greedy = search(trap, { type: 'greedy' });
    const bfs = search(trap, { type: 'bfs' });
    expect(greedy.found).toBe(true);
    expect(bfs.steps).toBe(8);
    expect(greedy.steps).toBe(10);
    // 探查的每一步都记下了估计值
    expect(greedy.trace[0].h).toBe(6);
  });

  it('A*：估计不过头时找到的路最省时，探查的格子不比不估计时多', () => {
    const oil = parseMap(['S~~~G', '.....', '.....'], 3);
    const zero = search(oil, { type: 'astar', heuristic: 'zero' });
    const manhattan = search(oil, { type: 'astar', heuristic: 'manhattan' });
    expect(zero.cost).toBe(6);
    expect(manhattan.cost).toBe(6);
    expect(manhattan.expanded).toBeLessThanOrEqual(zero.expanded);
    // 铺开找只数步数：直着穿过油污，4 步，但要花 10
    const bfs = search(oil, { type: 'bfs' });
    expect(bfs.steps).toBe(4);
    expect(bfs.cost).toBe(10);
  });

  it('A*：估计过头时可能走出更费时的路', () => {
    const oil = parseMap(['S~~~G', '.....', '.....'], 3);
    const over = search(oil, { type: 'astar', heuristic: 'manhattanOil' });
    expect(over.found).toBe(true);
    expect(over.cost).toBeGreaterThan(bestCost(oil)!);
  });

  it('起点和终点紧挨着、没有路，都能正常结束', () => {
    const near = parseMap(['SG']);
    const blocked = parseMap(['S#G']);
    for (const chip of ALL_CHIPS) {
      const a = search(near, chip);
      expect(a).toMatchObject({ found: true, steps: 1, cost: 1, expanded: 2, path: [0, 1] });
      const b = search(blocked, chip);
      expect(b).toMatchObject({ found: false, steps: 0, cost: 0, expanded: 1, path: [] });
    }
    expect(shortestSteps(blocked)).toBeNull();
    expect(bestCost(blocked)).toBeNull();
  });

  it('芯片的种类齐全', () => {
    expect(CHIP_TYPES).toEqual(['bfs', 'dfs', 'greedy', 'astar']);
  });
});

describe('搜索的性质（随机地图）', () => {
  it('任何芯片都会结束；找到的路是一条真的路，步数和耗时与路对得上；每格最多探查一次', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const reachable = stepDistances(map)[map.goal] >= 0;
        for (const chip of ALL_CHIPS) {
          const r = search(map, chip);
          expect(r.found).toBe(reachable);
          const cells = r.trace.map((s) => s.cell);
          expect(new Set(cells).size).toBe(cells.length);
          expect(cells.every((c) => passable(map, c))).toBe(true);
          expect(r.expanded).toBe(cells.length);
          if (!r.found) {
            expect(r.path).toEqual([]);
            continue;
          }
          expect(r.path[0]).toBe(map.start);
          expect(r.path.at(-1)).toBe(map.goal);
          let cost = 0;
          for (let i = 1; i < r.path.length; i++) {
            expect(neighbors(map, r.path[i - 1])).toContain(r.path[i]);
            cost += enterCost(map, r.path[i]);
          }
          expect(r.steps).toBe(r.path.length - 1);
          expect(r.cost).toBe(cost);
          // 路上的格子都探查过
          expect(r.path.every((c) => cells.includes(c))).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('同样的地图和芯片，结果完全相同', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        for (const chip of ALL_CHIPS) expect(search(map, chip)).toEqual(search(map, chip));
      }),
      { numRuns: 100 },
    );
  });

  it('铺开找的步数等于最少步数；其他芯片的步数不会更少', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const least = shortestSteps(map);
        if (least === null) return;
        expect(search(map, { type: 'bfs' }).steps).toBe(least);
        for (const chip of ALL_CHIPS) expect(search(map, chip).steps).toBeGreaterThanOrEqual(least);
      }),
      { numRuns: 300 },
    );
  });

  it('A* 在估计不过头时（不估计、按格数估计）耗时等于最省时；任何芯片的耗时都不会更少', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const best = referenceCosts(map)[map.goal];
        if (!Number.isFinite(best)) return;
        expect(bestCost(map)).toBe(best);
        expect(search(map, { type: 'astar', heuristic: 'zero' }).cost).toBe(best);
        expect(search(map, { type: 'astar', heuristic: 'manhattan' }).cost).toBe(best);
        for (const chip of ALL_CHIPS) expect(search(map, chip).cost).toBeGreaterThanOrEqual(best);
      }),
      { numRuns: 300 },
    );
  });

  it('A* 按格数估计时，探查的格子不比不估计时多', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const zero = search(map, { type: 'astar', heuristic: 'zero' });
        const manhattan = search(map, { type: 'astar', heuristic: 'manhattan' });
        expect(manhattan.expanded).toBeLessThanOrEqual(zero.expanded);
      }),
      { numRuns: 300 },
    );
  });

  it('走到黑与递归写法的探查顺序相同', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        expect(search(map, { type: 'dfs' }).trace.map((s) => s.cell)).toEqual(referenceDfs(map));
      }),
      { numRuns: 300 },
    );
  });

  it('当一回算法：照着铺开找的顺序点，一次也不会错', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const bfs = search(map, { type: 'bfs' });
        const picked = tracePicks(
          map,
          bfs.trace.map((s) => s.cell),
        );
        expect(picked.mistakes).toBe(0);
        expect(picked.arrived).toBe(bfs.found);
      }),
      { numRuns: 200 },
    );
  });
});

describe('待探查名单与接手几步', () => {
  const map = parseMap(['S..', '.#.', '..G']);

  it('不要名单时结果里没有名单；要名单时其余的结果一模一样', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        for (const chip of ALL_CHIPS) {
          const plain = search(map, chip);
          const listed = search(map, chip, { open: true });
          expect(plain.trace.every((step) => step.open === undefined)).toBe(true);
          const bare = listed.trace.map(({ cell, g, h, found }) => ({ cell, g, h, found }));
          expect({ ...listed, trace: bare }).toEqual(plain);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('名单按取的先后排：排在最前面的就是这一步探查的格子；名单里没有探查过的格子，也没有重复的', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        for (const chip of ALL_CHIPS) {
          const explored = new Set<Cell>();
          for (const step of search(map, chip, { open: true }).trace) {
            const cells = step.open!.map((item) => item.cell);
            expect(cells[0]).toBe(step.cell);
            expect(new Set(cells).size).toBe(cells.length);
            expect(cells.some((cell) => explored.has(cell))).toBe(false);
            // 芯片自己取的那一格总是算对的，而且是“正好”
            expect(nextChoices(chip.type, step.open!)).toContain(step.cell);
            expect(checkNext(map, chip.type, step.open!, explored, step.cell)).toEqual({ ok: true, exact: true });
            explored.add(step.cell);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('铺开找的名单是一队：同样近的都能取，和“当一回算法”认的是同一批格子', () => {
    fc.assert(
      fc.property(mapArb, (map) => {
        const dist = stepDistances(map);
        const explored = new Set<Cell>();
        for (const step of search(map, { type: 'bfs' }, { open: true }).trace) {
          expect(step.open!.map((item) => item.d)).toEqual(step.open!.map((item) => dist[item.cell]));
          expect(nextChoices('bfs', step.open!).slice().sort((a, b) => a - b)).toEqual(validPicks(map, explored, dist));
          explored.add(step.cell);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('走到黑的名单是一摞：只能取最上面那一格', () => {
    const steps = search(map, { type: 'dfs' }, { open: true }).trace;
    // 起点探查之后名单里是右边和下边两格，先取右边（上、右、下、左的顺序里它在前）
    expect(steps[1].open!.map((item) => item.cell)).toEqual([1, 3]);
    expect(nextChoices('dfs', steps[1].open!)).toEqual([1]);
    const wrong = checkNext(map, 'dfs', steps[1].open!, new Set([0]), 3);
    expect(wrong).toMatchObject({ ok: false, error: 'notFirst' });
    expect(nextErrorText(wrong)).toContain('最上面');
  });

  it('直奔目标按估计取，两头都算按合计取；并列的都算对，但不是“正好”', () => {
    const open = search(map, { type: 'greedy' }, { open: true }).trace[1].open!;
    // 右边和下边离终点都还差 3 格
    expect(open.map((item) => item.h)).toEqual([3, 3]);
    expect(nextChoices('greedy', open)).toEqual([1, 3]);
    expect(checkNext(map, 'greedy', open, new Set([0]), 3)).toEqual({ ok: true, exact: false });

    const oily = parseMap(['S~.', '...', '..G'], 3);
    const list = search(oily, { type: 'astar', heuristic: 'manhattan' }, { open: true }).trace[1].open!;
    // 下边：已花 1、估计 3；右边是油污：已花 3、估计 3
    expect(list.map((item) => [item.cell, item.g + item.h])).toEqual([
      [3, 4],
      [1, 6],
    ]);
    const wrong = checkNext(oily, 'astar', list, new Set([0]), 1);
    expect(wrong).toMatchObject({ ok: false, error: 'notFirst' });
    expect(nextErrorText(wrong)).toContain('合计 6');
  });

  it('点错的几种原因', () => {
    const open = search(map, { type: 'bfs' }, { open: true }).trace[1].open!;
    const explored = new Set<Cell>([0]);
    expect(checkNext(map, 'bfs', open, explored, 4)).toMatchObject({ ok: false, error: 'wall' });
    expect(checkNext(map, 'bfs', open, explored, 0)).toMatchObject({ ok: false, error: 'already' });
    expect(checkNext(map, 'bfs', open, explored, 8)).toMatchObject({ ok: false, error: 'notListed' });
    expect(nextErrorText({ ok: true, exact: true })).toBe('');
  });

  it('接手的是第几步到第几步；步数不够时不接手', () => {
    expect(handoverRange(null, 20)).toBeNull();
    expect(handoverRange({ after: 4, picks: 3 }, 20)).toEqual({ from: 4, to: 7 });
    // 最后一步留给芯片自己
    expect(handoverRange({ after: 4, picks: 3 }, 8)).toEqual({ from: 4, to: 7 });
    expect(handoverRange({ after: 4, picks: 3 }, 7)).toBeNull();
  });
});

describe('手动驾驶', () => {
  const map = parseMap(['S.#', '..G']);

  it('按方向走；撞上货架或边界原地不动，记一次碰撞', () => {
    const r = driveRoute(map, 'URRDR');
    // 上：出界；右：到 1；右：撞货架；下：到 4；右：到终点
    expect(r).toEqual({ path: [0, 1, 4, 5], steps: 3, cost: 3, bumps: 2, arrived: true });
  });

  it('到了终点之后，后面的方向不再执行', () => {
    expect(driveRoute(map, 'DRRLLL').path).toEqual([0, 3, 4, 5]);
  });

  it('没开到终点', () => {
    expect(driveRoute(map, 'R')).toMatchObject({ arrived: false, steps: 1 });
    expect(driveRoute(map, '')).toMatchObject({ arrived: false, steps: 0, path: [0] });
  });
});

describe('当一回算法', () => {
  // 编号：0 1 2 / 3 4 5 / 6 7 8
  const map = parseMap(['S..', '.#.', '..G']);

  it('一开始只能点起点；同样近的格子先点哪个都对', () => {
    expect(frontierOf(map, new Set())).toEqual([0]);
    expect(validPicks(map, new Set())).toEqual([0]);
    expect(validPicks(map, new Set([0]))).toEqual([1, 3]);
    expect(checkPick(map, new Set([0]), 3)).toEqual({ ok: true, done: false });
    expect(checkPick(map, new Set([0]), 1)).toEqual({ ok: true, done: false });
  });

  it('点错时说出原因', () => {
    expect(checkPick(map, new Set([0]), 4)).toEqual({ ok: false, error: 'wall' });
    expect(checkPick(map, new Set([0]), 99)).toEqual({ ok: false, error: 'wall' });
    expect(checkPick(map, new Set([0]), 0)).toEqual({ ok: false, error: 'already' });
    expect(checkPick(map, new Set([0]), 8)).toEqual({ ok: false, error: 'undiscovered' });
    // 探查了 0 和 1 之后，2 被发现了，但 3 离起点更近
    expect(checkPick(map, new Set([0, 1]), 2)).toEqual({ ok: false, error: 'tooFar', depth: 2, nearest: 1 });
  });

  it('点错的不算数，记一次错；点到终点结束', () => {
    const r = tracePicks(map, [0, 8, 1, 2, 3, 2, 6, 5, 7, 8, 4]);
    expect(r.explored).toEqual([0, 1, 3, 2, 6, 5, 7, 8]);
    expect(r.errors).toEqual([
      { index: 1, cell: 8, error: 'undiscovered' },
      { index: 3, cell: 2, error: 'tooFar' },
    ]);
    expect(r.mistakes).toBe(2);
    expect(r.arrived).toBe(true);
  });

  it('终点也要等比它近的格子都探查完才能点', () => {
    // 5 和 7 都在第 3 层，终点在第 4 层：只探查了 5 就点终点，算一次错
    const early = tracePicks(map, [0, 1, 3, 2, 6, 5, 8]);
    expect(early.errors).toEqual([{ index: 6, cell: 8, error: 'tooFar' }]);
    expect(early.arrived).toBe(false);
    expect(tracePicks(map, [0, 1, 3, 2, 6, 5, 7, 8])).toMatchObject({ mistakes: 0, arrived: true });
    // 同一层里先点哪个都行
    expect(tracePicks(map, [0, 3, 1, 6, 2, 7, 5, 8])).toMatchObject({ mistakes: 0, arrived: true });
  });
});

// ---------- 关卡 ----------

const LEVEL: GridLevelInput = {
  id: 'L98',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '测试关',
  order: ['探查不超过 9 格'],
  map: { rows: ['S....', '.###.', '.....', '.#.#G'] },
  mode: 'plan',
  chips: [{ type: 'bfs' }, { type: 'dfs' }, { type: 'astar', heuristics: ['manhattan', 'zero'] }],
  pass: [{ type: 'maxExpanded', value: 9 }],
  hints: ['一', '二', '三'],
  followUps: [
    {
      id: 'short',
      order: ['这回要走最少的步数'],
      pass: [{ type: 'maxExtraSteps', value: 0 }],
      start: { plan: 'dfs' },
    },
    {
      id: 'block',
      order: ['加障碍，让“直奔目标”多走至少 2 步'],
      map: { rows: ['.......', '.......', 'S.....G', '.......', '.......'] },
      chips: [{ type: 'greedy' }],
      maxWalls: 3,
      pass: [{ type: 'minExtraSteps', value: 2 }],
    },
  ],
  plans: {
    bfs: { chip: { type: 'bfs' } },
    dfs: { chip: { type: 'dfs' } },
    astar: { chip: { type: 'astar' } },
    blocked: { chip: { type: 'greedy' }, walls: [7, 15, 19] },
  },
  rating: { simplicity: { metric: 'walls', good: 3, excellent: 2 } },
  ratingNames: { simplicity: '障碍数' },
  contract: [
    { name: '走到黑探查得少', plan: 'dfs', expect: { pass: true } },
    { name: '铺开找探查得多', plan: 'bfs', expect: { pass: false, violates: ['maxExpanded'] } },
    { name: '走到黑恰好也是最短', task: 'short', plan: 'dfs', expect: { pass: true }, expectMetric: { extraSteps: { max: 0 } } },
    { name: '铺开找比走到黑多探查', compare: { a: 'bfs', b: 'dfs', metric: 'expanded', aMinusB: { min: 1 } } },
  ],
};

describe('物流区的关卡', () => {
  const level = parseGridLevel(LEVEL);
  const [main, short, block] = gridTasks(level);

  it('后续任务没写的字段沿用主任务的', () => {
    expect(main).toMatchObject({ id: 'main', index: 0, last: false, mode: 'plan', maxWalls: 0, startPlan: null });
    expect(short).toMatchObject({ id: 'short', index: 1, last: false, mode: 'plan', startPlan: 'dfs', hints: [] });
    expect(short.map).toBe(main.map);
    expect(short.chips).toEqual(main.chips);
    expect(block).toMatchObject({ id: 'block', index: 2, last: true, maxWalls: 3 });
    expect(block.chips).toEqual([{ type: 'greedy' }]);
    expect(block.map).not.toBe(main.map);
  });

  it('接手几步：后续任务不写就沿用主任务的，写 null 是不接手', () => {
    const tasks = gridTasks(
      parseGridLevel({
        ...LEVEL,
        handover: { after: 2, picks: 3 },
        followUps: [LEVEL.followUps![0], { ...LEVEL.followUps![1], handover: null }],
      }),
    );
    expect(tasks.map((t) => t.handover)).toEqual([{ after: 2, picks: 3 }, { after: 2, picks: 3 }, null]);
    expect(main.handover).toBeNull();
    // 选芯片的玩法，结果里带着每一步的名单
    expect(runPlan(main, { chip: { type: 'bfs' } }).search!.trace.every((step) => step.open && step.open[0].cell === step.cell)).toBe(true);
  });

  it('“至少探查多少格”是下限约束', () => {
    const [task] = gridTasks(parseGridLevel({ ...LEVEL, followUps: [], pass: [{ type: 'minExpanded', value: 12 }] }));
    const dfs = runPlan(task, { chip: { type: 'dfs' } });
    const bfs = runPlan(task, { chip: { type: 'bfs' } });
    expect(dfs.expanded).toBeLessThan(12);
    expect(bfs.expanded).toBeGreaterThanOrEqual(12);
    expect(judgeGrid(level, task, dfs)).toMatchObject({ status: 'fail', violations: [{ type: 'minExpanded', limit: 12 }] });
    expect(judgeGrid(level, task, bfs).status).toBe('pass');
  });

  it('格式不对的关卡读不进来', () => {
    expect(() => parseGridLevel({ ...LEVEL, kind: 'line' })).toThrow();
    expect(() => parseGridLevel({ ...LEVEL, extra: 1 })).toThrow();
    expect(() => parseGridLevel({ ...LEVEL, plans: { bad: { route: 'XYZ' } } })).toThrow();
    expect(() => gridTasks(parseGridLevel({ ...LEVEL, map: { rows: ['S..'] } }))).toThrow('没有终点');
  });

  it('方案不合规矩时不运行，并说明原因', () => {
    expect(runPlan(main, {})).toMatchObject({ status: 'halted', issues: ['noChip'] });
    expect(runPlan(main, { chip: { type: 'greedy' } })).toMatchObject({ status: 'halted', issues: ['chipNotAllowed'] });
    expect(runPlan(main, { chip: { type: 'astar', heuristic: 'manhattanOil' } })).toMatchObject({ issues: ['chipNotAllowed'] });
    expect(runPlan(main, { chip: { type: 'bfs' }, walls: [2] })).toMatchObject({ issues: ['tooManyWalls'] });
    expect(runPlan(block, { chip: { type: 'greedy' }, walls: [14] })).toMatchObject({ issues: ['badWall'] });
    expect(judgeGrid(level, main, runPlan(main, {}))).toEqual({ status: 'halted', violations: [] });
  });

  it('没写估计办法时用任务里排在第一的', () => {
    expect(runPlan(main, { chip: { type: 'astar' } }).search!.chip).toEqual({ type: 'astar', heuristic: 'manhattan' });
    expect(runPlan(main, { chip: { type: 'astar', heuristic: 'zero' } }).search!.chip).toEqual({ type: 'astar', heuristic: 'zero' });
  });

  it('上限和下限两种约束；没到终点一定不通过', () => {
    const dfs = runPlan(main, level.plans.dfs);
    expect(dfs).toMatchObject({ status: 'done', arrived: true, steps: 7, shortestSteps: 7, walls: 0 });
    expect(judgeGrid(level, main, dfs)).toEqual({ status: 'pass', violations: [] });

    const bfs = runPlan(main, level.plans.bfs);
    expect(judgeGrid(level, main, bfs)).toEqual({
      status: 'fail',
      violations: [{ type: 'maxExpanded', value: bfs.expanded, limit: 9 }],
    });

    // 没加障碍：直奔目标没有多走，下限不满足
    expect(judgeGrid(level, block, runPlan(block, { chip: { type: 'greedy' } }))).toEqual({
      status: 'fail',
      violations: [{ type: 'minExtraSteps', value: 0, limit: 2 }],
    });

    // 把起点三面都堵死：没有到达
    const sealed = runPlan(block, { chip: { type: 'greedy' }, walls: [7, 15, 21] });
    expect(sealed).toMatchObject({ arrived: false, shortestSteps: null, bestCost: null });
    expect(gridMetric('extraSteps', sealed)).toBeNaN();
    expect(judgeGrid(level, block, sealed)).toEqual({ status: 'fail', violations: [{ type: 'arrive', value: 0, limit: 1 }] });
  });

  it('评级只在最后一个任务上给', () => {
    const blocked = runPlan(block, level.plans.blocked);
    expect(blocked).toMatchObject({ arrived: true, walls: 3, steps: 10, shortestSteps: 8 });
    expect(gridMetric('extraSteps', blocked)).toBe(2);
    expect(judgeGrid(level, block, blocked)).toEqual({ status: 'pass', violations: [], rating: { simplicity: 'good' } });
    expect(judgeGrid(level, main, runPlan(main, level.plans.dfs)).rating).toBeUndefined();
  });

  it('手动驾驶和当一回算法的任务', () => {
    const drive = gridTasks(parseGridLevel({ ...LEVEL, mode: 'drive', chips: [], followUps: [], pass: [{ type: 'maxExtraSteps', value: 2 }] }))[0];
    const good = runPlan(drive, { route: 'RRRRDDD' });
    expect(good).toMatchObject({ arrived: true, steps: 7, expanded: 0, bumps: 0 });
    expect(runPlan(drive, { route: 'URRRRDDD' })).toMatchObject({ arrived: true, steps: 7, bumps: 1 });
    expect(runPlan(drive, {})).toMatchObject({ status: 'done', arrived: false });

    const trace = gridTasks(parseGridLevel({ ...LEVEL, mode: 'trace', chips: [], followUps: [], pass: [{ type: 'maxMistakes', value: 1 }] }))[0];
    const order = search(trace.map, { type: 'bfs' }).trace.map((s) => s.cell);
    const perfect = runPlan(trace, { picks: order });
    expect(perfect).toMatchObject({ arrived: true, mistakes: 0, steps: 7, expanded: order.length });
    const sloppy = runPlan(trace, { picks: [19, 19, ...order] });
    expect(sloppy).toMatchObject({ arrived: true, mistakes: 2 });
    expect(runPlan(trace, { picks: order.slice(0, 3) })).toMatchObject({ arrived: false, path: [] });
  });

  it('契约逐条检查，不成立时说明差在哪里', () => {
    expect(checkGridContract(level).filter((o) => !o.ok)).toEqual([]);
    const wrong = parseGridLevel({
      ...LEVEL,
      contract: [
        { name: '甲', plan: 'bfs', expect: { pass: true } },
        { name: '乙', plan: '没有' },
        { name: '丙', task: '没有', plan: 'bfs' },
        { name: '丁', compare: { a: 'bfs', b: 'dfs', metric: 'expanded', aMinusB: { max: 0 } } },
      ],
    });
    const outcomes = checkGridContract(wrong);
    expect(outcomes.map((o) => o.ok)).toEqual([false, false, false, false]);
    expect(outcomes[0].detail).toContain('预期通过');
    expect(outcomes[1].detail).toContain('没有名为');
    expect(checkGridContract(parseGridLevel({ ...LEVEL, map: { rows: ['S'] } }))[0]).toMatchObject({ name: '地图', ok: false });
  });
});

// ---------- 学生倒油污（第 6 关的出题订单） ----------

describe('学生倒的油污', () => {
  const map = parseMap(['S.~.', '.#..', '...G'], 3);

  it('数量、位置都要合规矩：起点、终点、货架、已有的油污上不能倒，同一格不能倒两次', () => {
    expect(oilIssues(map, [1, 3], 2)).toEqual([]);
    expect(oilIssues(map, [1, 3, 4], 2)).toEqual(['tooManyOils']);
    expect(oilIssues(map, [0], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [11], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [5], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [2], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [1, 1], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [99], 2)).toEqual(['badOil']);
    expect(oilIssues(map, [1, 1, 3], 2)).toEqual(['tooManyOils', 'badOil']);
  });

  it('倒了之后是一张新地图：这几格更费时，原来的地图不变', () => {
    const poured = withOil(map, [1, 6]);
    expect(mapRows(poured)).toEqual(['S~~.', '.#~.', '...G']);
    expect(enterCost(poured, 1)).toBe(3);
    expect(enterCost(map, 1)).toBe(1);
    expect(withOil(map, [])).toBe(map);
    // 货架上倒不上去
    expect(withOil(map, [5]).terrain[5]).toBe('wall');
  });

  it('油污不改变“铺开找”的路，只让它更费时；最省时的走法不会比原来更省（随机地图）', () => {
    fc.assert(
      fc.property(mapArb, fc.array(fc.nat(), { maxLength: 6 }), (m, picks) => {
        const free = m.terrain.map((t, cell) => (t === 'floor' && cell !== m.start && cell !== m.goal ? cell : -1)).filter((c) => c >= 0);
        const oils = [...new Set(picks.map((n) => free[n % Math.max(1, free.length)]).filter((c) => c !== undefined))];
        expect(oilIssues(m, oils, oils.length)).toEqual([]);
        const poured = withOil(m, oils);
        const before = search(m, { type: 'bfs' });
        const after = search(poured, { type: 'bfs' });
        expect(after.path).toEqual(before.path);
        expect(after.trace.map((step) => step.cell)).toEqual(before.trace.map((step) => step.cell));
        if (before.found) {
          const onPath = oils.filter((c) => before.path.includes(c)).length;
          expect(after.cost).toBe(before.cost + onPath * (m.oilCost - 1));
          expect(bestCost(poured)!).toBeGreaterThanOrEqual(bestCost(m)!);
          expect(bestCost(poured)!).toBeLessThanOrEqual(after.cost);
        }
      }),
      { numRuns: 200 },
    );
  });

  const SPILL: GridLevelInput = {
    ...LEVEL,
    followUps: [
      {
        id: 'spill',
        order: ['倒油污，让“铺开找”至少慢 4'],
        map: { rows: ['.......', 'S.....G', '.......'], oilCost: 3 },
        chips: [{ type: 'bfs' }],
        maxOils: 4,
        handover: null,
        pass: [{ type: 'minExtraCost', value: 4 }],
      },
    ],
    rating: { simplicity: { metric: 'oils', good: 4, excellent: 3 } },
    contract: [],
  };
  const level = parseGridLevel(SPILL);
  const [main, spill] = gridTasks(level);
  const bfs = { chip: { type: 'bfs' as const } };

  it('订单上写了才能倒；后续任务不写就沿用主任务的', () => {
    expect(main.maxOils).toBe(0);
    expect(spill.maxOils).toBe(4);
    expect(gridTasks(parseGridLevel({ ...SPILL, maxOils: 2, followUps: [LEVEL.followUps![0]] })).map((t) => t.maxOils)).toEqual([2, 2]);
    expect(runPlan(main, { ...bfs, oils: [1] })).toMatchObject({ status: 'halted', issues: ['tooManyOils'] });
    expect(runPlan(spill, { ...bfs, oils: [8, 9, 10, 11, 12] })).toMatchObject({ status: 'halted', issues: ['tooManyOils'] });
    expect(runPlan(spill, { ...bfs, oils: [7] })).toMatchObject({ status: 'halted', issues: ['badOil'] });
    expect(runPlan(spill, { ...bfs, oils: [9, 9] })).toMatchObject({ status: 'halted', issues: ['badOil'] });
  });

  it('油污不能倒在自己摆的障碍上', () => {
    const [both] = gridTasks(parseGridLevel({ ...SPILL, followUps: [], maxWalls: 1, maxOils: 1 }));
    expect(runPlan(both, { ...bfs, walls: [2], oils: [2] })).toMatchObject({ status: 'halted', issues: ['badOil'] });
    expect(runPlan(both, { ...bfs, walls: [2], oils: [3] })).toMatchObject({ status: 'done', walls: 1, oils: 1 });
  });

  it('“至少慢多少”是下限约束：倒在它路上才算数，而且得留一条干净的路', () => {
    const run = (oils: Cell[]) => runPlan(spill, { ...bfs, oils });
    const none = run([]);
    expect(none).toMatchObject({ arrived: true, steps: 6, cost: 6, bestCost: 6, oils: 0 });
    expect(judgeGrid(level, spill, none)).toEqual({ status: 'fail', violations: [{ type: 'minExtraCost', value: 0, limit: 4 }] });
    // 路上倒一格：穿过去多花 2，绕过去也多走 2 步，一样
    expect(gridMetric('extraCost', run([9]))).toBe(0);
    expect(gridMetric('extraCost', run([9, 10]))).toBe(2);
    // 倒在它不走的那一排：没有用
    expect(gridMetric('extraCost', run([1, 2, 3]))).toBe(0);
    const three = run([9, 10, 11]);
    expect(three).toMatchObject({ steps: 6, shortestSteps: 6, cost: 12, bestCost: 8, oils: 3 });
    expect(three.map.terrain[9]).toBe('oil');
    expect(spill.map.terrain[9]).toBe('floor');
    expect(judgeGrid(level, spill, three)).toEqual({ status: 'pass', violations: [], rating: { simplicity: 'excellent' } });
    expect(judgeGrid(level, spill, run([8, 9, 10, 11])).rating).toEqual({ simplicity: 'good' });
    expect(gridMetric('oils', three)).toBe(3);
  });
});

// ---------- 自己拼芯片（第 5 关） ----------

describe('自己拼芯片', () => {
  it('两个旋钮拼出五种芯片；按先后取的不看分数；分数没定时拼不出来', () => {
    expect(composeChip('first', null)).toEqual({ type: 'bfs' });
    expect(composeChip('first', 'h')).toEqual({ type: 'bfs' });
    expect(composeChip('last', 'sum')).toEqual({ type: 'dfs' });
    expect(composeChip('min', 'g')).toEqual({ type: 'astar', heuristic: 'zero' });
    expect(composeChip('min', 'h')).toEqual({ type: 'greedy', heuristic: 'manhattan' });
    expect(composeChip('min', 'sum')).toEqual({ type: 'astar', heuristic: 'manhattan' });
    expect(composeChip('min', null)).toBeNull();
  });

  it('拼出来的芯片再读回旋钮，是原来那一档；拼不出来的芯片读不回', () => {
    for (const take of KNOB_TAKES) {
      for (const score of KNOB_SCORES) {
        const chip = composeChip(take, score)!;
        expect(knobsOf(chip)).toEqual({ take, score: take === 'min' ? score : null });
      }
    }
    expect(knobsOf({ type: 'astar' })).toEqual({ take: 'min', score: 'sum' });
    expect(knobsOf({ type: 'greedy' })).toEqual({ take: 'min', score: 'h' });
    expect(knobsOf({ type: 'astar', heuristic: 'manhattanOil' })).toBeNull();
    expect(knobsOf({ type: 'greedy', heuristic: 'zero' })).toBeNull();
  });

  it('“只看已花”有自己的名字和说法', () => {
    expect(spentOnly({ type: 'astar', heuristic: 'zero' })).toBe(true);
    expect(spentOnly({ type: 'astar', heuristic: 'manhattan' })).toBe(false);
    expect(spentOnly({ type: 'bfs' })).toBe(false);
    expect(composedTitle({ type: 'astar', heuristic: 'zero' })).toBe('只看已花');
    expect(composedTitle({ type: 'astar', heuristic: 'manhattan' })).toBe('两头都算');
    expect(composedTitle({ type: 'dfs' })).toBe('走到黑');
    const map = parseMap(['S...', '.#..', '...G']);
    const trace = search(map, { type: 'astar', heuristic: 'zero' }, { open: true }).trace;
    const step = trace.find((t) => t.open!.some((item) => item.g > t.open![0].g))!;
    const late = step.open!.find((item) => item.g > step.open![0].g)!;
    const check = checkNext(map, 'astar', step.open!, new Set(), late.cell);
    expect(nextErrorText(check, true)).toContain(`已花 ${late.g}`);
    expect(nextErrorText(check, true)).not.toContain('估计');
    expect(nextErrorText(check)).toContain('估计还剩 0');
  });

  it('每一步代价相同时，“只看已花”和“铺开找”探查的格子和先后完全一样，路也一样长（随机地图，没有油污）', () => {
    fc.assert(
      fc.property(mapArb, (m) => {
        const flat = { ...m, terrain: m.terrain.map((t) => (t === 'oil' ? 'floor' : t)) };
        const spent = search(flat, composeChip('min', 'g')!);
        const bfs = search(flat, composeChip('first', null)!);
        expect(spent.found).toBe(bfs.found);
        expect(spent.steps).toBe(bfs.steps);
        expect(spent.trace.map((step) => step.cell)).toEqual(bfs.trace.map((step) => step.cell));
      }),
      { numRuns: 200 },
    );
  });

  it('关卡写了 compose，各张订单都带着', () => {
    const tasks = gridTasks(parseGridLevel({ ...LEVEL, compose: true }));
    expect(tasks.map((t) => t.compose)).toEqual([true, true, true]);
    expect(gridTasks(parseGridLevel(LEVEL)).every((t) => !t.compose)).toBe(true);
  });
});

describe('物流区的蓝图码', () => {
  const planArb: fc.Arbitrary<GridPlan> = fc.record(
    {
      chip: fc.constantFrom(...ALL_CHIPS),
      walls: fc.array(fc.integer({ min: 0, max: 200 }), { maxLength: 8 }),
      oils: fc.array(fc.integer({ min: 0, max: 200 }), { maxLength: 8 }),
      route: fc.array(fc.constantFrom('U', 'R', 'D', 'L'), { maxLength: 40 }).map((a) => a.join('')),
      picks: fc.array(fc.integer({ min: 0, max: 200 }), { maxLength: 60 }),
    },
    { requiredKeys: [] },
  );

  it('编码后再解码，与原来相同（随机方案）', () => {
    fc.assert(
      fc.property(planArb, fc.constantFrom('main', 'short'), (plan, task) => {
        const bp = { kind: 'grid' as const, format: 1 as const, engine: 1, levelId: 'L03', levelVersion: 2, task, plan };
        const code = encodeGridBlueprint(bp);
        expect(code.startsWith('RF1.')).toBe(true);
        expect(decodeGridBlueprint(code)).toEqual({ ok: true, blueprint: bp });
      }),
      { numRuns: 200 },
    );
  });

  it('读不懂、不完整的码都拒绝', () => {
    const code = encodeGridBlueprint({ kind: 'grid', format: 1, engine: 1, levelId: 'L03', levelVersion: 1, task: 'main', plan: { chip: { type: 'bfs' } } });
    expect(decodeGridBlueprint('随便写的')).toEqual({ ok: false, error: 'format' });
    expect(decodeGridBlueprint(code.slice(0, -1))).toEqual({ ok: false, error: 'checksum' });
    expect(decodeGridBlueprint(`  ${code}\n`).ok).toBe(true);
  });

  it('物流区的码贴进生产线读不出来，反过来也一样', () => {
    const grid = encodeGridBlueprint({ kind: 'grid', format: 1, engine: 1, levelId: 'L03', levelVersion: 1, task: 'main', plan: {} });
    const line = encodeBlueprint({ kind: 'line', format: 1, engine: 1, levelId: 'Q02', levelVersion: 1, root: null });
    expect(decodeBlueprint(grid)).toEqual({ ok: false, error: 'schema' });
    expect(decodeGridBlueprint(line)).toEqual({ ok: false, error: 'schema' });
  });
});
