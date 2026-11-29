import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import { judgeStation } from '../station/kit';
import { evaluate, flatten, forward, randomChip, trainChip, unflatten } from './backprop';
import { bestPlainErrors, bestSoftErrors, gateSteps, judgeChip, makeParts, NEURON, neuronMetric, runNeuron, sigmoid, trainFrames, trainTrend, weighted, type NeuronPlan, type NeuronTask, type Part, type SoftGate, type TrainFrame, type TrainSetup } from './level';
import { neuronConstraintText, neuronViolationText, softGateText, TRAIN_TREND_TEXT, trainedGateText } from './describe';

const part = (id: string, hole: number, shaft: number, ok: 0 | 1): Part => ({ id, hole, shaft, ok });

function taskOf(parts: Part[], extra: Partial<NeuronTask> = {}): NeuronTask {
  return { id: 'main', index: 0, last: true, order: [], intro: [], hints: [], pass: [], startPlan: null, mode: 'cut', data: { train: parts, test: parts }, units: ['plain', 'soft'], bands: [], train: null, ...extra };
}

/** 间隙不小于 2 才合格 */
const GAP: Part[] = [part('a', 5, 1, 1), part('b', 9, 6, 1), part('c', 3, 0.5, 1), part('d', 5, 4, 0), part('e', 9, 8.5, 0), part('f', 2, 1, 0)];
/** 间隙在 2 到 6 之间才合格 */
const BAND: Part[] = [part('a', 5, 1, 1), part('b', 9, 6, 1), part('c', 8, 3, 1), part('d', 5, 4, 0), part('e', 9, 8.5, 0), part('f', 9, 1, 0), part('g', 8, 0.5, 0)];
const REF: SoftGate = [1, -1, -2];

describe('软闸门', () => {
  it('加权和与手算一致', () => {
    expect(weighted(REF, 5, 1)).toBe(2);
    expect(weighted([2, -2, -4], 5, 1)).toBe(4);
    expect(weighted([-1, 1, 6], 9, 1)).toBe(-2);
  });

  it('参考解把间隙不小于 2 的全部放行，其余全部拦下', () => {
    const r = runNeuron(taskOf(GAP), { unit: 'soft', gate: REF });
    expect(r.status).toBe('done');
    expect(r.train.stats).toEqual({ n: 6, errors: 0, missed: 0, falseReject: 0, reviewed: 0 });
    expect(r.train.rows.map((row) => row.verdict)).toEqual(['pass', 'pass', 'pass', 'reject', 'reject', 'reject']);
  });

  it('权重和偏置同乘一个正数，硬判定的结果不变', () => {
    const a = runNeuron(taskOf(GAP), { unit: 'soft', gate: REF });
    const b = runNeuron(taskOf(GAP), { unit: 'soft', gate: [2, -2, -4] });
    expect(b.train.rows.map((r) => r.verdict)).toEqual(a.train.rows.map((r) => r.verdict));
  });

  it('加权和正好是 0 时放行', () => {
    const r = runNeuron(taskOf([part('x', 4, 2, 1)]), { unit: 'soft', gate: REF });
    expect(r.train.rows[0]).toMatchObject({ z: 0, verdict: 'pass', wrong: false });
  });

  it('普通闸门只看一个读数：孔径不小于阈值放行，轴径不大于阈值放行', () => {
    const hole = runNeuron(taskOf(GAP), { unit: 'plain', reading: 'hole', threshold: 5 });
    expect(hole.train.rows.map((r) => r.verdict)).toEqual(['pass', 'pass', 'reject', 'pass', 'pass', 'reject']);
    const shaft = runNeuron(taskOf(GAP), { unit: 'plain', reading: 'shaft', threshold: 1 });
    expect(shaft.train.rows.map((r) => r.verdict)).toEqual(['pass', 'reject', 'pass', 'reject', 'reject', 'pass']);
  });

  it('旋钮不在档位上、元件不在订单里，都不能运行', () => {
    expect(runNeuron(taskOf(GAP), { unit: 'soft', gate: [1.5, -1, -2] }).issues).toEqual(['badKnob']);
    expect(runNeuron(taskOf(GAP), { unit: 'soft', gate: [1, -1, -9] }).issues).toEqual(['badKnob']);
    expect(runNeuron(taskOf(GAP, { units: ['soft'] }), { unit: 'plain', reading: 'hole', threshold: 5 }).issues).toEqual(['unitNotAllowed']);
    expect(runNeuron(taskOf(GAP), { unit: 'soft' }).issues).toEqual(['incomplete']);
  });
});

