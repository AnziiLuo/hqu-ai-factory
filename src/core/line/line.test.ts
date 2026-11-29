import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Batch, Item, ReadingSpec } from '../data/types';
import { createRng } from '../rng';
import { lineBuilder, predGate, sensors } from './builders';
import { fitLine } from './fit';
import './elements';
import {
  createNode,
  emptySlots,
  invalidateModels,
  readingsAtSlot,
  removeNode,
  setSlot,
  updateParams,
  upstreamReadings,
  walk,
} from './ops';
import { runLine, stepsOf } from './run';
import type { LineNode, LineRules } from './types';
import { elementCost, elementCount, validateLine } from './validate';

const READINGS: Record<string, ReadingSpec> = {
  crack: { kind: 'number', name: '裂纹长度', noise: 0.05, digits: 2 },
  round: { kind: 'number', name: '圆度偏差', noise: 0.004, digits: 3 },
  tray: { kind: 'category', name: '托盘颜色', values: ['灰', '蓝'] },
  recheck: { kind: 'category', name: '客户复检单', postHoc: true },
};

const RULES: LineRules = {
  palette: [
    { type: 'sensor', params: { reading: 'crack' }, cost: 5 },
    { type: 'sensor', params: { reading: 'round' }, cost: 4 },
    { type: 'sensor', params: { reading: 'tray' }, cost: 1 },
    { type: 'sensor', params: { reading: 'recheck' }, cost: 0 },
    { type: 'gate' },
    { type: 'learner', cost: 3 },
    { type: 'band' },
    { type: 'bin', params: { sink: 'ship' } },
    { type: 'bin', params: { sink: 'scrap' } },
    { type: 'bin', params: { sink: 'review' } },
  ],
  costs: { reviewPerItem: 2, scrapGood: 1, missedDefect: 10 },
};

function part(id: string, crack: number, round: number, label: 0 | 1, tray = '蓝', recheck: string | null = null): Item {
  return { id, raw: { crack, round, tray, recheck }, label };
}

function batch(items: Item[], role: Batch['role'] = 'test'): Batch {
  return { ref: `test#${role}`, role, readings: READINGS, items };
}

const PARTS = [
  part('a', 0.9, 0.02, 1),
  part('b', 0.5, 0.07, 1),
  part('c', 0.5, 0.02, 0),
  part('d', 0.85, 0.02, 0), // 读数超标的好件
  part('e', 0.75, 0.03, 1), // 读数合格的坏件
];

function twoGates(): LineNode {
  const b = lineBuilder();
  return b.sensor(
    'crack',
    b.gate('crack', '>', 0.8, b.bin('scrap'), b.sensor('round', b.gate('round', '>', 0.05, b.bin('scrap'), b.bin('ship')))),
  );
}

