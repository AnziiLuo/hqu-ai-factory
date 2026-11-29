import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import { makeShifts } from './data';
import { BOWL_NOTE, cartMoveText, cartText, tripBandText, tripGuessText } from './describe';
import { energyTasks, judgeEnergy, parseEnergyLevel, runEnergy, TRIP_BANDS, tripBandOf, tripBandRange, tripsIfExtended, type EnergyLevel } from './level';
import { cartAt, descend, descentBowl, fitLeastSquares, type Shift } from './model';

const load = (id: string): EnergyLevel => parseEnergyLevel(JSON.parse(readFileSync(join(__dirname, '../../content/levels', `${id}.json`), 'utf8')));

const shiftsOf = (seed: string, n = 16): Shift[] => makeShifts(createRng(seed), { n, prefix: 'a', load: [20, 100], noise: 8 });
const START = { slope: 0, intercept: 0 };

describe('一步一步校准：U 形槽里的小车', () => {
  it('槽底就是最小二乘的解，高度是那里偏差平方的平均数', () => {
    for (const seed of ['bowl-1', 'bowl-2', 'bowl-3']) {
      const shifts = shiftsOf(seed);
      const best = fitLeastSquares(shifts, ['load']);
      const bowl = descentBowl(shifts, 'load');
      expect(bowl.slope).toBeCloseTo(best.weights.load, 9);
      expect(bowl.intercept).toBeCloseTo(best.intercept, 9);
      const mse = shifts.reduce((s, r) => s + (best.intercept + best.weights.load * r.x.load - r.power) ** 2, 0) / shifts.length;
      expect(bowl.mse).toBeCloseTo(mse, 2);
      // 噪声的标准差是 8：槽底不会是 0，也不会离 64 太远
      expect(bowl.mse).toBeGreaterThan(5);
      expect(bowl.mse).toBeLessThan(200);
    }
  });

  it('每走一步，离槽底的距离正好乘以 (1 − 2×步长)；高出槽底的部分是距离的平方', () => {
    const shifts = shiftsOf('bowl-walk');
    const bowl = descentBowl(shifts, 'load');
    for (const rate of [0.02, 0.1, 0.3, 0.9, 1.1]) {
      const path = descend(shifts, 'load', rate, 10, START);
      expect(path).toHaveLength(11);
      expect(path[0].offset).toBeGreaterThan(0);
      path.forEach((p, k) => {
        const expected = path[0].offset * (1 - 2 * rate) ** k;
        // 每一步的数都四舍五入到两位小数
        expect(Math.abs(p.offset - expected)).toBeLessThan(0.02 + Math.abs(expected) * 1e-4);
        const { offset, height } = cartAt(p, bowl);
        expect(offset).toBe(p.offset);
        expect(Math.abs(height - p.offset ** 2)).toBeLessThan(0.05 + p.offset ** 2 * 1e-3 + Math.abs(p.offset) * 0.02);
      });
    }
  });

  it('步长小了爬不动，0.5 一步到底，大了冲到对面，再大越冲越高', () => {
    const shifts = shiftsOf('bowl-rates');
    const bowl = descentBowl(shifts, 'load');
    const walk = (rate: number) => descend(shifts, 'load', rate, 10, START);

    const tiny = walk(0.02);
    expect(tiny.every((p) => p.offset > 0)).toBe(true);
    expect(tiny[10].offset).toBeGreaterThan(tiny[0].offset * 0.6);

    const exact = walk(0.5);
    expect(Math.abs(exact[1].offset)).toBeLessThan(0.02);
    expect(exact[1].mse).toBeCloseTo(bowl.mse, 1);
    expect(exact[1].slope).toBeCloseTo(bowl.slope, 6);
    expect(exact[1].intercept).toBeCloseTo(bowl.intercept, 6);

    const bouncy = walk(0.9);
    bouncy.slice(1).forEach((p, i) => {
      // 一步在这边、一步在那边，一步比一步低
      expect(Math.sign(p.offset)).toBe(i % 2 === 0 ? -1 : 1);
      expect(p.mse).toBeLessThan(bouncy[i].mse);
    });

    const wild = walk(1.1);
    wild.slice(1).forEach((p, i) => {
      expect(Math.sign(p.offset)).toBe(i % 2 === 0 ? -1 : 1);
      expect(Math.abs(p.offset)).toBeGreaterThan(Math.abs(wild[i].offset));
      expect(p.mse).toBeGreaterThan(wild[i].mse);
      expect(p.mae).toBeGreaterThan(wild[i].mae);
    });
  });

  it('从槽底出发就不动；原来的斜率、截距、平均偏差没有变', () => {
    const shifts = shiftsOf('bowl-still');
    const bowl = descentBowl(shifts, 'load');
    const still = descend(shifts, 'load', 0.3, 3, bowl);
    for (const p of still) {
      expect(Math.abs(p.offset)).toBeLessThan(0.01);
      expect(cartAt(p, bowl).height).toBeLessThan(0.02);
    }
    const level = load('E04');
    const task = energyTasks(level)[0];
    const result = runEnergy(task, { rate: 0.3, steps: 10 });
    const last = result.path[10];
    expect(result.train.stats.mae).toBe(last.mae);
    expect(result.predictor?.weights.load).toBe(last.slope);
    // 平均偏差和偏差平方的平均数是两个量：后者不小于前者的平方
    for (const p of result.path) expect(p.mse).toBeGreaterThanOrEqual(p.mae ** 2 - 0.5);
  });

  it('小车的位置写成一句话', () => {
    const shifts = shiftsOf('bowl-text');
    const bowl = descentBowl(shifts, 'load');
    const wild = descend(shifts, 'load', 1.1, 2, START);
    expect(cartText(wild[0], bowl)).toContain('出厂设置');
    expect(cartText(wild[0], bowl)).toContain('在出发的这一侧');
    expect(cartText(wild[1], bowl)).toContain('冲到了槽底的对面');
    expect(cartText(wild[1], bowl)).toContain(`离槽底 ${Math.round(Math.abs(wild[1].offset) * 10) / 10}`);
    expect(cartMoveText(wild[0], wild[1])).toContain('越冲越高');
    const bouncy = descend(shifts, 'load', 0.9, 1, START);
    expect(cartMoveText(bouncy[0], bouncy[1])).toContain('来回晃着往下走');
    const tiny = descend(shifts, 'load', 0.02, 1, START);
    expect(cartMoveText(tiny[0], tiny[1])).toContain('步长太小');
    const steady = descend(shifts, 'load', 0.3, 1, START);
    expect(cartMoveText(steady[0], steady[1])).toContain('下去了一截');
    const exact = descend(shifts, 'load', 0.5, 2, START);
    expect(cartMoveText(exact[0], exact[1])).toContain('落在槽底');
    expect(cartText(exact[1], bowl)).toContain('到槽底了');
    expect(BOWL_NOTE).toContain('偏差平方的平均数');
    expect(BOWL_NOTE).toContain('平均偏差');
  });
});

