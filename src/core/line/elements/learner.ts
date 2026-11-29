import { z } from 'zod';
import { roundTo } from '../../data/types';
import {
  predictTree,
  softScore,
  trainTree,
  treeSize,
  type Feature,
  type TreeNode,
} from '../../ml/tree';
import type { ElementDef, LineNode } from '../types';

/** 学习机给对象增加的两个读数 */
export const PRED = 'pred';
export const SCORE = 'score';

const Counts = z.tuple([z.number(), z.number()]);

const TreeNodeSchema: z.ZodType<TreeNode> = z.lazy(() =>
  z.union([
    z.object({
      leaf: z.literal(true),
      pred: z.union([z.literal(0), z.literal(1)]),
      counts: Counts,
    }),
    z.object({
      leaf: z.literal(false),
      reading: z.string(),
      op: z.enum(['>', '=']),
      threshold: z.union([z.number(), z.string()]),
      counts: Counts,
      yes: TreeNodeSchema,
      no: TreeNodeSchema,
    }),
  ]),
);

export interface LearnerParams {
  algo: 'tree';
  /** 精细度：最多长出几层闸门 */
  maxDepth: number;
  /** 学到的模型；null 表示还没有训练 */
  model: TreeNode | null;
}

const LearnerParams: z.ZodType<LearnerParams> = z.object({
  algo: z.literal('tree'),
  maxDepth: z.number().int().min(1).max(8),
  model: TreeNodeSchema.nullable(),
});

/**
 * 学习机：用流到这里的试产批对象训练一棵决策树。
 * 运行时给对象增加两个读数：pred（0 或 1）和 score（考虑测量误差后的缺陷可能性）。
 * 分流由它下游的闸门完成。
 */
export const learner: ElementDef<LearnerParams> = {
  type: 'learner',
  role: 'annotate',
  ports: ['next'],
  params: LearnerParams,
  defaults: () => ({ algo: 'tree', maxDepth: 3, model: null }),
  scaffold: ({ newId }): Record<string, LineNode> => ({
    next: {
      id: newId(),
      type: 'gate',
      params: { reading: PRED, op: '=', threshold: 1 },
      out: {
        yes: { id: newId(), type: 'bin', params: { sink: 'scrap' }, out: {} },
        no: { id: newId(), type: 'bin', params: { sink: 'ship' }, out: {} },
      },
    },
  }),
  size: (p) => 1 + (p.model ? treeSize(p.model) : 0),
  requires: () => [],
  provides: () => [PRED, SCORE],
  ready: (p) => p.model !== null,
  reset: (p) => ({ ...p, model: null }),

  fit(p, train, upstream, ctx) {
    const features: Feature[] = upstream
      .filter((key) => key !== PRED && key !== SCORE)
      .map((key) => ({ key, kind: ctx.kinds[key] ?? 'number' }));
    const rows = train.map((s) => ({ x: s.readings, y: (s.item.label ?? 0) as 0 | 1 }));
    const { model, trace } = trainTree(rows, features, { maxDepth: p.maxDepth });
    return {
      params: { ...p, model },
      trace: trace.map((step) => ({ kind: 'split', data: step })),
    };
  },

  apply(state, p, ctx) {
    if (!p.model) return { kind: 'annotate', readings: { [PRED]: null, [SCORE]: null } };
    const { pred, path } = predictTree(p.model, state.readings);
    const score = roundTo(softScore(p.model, state.readings, ctx.noise), 4);
    return {
      kind: 'annotate',
      readings: { [PRED]: pred, [SCORE]: score },
      inner: path.map((s) => ({
        because: { reading: s.reading, value: s.value, op: s.op, threshold: s.threshold },
        taken: s.taken,
      })),
    };
  },
};
