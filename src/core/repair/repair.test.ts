import { describe, expect, it } from 'vitest';
import { MAIN } from '../station/kit';
import { createRng } from '../rng';
import { makeCards, makeEmbedding, makeTickets, mixScore, type Card } from './data';
import { applyRule, bagIndices, diagnose, repairMetric, ruleOfTree, rulePath, runRepair, spotsOnPath, type RepairPlan, type RepairTask, type Rule } from './level';
import { growTree, predictCard } from './tree';

/**
 * 维修站内核里回放要用的明细：每张体检卡依次走了哪个口、投票时每台各自的票和它抓到的样本、
 * 接力时每一轮的分量，以及“先表态”的对照。数据都是按种子现造的，不读关卡文件。
 */

const cards = (kind: Parameters<typeof makeCards>[1]['kind'], seed: string, n = 60, prefix = 'a'): Card[] => makeCards(createRng(seed), { n, prefix, kind });

function taskOf(patch: Partial<RepairTask>): RepairTask {
  return {
    id: MAIN,
    index: 0,
    last: true,
    order: [],
    intro: [],
    hints: [],
    pass: [],
    startPlan: null,
    mode: 'rule',
    data: { train: [], test: [] },
    gates: null,
    learner: null,
    ensemble: null,
    boost: null,
    trend: null,
    text: null,
    trace: null,
    ...patch,
  };
}

const gate = (reading: string, threshold: number, yes: Rule, no: Rule): Rule => ({ reading, threshold, yes, no });
const MANTRA = gate('vib', 6, 'stop', gate('temp', 80, gate('cur', 30, 'stop', 'run'), 'run'));

describe('每张体检卡依次走了哪个口', () => {
  it('rulePath 和 applyRule 走的是同一条路', () => {
    expect(rulePath('run', { vib: 9 })).toBe('');
    expect(rulePath(MANTRA, { vib: 7, temp: 60, cur: 20 })).toBe('y');
    expect(rulePath(MANTRA, { vib: 3, temp: 90, cur: 40 })).toBe('nyy');
    expect(rulePath(MANTRA, { vib: 3, temp: 90, cur: 20 })).toBe('nyn');
    expect(rulePath(MANTRA, { vib: 3, temp: 60, cur: 40 })).toBe('nn');
    expect(spotsOnPath('nyn')).toEqual(['r', 'rn', 'rny', 'rnyn']);
    // 沿着走过的口走到的末端，就是判定
    const leafAt = (rule: Rule, path: string): Rule => (path === '' || typeof rule === 'string' ? rule : leafAt(path[0] === 'y' ? rule.yes : rule.no, path.slice(1)));
    for (const card of cards('rules', 'paths')) {
      const leaf = leafAt(MANTRA, rulePath(MANTRA, card.x));
      expect(leaf === 'stop' ? 1 : 0).toBe(applyRule(MANTRA, card.x));
    }
  });

  it('手搭的诊断线：结果里每一行带着路径，line 就是方案里的那棵树', () => {
    const task = taskOf({ mode: 'rule', gates: { readings: ['vib', 'temp', 'cur'], max: 3 }, data: { train: cards('rules', 'r1'), test: cards('rules', 'r2', 60, 'b') } });
    const result = runRepair(task, { tree: MANTRA });
    expect(result.line).toEqual(MANTRA);
    for (const batch of [result.train!, result.test!]) {
      const source = batch === result.train ? task.data.train : task.data.test;
      batch.rows.forEach((row, i) => expect(row.path).toBe(rulePath(MANTRA, source[i].x)));
    }
    // 一道闸门也没有：路径是空的
    expect(runRepair(task, { tree: 'run' }).test!.rows.every((row) => row.path === '')).toBe(true);
  });

  it('学习机长出来的树写成诊断线之后，判定不变', () => {
    const train = cards('rules', 'g1', 100);
    const tree = growTree(
      train.map((c) => ({ x: c.x, y: c.fault, w: 1 })),
      ['vib', 'temp', 'cur'],
      3,
    );
    const line = ruleOfTree(tree);
    for (const card of cards('rules', 'g2', 80, 'b')) expect(applyRule(line, card.x)).toBe(predictCard(tree, card.x));
    const task = taskOf({ mode: 'guess', learner: { readings: ['vib', 'temp', 'cur'], depth: 3, guess: 3 }, data: { train, test: cards('rules', 'g2', 80, 'b') } });
    const result = runRepair(task, { picks: [] });
    expect(result.line).toEqual(line);
    result.test!.rows.forEach((row, i) => expect(row.path).toBe(rulePath(line, task.data.test[i].x)));
  });

  it('趋势探头后面学到的那一刀也是一条只有一道闸门的诊断线', () => {
    const train = makeCards(createRng('t1'), { n: 60, prefix: 'a', kind: 'trend', history: true });
    const test = makeCards(createRng('t2'), { n: 40, prefix: 'b', kind: 'trend', history: false });
    const task = taskOf({ mode: 'trend', trend: { windows: [2, 3, 4, 5, 6], centered: true, spotlight: [] }, data: { train, test } });
    const result = runRepair(task, { probe: 'trend', window: 5, align: 'past' });
    const line = result.line as Exclude<Rule, string>;
    expect(line.reading).toBe('probe');
    expect(line.threshold).toBe(result.trend!.threshold);
    for (const row of result.test!.rows) {
      const over = result.trend!.values[row.id] > line.threshold;
      expect(row.path).toBe(over ? 'y' : 'n');
      expect(row.pred).toBe((over ? line.yes : line.no) === 'stop' ? 1 : 0);
    }
    // 读不到数的那一次：历史上的路径还在，送检那一批没有结果
    const future = runRepair(task, { probe: 'trend', window: 4, align: 'centered' });
    expect(future.status).toBe('halted');
    expect(future.test).toBeNull();
    expect(future.train!.rows.every((row) => row.path.length === 1)).toBe(true);
  });

  it('diagnose 不给路径时，路径是空串', () => {
    expect(diagnose(cards('vib', 'd', 5), () => 0).rows.map((r) => r.path)).toEqual(['', '', '', '', '']);
  });
});