describe('第 6 关：自己挑出要放到一边的班次', () => {
  const level = load('E06');
  const [main, margin] = energyTasks(level);
  const outlier = main.data.train.find((s) => s.tags?.includes('outlier'))!;
  const normal = main.data.train.filter((s) => s.id !== outlier.id);

  it('班次的名字上不写哪个是异常的', () => {
    for (const s of [...main.data.train, ...main.data.test]) expect(s.name).not.toMatch(/卡滞|异常/);
    expect(main.maxExclude).toBe(2);
    expect(margin.maxExclude).toBe(2);
  });

  it('不放：和原来“带着异常班次”一样，过不了；没有对照的统计', () => {
    const none = runEnergy(main, { exclude: [] });
    const keep = runEnergy(main, { drop: false });
    expect(none.test.stats).toEqual(keep.test.stats);
    expect(none.excluded).toEqual([]);
    expect(none.trainKept).toBeNull();
    expect(none.fitCount).toBe(main.data.train.length);
    expect(judgeEnergy(level, main, none).status).toBe('fail');
  });

  it('放对：和按标记去掉是同一条线，通过；对照的统计里均方根偏差降得比平均偏差多', () => {
    const right = runEnergy(main, { exclude: [outlier.id] });
    const drop = runEnergy(main, { drop: true });
    expect(right.predictor).toEqual(drop.predictor);
    expect(right.test.stats).toEqual(drop.test.stats);
    expect(right.excluded).toEqual([outlier.id]);
    expect(drop.excluded).toEqual([outlier.id]);
    expect(right.fitCount).toBe(main.data.train.length - 1);
    expect(right.trainKept).toEqual(right.trainClean);
    expect(right.train.stats.rmse - right.trainKept!.rmse).toBeGreaterThan(right.train.stats.mae - right.trainKept!.mae);
    expect(judgeEnergy(level, main, right).status).toBe('pass');
  });

  it('放错：任何一个正常班次、任何两个正常班次放到一边，都过不了；带上异常班次的任何一对都能过', () => {
    for (const a of normal) {
      const wrong = runEnergy(main, { exclude: [a.id] });
      expect(wrong.excluded).toEqual([a.id]);
      expect(wrong.trainKept!.n).toBe(main.data.train.length - 1);
      expect(judgeEnergy(level, main, wrong).status).toBe('fail');
      expect(judgeEnergy(level, main, runEnergy(main, { exclude: [a.id, outlier.id] })).status).toBe('pass');
    }
    normal.forEach((a, i) => {
      for (const b of normal.slice(i + 1)) expect(judgeEnergy(level, main, runEnergy(main, { exclude: [a.id, b.id] })).status).toBe('fail');
    });
  });

  it('放得太多、放了不在这一批里的班次，不能运行；重复的只算一个；excluded 按班次的先后', () => {
    const ids = main.data.train.map((s) => s.id);
    expect(runEnergy(main, { exclude: ids.slice(0, 3) }).issues).toEqual(['tooManyExcluded']);
    expect(runEnergy(main, { exclude: ['nope'] }).issues).toEqual(['badExclude']);
    expect(runEnergy(main, { exclude: [main.data.test[0].id] }).issues).toEqual(['badExclude']);
    expect(runEnergy(main, { exclude: [ids[4], ids[4], ids[1]] }).excluded).toEqual([ids[1], ids[4]]);
    // drop 和 exclude 可以一起用：drop 去掉的不占名额
    const both = runEnergy(main, { drop: true, exclude: [normal[0].id, normal[1].id] });
    expect(both.status).toBe('done');
    expect(both.excluded).toHaveLength(3);
  });

  it('别的玩法不认 exclude；第二张订单沿用放到一边的选择，结果和预置的正确选择一样', () => {
    const e02 = energyTasks(load('E02'))[0];
    const plain = runEnergy(e02, { slope: 2.4, intercept: 150 });
    expect(plain.excluded).toEqual([]);
    expect(plain.trainKept).toBeNull();
    const byTag = runEnergy(margin, level.plans['by-history']);
    const byPick = runEnergy(margin, { exclude: [outlier.id], margin: level.plans['by-history'].margin });
    expect(byPick.test.stats).toEqual(byTag.test.stats);
    expect(judgeEnergy(level, margin, byPick).status).toBe('pass');
    // 放到一边的那个班次还是会跳闸：余量兜不住它
    expect(byPick.train.rows.filter((r) => r.trip).map((r) => r.id)).toEqual([outlier.id]);
  });
});

