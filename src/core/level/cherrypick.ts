import type { Batch, DatasetMap } from '../data/types';
import { lineBuilder, predGate, sensors } from '../line/builders';
import { fitLine } from '../line/fit';
import { runLine } from '../line/run';
import type { LineRules } from '../line/types';
import { createRng } from '../rng';
import { levelBatches, type LevelBatches } from './batches';
import type { ContractOutcome } from './contract';
import type { Level } from './schema';

/**
 * 第 7 关的演示：为什么不能“反复送检，挑最好的一次”。
 *
 * 做法：同一种配置的学习机训练很多次，每次随机抽一部分试产零件来训练，
 * 每个方案都在同一个验收批上送检，留下成绩最好的那个。
 * 然后把它放到没有参与挑选的新批次上运行。
 * 所有数字都由真实计算得到。
 */

export interface CherryPickInput {
  rules: LineRules;
  /** 学习机前面装哪些传感器 */
  readings: string[];
  /** 精细度 */
  depth: number;
  /** 一共训练几个方案 */
  variants: number;
  /** 每次随机抽取试产批的多大比例来训练 */
  fraction: number;
  train: Batch;
  /** 被拿来反复送检的验收批 */
  picking: Batch;
  /** 没有参与挑选的新批次 */
  fresh: Batch[];
  seed: number | string;
}

export interface CherryPickResult {
  /** 每个方案在被反复送检的那一批上错了几件 */
  onPicking: number[];
  /** 成绩最好的方案的下标；并列时取先出现的 */
  best: number;
  /** 成绩最好的方案在各个新批次上错了几件 */
  bestOnFresh: number[];
  /** 全部方案在新批次上平均错几件 */
  averageOnFresh: number;
  pickingSize: number;
  freshSize: number;
}

export function cherryPick(input: CherryPickInput): CherryPickResult {
  // 演示不受预算限制：只借用关卡的元件栏和成本表
  const rules: LineRules = { palette: input.rules.palette, costs: input.rules.costs };
  const rng = createRng(`cherry/${input.seed}`);
  const take = Math.max(1, Math.round(input.train.items.length * input.fraction));

  const errorsOn = (root: ReturnType<typeof fitLine>['root'], batch: Batch): number => {
    const r = runLine(rules, root, batch);
    return r.status === 'ok' ? r.summary.fn + r.summary.fp : batch.items.length;
  };

  const onPicking: number[] = [];
  const onFresh: number[][] = [];
  for (let i = 0; i < input.variants; i++) {
    const variantRng = rng.fork(`variant/${i}`);
    // 抽样后保持原来的先后顺序，训练结果只取决于抽到了哪些零件
    const chosen = new Set(variantRng.shuffle(input.train.items.map((_, k) => k)).slice(0, take));
    const subset: Batch = { ...input.train, items: input.train.items.filter((_, k) => chosen.has(k)) };
    const b = lineBuilder();
    const line = sensors(b, input.readings, b.learner(input.depth, predGate(b)));
    const fitted = fitLine(rules, line, subset, variantRng);
    onPicking.push(errorsOn(fitted.root, input.picking));
    onFresh.push(input.fresh.map((batch) => errorsOn(fitted.root, batch)));
  }

  let best = 0;
  for (let i = 1; i < onPicking.length; i++) if (onPicking[i] < onPicking[best]) best = i;
  const allFresh = onFresh.flat();
  return {
    onPicking,
    best,
    bestOnFresh: onFresh[best] ?? [],
    averageOnFresh: allFresh.length === 0 ? 0 : allFresh.reduce((s, x) => s + x, 0) / allFresh.length,
    pickingSize: input.picking.items.length,
    freshSize: input.fresh[0]?.items.length ?? 0,
  };
}

/** 具名扩展。关卡 JSON 在 extensions 里引用。 */
export const KNOWN_EXTENSIONS = ['q07.cherryPick'] as const;

/** 演示用的配置。数值由 tools/explore-cherry.ts 的模拟确定。 */
export const CHERRY_PICK_SETUP = { readings: ['crack', 'round'], depth: 8, variants: 40, fraction: 0.5 };

/** 挑出的成绩至少要比它在新批次上的表现好这么多件，演示才有说服力 */
export const CHERRY_PICK_MIN_GAP = 2;

/** 按关卡的数据运行演示：第一个验收批用来挑，其余验收批当作新批次 */
export function cherryPickForLevel(level: Level, batches: LevelBatches): CherryPickResult | null {
  if (!batches.train || batches.test.length < 2) return null;
  return cherryPick({
    rules: level,
    ...CHERRY_PICK_SETUP,
    train: batches.train,
    picking: batches.test[0],
    fresh: batches.test.slice(1),
    seed: level.seed ?? level.id,
  });
}

export function cherryPickGap(result: CherryPickResult): number {
  const fresh = result.bestOnFresh.reduce((s, x) => s + x, 0) / Math.max(1, result.bestOnFresh.length);
  return fresh - result.onPicking[result.best];
}

/** 检查关卡引用的扩展在这份数据上是否成立 */
export function checkExtensions(level: Level, datasets: DatasetMap): ContractOutcome[] {
  const out: ContractOutcome[] = [];
  for (const id of level.extensions) {
    if (!(KNOWN_EXTENSIONS as readonly string[]).includes(id)) {
      out.push({ name: `扩展 ${id}`, ok: false, detail: '没有这个扩展' });
      continue;
    }
    if (id === 'q07.cherryPick') {
      const name = `演示：在验收批上挑出的成绩，比它在新批次上的表现至少好 ${CHERRY_PICK_MIN_GAP} 件`;
      const result = cherryPickForLevel(level, levelBatches(level, datasets));
      if (!result) {
        out.push({ name, ok: false, detail: '需要试产批和至少两个验收批' });
        continue;
      }
      const picked = result.onPicking[result.best];
      const gap = cherryPickGap(result);
      out.push({
        name,
        ok: gap >= CHERRY_PICK_MIN_GAP,
        detail: `挑出的方案在该批错 ${picked} 件，在新批次平均错 ${(picked + gap).toFixed(1)} 件`,
      });
    }
  }
  return out;
}
