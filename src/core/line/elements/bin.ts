import { z } from 'zod';
import type { ElementDef } from '../types';

export const SINKS = ['ship', 'scrap', 'review'] as const;
export type Sink = (typeof SINKS)[number];

const BinParams = z.object({ sink: z.enum(SINKS) });
export type BinParams = z.infer<typeof BinParams>;

/** 箱子：对象的落点。ship 发货，scrap 报废，review 送人工复核。 */
export const bin: ElementDef<BinParams> = {
  type: 'bin',
  role: 'sink',
  ports: [],
  params: BinParams,
  identity: ['sink'],
  defaults: () => ({ sink: 'ship' }),
  size: () => 0,
  requires: () => [],
  provides: () => [],
  apply: (_state, p) => ({ kind: 'sink', sink: p.sink }),
};