describe('runLine', () => {
  it('两道闸门的生产线：落点、四格和成本', () => {
    const result = runLine(RULES, twoGates(), batch(PARTS));
    expect(result.status).toBe('ok');
    expect(result.sinks).toEqual({ a: 'scrap', b: 'scrap', c: 'ship', d: 'scrap', e: 'ship' });
    expect(result.summary).toMatchObject({ tp: 2, fp: 1, tn: 1, fn: 1, reviewed: 0, n: 5 });
    // 元件费 5+4，错杀 1 件损失 1，漏放 1 件损失 10
    expect(result.cost).toEqual({ elements: 9, review: 0, loss: 11, total: 20 });
    expect(result.size).toBe(4);
  });

  it('轨迹记录了每一步的判断依据', () => {
    const result = runLine(RULES, twoGates(), batch(PARTS));
    const steps = stepsOf(result, 'b');
    expect(steps.map((s) => s.type)).toEqual(['sensor', 'gate', 'sensor', 'gate', 'bin']);
    expect(steps[1].port).toBe('no');
    expect(steps[1].because).toEqual({ reading: 'crack', value: 0.5, op: '>', threshold: 0.8 });
    expect(steps[3].port).toBe('yes');
    expect(steps[4].sink).toBe('scrap');
  });

  it('有空槽位时停线', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.gate('crack', '>', 0.8, b.bin('scrap'), null));
    const result = runLine(RULES, root, batch(PARTS));
    expect(result.status).toBe('halted');
    expect(result.halt?.code).toBe('emptySlot');
  });

  it('闸门用到上游没有的读数时停线', () => {
    const b = lineBuilder();
    const root = b.gate('crack', '>', 0.8, b.bin('scrap'), b.bin('ship'));
    const result = runLine(RULES, root, batch(PARTS));
    expect(result.status).toBe('halted');
    expect(result.halt).toMatchObject({ code: 'missingUpstream', detail: 'crack' });
  });

  it('读数在这个批次里不存在时停线', () => {
    const b = lineBuilder();
    const root = b.sensor('recheck', b.gate('recheck', '=', '缺陷', b.bin('scrap'), b.bin('ship')));
    const result = runLine(RULES, root, batch(PARTS));
    expect(result.status).toBe('halted');
    expect(result.halt).toMatchObject({ code: 'missingReading', detail: 'recheck', itemId: 'a' });
  });

  it('学习机没有训练时停线', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, predGate(b)));
    const result = runLine(RULES, root, batch(PARTS));
    expect(result.status).toBe('halted');
    expect(result.halt?.code).toBe('untrained');
  });

  it('空生产线停线', () => {
    expect(runLine(RULES, null, batch(PARTS)).halt?.code).toBe('emptyLine');
  });

  it('送去复核的对象不计入四格', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.gate('crack', '>', 0.7, b.bin('review'), b.bin('ship')));
    const result = runLine(RULES, root, batch(PARTS));
    expect(result.summary).toMatchObject({ reviewed: 3, tp: 0, fp: 0, tn: 1, fn: 1 });
    expect(result.cost.review).toBe(6);
  });
});

describe('fitLine', () => {
  const train = batch(
    [
      part('t1', 0.95, 0.02, 1, '灰'),
      part('t2', 1.1, 0.03, 1, '灰'),
      part('t3', 0.4, 0.02, 0, '蓝'),
      part('t4', 0.5, 0.03, 0, '蓝'),
      part('t5', 0.6, 0.02, 0, '蓝'),
      part('t6', 0.3, 0.04, 0, '蓝'),
    ],
    'train',
  );

  it('训练后生产线可以运行，原来的树没有被修改', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, predGate(b)));
    const fitted = fitLine(RULES, root, train, createRng('t'));
    expect(fitted.issues).toEqual([]);
    expect(root.out.next?.params.model).toBeNull();
    const result = runLine(RULES, fitted.root, train);
    expect(result.status).toBe('ok');
    expect(result.summary).toMatchObject({ tp: 2, fp: 0, tn: 4, fn: 0 });
    // 学习机 1 + 学到的 1 道闸门 + 传感器 1 + 分流闸门 1
    expect(result.size).toBe(4);
  });

  it('学习机只能用它上游已有的读数', () => {
    const b = lineBuilder();
    const root = sensors(b, ['tray'], b.learner(3, predGate(b)));
    const fitted = fitLine(RULES, root, train, createRng('t'));
    const model = fitted.root?.out.next?.params.model as { reading?: string };
    expect(model.reading).toBe('tray');
  });

  it('轨迹里有模型内部的判断', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, predGate(b)));
    const fitted = fitLine(RULES, root, train, createRng('t'));
    const result = runLine(RULES, fitted.root, train);
    const learnerStep = stepsOf(result, 't1').find((s) => s.type === 'learner');
    expect(learnerStep?.readings?.pred).toBe(1);
    expect(learnerStep?.inner?.[0].because.reading).toBe('crack');
    expect(learnerStep?.inner?.[0].taken).toBe('yes');
    expect(typeof learnerStep?.readings?.score).toBe('number');
  });

  it('训练是确定的', () => {
    const make = () => {
      const b = lineBuilder();
      return fitLine(RULES, sensors(b, ['crack', 'round'], b.learner(3, predGate(b))), train, createRng('t')).root;
    };
    expect(make()).toEqual(make());
  });

  it('结构有问题时不训练', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, null));
    expect(fitLine(RULES, root, train, createRng('t')).issues[0].code).toBe('emptySlot');
  });

  it('试产批里读数缺失时报告', () => {
    const b = lineBuilder();
    const root = b.sensor('recheck', b.learner(2, predGate(b)));
    expect(fitLine(RULES, root, train, createRng('t')).issues[0].code).toBe('missingReading');
  });
});

