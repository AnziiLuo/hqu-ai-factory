import { PRED, specOf, type Item, type ReadingSpec } from '../../core';

/**
 * 一道闸门开始按某个读数判断时的初始设置。
 * 放置闸门和在参数面板里改选读数都用它，保证两条路得到的闸门一样：
 * - 学习机的判断：判为缺陷的走“是”。
 * - 类别读数（例如托盘颜色）：做“是哪一种”的判断，先取第一种。
 * - 数值读数：做“大于”判断，阈值先放在流到这里的试产零件读数的中间，学生再自己调。
 */
export function gateParamsFor(
  reading: string,
  specs: Record<string, ReadingSpec>,
  /** 试产批里流到这道闸门的零件；没有试产批时为 null */
  reaching: Item[] | null,
): { reading: string; op: '>' | '='; threshold: number | string } {
  if (reading === PRED) return { reading, op: '=', threshold: 1 };
  const spec = specOf(reading, specs);
  if (spec.kind === 'category') return { reading, op: '=', threshold: spec.values?.[0] ?? '' };
  const values = (reaching ?? []).map((item) => item.raw[reading]).filter((v): v is number => typeof v === 'number');
  const mid = values.length > 0 ? values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)] : 0;
  return { reading, op: '>', threshold: Number(mid.toFixed(spec.digits ?? 2)) };
}
