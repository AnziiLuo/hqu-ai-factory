import { roundTo } from '../data/types';
import type { Card } from './data';

/**
 * 读工单（维修站第 7 关）：把一张工单变成一组“特征”，再用朴素贝叶斯的办法给每个特征记一个偏向。
 *
 * 三种读法：
 * - word    只看出现了哪些词，不看先后（词袋）。
 * - pair    词，再加上每两个挨着的词组成的词组（2-gram）。
 * - vector  先用词向量把没见过的词换成意思最近的、训练时见过的词，再按 pair 的办法读。
 *
 * 判断：先验加上工单里出现的每个特征的偏向，大于 0 判为要检修。特征的偏向是
 * ln( (它在要检修的工单里出现的比例) ÷ (它在没事的工单里出现的比例) )，两个比例都做加一平滑。
 * 没出现的特征不计入（这是朴素贝叶斯的简化写法），训练时没见过的特征也不计入。
 */

export const READERS = ['word', 'pair', 'vector'] as const;
export type Reader = (typeof READERS)[number];

export interface TextConfig {
  readers: Reader[];
  /** 词向量：每个词在平面上的位置 */
  embedding: Record<string, [number, number]>;
  /** 两个词离得不超过这么远，才算意思相近 */
  radius: number;
  /** 先表态用的样张：历史工单里的几张，学生先在上面点出哪些词是隐私 */
  sample?: string[];
  /** 先表态要配的新词：学生先说它最像哪个见过的词，每个词给几个候选 */
  ask?: { word: string; options: string[] }[];
}

export interface TextModel {
  prior: number;
  weights: Record<string, number>;
  /** 训练时见过的词 */
  known: string[];
}

/** 一张工单里交给读法的词：脱敏时去掉人名和工号 */
export function wordsOf(card: Card, scrub: boolean): string[] {
  return (card.tokens ?? []).filter((token) => !(scrub && token.pii)).map((token) => token.t);
}

/** 没见过的词换成词向量里离它最近的、见过的词；太远或者没有位置的保持原样 */
export function nearestKnown(word: string, known: ReadonlySet<string>, config: TextConfig): string {
  if (known.has(word)) return word;
  const at = config.embedding[word];
  if (!at) return word;
  let best = word;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const other of known) {
    const p = config.embedding[other];
    if (!p) continue;
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    // 并列时留下先见过的那个
    if (d <= config.radius + 1e-9 && d < bestDistance - 1e-9) {
      best = other;
      bestDistance = d;
    }
  }
  return best;
}

/** 一串词按某种读法变成特征（不重复） */
export function featuresOf(words: readonly string[], reader: Reader, known: ReadonlySet<string> | null, config: TextConfig): string[] {
  const seq = reader === 'vector' && known ? words.map((w) => nearestKnown(w, known, config)) : [...words];
  const out = new Set(seq);
  if (reader !== 'word') for (let i = 0; i + 1 < seq.length; i++) out.add(`${seq[i]}+${seq[i + 1]}`);
  return [...out];
}

export function trainText(cards: readonly Card[], reader: Reader, scrub: boolean, config: TextConfig): TextModel {
  const known = new Set<string>();
  for (const card of cards) for (const word of wordsOf(card, scrub)) known.add(word);
  const count: Record<string, [number, number]> = {};
  const totals: [number, number] = [0, 0];
  for (const card of cards) {
    totals[card.fault]++;
    // 训练时每个词都是见过的，所以这里不用换词
    for (const feature of featuresOf(wordsOf(card, scrub), reader, null, config)) {
      count[feature] ??= [0, 0];
      count[feature][card.fault]++;
    }
  }
  const weights: Record<string, number> = {};
  for (const [feature, [normal, faulty]] of Object.entries(count)) {
    weights[feature] = roundTo(Math.log((faulty + 1) / (totals[1] + 2) / ((normal + 1) / (totals[0] + 2))), 4);
  }
  return { prior: roundTo(Math.log((totals[1] + 1) / (totals[0] + 1)), 4), weights, known: [...known] };
}

export interface TextReading {
  score: number;
  pred: 0 | 1;
  /** 起作用最大的那个特征；一个认识的特征都没有时为 null */
  top: string | null;
  /** 工单里有几个词训练时没见过（换词之后） */
  unknown: number;
}

export function readText(model: TextModel, card: Card, reader: Reader, scrub: boolean, config: TextConfig): TextReading {
  const known = new Set(model.known);
  const words = wordsOf(card, scrub);
  const features = featuresOf(words, reader, known, config);
  let score = model.prior;
  let top: string | null = null;
  for (const feature of features) {
    const w = model.weights[feature];
    if (w === undefined) continue;
    score += w;
    if (top === null || Math.abs(w) > Math.abs(model.weights[top])) top = feature;
  }
  const seen = reader === 'vector' ? words.map((w) => nearestKnown(w, known, config)) : words;
  score = roundTo(score, 4);
  return { score, pred: score > 0 ? 1 : 0, top, unknown: seen.filter((w) => !known.has(w)).length };
}

/** 人名、工号这类词一共有几个被交给了读法 */
export function piiCount(cards: readonly Card[]): number {
  return cards.reduce((sum, card) => sum + (card.tokens ?? []).filter((t) => t.pii).length, 0);
}
