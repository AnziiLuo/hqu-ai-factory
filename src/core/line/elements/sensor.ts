import { z } from 'zod';
import type { ElementDef } from '../types';

const SensorParams = z.object({ reading: z.string() });
export type SensorParams = z.infer<typeof SensorParams>;

/** 传感器：读取对象的一个属性。复检单读取器也是它，只是读数名不同。 */
export const sensor: ElementDef<SensorParams> = {
  type: 'sensor',
  role: 'annotate',
  ports: ['next'],
  params: SensorParams,
  identity: ['reading'],
  defaults: () => ({ reading: '' }),
  size: () => 1,
  requires: () => [],
  provides: (p) => [p.reading],
  apply: (state, p) => ({
    kind: 'annotate',
    readings: { [p.reading]: state.item.raw[p.reading] ?? null },
  }),
};