describe('投票：每台抓到的样本和各自的票', () => {
  const task = taskOf({
    mode: 'ensemble',
    learner: { readings: ['vib', 'temp', 'cur'], depth: 4 },
    ensemble: { sizes: [1, 2, 3, 4, 5], draws: 6, seed: 'bag-test' },
    data: { train: cards('blob', 'e1', 80), test: cards('blob', 'e2', 80, 'b') },
  });
  const run = (plan: RepairPlan) => runRepair(task, plan);

  it('抓一把：抓出来的和原来一样多，有的重复、有的没抓到；只由第几台、第几把决定', () => {
    const picked = bagIndices(80, 'bag-test', 2, 3);
    expect(picked).toHaveLength(80);
    expect(new Set(picked).size).toBeLessThan(80);
    expect(bagIndices(80, 'bag-test', 2, 3)).toEqual(picked);
    expect(bagIndices(80, 'bag-test', 2, 4)).not.toEqual(picked);
    expect(bagIndices(80, 'bag-test', 1, 3)).not.toEqual(picked);
  });

  it('每台机器：抓到几次、没学过的几张、对每张卡的票，都和它的树对得上', () => {
    const result = run({ grabs: [0, 2, 5] });
    const bag = result.bag!;
    expect(bag.size).toBe(3);
    bag.machines.forEach((m, k) => {
      expect(m.grab).toBe([0, 2, 5][k]);
      expect(m.counts.reduce((s, c) => s + c, 0)).toBe(80);
      const tally = task.data.train.map(() => 0);
      for (const i of bagIndices(80, 'bag-test', k, m.grab)) tally[i]++;
      expect(m.counts).toEqual(tally);
      expect(m.unseen).toBe(tally.filter((c) => c === 0).length);
      expect(m.unseenErrors).toBe(task.data.train.filter((card, i) => tally[i] === 0 && m.trainVotes[i] !== card.fault).length);
      expect(m.testVotes).toEqual(task.data.test.map((card) => applyRule(m.line, card.x)));
      expect(m.trainVotes).toEqual(task.data.train.map((card) => applyRule(m.line, card.x)));
      expect(m.errors).toBe(task.data.test.filter((card, i) => m.testVotes[i] !== card.fault).length);
    });
    // 合起来的判定就是每张卡上的多数票；打平算放行
    result.test!.rows.forEach((row, i) => {
      const stops = bag.machines.filter((m) => m.testVotes[i] === 1).length;
      expect(row.pred).toBe(stops * 2 > bag.size ? 1 : 0);
    });
  });

  it('不写 grabs 时每台用自己的第 0 把；加一台、别的机器换一把，都不改变已有的机器', () => {
    expect(run({ size: 3 })).toEqual(run({ grabs: [0, 0, 0] }));
    const a = run({ grabs: [4, 1] }).bag!.machines;
    const b = run({ grabs: [4, 7, 2] }).bag!.machines;
    expect(b[0]).toEqual(a[0]);
    expect(b[1]).not.toEqual(a[1]);
  });

  it('一台换一把，它自己就变了；“稳不稳”的那十次不随眼下抓的是哪一把变', () => {
    const first = run({ grabs: [0] });
    const again = run({ grabs: [1] });
    expect(again.bag!.machines[0].counts).not.toEqual(first.bag!.machines[0].counts);
    expect(again.bag!.perDraw).toEqual(first.bag!.perDraw);
    expect(first.bag!.perDraw).toHaveLength(6);
    // 第 d 次就是每台都抓第 d 把
    first.bag!.perDraw.forEach((errors, d) => expect(run({ grabs: [d] }).test!.stats.errors).toBe(errors));
    expect(repairMetric('worstErrors', first)).toBe(Math.max(...first.bag!.perDraw));
  });

  it('有机器还没抓数据、台数不在可选范围里：不能运行', () => {
    expect(run({ grabs: [0, -1] }).issues).toEqual(['emptyMachine']);
    expect(run({ grabs: [0, 0, 0, 0, 0, 0] }).issues).toEqual(['badSize']);
    expect(run({ size: 6 }).issues).toEqual(['badSize']);
  });
});

