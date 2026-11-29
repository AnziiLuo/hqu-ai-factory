import { roundTo, type Reading } from '../data/types';
import { phi } from './normal';

/**
 * 决策树（CART，基尼不纯度）。约定见《技术架构与开发规划》第 3.11 节：
 * - 数值读数的候选阈值取相邻两个不同取值的中点；类别读数逐个取值做“等于”判断。
 * - 达到最大深度、节点已纯，或没有可用的分裂时停止。
 * - 并列时先取排在前面的读数，再取较小的阈值。
 * - 叶子取多数类，票数相同时取 0。
 */

export interface Feature {
  key: string;
  kind: 'number' | 'category';
}

export interface Row {
  x: Record<string, Reading>;
  y: 0 | 1;
}

/** [负类件数, 正类件数] */
export type Counts = [number, number];

export interface TreeLeaf {
  leaf: true;
  pred: 0 | 1;
  counts: Counts;
}

export interface TreeSplit {
  leaf: false;
  reading: string;
  op: '>' | '=';
  threshold: number | string;
  counts: Counts;
  yes: TreeNode;
  no: TreeNode;
}

export type TreeNode = TreeLeaf | TreeSplit;

export interface SplitCandidate {
  reading: string;
  op: '>' | '=';
  threshold: number | string;
  /** 分裂后两边的加权基尼不纯度，越小越好 */
  impurity: number;
}

/** 训练过程中的一步：处理了哪个节点，选了哪个分裂 */
export interface TreeTrainStep {
  /** 从根到这个节点的路径，Y 表示“是”，N 表示“否” */
  path: string;
  depth: number;
  counts: Counts;
  chosen: SplitCandidate | null;
  /** 每个读数各自最好的分裂，按不纯度从小到大 */
  best: SplitCandidate[];
}

export interface TreePathStep {
  reading: string;
  op: '>' | '=';
  threshold: number | string;
  value: Reading;
  taken: 'yes' | 'no';
}

export function gini(c: Counts): number {
  const n = c[0] + c[1];
  if (n === 0) return 0;
  const p = c[1] / n;
  return 2 * p * (1 - p);
}

function countsOf(rows: Row[]): Counts {
  const c: Counts = [0, 0];
  for (const r of rows) c[r.y]++;
  return c;
}

function makeLeaf(counts: Counts): TreeLeaf {
  return { leaf: true, pred: counts[1] > counts[0] ? 1 : 0, counts };
}

/** 一次判断：读数缺失时一律走“否” */
export function testSplit(
  x: Record<string, Reading>,
  reading: string,
  op: '>' | '=',
  threshold: number | string,
): boolean {
  const v = x[reading];
  if (v === null || v === undefined) return false;
  return op === '>' ? Number(v) > Number(threshold) : v === threshold;
}

function weighted(yes: Counts, no: Counts, n: number): number {
  const nYes = yes[0] + yes[1];
  const nNo = no[0] + no[1];
  return roundTo((nYes * gini(yes) + nNo * gini(no)) / n, 10);
}

/**
 * 数值读数上最好的分裂。先排序，再从小到大扫一遍，每个候选阈值只需常数时间。
 * 没有读数的对象始终在“否”一边，与 testSplit 的约定一致。
 */
function bestNumericSplit(rows: Row[], key: string, total: Counts): SplitCandidate | null {
  const pairs: { v: number; y: 0 | 1 }[] = [];
  for (const r of rows) {
    const v = r.x[key];
    if (typeof v === 'number') pairs.push({ v, y: r.y });
  }
  pairs.sort((a, b) => a.v - b.v);
  const no: Counts = [total[0], total[1]];
  for (const p of pairs) no[p.y]--; // 先只算没有读数的对象
  let best: SplitCandidate | null = null;
  let k = 0;
  for (let i = 0; i + 1 < pairs.length; i++) {
    if (pairs[i].v === pairs[i + 1].v) continue;
    const threshold = roundTo((pairs[i].v + pairs[i + 1].v) / 2, 6);
    while (k < pairs.length && pairs[k].v <= threshold) no[pairs[k++].y]++;
    const yes: Counts = [total[0] - no[0], total[1] - no[1]];
    if (yes[0] + yes[1] === 0 || no[0] + no[1] === 0) continue;
    const impurity = weighted(yes, no, rows.length);
    // 严格小于：并列时保留先出现的，也就是较小的阈值
    if (!best || impurity < best.impurity) best = { reading: key, op: '>', threshold, impurity };
  }
  return best;
}

