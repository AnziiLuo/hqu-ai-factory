import type { Rng } from '../rng';
import type { Shift } from './model';

/**
 * 能源站的班次数据生成器（energy-v1）。关卡里的班次由 tools/author-energy.ts 用它生成后写进关卡 JSON，运行时不重新生成。
 *
 * 真实的规律（学生看不到）：功率 = 60 + 2.4 × 负载 + 0.06 × 转速 + 噪声；
 * 负载超过拐点之后每多 1% 再多耗一些（新设备在高负载下散热风机全开）。
 * 环境温度和班组编号与功率无关。
 */

export interface ShiftSpec {
  n: number;
  /** 班次编号的前缀，同一关里各批不能重复 */
  prefix: string;
  /** 负载的范围（%）。各班次的负载在这个范围里均匀铺开 */
  load: [number, number];
  /** 转速的范围（转/分）；不写时固定为 1500 */
  speed?: [number, number];
  /** 噪声的标准差（千瓦） */
  noise: number;
  /** 负载超过 at 之后，每 1% 另外多 extra 千瓦 */
  kink?: { at: number; extra: number };
  /** 负载范围的两头各放一个班次 */
  ends?: boolean;
}

export const ENERGY_TRUTH = { base: 60, perLoad: 2.4, perSpeed: 0.06, fixedSpeed: 1500 };

const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const SLOTS = ['早班', '中班', '夜班'];

/** 没有噪声时的功率 */
export function truePower(load: number, speed: number, kink?: { at: number; extra: number }): number {
  const t = ENERGY_TRUTH;
  return t.base + t.perLoad * load + t.perSpeed * speed + (kink ? kink.extra * Math.max(0, load - kink.at) : 0);
}

export function makeShifts(rng: Rng, spec: ShiftSpec): Shift[] {
  const [lo, hi] = spec.load;
  // 把范围分成 n 段，每段里取一个负载，再打乱先后：既铺得开，又不按大小排队
  const loads = rng.shuffle(
    Array.from({ length: spec.n }, (_, i) => {
      if (spec.ends && i === 0) return lo;
      if (spec.ends && i === spec.n - 1) return hi;
      return Math.round(lo + ((hi - lo) * (i + rng.next())) / spec.n);
    }),
  );
  return loads.map((load, i): Shift => {
    const speed = spec.speed ? Math.round(rng.range(spec.speed[0], spec.speed[1]) / 10) * 10 : ENERGY_TRUTH.fixedSpeed;
    const temp = Math.round(rng.range(18, 32) * 10) / 10;
    const crew = 1 + rng.int(4);
    const power = Math.round(truePower(load, speed, spec.kink) + spec.noise * rng.normal());
    return {
      id: `${spec.prefix}${String(i + 1).padStart(2, '0')}`,
      name: `${DAYS[Math.floor(i / SLOTS.length) % DAYS.length]}${SLOTS[i % SLOTS.length]}`,
      x: { load, speed, temp, crew },
      power,
    };
  });
}
