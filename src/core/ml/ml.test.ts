import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { accuracy, confusion, f1, precision, recall } from './metrics';
import { phi } from './normal';
import {
  predictTree,
  softScore,
  trainTree,
  treeDepth,
  treeReadings,
  treeSize,
  type Feature,
  type Row,
  type TreeNode,
} from './tree';

const X: Feature = { key: 'x', kind: 'number' };
const Y: Feature = { key: 'y', kind: 'number' };

function trainAccuracy(model: TreeNode, rows: Row[]): number {
  const right = rows.filter((r) => predictTree(model, r.x).pred === r.y).length;
  return rows.length === 0 ? 1 : right / rows.length;
}

describe('trainTree', () => {
  it('一维可分的数据：阈值取相邻取值的中点', () => {
    const rows: Row[] = [1, 2, 3, 7, 8, 9].map((v) => ({ x: { x: v }, y: v > 5 ? 1 : 0 }));
    const { model } = trainTree(rows, [X], { maxDepth: 3 });
    expect(model.leaf).toBe(false);
    if (model.leaf) return;
    expect(model.reading).toBe('x');
    expect(model.threshold).toBe(5);
    expect(treeSize(model)).toBe(1);
    expect(trainAccuracy(model, rows)).toBe(1);
  });

  it('“或”的规则需要两层', () => {
    const rows: Row[] = [];
    for (const x of [0.2, 0.5, 0.7, 0.9, 1.2]) {
      for (const y of [0.01, 0.03, 0.06, 0.08]) rows.push({ x: { x, y }, y: x > 0.8 || y > 0.05 ? 1 : 0 });
    }
    const shallow = trainTree(rows, [X, Y], { maxDepth: 1 }).model;
    const deep = trainTree(rows, [X, Y], { maxDepth: 2 }).model;
    expect(trainAccuracy(shallow, rows)).toBeLessThan(1);
    expect(trainAccuracy(deep, rows)).toBe(1);
    expect(treeDepth(deep)).toBe(2);
    expect(treeReadings(deep).sort()).toEqual(['x', 'y']);
  });

  it('并列时取排在前面的读数', () => {
    const rows: Row[] = [1, 2, 8, 9].map((v) => ({ x: { x: v, y: v }, y: v > 5 ? 1 : 0 }));
    const first = trainTree(rows, [X, Y], { maxDepth: 1 }).model;
    const second = trainTree(rows, [Y, X], { maxDepth: 1 }).model;
    expect(!first.leaf && first.reading).toBe('x');
    expect(!second.leaf && second.reading).toBe('y');
  });

  it('类别读数用“等于”判断', () => {
    const rows: Row[] = [
      { x: { tray: '灰' }, y: 1 },
      { x: { tray: '灰' }, y: 1 },
      { x: { tray: '蓝' }, y: 0 },
      { x: { tray: '蓝' }, y: 0 },
    ];
    const { model } = trainTree(rows, [{ key: 'tray', kind: 'category' }], { maxDepth: 2 });
    expect(model.leaf).toBe(false);
    if (model.leaf) return;
    expect(model.op).toBe('=');
    expect(predictTree(model, { tray: '灰' }).pred).toBe(1);
    expect(predictTree(model, { tray: '蓝' }).pred).toBe(0);
  });

  it('深度为 0 时只有一个叶子，取多数类；票数相同取 0', () => {
    const rows: Row[] = [
      { x: { x: 1 }, y: 1 },
      { x: { x: 2 }, y: 0 },
    ];
    const { model } = trainTree(rows, [X], { maxDepth: 0 });
    expect(model).toEqual({ leaf: true, pred: 0, counts: [1, 1] });
  });

  it('训练步骤按先序记录，根节点在最前', () => {
    const rows: Row[] = [1, 2, 8, 9].map((v) => ({ x: { x: v }, y: v > 5 ? 1 : 0 }));
    const { trace } = trainTree(rows, [X], { maxDepth: 2 });
    expect(trace[0].path).toBe('');
    expect(trace[0].chosen?.reading).toBe('x');
    expect(trace.map((s) => s.path)).toEqual(['', 'Y', 'N']);
  });

  it('性质：试产批上的正确率随最大深度增加不下降', () => {
    const rowArb = fc.record({
      x: fc.integer({ min: 0, max: 20 }),
      y: fc.integer({ min: 0, max: 20 }),
      label: fc.constantFrom<0 | 1>(0, 1),
    });
    fc.assert(
      fc.property(fc.array(rowArb, { minLength: 1, maxLength: 40 }), (raw) => {
        const rows: Row[] = raw.map((r) => ({ x: { x: r.x, y: r.y }, y: r.label }));
        let previous = 0;
        for (let depth = 0; depth <= 5; depth++) {
          const acc = trainAccuracy(trainTree(rows, [X, Y], { maxDepth: depth }).model, rows);
          if (acc < previous - 1e-12) return false;
          previous = acc;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});

describe('softScore', () => {
  const model: TreeNode = {
    leaf: false,
    reading: 'x',
    op: '>',
    threshold: 0.8,
    counts: [5, 5],
    yes: { leaf: true, pred: 1, counts: [0, 5] },
    no: { leaf: true, pred: 0, counts: [5, 0] },
  };

  it('没有测量误差时与硬判断一致', () => {
    expect(softScore(model, { x: 0.9 }, {})).toBe(1);
    expect(softScore(model, { x: 0.7 }, {})).toBe(0);
  });

  it('读数正好在阈值上时为 0.5，离得越远越接近 0 或 1', () => {
    const noise = { x: 0.05 };
    expect(softScore(model, { x: 0.8 }, noise)).toBeCloseTo(0.5, 6);
    expect(softScore(model, { x: 0.85 }, noise)).toBeCloseTo(phi(1), 6);
    expect(softScore(model, { x: 1.2 }, noise)).toBeGreaterThan(0.999);
    expect(softScore(model, { x: 0.4 }, noise)).toBeLessThan(0.001);
  });
});

describe('phi', () => {
  it('几个已知的值', () => {
    expect(phi(0)).toBeCloseTo(0.5, 6);
    expect(phi(1)).toBeCloseTo(0.841345, 5);
    expect(phi(-1)).toBeCloseTo(0.158655, 5);
    expect(phi(1.96)).toBeCloseTo(0.975, 4);
  });
});

describe('指标', () => {
  it('四格计数', () => {
    const c = confusion([
      { truth: 1, pred: 1 },
      { truth: 1, pred: 0 },
      { truth: 0, pred: 1 },
      { truth: 0, pred: 0 },
      { truth: 0, pred: 0 },
    ]);
    expect(c).toEqual({ tp: 1, fp: 1, tn: 2, fn: 1 });
    expect(accuracy(c)).toBeCloseTo(0.6, 10);
    expect(precision(c)).toBeCloseTo(0.5, 10);
    expect(recall(c)).toBeCloseTo(0.5, 10);
    expect(f1(c)).toBeCloseTo(0.5, 10);
  });

  it('方案文档第 8 节的例子：全部预测正常', () => {
    const c = { tp: 0, fn: 10, fp: 0, tn: 90 };
    expect(accuracy(c)).toBeCloseTo(0.9, 10);
    expect(precision(c)).toBeNull();
    expect(recall(c)).toBe(0);
    expect(f1(c)).toBe(0);
  });

  it('方案文档第 8 节的例子：方案 A 和方案 B', () => {
    const a = { tp: 8, fn: 2, fp: 6, tn: 84 };
    const b = { tp: 10, fn: 0, fp: 15, tn: 75 };
    expect(accuracy(a)).toBeCloseTo(0.92, 10);
    expect(precision(a)).toBeCloseTo(0.5714, 4);
    expect(recall(a)).toBeCloseTo(0.8, 10);
    expect(f1(a)).toBeCloseTo(0.6667, 4);
    expect(accuracy(b)).toBeCloseTo(0.85, 10);
    expect(precision(b)).toBeCloseTo(0.4, 10);
    expect(recall(b)).toBe(1);
    expect(f1(b)).toBeCloseTo(0.5714, 4);
  });

  it('分母为零时返回 null', () => {
    const empty = { tp: 0, fp: 0, tn: 0, fn: 0 };
    expect(accuracy(empty)).toBeNull();
    expect(precision(empty)).toBeNull();
    expect(recall(empty)).toBeNull();
    expect(f1(empty)).toBeNull();
  });
});