/** 类别读数上最好的分裂：逐个取值做“等于”判断 */
function bestCategorySplit(rows: Row[], key: string, total: Counts): SplitCandidate | null {
  const byValue = new Map<string, Counts>();
  for (const r of rows) {
    const v = r.x[key];
    if (typeof v !== 'string') continue;
    if (!byValue.has(v)) byValue.set(v, [0, 0]);
    byValue.get(v)![r.y]++;
  }
  if (byValue.size < 2) return null;
  let best: SplitCandidate | null = null;
  for (const value of [...byValue.keys()].sort()) {
    const yes = byValue.get(value)!;
    const no: Counts = [total[0] - yes[0], total[1] - yes[1]];
    if (no[0] + no[1] === 0) continue;
    const impurity = weighted(yes, no, rows.length);
    if (!best || impurity < best.impurity) best = { reading: key, op: '=', threshold: value, impurity };
  }
  return best;
}

function bestSplit(rows: Row[], features: Feature[]): { chosen: SplitCandidate | null; best: SplitCandidate[] } {
  const perFeature: SplitCandidate[] = [];
  let chosen: SplitCandidate | null = null;
  const total = countsOf(rows);
  for (const f of features) {
    const bestOfFeature =
      f.kind === 'number' ? bestNumericSplit(rows, f.key, total) : bestCategorySplit(rows, f.key, total);
    if (bestOfFeature) {
      perFeature.push(bestOfFeature);
      // 严格小于：并列时保留排在前面的读数
      if (!chosen || bestOfFeature.impurity < chosen.impurity) chosen = bestOfFeature;
    }
  }
  const best = perFeature
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.impurity - b.c.impurity || a.i - b.i)
    .map((e) => e.c);
  return { chosen, best };
}

export function trainTree(
  rows: Row[],
  features: Feature[],
  opts: { maxDepth: number },
): { model: TreeNode; trace: TreeTrainStep[] } {
  const trace: TreeTrainStep[] = [];
  const build = (subset: Row[], depth: number, path: string): TreeNode => {
    const counts = countsOf(subset);
    const pure = counts[0] === 0 || counts[1] === 0;
    if (pure || depth >= opts.maxDepth) {
      trace.push({ path, depth, counts, chosen: null, best: [] });
      return makeLeaf(counts);
    }
    const { chosen, best } = bestSplit(subset, features);
    trace.push({ path, depth, counts, chosen, best });
    if (!chosen) return makeLeaf(counts);
    const yesRows: Row[] = [];
    const noRows: Row[] = [];
    for (const r of subset) {
      (testSplit(r.x, chosen.reading, chosen.op, chosen.threshold) ? yesRows : noRows).push(r);
    }
    return {
      leaf: false,
      reading: chosen.reading,
      op: chosen.op,
      threshold: chosen.threshold,
      counts,
      yes: build(yesRows, depth + 1, path + 'Y'),
      no: build(noRows, depth + 1, path + 'N'),
    };
  };
  return { model: build(rows, 0, ''), trace };
}

export function predictTree(model: TreeNode, x: Record<string, Reading>): { pred: 0 | 1; path: TreePathStep[] } {
  const path: TreePathStep[] = [];
  let node = model;
  while (!node.leaf) {
    const hit = testSplit(x, node.reading, node.op, node.threshold);
    path.push({
      reading: node.reading,
      op: node.op,
      threshold: node.threshold,
      value: x[node.reading] ?? null,
      taken: hit ? 'yes' : 'no',
    });
    node = hit ? node.yes : node.no;
  }
  return { pred: node.pred, path };
}

/**
 * 考虑测量误差后的“缺陷可能性”。
 * 对每道数值闸门，用读数、阈值和该读数的测量误差算出“真实尺寸超过阈值”的概率，
 * 再沿各条路径合成。没有测量误差的读数按硬判断处理。
 */
export function softScore(model: TreeNode, x: Record<string, Reading>, noise: Record<string, number>): number {
  if (model.leaf) return model.pred;
  const v = x[model.reading];
  const sigma = noise[model.reading] ?? 0;
  let pYes: number;
  if (model.op === '>' && typeof v === 'number' && sigma > 0) {
    pYes = phi((v - Number(model.threshold)) / sigma);
  } else {
    pYes = testSplit(x, model.reading, model.op, model.threshold) ? 1 : 0;
  }
  return pYes * softScore(model.yes, x, noise) + (1 - pYes) * softScore(model.no, x, noise);
}

/** 闸门（内部节点）的个数 */
export function treeSize(model: TreeNode): number {
  return model.leaf ? 0 : 1 + treeSize(model.yes) + treeSize(model.no);
}

/** 闸门的层数 */
export function treeDepth(model: TreeNode): number {
  return model.leaf ? 0 : 1 + Math.max(treeDepth(model.yes), treeDepth(model.no));
}

/** 这棵树用到了哪些读数 */
export function treeReadings(model: TreeNode): string[] {
  const seen = new Set<string>();
  const visit = (n: TreeNode) => {
    if (n.leaf) return;
    seen.add(n.reading);
    visit(n.yes);
    visit(n.no);
  };
  visit(model);
  return [...seen];
}
