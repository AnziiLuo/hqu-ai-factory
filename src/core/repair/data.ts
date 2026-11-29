import { roundTo } from '../data/types';
import type { Rng } from '../rng';

/**
 * 维修站的数据：体检卡（一台设备一个班次一张）和工单，以及生成它们的生成器（repair-v1）。
 * 关卡里的数据由 tools/author-repair.ts 用这些生成器生成后写进关卡 JSON，运行时不重新生成。
 */

/** 工单里的一个词。pii：人名、工号这类要脱敏的内容 */
export interface Token {
  t: string;
  pii?: boolean;
}

export interface Card {
  id: string;
  /** 设备的名称，例如“A-017” */
  name: string;
  /** 读数：振动 vib、温度 temp、电流 cur */
  x: Record<string, number>;
  /** 1 是故障 */
  fault: 0 | 1;
  /** 第 6 关：过去 12 个小时每小时的温度，最后一个是现在 */
  series?: number[];
  /** 第 6 关：之后 3 个小时的温度。只有历史记录里有；今天待诊断的设备还没有 */
  future?: number[] | null;
  /** 第 7 关：工单，已经分好词 */
  tokens?: Token[];
}

export type CardKind =
  /** 故障的设备振动大（第 1 关）：约一成故障 */
  | 'vib'
  /** 师傅的口诀（第 2、3 关）：振动大的是故障；振动不大，但温度高而且电流大的也是故障 */
  | 'rules'
  /** 两类混在一起、带着说不准的成分（第 4 关）：单棵树很不稳定 */
  | 'blob'
  /** 振动大或者温度高都是故障（第 5 关）：一刀切不开 */
  | 'either'
  /** 振动和温度凑到一起才坏（第 5 关）：分界是一条斜线，横一刀竖一刀都切不干净，要好几刀拼 */
  | 'mix'
  /** 现在的温度差不多，刚要坏的那些在升温（第 6 关） */
  | 'trend';

const uniform = (rng: Rng, lo: number, hi: number) => rng.range(lo, hi);
const named = (prefix: string, i: number) => ({ id: `${prefix}${String(i + 1).padStart(3, '0')}`, name: `${prefix.toUpperCase()}-${String(i + 1).padStart(3, '0')}` });

/** 口诀里的三个数：振动、温度、电流的判定线 */
export const RULE_LINES = { vib: 6, temp: 80, cur: 30 };
/** 第 5 关的两条线 */
export const EITHER_LINES = { vib: 6.5, temp: 85 };

/** 第 5 关：振动和温度各占一半，合起来过了线就是故障。大于 0 是故障 */
export function mixScore(vib: number, temp: number): number {
  return (vib - 1.5) / 8 + (temp - 48) / 54 - 1;
}

export const SERIES_HOURS = 12;
export const FUTURE_HOURS = 3;

function rulesCard(rng: Rng): { x: Record<string, number>; fault: 0 | 1 } {
  const u = rng.next();
  const calm = () => ({ vib: uniform(rng, 1.5, 4.8), temp: uniform(rng, 50, 74), cur: uniform(rng, 14, 25) });
  let x = calm();
  let fault: 0 | 1 = 0;
  if (u < 0.11) {
    // 轴承坏了：振动大
    x = { ...x, vib: uniform(rng, 7.2, 10.5) };
    fault = 1;
  } else if (u < 0.21) {
    // 带着重负载过热：温度高而且电流大
    x = { ...x, temp: uniform(rng, 86, 100), cur: uniform(rng, 35, 46) };
    fault = 1;
  } else if (u < 0.3) {
    // 车间热，设备没事：温度高，电流不大
    x = { ...x, temp: uniform(rng, 86, 98) };
  } else if (u < 0.45) {
    // 负载重，设备没事：电流大，温度不高
    x = { ...x, cur: uniform(rng, 35, 44) };
  }
  // 读数带一点测量误差，离判定线都留了间隔，不会翻过去
  return { x: { vib: x.vib + 0.25 * rng.normal(), temp: x.temp + 1.2 * rng.normal(), cur: x.cur + 1.2 * rng.normal() }, fault };
}

function seriesCard(rng: Rng, history: boolean): { x: Record<string, number>; fault: 0 | 1; series: number[]; future: number[] | null } {
  const fault: 0 | 1 = rng.chance(0.35) ? 1 : 0;
  // 快要坏的设备从几个小时前开始升温；正常的设备各有各的温度，一天里随着车间慢慢变热或变凉，再加一点上下波动
  const level = fault ? uniform(rng, 56, 76) : uniform(rng, 60, 92);
  const since = fault ? 3 + rng.int(3) : 0;
  const rate = fault ? uniform(rng, 2.2, 3.4) : 0;
  const drift = fault ? 0 : uniform(rng, -0.8, 0.8);
  const at = (hour: number) => {
    // hour：0 是现在，负数是之前，正数是之后
    const rising = Math.max(0, hour + since);
    return roundTo(level + drift * hour + rate * rising + 1.1 * rng.normal(), 1);
  };
  const series = Array.from({ length: SERIES_HOURS }, (_, i) => at(i - (SERIES_HOURS - 1)));
  const future = Array.from({ length: FUTURE_HOURS }, (_, i) => at(i + 1));
  return { x: { temp: series[series.length - 1] }, fault, series, future: history ? future : null };
}

export interface CardSpec {
  n: number;
  prefix: string;
  kind: CardKind;
  /** trend：是不是历史记录（带着之后几个小时的读数） */
  history?: boolean;
}