describe('三段闸门', () => {
  it('按分数分成放行、复核、报废', () => {
    const b = lineBuilder();
    const root = b.sensor(
      'crack',
      b.learner(1, b.band(0.2, 0.8, b.bin('ship'), b.bin('review'), b.bin('scrap'))),
    );
    const train = batch(
      [part('t1', 1.0, 0.02, 1), part('t2', 1.2, 0.02, 1), part('t3', 0.4, 0.02, 0), part('t4', 0.6, 0.02, 0)],
      'train',
    );
    const fitted = fitLine(RULES, root, train, createRng('t'));
    // 学到的阈值是 0.8；测量误差 0.05
    const test = batch([part('far-bad', 1.1, 0.02, 1), part('near', 0.81, 0.02, 0), part('far-good', 0.4, 0.02, 0)]);
    const result = runLine(RULES, fitted.root, test);
    expect(result.sinks).toEqual({ 'far-bad': 'scrap', near: 'review', 'far-good': 'ship' });
  });
});

describe('validateLine', () => {
  it('元件栏里没有的元件', () => {
    const rules: LineRules = { palette: [{ type: 'gate' }, { type: 'bin', params: { sink: 'ship' } }] };
    const b = lineBuilder();
    const root = b.sensor('crack', b.bin('ship'));
    expect(validateLine(rules, root).map((i) => i.code)).toContain('notInPalette');
  });

  it('超出预算', () => {
    const rules: LineRules = { ...RULES, limits: { maxElementCost: 8 } };
    expect(validateLine(rules, twoGates()).map((i) => i.code)).toContain('overCost');
    expect(elementCost(RULES, twoGates())).toBe(9);
  });

  it('超出元件数上限', () => {
    const rules: LineRules = { ...RULES, limits: { maxElements: 3 } };
    expect(elementCount(twoGates())).toBe(4);
    expect(validateLine(rules, twoGates()).map((i) => i.code)).toContain('overElements');
  });

  it('被锁定的参数不能改', () => {
    const rules: LineRules = {
      palette: [
        { type: 'sensor', params: { reading: 'crack' } },
        { type: 'learner', params: { maxDepth: 2 }, locked: ['maxDepth'] },
        { type: 'gate' },
        { type: 'bin', params: { sink: 'ship' } },
        { type: 'bin', params: { sink: 'scrap' } },
      ],
    };
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(5, predGate(b)));
    expect(validateLine(rules, root, { allowUntrained: true }).map((i) => i.code)).toContain('lockedParam');
  });

  it('数量上限', () => {
    const rules: LineRules = {
      palette: [{ type: 'sensor', params: { reading: 'crack' }, max: 1 }, { type: 'bin', params: { sink: 'ship' } }],
    };
    const b = lineBuilder();
    const root = b.sensor('crack', b.sensor('crack', b.bin('ship')));
    expect(validateLine(rules, root).map((i) => i.code)).toContain('tooMany');
  });
});

