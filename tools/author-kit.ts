import type { ContractOutcome } from '../src/core';

/**
 * 能源站和维修站的出题脚本共用：数据由带种子的生成器产生，门槛由脚本按实际结果算出来，
 * 所以一个种子行不行，要把关卡造出来、把契约跑一遍才知道。这里逐个种子去试。
 */

export interface Picked<L> {
  level: L;
  seed: number;
  /** 前 sample 个种子里，有多少个能造出契约全部成立的关卡 */
  good: number;
  sample: number;
}

/**
 * build 返回 null 表示这个种子不满足这一关另外提的条件（例如两种做法的差距不够大）。
 * 取第一个行的种子；同时统计前 sample 个种子里行的比例：比例太低说明现象太脆弱，应该改数据的设计，不该只挑一个凑巧的种子。
 */
export function pickSeed<L>(id: string, build: (seed: number) => L | null, check: (level: L) => ContractOutcome[], sample = 100): Picked<L> {
  let first: { level: L; seed: number } | null = null;
  let good = 0;
  let lastWhy = '';
  for (let seed = 1; seed <= sample; seed++) {
    let level: L | null = null;
    try {
      level = build(seed);
    } catch (err) {
      lastWhy = err instanceof Error ? err.message : String(err);
    }
    if (!level) continue;
    const broken = check(level).filter((o) => !o.ok);
    if (broken.length > 0) {
      lastWhy = `${broken[0].name}——${broken[0].detail}`;
      continue;
    }
    good++;
    if (!first) first = { level, seed };
  }
  if (!first) throw new Error(`${id}：前 ${sample} 个种子没有一个能让契约全部成立。最后一次的原因：${lastWhy || '不满足附加条件'}`);
  console.log(`  ${id}：用种子 ${first.seed}；前 ${sample} 个种子里有 ${good} 个契约全部成立`);
  return { ...first, good, sample };
}

/** 向上取到一位小数 */
export const ceil1 = (v: number): number => Math.ceil(v * 10 - 1e-9) / 10;
/** 四舍五入到一位小数 */
export const round1 = (v: number): number => Math.round(v * 10) / 10;
