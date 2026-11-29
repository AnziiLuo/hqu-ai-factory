import type { Reading, ReadingSpec } from '../data/types';
import { PRED, SCORE } from './elements/learner';
import type { Because, LineNode } from './types';

/** 学习机产生的读数没有出现在数据集说明里，这里补上它们的名称 */
export const DERIVED_READINGS: Record<string, ReadingSpec> = {
  [PRED]: { kind: 'category', name: '学习机的判断' },
  [SCORE]: { kind: 'number', name: '缺陷可能性' },
};

export const SINK_NAMES: Record<string, string> = { ship: '发货箱', scrap: '报废箱', review: '复核工位' };
export const PORT_NAMES: Record<string, string> = { yes: '是', no: '否', next: '', root: '', low: '低分', mid: '中间', high: '高分' };
export const ELEMENT_NAMES: Record<string, string> = {
  sensor: '传感器',
  gate: '闸门',
  learner: '学习机',
  band: '三段闸门',
  bin: '箱子',
};

export function specOf(reading: string, specs: Record<string, ReadingSpec>): ReadingSpec {
  return specs[reading] ?? DERIVED_READINGS[reading] ?? { kind: 'number', name: reading };
}

export function readingName(reading: string, specs: Record<string, ReadingSpec>): string {
  return specOf(reading, specs).name;
}

/** 读取某个读数的传感器叫什么 */
export function sensorName(reading: string, specs: Record<string, ReadingSpec>): string {
  const spec = specOf(reading, specs);
  return spec.sensor ?? `${spec.name}传感器`;
}

/** 把 0—1 的可能性写成百分数；靠近两端时多显示一位小数 */
export function formatPercent(p: number): string {
  const x = p * 100;
  return `${x.toFixed(x < 1 || x > 99 ? 1 : 0)}%`;
}

export function formatValue(reading: string, value: Reading, specs: Record<string, ReadingSpec>): string {
  if (value === null) return '没有读数';
  if (reading === PRED) return value === 1 ? '缺陷' : '合格';
  if (reading === SCORE && typeof value === 'number') return formatPercent(value);
  const spec = specOf(reading, specs);
  if (typeof value === 'number') {
    const text = spec.digits !== undefined ? value.toFixed(spec.digits) : String(value);
    return spec.unit ? `${text} ${spec.unit}` : text;
  }
  return value;
}

/** 阈值的写法：不带单位，小数位比读数多留一位（学到的阈值常落在两个读数中间） */
export function formatThreshold(
  reading: string,
  threshold: number | string,
  specs: Record<string, ReadingSpec>,
): string {
  if (reading === PRED) return threshold === 1 ? '缺陷' : '合格';
  if (typeof threshold !== 'number') return threshold;
  if (reading === SCORE) return formatPercent(threshold);
  const digits = specOf(reading, specs).digits;
  if (digits === undefined) return String(threshold);
  // 去掉多余的末位 0，但至少保留读数本身的位数
  const long = threshold.toFixed(digits + 1);
  return long.endsWith('0') ? threshold.toFixed(digits) : long;
}

/** 一道判断的写法，例如 “裂纹长度 > 0.80” */
export function formatCondition(
  reading: string,
  op: string,
  threshold: number | string,
  specs: Record<string, ReadingSpec>,
): string {
  if (reading === PRED) return `学习机判为${threshold === 1 ? '缺陷' : '合格'}`;
  const name = readingName(reading, specs);
  if (!reading) return '还没有选读数';
  if (op === '=') return `${name}是${formatThreshold(reading, threshold, specs)}`;
  return `${name} ${op === '<=' ? '≤' : '>'} ${formatThreshold(reading, threshold, specs)}`;
}

/** 把一次判断写成一句话，例如 “裂纹长度 0.83 mm，大于 0.80” */
export function formatBecause(b: Because, specs: Record<string, ReadingSpec>): string {
  const name = readingName(b.reading, specs);
  if (b.value === null) return `${name}没有读数`;
  const value = formatValue(b.reading, b.value, specs);
  if (b.reading === PRED) return `学习机判为${value}`;
  if (b.op === 'band') {
    const [lo, hi] = b.threshold as [number, number];
    const v = Number(b.value);
    const low = formatThreshold(b.reading, lo, specs);
    const high = formatThreshold(b.reading, hi, specs);
    const where = v < lo ? `低于 ${low}` : v > hi ? `高于 ${high}` : `在 ${low} 和 ${high} 之间`;
    return `${name} ${value}，${where}`;
  }
  const limit = formatThreshold(b.reading, b.threshold as number | string, specs);
  if (b.op === '=') return b.value === b.threshold ? `${name}是${limit}` : `${name}是${value}，不是${limit}`;
  const v = Number(b.value);
  const t = Number(b.threshold);
  const relation = v > t ? '大于' : v < t ? '小于' : '等于';
  return `${name} ${value}，${relation} ${limit}`;
}

/** 节点在生产线上显示的标题 */
export function nodeTitle(node: LineNode, specs: Record<string, ReadingSpec>): string {
  const p = node.params as Record<string, unknown>;
  switch (node.type) {
    case 'sensor':
      return sensorName(String(p.reading ?? ''), specs);
    case 'gate':
      return `${formatCondition(String(p.reading ?? ''), String(p.op ?? '>'), p.threshold as number | string, specs)}？`;
    case 'learner':
      return '学习机';
    case 'band':
      return `${formatPercent(Number(p.low))} / ${formatPercent(Number(p.high))}`;
    case 'bin':
      return SINK_NAMES[String(p.sink)] ?? String(p.sink);
    default:
      return node.type;
  }
}