describe('编辑操作', () => {
  it('放置、修改、移除都不改动原来的树', () => {
    const original = twoGates();
    const snapshot = JSON.stringify(original);
    const gateId = original.out.next!.id;
    const changed = updateParams(original, gateId, { threshold: 0.9 });
    const removed = removeNode(original, gateId);
    expect(JSON.stringify(original)).toBe(snapshot);
    expect(changed?.out.next?.params.threshold).toBe(0.9);
    expect(removed?.out.next).toBeNull();
  });

  it('空槽位和上游读数', () => {
    expect(emptySlots(null)).toEqual([{ parent: null, port: 'root' }]);
    const b = lineBuilder();
    const root = b.sensor('crack', b.gate('crack', '>', 0.8, null, null));
    const gateId = root.out.next!.id;
    expect(emptySlots(root)).toEqual([
      { parent: gateId, port: 'yes' },
      { parent: gateId, port: 'no' },
    ]);
    expect(upstreamReadings(root, gateId)).toEqual(['crack']);
    expect(readingsAtSlot(root, { parent: gateId, port: 'yes' })).toEqual(['crack']);
    expect(readingsAtSlot(root, { parent: null, port: 'root' })).toEqual([]);
  });

  it('新建闸门默认使用最近的读数；新建学习机自带下游的分流', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', null);
    const slot = { parent: root.id, port: 'next' };
    const gate = createNode(RULES, root, slot, { type: 'gate' });
    expect(gate.params.reading).toBe('crack');
    expect(gate.out).toEqual({ yes: null, no: null });

    const learner = createNode(RULES, root, slot, { type: 'learner', cost: 3 });
    const placed = setSlot(root, slot, learner);
    expect(learner.out.next?.type).toBe('gate');
    expect(validateLine(RULES, placed, { allowUntrained: true })).toEqual([]);
    const ids = walk(placed).map((v) => v.node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('改动上游会清掉训练结果，改动下游不会', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, predGate(b)));
    const train = batch([part('t1', 1.0, 0.02, 1), part('t2', 0.4, 0.02, 0)], 'train');
    const fitted = fitLine(RULES, root, train, createRng('t')).root!;
    const learnerId = fitted.out.next!.id;
    const gateId = fitted.out.next!.out.next!.id;
    const isTrained = (r: LineNode | null) => walk(r).find((v) => v.node.id === learnerId)?.node.params.model !== null;

    expect(isTrained(fitted)).toBe(true);
    expect(isTrained(invalidateModels(fitted, { nodeId: gateId }))).toBe(true);
    expect(isTrained(invalidateModels(fitted, { parent: gateId, port: 'yes' }))).toBe(true);
    expect(isTrained(invalidateModels(fitted, { parent: learnerId, port: 'next' }))).toBe(true);
    expect(isTrained(invalidateModels(fitted, { nodeId: learnerId }))).toBe(false);
    expect(isTrained(invalidateModels(fitted, { nodeId: fitted.id }))).toBe(false);
    expect(isTrained(invalidateModels(fitted, { parent: fitted.id, port: 'next' }))).toBe(false);
    expect(isTrained(invalidateModels(fitted, { parent: null, port: 'root' }))).toBe(false);
  });
});

describe('性质', () => {
  const partArb = fc.record({
    crack: fc.double({ min: 0, max: 1.5, noNaN: true }),
    round: fc.double({ min: 0, max: 0.1, noNaN: true }),
    label: fc.constantFrom<0 | 1>(0, 1),
  });

  it('四格与复核件数之和等于对象数；同样的输入得到同样的结果', () => {
    fc.assert(
      fc.property(
        fc.array(partArb, { maxLength: 30 }),
        fc.double({ min: 0, max: 1.5, noNaN: true }),
        fc.double({ min: 0, max: 0.1, noNaN: true }),
        (raw, t1, t2) => {
          const items = raw.map((r, i) => part(`p${i}`, r.crack, r.round, r.label));
          const b = lineBuilder();
          const root = b.sensor(
            'crack',
            b.gate(
              'crack',
              '>',
              t1,
              b.bin('scrap'),
              b.sensor('round', b.gate('round', '>', t2, b.bin('review'), b.bin('ship'))),
            ),
          );
          const first = runLine(RULES, root, batch(items));
          const second = runLine(RULES, root, batch(items));
          const s = first.summary;
          return (
            first.status === 'ok' &&
            s.tp + s.fp + s.tn + s.fn + s.reviewed === items.length &&
            JSON.stringify(first) === JSON.stringify(second)
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it('任何结构的生产线都不会让 runLine 抛出异常', () => {
    const nodeArb: fc.Arbitrary<LineNode | null> = fc.letrec<{ node: LineNode | null }>((tie) => ({
      node: fc.oneof(
        { depthSize: 'small' },
        fc.constant(null),
        fc.record({
          id: fc.string({ minLength: 1, maxLength: 3 }),
          type: fc.constantFrom('sensor', 'gate', 'bin', 'learner', 'band', 'nope'),
          params: fc.constantFrom<Record<string, unknown>>(
            {},
            { reading: 'crack' },
            { reading: 'crack', op: '>', threshold: 0.8 },
            { sink: 'ship' },
            { algo: 'tree', maxDepth: 2, model: null },
          ),
          out: fc.dictionary(fc.constantFrom('next', 'yes', 'no', 'low', 'mid', 'high'), tie('node'), { maxKeys: 3 }),
        }),
      ),
    })).node;
    fc.assert(
      fc.property(nodeArb, (root) => {
        const result = runLine(RULES, root, batch(PARTS));
        return result.status === 'ok' || result.status === 'halted';
      }),
      { numRuns: 200 },
    );
  });
});
