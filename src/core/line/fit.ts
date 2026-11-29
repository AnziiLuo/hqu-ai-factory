import { kindsOf, noiseOf, type Batch } from '../data/types';
import type { Rng } from '../rng';
import { getElement } from './registry';
import { updateParams, upstreamReadings, walk } from './ops';
import type { FitContext, ItemState, LineNode, LineRules, TrainStep } from './types';
import { validateLine, type BuildIssue } from './validate';

export interface FitOutcome {
  root: LineNode | null;
  /** 各节点的训练过程，按节点编号 */
  traces: Record<string, TrainStep[]>;
  issues: BuildIssue[];
}

/**
 * 让一个批次流到指定节点，返回到达那里的对象及其读数。
 * 被上游闸门分走的对象不会到达。读数缺失时返回 null。
 * 不要求生产线完整，所以搭到一半时也能用（例如闸门的参数面板）。
 */
export function itemsReaching(rules: LineRules, root: LineNode, targetId: string, batch: Batch): ItemState[] | null {
  const ctx = { rules, batch, noise: noiseOf(batch) };
  const out: ItemState[] = [];
  for (const item of batch.items) {
    const state: ItemState = { item, readings: {} };
    let node: LineNode | null = root;
    while (node && node.id !== targetId) {
      const def = getElement(node.type);
      if (!def) break;
      const parsed = def.params.safeParse(node.params);
      if (!parsed.success) break;
      const applied = def.apply(state, parsed.data, ctx);
      if (applied.kind === 'annotate') {
        if (Object.values(applied.readings).some((v) => v === null)) return null;
        Object.assign(state.readings, applied.readings);
        node = node.out.next ?? null;
      } else if (applied.kind === 'route') {
        node = node.out[applied.port] ?? null;
      } else {
        node = null;
      }
    }
    if (node && node.id === targetId) out.push(state);
  }
  return out;
}

/**
 * 训练生产线上所有可训练的元件。原来的树不会被修改。
 * 按先序处理，所以上游的学习机先训练，下游的学习机只见到流到它那里的对象。
 */
export function fitLine(rules: LineRules, root: LineNode | null, train: Batch, rng: Rng): FitOutcome {
  const structural = validateLine(rules, root, { allowUntrained: true });
  if (structural.length > 0 || !root) return { root, traces: {}, issues: structural };

  const ctx: FitContext = { rules, rng, noise: noiseOf(train), kinds: kindsOf(train) };
  const traces: Record<string, TrainStep[]> = {};
  let current: LineNode = root;

  for (const { node } of walk(root)) {
    const def = getElement(node.type);
    if (!def?.fit) continue;
    const states = itemsReaching(rules, current, node.id, train);
    if (states === null) {
      return { root: current, traces, issues: [{ code: 'missingReading', nodeId: node.id }] };
    }
    const params = def.params.parse(node.params);
    const result = def.fit(params, states, upstreamReadings(current, node.id), {
      ...ctx,
      rng: rng.fork(node.id),
    });
    traces[node.id] = result.trace;
    current = updateParams(current, node.id, result.params as Record<string, unknown>) ?? current;
  }
  return { root: current, traces, issues: [] };
}

/** 生产线上有没有可训练的元件 */
export function hasTrainable(root: LineNode | null): boolean {
  return walk(root).some(({ node }) => !!getElement(node.type)?.fit);
}

/** 可训练的元件是否都已训练 */
export function allTrained(root: LineNode | null): boolean {
  return walk(root).every(({ node }) => {
    const def = getElement(node.type);
    if (!def?.ready) return true;
    const parsed = def.params.safeParse(node.params);
    return parsed.success && def.ready(parsed.data);
  });
}
