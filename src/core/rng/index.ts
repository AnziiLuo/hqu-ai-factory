/**
 * 带种子的随机数。内核里所有随机性都从这里来，保证同样的种子得到同样的结果。
 */
export interface Rng {
  /** [0, 1) 上的均匀随机数 */
  next(): number;
  /** 0 到 n-1 的整数 */
  int(n: number): number;
  /** [lo, hi) 上的均匀随机数 */
  range(lo: number, hi: number): number;
  /** 标准正态 */
  normal(): number;
  /** 以概率 p 返回 true */
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  /** 派生一个独立的子序列。同一个名称总是得到同一个序列。 */
  fork(name: string): Rng;
}

/** FNV-1a 加一次雪崩混合，把字符串变成 32 位种子 */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(seed: number | string): Rng {
  const key = String(seed);
  const next = mulberry32(hash32(key));
  return {
    next,
    int: (n) => Math.floor(next() * n),
    range: (lo, hi) => lo + (hi - lo) * next(),
    normal: () => {
      const u1 = 1 - next(); // (0, 1]，避免 log(0)
      const u2 = next();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    },
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
    shuffle: (items) => {
      const a = items.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
    fork: (name) => createRng(`${key}/${name}`),
  };
}