describe('接力：每一轮的分量和各台自己的判断', () => {
  const task = taskOf({
    mode: 'boost',
    learner: { readings: ['vib', 'temp'], depth: 1 },
    boost: { maxRounds: 6, seed: 'boost-test' },
    data: { train: cards('mix', 'b1', 80), test: cards('mix', 'b2', 60, 'b') },
  });

  it('“振动和温度凑到一起才坏”的数据：故障正好是斜线上面的那些', () => {
    for (const card of task.data.train) expect(card.fault).toBe(mixScore(card.x.vib, card.x.temp) > 0 ? 1 : 0);
    const faults = task.data.train.filter((c) => c.fault === 1).length;
    expect(faults).toBeGreaterThan(20);
    expect(faults).toBeLessThan(60);
  });

  it('第一台眼里每张卡一样重；后一台眼里，前一台判错的变重、判对的变轻', () => {
    const { rounds, weights } = runRepair(task, { method: 'relay', rounds: 4 }).boost!;
    expect(rounds[0].seen.every((w) => w === 1)).toBe(true);
    for (let k = 0; k + 1 < rounds.length; k++) {
      const wrong = new Set(rounds[k].wrong);
      expect(wrong.size).toBeGreaterThan(0);
      rounds[k].seen.forEach((w, i) => {
        if (wrong.has(i)) expect(rounds[k + 1].seen[i]).toBeGreaterThan(w);
        else expect(rounds[k + 1].seen[i]).toBeLessThan(w);
      });
      // 分量的平均一直是 1
      expect(rounds[k + 1].seen.reduce((s, w) => s + w, 0) / 80).toBeCloseTo(1, 2);
    }
    expect(weights).not.toEqual(rounds[rounds.length - 1].seen);
  });

  it('每台自己的判断和它切的那一刀对得上；合起来的判定是按分量加权的表决', () => {
    const result = runRepair(task, { method: 'relay', rounds: 5 });
    const { rounds } = result.boost!;
    for (const round of rounds) {
      expect(round.reading).not.toBeNull();
      expect(round.testVotes).toEqual(task.data.test.map((card) => ((card.x[round.reading!] ?? 0) > round.threshold! ? round.yes : round.no)));
      expect(round.wrong).toEqual(task.data.train.flatMap((card, i) => (round.trainVotes[i] !== card.fault ? [i] : [])));
    }
    result.test!.rows.forEach((row, i) => {
      const score = rounds.reduce((s, round) => s + round.alpha * (round.testVotes[i] === 1 ? 1 : -1), 0);
      expect(row.pred).toBe(score > 1e-9 ? 1 : 0);
    });
  });

  it('前几台不随总台数变：一台一台加，看到的就是同一串', () => {
    const three = runRepair(task, { method: 'relay', rounds: 3 }).boost!.rounds;
    const six = runRepair(task, { method: 'relay', rounds: 6 }).boost!.rounds;
    expect(six.slice(0, 3)).toEqual(three);
  });

  it('投票时每台眼里的卡都一样重', () => {
    const { rounds, weights } = runRepair(task, { method: 'vote', rounds: 3 }).boost!;
    expect(rounds.every((r) => r.seen.every((w) => w === 1))).toBe(true);
    expect(weights.every((w) => w === 1)).toBe(true);
    expect(rounds.every((r) => r.alpha === 1)).toBe(true);
  });
});

