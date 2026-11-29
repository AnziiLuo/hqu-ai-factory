import { z } from 'zod';
import type { LineNode } from '../line/types';

/** 关卡 JSON 的格式。字段说明见《技术架构与开发规划》第 4 节。 */

export const LineNodeSchema: z.ZodType<LineNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    type: z.string(),
    params: z.record(z.string(), z.unknown()),
    out: z.record(z.string(), LineNodeSchema.nullable()),
  }),
);

const PaletteEntrySchema = z.object({
  type: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
  cost: z.number().optional(),
  max: z.number().int().positive().optional(),
  locked: z.array(z.string()).optional(),
});

export const ConstraintSchema = z.object({
  type: z.string(),
  value: z.number(),
});
export type Constraint = z.infer<typeof ConstraintSchema>;

export const RatingDimSchema = z.object({
  metric: z.string(),
  good: z.number(),
  excellent: z.number(),
});

/** 后续任务的触发条件 */
export type Condition =
  | { firstRun: 'pass' | 'fail' | 'halted' }
  | { usesReading: string }
  /** 本关有过一次因为这个原因而停线的送检，例如 missingReading */
  | { haltedBy: string }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ firstRun: z.enum(['pass', 'fail', 'halted']) }),
    z.object({ usesReading: z.string() }),
    z.object({ haltedBy: z.string() }),
    z.object({ all: z.array(ConditionSchema) }),
    z.object({ any: z.array(ConditionSchema) }),
    z.object({ not: ConditionSchema }),
  ]),
);

const StartSchema = z.object({
  /** 沿用哪一关保存的蓝图 */
  carryFrom: z.string().optional(),
  /** 没有可沿用的蓝图时，用哪条预置生产线 */
  fallback: z.string().optional(),
  /** 直接使用某条预置生产线 */
  preset: z.string().optional(),
  /** 进入后先在哪个批次上运行一次 */
  runOn: z.string().optional(),
});

const FollowUpSchema = z.object({
  id: z.string(),
  when: ConditionSchema,
  /**
   * start：进入关卡、起始生产线运行过一次之后判断，成立就跳过主任务（主任务对这名学生不成立）。
   * afterPass：主任务通关之后判断。
   */
  at: z.enum(['start', 'afterPass']).default('afterPass'),
  order: z.array(z.string()).min(1).max(3),
  /** 进入后续任务时的一两句说明 */
  intro: z.array(z.string()).optional(),
  start: StartSchema.optional(),
  hints: z.array(z.string()).max(3).optional(),
});

const RangeSchema = z.object({ min: z.number().optional(), max: z.number().optional() });

const ContractSchema = z.object({
  name: z.string(),
  /** 预置生产线的名称 */
  line: z.string().optional(),
  /** 运行前先用试产批训练 */
  fit: z.boolean().optional(),
  /** 不受关卡搭建限制（预算、元件数、必装元件）约束。用于对照线和“诱饵”线。 */
  relaxed: z.boolean().optional(),
  /** 在哪个批次上运行；test 表示所有验收批都要满足 */
  on: z.string().optional(),
  expect: z
    .object({
      pass: z.boolean().optional(),
      halted: z.boolean().optional(),
      violates: z.array(z.string()).optional(),
      /** 停线的原因里必须包含这些问题，例如 overCost */
      issues: z.array(z.string()).optional(),
    })
    .optional(),
  expectModel: z.object({ rootReading: z.string().optional() }).optional(),
  expectMetric: z.record(z.string(), RangeSchema).optional(),
  compare: z
    .object({
      a: z.string(),
      b: z.string(),
      fit: z.boolean().optional(),
      on: z.string(),
      metric: z.string(),
      aMinusB: RangeSchema,
    })
    .optional(),
});
export type ContractEntry = z.infer<typeof ContractSchema>;

const BetSchema = z.object({
  metric: z.string(),
  /** 每个区间是 [下限, 上限]，上限为 null 表示不封顶 */
  ranges: z.array(z.tuple([z.number(), z.number().nullable()])).min(2),
});

