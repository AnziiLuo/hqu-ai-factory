import { roundTo } from '../data/types';

/**
 * 维修站用的决策树：只有数值读数，判断都写成“读数 > 阈值”，样本可以带权重（接力要用）。
 * 约定与质检线的树（core/ml/tree.ts）相同：基尼不纯度；候选阈值取相邻两个不同取值的中点；
 * 并列时先取排在前面的读数，再取较小的阈值；叶子取多数，票数相同时取 0（正常）。
 * 质检线的树挂在生产线的元件上，读的是零件沿途累积的读数；这里的输入就是一张体检卡，所以另写了一份更小的。
 */

export interface Sample {
  x: Record<string, number>;
  /** 1 是故障 */
  y: 0 | 1;
  /** 权重；普通的训练里都是 1 */
  w: number;
}

export interface Side {
  n: number;
  pos: number;
}

/** 一个读数上最好的一刀：切在哪、不纯度降了多少、两边各有多少（故障多少） */
export interface Candidate {
  reading: string;
  threshold: number;
  gain: number;
  yes: Side;
  no: Side;
}

export type CardTree =
  | { leaf: true; pred: 0 | 1; n: number; pos: number }
  | { leaf: false; reading: string; threshold: number; gain: number; n: number; pos: number; candidates: Candidate[]; yes: CardTree; no: CardTree };

const gini = (n: number, pos: number): number => {
  if (n <= 0) return 0;
  const p = pos / n;
  return 2 * p * (1 - p);
};

const weightOf = (samples: readonly Sample[]): Side => ({ n: samples.reduce((s, r) => s + r.w, 0), pos: samples.reduce((s, r) => s + (r.y === 1 ? r.w : 0), 0) });

/** 每个读数各自最好的一刀；一个读数切不开（取值全一样）时不出现 */
export function bestSplits(samples: readonly Sample[], readings: readonly string[]): Candidate[] {
  const all = weightOf(samples);
  const parent = gini(all.n, all.pos);
  const out: Candidate[] = [];
  for (const reading of readings) {
    const sorted = [...samples].sort((a, b) => (a.x[reading] ?? 0) - (b.x[reading] ?? 0));
    let best: Candidate | null = null;
    // 从小到大扫一遍：no 这一边是“读数不超过阈值”的
    const no: Side = { n: 0, pos: 0 };
    for (let i = 0; i < sorted.length - 1; i++) {
      no.n += sorted[i].w;
      if (sorted[i].y === 1) no.pos += sorted[i].w;
      const here = sorted[i].x[reading] ?? 0;
      const next = sorted[i + 1].x[reading] ?? 0;
      if (here === next) continue;
      const yes: Side = { n: all.n - no.n, pos: all.pos - no.pos };
      const gain = roundTo(parent - (yes.n / all.n) * gini(yes.n, yes.pos) - (no.n / all.n) * gini(no.n, no.pos), 6);
      // 只在严格更好时才换：并列时留下较小的阈值
      if (!best || gain > best.gain) best = { reading, threshold: roundTo((here + next) / 2, 4), gain, yes, no: { ...no } };
    }
    if (best) out.push(best);
  }
  return out;
}

/** 候选里学习机会选的那一个：不纯度降得最多的；并列时取排在前面的读数。都降不了时返回 null */
export function pickSplit(candidates: readonly Candidate[]): Candidate | null {
  let best: Candidate | null = null;
  for (const c of candidates) if (c.gain > 1e-9 && (!best || c.gain > best.gain)) best = c;
  return best;
}

export function growTree(samples: readonly Sample[], readings: readonly string[], maxDepth: number): CardTree {
  const { n, pos } = weightOf(samples);
  const leaf: CardTree = { leaf: true, pred: pos * 2 > n ? 1 : 0, n, pos };
  if (maxDepth <= 0 || pos <= 0 || pos >= n) return leaf;
  const candidates = bestSplits(samples, readings);
  const split = pickSplit(candidates);
  if (!split) return leaf;
  const yes = samples.filter((s) => (s.x[split.reading] ?? 0) > split.threshold);
  const no = samples.filter((s) => !((s.x[split.reading] ?? 0) > split.threshold));
  return {
    leaf: false,
    reading: split.reading,
    threshold: split.threshold,
    gain: split.gain,
    n,
    pos,
    candidates,
    yes: growTree(yes, readings, maxDepth - 1),
    no: growTree(no, readings, maxDepth - 1),
  };
}

export function predictCard(node: CardTree, x: Record<string, number>): 0 | 1 {
  let at = node;
  while (!at.leaf) at = (x[at.reading] ?? 0) > at.threshold ? at.yes : at.no;
  return at.pred;
}

/** 树里一共有几道闸门 */
export function countSplits(node: CardTree): number {
  return node.leaf ? 0 : 1 + countSplits(node.yes) + countSplits(node.no);
}

/** 树里的闸门，先自己、再“是”的一边、再“否”的一边 */
export function splitsOf(node: CardTree, path = 'r'): { path: string; node: Extract<CardTree, { leaf: false }> }[] {
  if (node.leaf) return [];
  return [{ path, node }, ...splitsOf(node.yes, `${path}y`), ...splitsOf(node.no, `${path}n`)];
}