describe('读工单：先表态', () => {
  const train = makeTickets(createRng('x1'), { n: 40, prefix: 'a' });
  const base = { readers: ['word', 'pair', 'vector'] as ('word' | 'pair' | 'vector')[], embedding: makeEmbedding(), radius: 0.8 };
  const sample = [train[0].id, train[1].id];
  const marking = taskOf({ mode: 'text', text: { ...base, sample }, data: { train, test: makeTickets(createRng('x2'), { n: 20, prefix: 'b' }) } });
  const pii = sample.flatMap((id) => [`${id}:0`, `${id}:1`]);

  it('样张上一个词都没点：还差一处；点了就不差，点得对不对另算', () => {
    const silent = runRepair(marking, { scrub: true, reader: 'pair' });
    expect(silent.text!.stated.missing).toBe(1);
    expect(repairMetric('unstated', silent)).toBe(1);
    // 没点的时候，漏点的就是样张上全部的隐私词
    expect(silent.text!.stated.errors).toBe(pii.length);

    const exact = runRepair(marking, { scrub: true, reader: 'pair', marks: pii });
    expect(exact.text!.stated).toMatchObject({ missing: 0, errors: 0 });
    expect(exact.text!.stated.marks.filter((m) => m.pii).map((m) => m.key)).toEqual(pii);

    // 漏了一个工号，多点了一个普通的词
    const sloppy = runRepair(marking, { scrub: true, reader: 'pair', marks: [...pii.slice(1), `${sample[0]}:3`] });
    expect(sloppy.text!.stated).toMatchObject({ missing: 0, errors: 2 });
    expect(repairMetric('statedErrors', sloppy)).toBe(2);
  });

  it('表态不改变脱敏和判定：点没点，学习机读到的东西一样', () => {
    const a = runRepair(marking, { scrub: true, reader: 'pair' });
    const b = runRepair(marking, { scrub: true, reader: 'pair', marks: pii });
    expect(b.test).toEqual(a.test);
    expect(b.text!.piiLeaks).toBe(0);
    expect(runRepair(marking, { scrub: false, reader: 'pair', marks: pii }).text!.piiLeaks).toBeGreaterThan(0);
  });

  it('不在样张上的记号不算数', () => {
    const stray = runRepair(marking, { scrub: true, reader: 'pair', marks: [`${train[5].id}:0`, 'nothing'] });
    expect(stray.text!.stated.missing).toBe(1);
  });

  it('给新词配近义词：没配的算没表态，配的和词向量探头换成的不一样算配错', () => {
    const ask = [
      { word: '杂音', options: ['异响', '过热'] },
      { word: '稳定', options: ['明显', '平稳'] },
    ];
    const night = taskOf({ mode: 'text', text: { ...base, ask }, data: { train, test: makeTickets(createRng('x3'), { n: 20, prefix: 'c', synonyms: true }) } });
    const none = runRepair(night, { scrub: true, reader: 'vector' });
    expect(none.text!.stated).toMatchObject({ missing: 2, errors: 0 });
    expect(none.text!.stated.twins.map((t) => t.actual)).toEqual(['异响', '平稳']);
    const half = runRepair(night, { scrub: true, reader: 'vector', twins: { 杂音: '异响' } });
    expect(half.text!.stated).toMatchObject({ missing: 1, errors: 0 });
    const off = runRepair(night, { scrub: true, reader: 'vector', twins: { 杂音: '异响', 稳定: '明显' } });
    expect(off.text!.stated).toMatchObject({ missing: 0, errors: 1 });
    expect(off.text!.stated.twins[1]).toEqual({ word: '稳定', guess: '明显', actual: '平稳', ok: false });
    // 没有样张、没有要配的词的订单：不用表态
    const plain = taskOf({ mode: 'text', text: base, data: night.data });
    expect(runRepair(plain, { scrub: true, reader: 'pair' }).text!.stated).toEqual({ marks: [], twins: [], missing: 0, errors: 0 });
  });
});