const ManualSchema = z.object({
  /** 手动分拣用的批次 */
  batch: z.string(),
  /** 卡片上显示哪些读数 */
  show: z.array(z.string()),
  /** 师傅的标准，逐条显示 */
  standard: z.array(z.string()),
});

export const LevelSchema = z
  .object({
    id: z.string().regex(/^[A-Z]\d{2}$/),
    version: z.number().int().positive(),
    kind: z.enum(['manual', 'line']),
    workshop: z.string(),
    title: z.string(),
    /** 订单卡，不超过三行 */
    order: z.array(z.string()).min(1).max(3),
    /** 进入关卡时的一两句背景 */
    intro: z.array(z.string()).optional(),
    /** 通关后的讲解：把刚才的操作和概念对上 */
    debrief: z.array(z.string()).optional(),
    /** 本关引入的术语编号 */
    terms: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
    labs: z.array(z.string()).optional(),
    scoring: z.object({
      kind: z.literal('classification'),
      positive: z.string(),
      negative: z.string(),
    }),
    palette: z.array(PaletteEntrySchema).default([]),
    limits: z
      .object({
        maxElements: z.number().int().positive().optional(),
        maxElementCost: z.number().optional(),
        /** 生产线上必须出现的元件类型 */
        requires: z.array(z.string()).optional(),
      })
      .optional(),
    data: z.object({
      train: z.string().optional(),
      val: z.string().optional(),
      extra: z.record(z.string(), z.string()).optional(),
      test: z.array(z.string()).default([]),
      /** 每个验收批最多送检几次；null 表示不限 */
      testAttempts: z.number().int().positive().nullable().default(null),
      /** 试产批的标签不可靠：通关前不显示试产零件的真实尺寸 */
      unreliableLabels: z.boolean().optional(),
      /** 批次在本关的显示名称，例如 { train: '试产批（旧供应商）' } */
      names: z.record(z.string(), z.string()).optional(),
    }),
    /** 本关额外显示的图表：depthCurve 精细度曲线，scores 打分表，confusion 四格表 */
    charts: z.array(z.enum(['depthCurve', 'scores', 'confusion'])).default([]),
    costs: z
      .object({
        reviewPerItem: z.number().optional(),
        scrapGood: z.number().optional(),
        missedDefect: z.number().optional(),
      })
      .optional(),
    start: StartSchema.optional(),
    lines: z.record(z.string(), LineNodeSchema).default({}),
    /** 对照线：界面把它们的结果和学生的生产线并排显示 */
    baselines: z
      .array(
        z.object({
          label: z.string(),
          /** 预置生产线的名称 */
          line: z.string().optional(),
          /** 或者沿用某一关保存的蓝图 */
          carryFrom: z.string().optional(),
        }),
      )
      .default([]),
    pass: z.array(ConstraintSchema).default([]),
    /** 三项评级的参考线。某一项在本关没有选择余地时可以不设。 */
    rating: z
      .object({
        quality: RatingDimSchema.optional(),
        cost: RatingDimSchema.optional(),
        simplicity: RatingDimSchema.optional(),
      })
      .optional(),
    bet: BetSchema.optional(),
    followUps: z.array(FollowUpSchema).default([]),
    hints: z.array(z.string()).max(3).default([]),
    contract: z.array(ContractSchema).default([]),
    extensions: z.array(z.string()).default([]),
    seed: z.union([z.number(), z.string()]).optional(),
    manual: ManualSchema.optional(),
  })
  .strict();

export type Level = z.infer<typeof LevelSchema>;
/** 关卡 JSON 的书写形式：带默认值的字段可以省略 */
export type LevelInput = z.input<typeof LevelSchema>;
export type Start = z.infer<typeof StartSchema>;
export type FollowUp = z.infer<typeof FollowUpSchema>;

export function parseLevel(json: unknown): Level {
  return LevelSchema.parse(json);
}
