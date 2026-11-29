import { z } from 'zod';
import type { ElementDef } from '../types';
import { PRED } from './learner';

const GateParams = z.object({
  reading: z.string(),
  op: z.enum(['>', '<=', '=']),
  threshold: z.union([z.number(), z.string()]),
});
export type GateParams = z.infer<typeof GateParams>;

/** 闸门：按一个条件把对象分到“是”“否”两条支线 */
export const gate: ElementDef<GateParams> = {
  type: 'gate',
  role: 'route',
  ports: ['yes', 'no'],
  params: GateParams,
  defaults: ({ upstream }) => {
    // 放在学习机后面时，默认按学习机的判断分流
    if (upstream.includes(PRED)) return { reading: PRED, op: '=', threshold: 1 };
    return { reading: upstream.length > 0 ? upstream[upstream.length - 1] : '', op: '>', threshold: 0 };
  },
  size: () => 1,
  requires: (p) => [p.reading],
  provides: () => [],
  apply(state, p) {
    const value = state.readings[p.reading] ?? null;
    let hit: boolean;
    if (value === null) hit = false;
    else if (p.op === '>') hit = Number(value) > Number(p.threshold);
    else if (p.op === '<=') hit = Number(value) <= Number(p.threshold);
    else hit = value === p.threshold;
    return {
      kind: 'route',
      port: hit ? 'yes' : 'no',
      because: { reading: p.reading, value, op: p.op, threshold: p.threshold },
    };
  },
};