describe('平滑输出与复核', () => {
  const task = taskOf([part('far', 9, 1, 1), part('near', 4.3, 2, 1), part('wrongSide', 3.9, 2, 1), part('low', 2, 1.5, 0)], { bands: [0.1, 0.3] });

  it('S 形函数在 0 处是 0.5，关于它对称', () => {
    expect(sigmoid(0)).toBe(0.5);
    expect(sigmoid(2) + sigmoid(-2)).toBeCloseTo(1, 12);
  });

  it('分数离 0.5 不到带宽的送复核，送复核的不算判错', () => {
    const hard = runNeuron(task, { unit: 'soft', gate: REF });
    expect(hard.train.stats.errors).toBe(1);
    const narrow = runNeuron(task, { unit: 'soft', gate: REF, smooth: true, band: 0.1 });
    expect(narrow.train.rows.map((r) => r.verdict)).toEqual(['pass', 'review', 'review', 'reject']);
    expect(narrow.train.stats).toMatchObject({ errors: 0, reviewed: 2 });
  });

  it('权重加倍，切分线不动，分数离 0.5 更远，同样的带宽送复核的更少', () => {
    const one = runNeuron(task, { unit: 'soft', gate: REF, smooth: true, band: 0.1 });
    const two = runNeuron(task, { unit: 'soft', gate: [2, -2, -4], smooth: true, band: 0.1 });
    expect(Math.abs(two.train.rows[1].score - 0.5)).toBeGreaterThan(Math.abs(one.train.rows[1].score - 0.5));
    expect(two.train.stats.reviewed).toBeLessThanOrEqual(one.train.stats.reviewed);
  });

  it('订单没有开放平滑输出，或者带宽不在可选的几档里，不能运行', () => {
    expect(runNeuron(taskOf(GAP), { unit: 'soft', gate: REF, smooth: true, band: 0.1 }).issues).toEqual(['smoothNotAllowed']);
    expect(runNeuron(task, { unit: 'soft', gate: REF, smooth: true, band: 0.25 }).issues).toEqual(['smoothNotAllowed']);
  });
});

describe('双层芯片', () => {
  const chip = taskOf(BAND, { mode: 'chip' });
  const ref: NeuronPlan = { h1: [1, -1, -2], h2: [-1, 1, 6], out: [1, 1, -2] };

  it('参考解：两刀夹住', () => {
    const r = runNeuron(chip, ref);
    expect(r.train.stats.errors).toBe(0);
    expect(r.gates).toBe(3);
    // 合格件全部落在（1，1）这个角上，不合格件一个也不在
    for (const row of r.train.rows) expect(row.hidden!.join('') === '11').toBe(row.ok === 1);
  });

  it('去掉中间闸门的判定，两层退化成一条线，夹不住', () => {
    const r = runNeuron(chip, { ...ref, linear: true });
    expect(r.train.stats.errors).toBeGreaterThan(0);
    // 第三个闸门看到的是 z1 + z2 − 2 = 2：和读数无关，全部放行
    expect(new Set(r.train.rows.map((row) => row.z))).toEqual(new Set([2]));
  });

  it('一个软闸门切不开“夹在中间”，普通闸门切不开“斜着的线”（穷举）', () => {
    expect(bestSoftErrors(chip)).toBeGreaterThan(0);
    expect(bestPlainErrors(taskOf(GAP))).toBeGreaterThan(0);
    expect(bestSoftErrors(taskOf(GAP))).toBe(0);
  });
});

describe('零件生成', () => {
  it('同一个种子生成同样的零件；标签与间隙一致；离分界线不小于给定的间隔', () => {
    const spec = { n: 40, prefix: 'p', min: 2, max: 6, margin: 0.6 };
    const a = makeParts(createRng('t').fork('x'), spec);
    expect(makeParts(createRng('t').fork('x'), spec)).toEqual(a);
    expect(a).toHaveLength(40);
    for (const p of a) {
      const gap = p.hole - p.shaft;
      expect(p.ok).toBe(gap >= 2 && gap <= 6 ? 1 : 0);
      expect(Math.min(Math.abs(gap - 2), Math.abs(gap - 6))).toBeGreaterThanOrEqual(0.5);
      expect(p.hole).toBeGreaterThanOrEqual(0);
      expect(p.hole).toBeLessThanOrEqual(10);
    }
    expect(a.some((p) => p.ok === 1) && a.some((p) => p.ok === 0)).toBe(true);
  });

  it('边界件带着标记，读数有误差', () => {
    const parts = makeParts(createRng('t').fork('e'), { n: 10, prefix: 'p', min: 2, margin: 1.5, edge: { count: 6, spread: 0.3, noise: 0.3 } });
    expect(parts.filter((p) => p.tags?.includes('edge'))).toHaveLength(6);
  });
});

