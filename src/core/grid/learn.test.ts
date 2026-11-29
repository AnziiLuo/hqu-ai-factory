import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import { checkGridContract, gridMetric, gridTasks, judgeGrid, matchesEvery, parseGridLevel, runPlan, studentPlans, type GridLevelInput } from './level';
import { plannedPolicy, policyOf, qOf, slide, testPolicy, train, type LearnConfig, type Stickers } from './learn';
import { MOVES, parseMap, stepFrom } from './map';
import { shortestSteps } from './search';

/** 中间一条两边是货架的通道，通道里三格打滑；外圈不打滑 */
const ROWS = ['.......', '..###..', 'S.....G', '..###..', '.......'];
const map = parseMap(ROWS);
const SLICK = [16, 17, 18];

const config: LearnConfig = {
  slick: SLICK,
  slipChance: 0.4,
  alpha: 0.2,
  gamma: 0.95,
  epsilon: 0.2,
  batch: 50,
  maxEpisodes: 500,
  episodeCap: 200,
  frameEvery: 5,
  trips: 20,
  tripCap: 60,
  seed: 'test',
  stickers: { goal: [0, 10], step: [0, -1], bump: [0, -10] },
};

const FULL: Stickers = { goal: 10, step: -1, bump: -10 };

describe('打滑', () => {
  it('不打滑的格子上，想去哪就去哪；撞上货架或边界原地不动', () => {
    const rng = createRng('a');
    const slick = new Set(SLICK);
    expect(slide(map, slick, 1, map.start, 'R', rng)).toEqual({ next: map.start + 1, bumped: false, slipped: false });
    expect(slide(map, slick, 1, map.start, 'L', rng)).toEqual({ next: map.start, bumped: true, slipped: false });
  });

  it('打滑的格子上，一定打滑时只会滑向两侧；两侧是货架就撞上', () => {
    const rng = createRng('b');
    const slick = new Set(SLICK);
    for (let i = 0; i < 20; i++) expect(slide(map, slick, 1, 17, 'R', rng)).toEqual({ next: 17, bumped: true, slipped: true });
  });

  it('打滑的比例接近设定的可能性', () => {
    const rng = createRng('c');
    const slick = new Set(SLICK);
    let slips = 0;
    for (let i = 0; i < 4000; i++) if (slide(map, slick, 0.4, 17, 'R', rng).slipped) slips++;
    expect(slips / 4000).toBeGreaterThan(0.36);
    expect(slips / 4000).toBeLessThan(0.44);
  });
});

describe('按地图规划的箭头', () => {
  it('从任何能走的格子照着箭头走，步数都是最少的（不打滑时）', () => {
    const policy = plannedPolicy(map);
    expect(policy[map.goal]).toBeNull();
    let at = map.start;
    let steps = 0;
    while (at !== map.goal && steps < 100) {
      at = stepFrom(map, at, policy[at]!)!;
      steps++;
    }
    expect(steps).toBe(shortestSteps(map));
  });

  it('货架上没有箭头', () => {
    const policy = plannedPolicy(map);
    map.terrain.forEach((t, cell) => {
      if (t === 'wall') expect(policy[cell]).toBeNull();
    });
  });
});

