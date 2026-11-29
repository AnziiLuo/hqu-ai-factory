import { z } from 'zod';
import type { ElementDef } from '../types';
import { SCORE } from './learner';

const BandParams = z.object({
  reading: z.string(),
  low: z.number(),
  high: z.number(),
});
export type BandParams = z.infer<typeof BandParams>;

/**
 * 三段闸门：按分数把对象分成三段。
 * 低于 low 走 low，高于 high 走 high，中间走 mid。
 */
export const band: ElementDef<BandParams> = {
  type: 'band',
  role: 'route',
  ports: ['low', 'mid', 'high'],
  params: BandParams,
  defaults: () => ({ reading: SCORE, low: 0.3, high: 0.7 }),
  size: () => 1,
  requires: (p) => [p.reading],
  provides: () => [],
  apply(state, p) {
    const value = state.readings[p.reading] ?? null;
    const v = Number(value);
    const lo = Math.min(p.low, p.high);
    const hi = Math.max(p.low, p.high);
    const port = value === null || v < lo ? 'low' : v > hi ? 'high' : 'mid';
    return {
      kind: 'route',
      port,
      because: { reading: p.reading, value, op: 'band', threshold: [lo, hi] },
    };
  },
};
