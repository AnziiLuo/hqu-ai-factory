import { describe, expect, it } from 'vitest';
import { createRng } from './index';

describe('createRng', () => {
  it('同样的种子得到同样的序列', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 20; i++) expect(a.next()).toBe(b.next());
  });

  it('不同的种子得到不同的序列', () => {
    const a = createRng(1);
    const b = createRng(2);
    const same = Array.from({ length: 10 }, () => a.next() === b.next()).filter(Boolean).length;
    expect(same).toBeLessThan(3);
  });

  it('取值范围正确', () => {
    const r = createRng('range');
    for (let i = 0; i < 1000; i++) {
      const u = r.next();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      const k = r.int(7);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(k).toBeLessThan(7);
    }
  });

  it('派生的子序列不受父序列已经用了多少的影响', () => {
    const a = createRng('seed');
    const b = createRng('seed');
    for (let i = 0; i < 5; i++) a.next();
    expect(a.fork('x').next()).toBe(b.fork('x').next());
    expect(a.fork('x').next()).not.toBe(a.fork('y').next());
  });

  it('正态随机数的均值和方差大致正确', () => {
    const r = createRng('normal');
    const xs = Array.from({ length: 20000 }, () => r.normal());
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(variance - 1)).toBeLessThan(0.05);
  });

  it('洗牌是一个排列', () => {
    const r = createRng('shuffle');
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = r.shuffle(items);
    expect(out.slice().sort((x, y) => x - y)).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