export function makeCards(rng: Rng, spec: CardSpec): Card[] {
  const out: Card[] = [];
  // 第 1 关的故障数是定死的一成，位置打乱
  const faultSlots = spec.kind === 'vib' ? new Set(rng.shuffle(Array.from({ length: spec.n }, (_, i) => i)).slice(0, Math.round(spec.n * 0.1))) : null;
  for (let i = 0; i < spec.n; i++) {
    const base = named(spec.prefix, i);
    if (spec.kind === 'trend') {
      out.push({ ...base, ...seriesCard(rng, spec.history === true) });
      continue;
    }
    let x: Record<string, number>;
    let fault: 0 | 1;
    if (spec.kind === 'vib') {
      fault = faultSlots!.has(i) ? 1 : 0;
      x = fault ? { vib: 6.5 + 1.2 * rng.normal(), temp: 72 + 8 * rng.normal(), cur: 27 + 5 * rng.normal() } : { vib: 3 + 0.9 * rng.normal(), temp: 68 + 8 * rng.normal(), cur: 25 + 5 * rng.normal() };
    } else if (spec.kind === 'rules') {
      ({ x, fault } = rulesCard(rng));
    } else if (spec.kind === 'blob') {
      const vib = uniform(rng, 2, 8);
      const temp = uniform(rng, 55, 95);
      // 故障的可能随振动和温度升高，但不是一条线分得清的：同样的读数，有的坏有的不坏
      const p = 1 / (1 + Math.exp(-(1.5 * (vib - 5) + 0.11 * (temp - 75))));
      fault = rng.chance(p) ? 1 : 0;
      x = { vib, temp, cur: uniform(rng, 15, 40) };
    } else if (spec.kind === 'mix') {
      // 离斜线留出一点间隔：读数取整之后也不会翻到另一边
      let vib = 0;
      let temp = 0;
      let score = 0;
      do {
        vib = roundTo(uniform(rng, 1.5, 9.5), 1);
        temp = Math.round(uniform(rng, 48, 102));
        score = mixScore(vib, temp);
      } while (Math.abs(score) < 0.06);
      fault = score > 0 ? 1 : 0;
      x = { vib, temp };
    } else {
      // either：离两条线都留出间隔
      const away = (lo: number, hi: number, line: number, gap: number) => {
        let v = uniform(rng, lo, hi);
        while (Math.abs(v - line) < gap) v = uniform(rng, lo, hi);
        return v;
      };
      const vib = away(1.5, 8.5, EITHER_LINES.vib, 0.3);
      const temp = away(50, 95, EITHER_LINES.temp, 2);
      fault = vib > EITHER_LINES.vib || temp > EITHER_LINES.temp ? 1 : 0;
      x = { vib, temp };
    }
    out.push({ ...base, x: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, roundTo(Math.max(0, v), k === 'vib' ? 1 : 0)])), fault });
  }
  return out;
}

// ---------- 工单（第 7 关） ----------

const SYMPTOMS = ['异响', '过热', '漏油', '抖动'];
const NAMES = ['张伟', '李娜', '王强'];

/** 换一个班组写工单，用的是另一套说法 */
export const SYNONYMS: Record<string, string> = { 异响: '杂音', 过热: '发烫', 漏油: '渗油', 抖动: '晃动', 明显: '显著', 平稳: '稳定', 好转: '改善' };

/**
 * 四种写法。前两种是没事的，后两种是要检修的：
 *   巡检 未见 〔症状〕 运行 平稳        巡检 〔症状〕 不 明显 运行 平稳
 *   巡检 〔症状〕 明显 未见 好转        巡检 〔症状〕 明显 运行 不 平稳
 * 第二种和第四种用的词一模一样，只是“不”字管的是哪个词不同：只数词、不看先后的读法分不开它们。
 */
const TEMPLATES: { fault: 0 | 1; words: (s: string) => string[] }[] = [
  { fault: 0, words: (s) => ['巡检', '未见', s, '运行', '平稳'] },
  { fault: 0, words: (s) => ['巡检', s, '不', '明显', '运行', '平稳'] },
  { fault: 1, words: (s) => ['巡检', s, '明显', '未见', '好转'] },
  { fault: 1, words: (s) => ['巡检', s, '明显', '运行', '不', '平稳'] },
];

export function makeTickets(rng: Rng, spec: { n: number; prefix: string; synonyms?: boolean }): Card[] {
  return Array.from({ length: spec.n }, (_, i): Card => {
    const template = TEMPLATES[i % TEMPLATES.length];
    const words = template.words(rng.pick(SYMPTOMS)).map((w) => (spec.synonyms ? (SYNONYMS[w] ?? w) : w));
    const tokens: Token[] = [{ t: rng.pick(NAMES), pii: true }, { t: `工号${1000 + rng.int(9000)}`, pii: true }, ...words.map((t) => ({ t }))];
    return { ...named(spec.prefix, i), x: {}, fault: template.fault, tokens };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * 词向量：每个词在平面上的位置，意思相近的词挨在一起。
 * 这些位置是手工摆的教学设定，不是从语料里学出来的；真正的词向量有几百维，由大量文本训练得到。
 */
export function makeEmbedding(): Record<string, [number, number]> {
  const anchors: Record<string, [number, number]> = {
    异响: [1, 8],
    过热: [4, 8],
    漏油: [7, 8],
    抖动: [10, 8],
    明显: [1, 4],
    平稳: [5, 4],
    好转: [9, 4],
    巡检: [1, 1],
    运行: [4, 1],
    未见: [7, 1],
    不: [10, 1],
  };
  const out: Record<string, [number, number]> = { ...anchors };
  for (const [word, twin] of Object.entries(SYNONYMS)) {
    const [x, y] = anchors[word];
    out[twin] = [x + 0.4, y - 0.3];
  }
  return out;
}