describe('软闸门的式子', () => {
  it('写成学生读得懂的样子', () => {
    expect(softGateText([1, -1, -2])).toBe('孔径 − 轴径 − 2 ≥ 0 时放行');
    expect(softGateText([-1, 1, 6])).toBe('−孔径 + 轴径 + 6 ≥ 0 时放行');
    expect(softGateText([2, 0, 0])).toBe('2 × 孔径 ≥ 0 时放行');
    expect(softGateText([0, 0, 0])).toBe('0 ≥ 0 时放行');
  });
});

describe('拆开看：结果行里带着读数和每个闸门的加权和', () => {
  it('单个软闸门：读数原样带出来；算式的几个数和手算一致', () => {
    const r = runNeuron(taskOf(GAP), { unit: 'soft', gate: REF });
    expect(r.train.rows[0]).toMatchObject({ id: 'a', hole: 5, shaft: 1, z: 2, zs: null, hidden: null });
    expect(gateSteps(REF, 5, 1)).toEqual({ products: [5, -1], bias: -2, z: 2 });
    expect(gateSteps([0.3, -0.2, 0.1], 2, 1)).toEqual({ products: [0.6, -0.2], bias: 0.1, z: 0.5 });
  });

  it('双层芯片：两个中间闸门的加权和都留着，第三个闸门的加权和由它们的结果算出来', () => {
    const plan: NeuronPlan = { h1: [1, -1, -2], h2: [-1, 1, 6], out: [1, 1, -2] };
    const r = runNeuron(taskOf(BAND, { mode: 'chip' }), plan);
    for (const row of r.train.rows) {
      expect(row.zs).toEqual([weighted(plan.h1!, row.hole, row.shaft), weighted(plan.h2!, row.hole, row.shaft)]);
      expect(row.hidden).toEqual([row.zs![0] >= 0 ? 1 : 0, row.zs![1] >= 0 ? 1 : 0]);
      expect(row.z).toBe(weighted(plan.out!, row.hidden![0], row.hidden![1]));
    }
    // 去掉判定时，交给第三个闸门的就是加权和本身
    const linear = runNeuron(taskOf(BAND, { mode: 'chip' }), { ...plan, linear: true });
    for (const row of linear.train.rows) expect(row.hidden).toEqual(row.zs);
  });
});