describe('先表态', () => {
  it('订单上写着先表态的是第 3 关（先交一条线）和第 7 关的第一张（先猜跳闸几个）；后续订单不沿用', () => {
    expect(energyTasks(load('E03')).map((t) => t.stake)).toEqual(['line']);
    expect(energyTasks(load('E07')).map((t) => t.stake)).toEqual(['trips', null]);
    for (const id of ['E01', 'E02', 'E04', 'E05', 'E06']) expect(energyTasks(load(id)).every((t) => t.stake === null)).toBe(true);
  });

  it('几档猜测把 0 到 n 不重不漏地分开', () => {
    for (const n of [4, 10, 12, 20]) {
      const seen: number[] = [];
      for (const band of TRIP_BANDS) {
        const [lo, hi] = tripBandRange(band, n);
        for (let k = lo; k <= hi; k++) {
          seen.push(k);
          expect(tripBandOf(k, n)).toBe(band);
        }
      }
      expect(seen).toEqual(Array.from({ length: n + 1 }, (_, k) => k));
    }
    expect(TRIP_BANDS.map((band) => tripBandRange(band, 12))).toEqual([
      [0, 0],
      [1, 3],
      [4, 8],
      [9, 12],
    ]);
  });

  it('第 7 关：照样预估，12 个班次全跳闸；猜“几乎全部”才算猜中', () => {
    const [main] = energyTasks(load('E07'));
    const trips = tripsIfExtended(main);
    expect(trips).toBe(runEnergy(main, { source: 'old', scope: 'all' }).test.stats.trips);
    expect(trips).toBe(12);
    expect(tripBandOf(trips!, 12)).toBe('most');
    expect(tripGuessText('most', 12, 12)).toContain('猜中了');
    expect(tripGuessText('few', 12, 12)).toContain('没猜中');
    expect(tripGuessText('few', 12, 12)).toContain('实际跳闸 12 个');
    expect(tripBandText('none', 12)).toBe('一个也不跳');
    expect(tripBandText('few', 12)).toContain('1—3 个');
    expect(tripBandText('half', 12)).toContain('4—8 个');
    expect(tripBandText('most', 12)).toContain('9—12 个');
    expect(tripsIfExtended(energyTasks(load('E02'))[0])).toBeNull();
  });
});