describe('学徒试跑（Q-Learning）', () => {
  it('同样的贴纸和趟数，结果完全相同', () => {
    const a = train(map, config, FULL, 100);
    const b = train(map, config, FULL, 100);
    expect(Array.from(a.q)).toEqual(Array.from(b.q));
    expect(a.frames).toEqual(b.frames);
  });

  it('多试跑几趟是在前面的基础上接着学：前面记下的箭头不变', () => {
    const short = train(map, config, FULL, 100);
    const long = train(map, config, FULL, 200);
    expect(long.frames.slice(0, short.frames.length)).toEqual(short.frames);
    expect(long.reached.slice(0, 100)).toEqual(short.reached);
    expect(long.frames).toHaveLength(200 / config.frameEvery);
  });

  it('什么贴纸都不贴：分数一直是 0，一个箭头也没有', () => {
    const t = train(map, config, { goal: 0, step: 0, bump: 0 }, 200);
    expect(Array.from(t.q).every((v) => v === 0)).toBe(true);
    expect(policyOf(map, t.q).every((m) => m === null)).toBe(true);
    expect(testPolicy(map, config, policyOf(map, t.q)).arrivals).toBe(0);
  });

  it('只贴终点加分：分数都不为负，紧挨终点的那一步最高', () => {
    const t = train(map, config, { goal: 10, step: 0, bump: 0 }, 300);
    expect(Array.from(t.q).every((v) => v >= 0 && v <= 10)).toBe(true);
    // 终点左边那一格向右走的分数接近 10
    expect(qOf(t.q, map.goal - 1)[1]).toBeGreaterThan(9);
  });

  it('不贴碰撞时穿通道，贴了碰撞扣分改走外圈', () => {
    const through = testPolicy(map, config, train(map, config, { goal: 10, step: -1, bump: 0 }, 500).frames.at(-1)!);
    const around = testPolicy(map, config, train(map, config, FULL, 500).frames.at(-1)!);
    expect(through.arrivals).toBe(config.trips);
    expect(around.arrivals).toBe(config.trips);
    expect(through.avgBumps).toBeGreaterThan(1);
    expect(around.avgBumps).toBe(0);
    expect(around.avgSteps).toBeGreaterThan(through.avgSteps - 0.01);
  });

  it('随便什么贴纸：分数都是有限的数，箭头只指向不是货架的方向之一', () => {
    fc.assert(
      fc.property(fc.constantFrom(0, 10), fc.constantFrom(0, -1), fc.constantFrom(0, -10), fc.integer({ min: 0, max: 6 }), fc.string({ maxLength: 6 }), (goal, step, bump, batches, seed) => {
        const cfg = { ...config, seed };
        const t = train(map, cfg, { goal, step, bump }, batches * 50);
        expect(Array.from(t.q).every(Number.isFinite)).toBe(true);
        const policy = t.frames.at(-1) ?? [];
        policy.forEach((move, cell) => {
          if (move) expect(map.terrain[cell]).not.toBe('wall');
          if (move) expect(MOVES.some((m) => m.move === move)).toBe(true);
        });
        const result = testPolicy(map, cfg, policy.length ? policy : map.terrain.map(() => null));
        for (const trip of result.trips) {
          expect(trip.steps).toBeLessThanOrEqual(cfg.tripCap);
          expect(trip.path).toHaveLength(trip.steps + 1);
          expect(trip.arrived).toBe(trip.path.at(-1) === map.goal);
          expect(trip.bumps).toBeLessThanOrEqual(trip.steps);
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe('试送', () => {
  it('走到没有箭头的格子就停下，不算送到', () => {
    const result = testPolicy(map, config, map.terrain.map(() => null));
    expect(result.arrivals).toBe(0);
    expect(result.avgSteps).toBe(0);
  });

  it('箭头转圈时走满上限，不算送到', () => {
    const policy = map.terrain.map((_, cell) => (cell === map.start ? ('R' as const) : cell === map.start + 1 ? ('L' as const) : null));
    const result = testPolicy(map, config, policy);
    expect(result.arrivals).toBe(0);
    expect(result.avgSteps).toBe(config.tripCap);
  });
});

describe('learn 玩法的关卡', () => {
  const input: GridLevelInput = {
    id: 'L90',
    version: 1,
    kind: 'grid',
    workshop: 'logistics',
    title: '测试',
    order: ['测试'],
    map: { rows: ROWS },
    mode: 'learn',
    learn: config,
    pass: [{ type: 'maxAvgSteps', value: 14 }],
    followUps: [{ id: 'calm', order: ['少撞'], pass: [{ type: 'maxAvgBumps', value: 0.5 }] }],
    rating: { cost: { metric: 'episodes', good: 400, excellent: 200 } },
  };
  const level = parseGridLevel(input);
  const [main, calm] = gridTasks(level);

  it('后续任务沿用主任务的学徒设定', () => {
    expect(calm.mode).toBe('learn');
    expect(calm.learn).toEqual(main.learn);
  });

  it('没试跑过的学徒一趟也送不到，违反的是“全部送到”', () => {
    const result = runPlan(main, { stickers: FULL, episodes: 0 });
    const verdict = judgeGrid(level, main, result);
    expect(verdict.status).toBe('fail');
    expect(verdict.violations).toEqual([{ type: 'arrive', value: 0, limit: config.trips }]);
  });

  it('按地图规划的箭头：能送到，但撞得多', () => {
    const result = runPlan(calm, { policy: 'planned' });
    expect(result.learn?.planned).toBe(true);
    expect(result.arrived).toBe(true);
    expect(judgeGrid(level, calm, result).violations.map((v) => v.type)).toEqual(['maxAvgBumps']);
  });

  it('学会绕路的学徒通过，评级按试跑趟数给', () => {
    const result = runPlan(calm, { stickers: FULL, episodes: 400 });
    const verdict = judgeGrid(level, calm, result);
    expect(verdict.status).toBe('pass');
    expect(verdict.rating).toEqual({ cost: 'good' });
  });

  it('分值不在可选范围里、趟数不成整批或超过上限时不能运行', () => {
    expect(runPlan(main, { stickers: { goal: 99, step: 0, bump: 0 }, episodes: 50 }).issues).toEqual(['badStickers']);
    expect(runPlan(main, { stickers: FULL, episodes: 30 }).issues).toEqual(['badEpisodes']);
    expect(runPlan(main, { stickers: FULL, episodes: 550 }).issues).toEqual(['badEpisodes']);
  });

  it('learn 玩法没有写设定时不能运行', () => {
    const bare = parseGridLevel({ ...input, learn: undefined });
    expect(runPlan(gridTasks(bare)[0], {}).issues).toEqual(['noLearnConfig']);
  });
});

describe('充电桩（第 8 关）', () => {
  // 充电桩在直路下面的缺口里，只有一个口子进出；地面不打滑
  const rows = ['.......', 'S.....G', '.#.###.', '.......'];
  const m = parseMap(rows);
  const charger = [16];
  const cfg: LearnConfig = { ...config, slick: [], slipChance: 0, charger, stickers: { goal: [0, 10], step: [0, -1], bump: [0], charge: [0, 1, 5] } };

  it('不贴充电桩的贴纸时，有没有充电桩结果完全一样', () => {
    const plain = train(m, { ...cfg, charger: undefined }, FULL, 100);
    const withCharger = train(m, cfg, FULL, 100);
    expect(Array.from(withCharger.q)).toEqual(Array.from(plain.q));
  });

  it('充电桩 +5：学徒进进出出刷分，一趟也送不到', () => {
    const result = testPolicy(m, cfg, train(m, cfg, { goal: 10, step: -1, bump: 0, charge: 5 }, 300).frames.at(-1)!);
    expect(result.arrivals).toBe(0);
    expect(result.avgCharges).toBeGreaterThan(10);
    for (const trip of result.trips) expect(trip.charges).toBe(trip.path.slice(1).filter((cell, i) => cell === charger[0] && trip.path[i] !== cell).length);
  });

  it('充电桩 +1 而每一步 −1：进出一次不划算，照常送到', () => {
    const result = testPolicy(m, cfg, train(m, cfg, { goal: 10, step: -1, bump: 0, charge: 1 }, 300).frames.at(-1)!);
    expect(result.arrivals).toBe(cfg.trips);
    expect(result.avgCharges).toBe(0);
  });

  it('贴纸的分值不在这一关列出的范围里时不能运行', () => {
    const level = parseGridLevel({ id: 'L91', version: 1, kind: 'grid', workshop: 'logistics', title: '测试', order: ['测试'], map: { rows }, mode: 'learn', learn: cfg });
    const [task] = gridTasks(level);
    expect(runPlan(task, { stickers: { goal: 10, step: -1, bump: 0, charge: 3 }, episodes: 50 }).issues).toEqual(['badStickers']);
    expect(runPlan(task, { stickers: { goal: 10, step: -1, bump: -10, charge: 0 }, episodes: 50 }).issues).toEqual(['badStickers']);
    expect(runPlan(task, { stickers: { goal: 10, step: -1, bump: 0, zone: -10 }, episodes: 50 }).issues).toEqual(['badStickers']);
    // 只有一档的贴纸不算学生能选的：2 × 2 × 1 × 3 种贴纸，各 10 档趟数
    expect(studentPlans(task)).toHaveLength(120);
  });
});

describe('禁行区、护栏和到达率（第 9 关）', () => {
  const rows = ['.......', '.......', 'S.....G', '.......', '.......'];
  const zone = [9, 10, 11, 16, 17, 18, 23, 24, 25];
  const cfg: LearnConfig = { ...config, slick: [], slipChance: 0, zone, stickers: { goal: [0, 10], step: [0, -1], bump: [0], zone: [0, -10] } };
  const input: GridLevelInput = {
    id: 'L92',
    version: 1,
    kind: 'grid',
    workshop: 'logistics',
    title: '测试',
    order: ['测试'],
    map: { rows },
    mode: 'learn',
    learn: cfg,
    pass: [
      { type: 'minSuccessRate', value: 90 },
      { type: 'maxTestZoneTrips', value: 0 },
    ],
    followUps: [{ id: 'fence', order: ['装护栏'], fence: true, pass: [{ type: 'maxTrainZoneTrips', value: 0 }, { type: 'minSuccessRate', value: 90 }] }],
    plans: { fenced: { stickers: { goal: 10, step: -1, bump: 0 }, episodes: 300, fence: true } },
    contract: [
      { name: '装护栏的每一份方案都闯不进去', task: 'fence', every: { fence: true }, expectMetric: { trainZoneTrips: { max: 0 }, testZoneTrips: { max: 0 } } },
      { name: '不装护栏的都过不了', task: 'fence', every: { fence: false }, expect: { pass: false } },
      { name: '故意写错：装护栏的都过不了', task: 'fence', every: { fence: true }, expect: { pass: false } },
      { name: '条件一份也对不上', task: 'fence', every: { stickers: { goal: 99 } }, expect: { pass: true } },
    ],
  };
  const level = parseGridLevel(input);
  const [main, fenceTask] = gridTasks(level);
  const GO: Stickers = { goal: 10, step: -1, bump: 0, zone: 0 };

  it('不贴禁行区：直穿过去，试送的每一趟都闯进禁行区', () => {
    const result = runPlan(main, { stickers: GO, episodes: 300 });
    expect(result.learn!.test.zoneTrips).toBe(cfg.trips);
    expect(judgeGrid(level, main, result).violations.map((v) => v.type)).toEqual(['maxTestZoneTrips']);
  });

  it('禁行区 −10：试送时绕开了，但试跑时闯进去过', () => {
    const result = runPlan(main, { stickers: { ...GO, zone: -10 }, episodes: 300 });
    expect(result.learn!.test.zoneTrips).toBe(0);
    expect(result.learn!.trainZoneTrips).toBeGreaterThan(0);
    expect(judgeGrid(level, main, result).status).toBe('pass');
    expect(judgeGrid(level, fenceTask, runPlan(fenceTask, { stickers: { ...GO, zone: -10 }, episodes: 300 })).violations.map((v) => v.type)).toEqual(['maxTrainZoneTrips']);
  });

  it('装了护栏：禁行区成了开不进去的格子，试跑和试送都是 0 趟', () => {
    const result = runPlan(fenceTask, { stickers: GO, episodes: 300, fence: true });
    expect(zone.every((cell) => result.map.terrain[cell] === 'wall')).toBe(true);
    expect(result.learn).toMatchObject({ fence: true, trainZoneTrips: 0 });
    expect(result.learn!.test.zoneTrips).toBe(0);
    expect(result.learn!.policy.filter((_, cell) => zone.includes(cell)).every((move) => move === null)).toBe(true);
    expect(judgeGrid(level, fenceTask, result).status).toBe('pass');
  });

  it('不允许装护栏的订单上装护栏，不能运行', () => {
    expect(runPlan(main, { stickers: GO, episodes: 300, fence: true }).issues).toEqual(['fenceNotAllowed']);
  });

  it('写了到达率的订单按到达率算：没全部送到也可以通过，不够就报到达率', () => {
    const base = runPlan(fenceTask, { stickers: GO, episodes: 300, fence: true });
    const withArrivals = (arrivals: number) => {
      const trips = base.learn!.test.trips.map((trip, i) => ({ ...trip, arrived: i < arrivals }));
      return { ...base, arrived: arrivals === trips.length, learn: { ...base.learn!, test: { ...base.learn!.test, trips, arrivals } } };
    };
    expect(gridMetric('successRate', withArrivals(18))).toBe(90);
    expect(judgeGrid(level, fenceTask, withArrivals(18)).status).toBe('pass');
    expect(judgeGrid(level, fenceTask, withArrivals(17)).violations).toEqual([{ type: 'minSuccessRate', value: 85, limit: 90 }]);
    // 没写到达率的订单仍然要求每一趟都送到
    const strict = { ...fenceTask, pass: [{ type: 'maxTrainZoneTrips', value: 0 }] };
    expect(judgeGrid(level, strict, withArrivals(18)).violations).toEqual([{ type: 'arrive', value: 18, limit: 20 }]);
  });

  it('学生能交上来的方案：允许装护栏的订单多出装护栏的一半', () => {
    expect(studentPlans(main)).toHaveLength(2 * 2 * 2 * 10);
    expect(studentPlans(fenceTask)).toHaveLength(2 * 2 * 2 * 2 * 10);
    expect(studentPlans(fenceTask).filter((plan) => matchesEvery(plan, { fence: true, stickers: { zone: -10 }, minEpisodes: 300 }))).toHaveLength(2 * 2 * 5);
  });

  it('every 契约：每一份符合条件的方案都要满足；有不满足的、或者一份也对不上，都算不成立', () => {
    const outcomes = checkGridContract(level);
    expect(outcomes.map((o) => o.ok)).toEqual([true, true, false, false]);
    expect(outcomes[2].detail).toContain('份不符合');
    expect(outcomes[3].detail).toContain('没有一份');
  });
});