describe('让芯片自己调', () => {
  const parts = makeParts(createRng('neuron-test').fork('train'), { n: 24, prefix: 'p', min: 2, max: 6, margin: 0.8 });
  const starts = [1, 2, 3].map((id) => ({ id, knobs: flatten(randomChip(createRng(`neuron-test-start-${id}`), 1)) }));
  const setup: TrainSetup = { rates: [0.3, 3], starts, batch: 100, maxEpochs: 400, every: 10 };
  const task = taskOf(parts, { mode: 'train', train: setup });

  it('trainChip 可以另外记下每次记录时的九个数；不要的时候结果和原来一样', () => {
    const start = unflatten(starts[0].knobs);
    const plain = trainChip(start, parts, 3, 200, 10);
    const kept = trainChip(start, parts, 3, 200, 10, true);
    expect(plain.frames).toBeUndefined();
    expect(kept.params).toEqual(plain.params);
    expect(kept.curve).toEqual(plain.curve);
    expect(kept.frames).toHaveLength(kept.curve.length);
    expect(kept.frames![0]).toEqual(starts[0].knobs);
    expect(kept.frames![kept.frames!.length - 1]).toEqual(flatten(kept.params));
  });

  it('还没训练时是起点；训练几轮就是整段训练的前面一段', () => {
    const fresh = runNeuron(task, { rate: 3, start: 1, epochs: 0 });
    expect(fresh.status).toBe('done');
    expect(fresh.training!.frames).toHaveLength(1);
    expect(fresh.training!.knobs).toEqual(starts[0].knobs);
    const half = runNeuron(task, { rate: 3, start: 1, epochs: 200 });
    const full = runNeuron(task, { rate: 3, start: 1, epochs: 400 });
    expect(half.training!.frames).toEqual(full.training!.frames.slice(0, 21));
    expect(full.training!.frames.map((f) => f.epoch)).toEqual(Array.from({ length: 41 }, (_, i) => i * 10));
    // 分批训练到 200 轮，和一口气训练 200 轮是同一组数
    expect(half.training!.knobs).toEqual(flatten(trainChip(unflatten(starts[0].knobs), parts, 3, 200).params));
  });

  it('逐件判定用的是最后的九个数：分数不低于 0.5 放行，和 evaluate 数出来的判错件数一致', () => {
    const r = runNeuron(task, { rate: 3, start: 2, epochs: 300 });
    const t = r.training!;
    const last = t.frames[t.frames.length - 1];
    expect(last.knobs).toEqual(t.knobs);
    expect(r.train.stats.errors).toBe(last.errors);
    expect(evaluate(unflatten(t.knobs), parts)).toEqual({ loss: last.loss, errors: last.errors });
    for (const row of r.train.rows) {
      const f = forward(unflatten(t.knobs), row.hole, row.shaft, row.ok);
      expect(row.verdict).toBe(f.y >= 0.5 ? 'pass' : 'reject');
      expect(row.score).toBeCloseTo(f.y, 3);
      expect(row.hidden![0]).toBeCloseTo(f.h1, 3);
      expect(row.zs![1]).toBeCloseTo(f.z2, 4);
    }
    expect(judgeChip(t.knobs, parts)).toEqual(r.train);
    expect(r.gates).toBe(3);
  });

  it('同一批零件上的训练只算一次；同样的方案结果完全相同', () => {
    expect(trainFrames(parts, setup, 3, 1)).toBe(trainFrames(parts, setup, 3, 1));
    expect(runNeuron(task, { rate: 0.3, start: 3, epochs: 100 })).toEqual(runNeuron({ ...task, data: { train: [...parts], test: parts } }, { rate: 0.3, start: 3, epochs: 100 }));
  });

  it('步长、起点不在订单给的里面，轮数不是一批的整数倍或者超过上限，都不能运行', () => {
    expect(runNeuron(task, { rate: 1, start: 1, epochs: 100 }).issues).toEqual(['badKnob']);
    expect(runNeuron(task, { rate: 3, start: 9, epochs: 100 }).issues).toEqual(['badKnob']);
    expect(runNeuron(task, { rate: 3, start: 1, epochs: 150 }).issues).toEqual(['badKnob']);
    expect(runNeuron(task, { rate: 3, start: 1, epochs: 500 }).issues).toEqual(['badKnob']);
    expect(runNeuron(task, { rate: 3 }).issues).toEqual(['incomplete']);
    expect(runNeuron(taskOf(parts, { mode: 'train' }), { rate: 3, start: 1, epochs: 0 }).issues).toEqual(['incomplete']);
  });

  it('指标和下限约束：训练了几轮、试产批上还判错几件', () => {
    const r = runNeuron(task, { rate: 0.3, start: 1, epochs: 400 });
    expect(neuronMetric('epochs', r)).toBe(400);
    expect(neuronMetric('trainErrors', r)).toBe(r.train.stats.errors);
    const level = { id: 'T', plans: {}, contract: [] };
    const have = r.train.stats.errors;
    const strict = judgeStation(NEURON, level, { ...task, pass: [{ type: 'minEpochs', value: 500 }, { type: 'minTrainErrors', value: have + 1 }] }, r);
    expect(strict.status).toBe('fail');
    expect(strict.violations.map((v) => v.type)).toEqual(['minEpochs', 'minTrainErrors']);
    expect(judgeStation(NEURON, level, { ...task, pass: [{ type: 'minEpochs', value: 400 }, { type: 'minTrainErrors', value: have }] }, r).status).toBe('pass');
    expect(neuronConstraintText({ type: 'minEpochs', value: 2000 })).toBe('训练满 2000 轮');
    expect(neuronViolationText({ type: 'minTrainErrors', value: 0, limit: 6 })).toContain('学会了');
  });

  it('训练到现在是什么情形：看最近的损失', () => {
    const at = (losses: number[], errors: number): TrainFrame[] => losses.map((loss, i) => ({ epoch: i * 10, knobs: [], loss, errors }));
    expect(trainTrend(at([0.2], 5))).toBe('start');
    expect(trainTrend(at([0.2, 0.1, 0.01], 0))).toBe('learned');
    expect(trainTrend(at([0.2, 0.15, 0.1, 0.09, 0.0899, 0.0898, 0.0898], 8), 3)).toBe('flat');
    expect(trainTrend(at([0.2, 0.18, 0.16, 0.14], 8))).toBe('falling');
    expect(trainTrend(at([0.2, 0.25, 0.18, 0.24, 0.19, 0.23], 15))).toBe('bouncing');
    expect(Object.keys(TRAIN_TREND_TEXT).sort()).toEqual(['bouncing', 'falling', 'flat', 'learned', 'start']);
  });

  it('自己调出来的闸门写成式子', () => {
    expect(trainedGateText([1.708, -2.183, -1.613])).toBe('1.708 × 孔径 − 2.183 × 轴径 − 1.613');
    expect(trainedGateText([-0.5, 0.25, 3], '闸门一的输出', '闸门二的输出')).toBe('−0.5 × 闸门一的输出 + 0.25 × 闸门二的输出 + 3');
  });
});
