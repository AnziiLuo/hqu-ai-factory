import { z } from 'zod';
import { openCode, sealCode, type DecodeError } from '../blueprint/code';
import { GridPlanSchema, type GridPlan } from './level';

/**
 * 物流区的方案也能变成蓝图码，外层与生产线的蓝图码相同（RF1.<正文>.<校验>）。
 * 两种蓝图靠 kind 区分：把物流区的码贴进质检线，或者反过来，都按“格式不对”拒绝。
 */

export interface GridBlueprint {
  kind: 'grid';
  format: 1;
  engine: number;
  levelId: string;
  levelVersion: number;
  /** 这份方案是哪个任务的 */
  task: string;
  plan: GridPlan;
}

const GridBlueprintSchema = z.object({
  kind: z.literal('grid'),
  format: z.literal(1),
  engine: z.number().int(),
  levelId: z.string(),
  levelVersion: z.number().int(),
  task: z.string(),
  plan: GridPlanSchema,
});

export function encodeGridBlueprint(bp: GridBlueprint): string {
  return sealCode(bp);
}

export type GridDecodeResult = { ok: true; blueprint: GridBlueprint } | { ok: false; error: DecodeError };

export function decodeGridBlueprint(code: string): GridDecodeResult {
  const opened = openCode(code);
  if (!opened.ok) return opened;
  const parsed = GridBlueprintSchema.safeParse(opened.json);
  if (!parsed.success) return { ok: false, error: 'schema' };
  return { ok: true, blueprint: parsed.data };
}
