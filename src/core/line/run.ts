import { noiseOf, type Batch, type Reading } from '../data/types';
import { getElement, type AnyElement } from './registry';
import { walk } from './ops';
import type { Applied, Because, InnerStep, ItemState, LineNode, LineRules, RunContext } from './types';
import { elementCost, validateLine, type BuildIssue, type IssueCode } from './validate';

/** 轨迹里的一步：一个对象经过一个元件 */
export interface Step {
  itemId: string;
  nodeId: string;
  /** 元件类型 */
  type: string;
  /** annotate 元件新增的读数 */
  readings?: Record<string, Reading>;
  /** 模型内部的判断 */
  inner?: InnerStep[];
  /** route 元件选择的输出口 */
  port?: string;
  because?: Because;
  /** 落入的箱子 */
  sink?: string;
}

export interface ClassificationSummary {
  kind: 'classification';
  /** 报废的坏件 */
  tp: number;
  /** 报废的好件，也就是错杀 */
  fp: number;
  /** 发货的好件 */
  tn: number;
  /** 发货的坏件，也就是漏放 */
  fn: number;
  /** 送去复核的件数。复核按真实结果处理，不计入上面四格。 */
  reviewed: number;
  n: number;
}

export interface CostBreakdown {
  elements: number;
  review: number;
  loss: number;
  total: number;
}

export interface Halt {
  /** missingReading：某个读数在这个批次里不存在 */
  code: IssueCode;
  nodeId?: string;
  itemId?: string;
  detail?: string;
}

export interface RunResult {
  /** halted：生产线无法运行 */
  status: 'ok' | 'halted';
  halt?: Halt;
  issues: BuildIssue[];
  steps: Step[];
  /** 每个对象最后的落点 */
  sinks: Record<string, string>;
  summary: ClassificationSummary;
  cost: CostBreakdown;
  /** 计入简洁度的元件数，学习机学到的闸门也算 */
  size: number;
}

function lineSize(root: LineNode | null): number {
  let n = 0;
  for (const { node } of walk(root)) {
    const def = getElement(node.type);
    const parsed = def?.params.safeParse(node.params);
    if (def && parsed?.success) n += def.size(parsed.data);
  }
  return n;
}

function emptySummary(n: number): ClassificationSummary {
  return { kind: 'classification', tp: 0, fp: 0, tn: 0, fn: 0, reviewed: 0, n };
}

/**
 * 让一个批次流过生产线。纯函数：同样的输入必定得到同样的输出，任何输入下都不抛出异常。
 */
export function runLine(rules: LineRules, root: LineNode | null, batch: Batch): RunResult {
  const issues = validateLine(rules, root);
  const elements = elementCost(rules, root);
  const size = lineSize(root);
  const halted = (halt: Halt, steps: Step[] = []): RunResult => ({
    status: 'halted',
    halt,
    issues,
    steps,
    sinks: {},
    summary: emptySummary(batch.items.length),
    cost: { elements, review: 0, loss: 0, total: elements },
    size,
  });
  if (issues.length > 0 || !root) return halted(issues[0] ?? { code: 'emptyLine' });

  const ctx: RunContext = { rules, batch, noise: noiseOf(batch) };
  const parsed = new Map<LineNode, unknown>();
  const paramsOf = (node: LineNode): unknown => {
    if (!parsed.has(node)) parsed.set(node, getElement(node.type)!.params.parse(node.params));
    return parsed.get(node);
  };

  const steps: Step[] = [];
  const sinks: Record<string, string> = {};
  const maxHops = walk(root).length + 1;

  for (const item of batch.items) {
    const state: ItemState = { item, readings: {} };
    let node: LineNode | null = root;
    let hops = 0;
    while (node) {
      if (++hops > maxHops) return halted({ code: 'badParams', nodeId: node.id, detail: 'loop' }, steps);
      const def: AnyElement = getElement(node.type)!;
      const applied: Applied = def.apply(state, paramsOf(node), ctx);
      if (applied.kind === 'annotate') {
        steps.push({
          itemId: item.id,
          nodeId: node.id,
          type: node.type,
          readings: applied.readings,
          inner: applied.inner,
        });
        const missing = Object.entries(applied.readings).find(([, v]) => v === null);
        if (missing) {
          return halted({ code: 'missingReading', nodeId: node.id, itemId: item.id, detail: missing[0] }, steps);
        }
        Object.assign(state.readings, applied.readings);
        node = node.out.next ?? null;
      } else if (applied.kind === 'route') {
        steps.push({
          itemId: item.id,
          nodeId: node.id,
          type: node.type,
          port: applied.port,
          because: applied.because,
        });
        node = node.out[applied.port] ?? null;
      } else {
        steps.push({ itemId: item.id, nodeId: node.id, type: node.type, sink: applied.sink });
        sinks[item.id] = applied.sink;
        node = null;
      }
    }
  }

  const summary = emptySummary(batch.items.length);
  for (const item of batch.items) {
    const sink = sinks[item.id];
    const defect = item.label === 1;
    if (sink === 'review') {
      summary.reviewed++;
    } else if (sink === 'scrap') {
      if (defect) summary.tp++;
      else summary.fp++;
    } else if (sink === 'ship') {
      if (defect) summary.fn++;
      else summary.tn++;
    }
  }

  const costs = rules.costs ?? {};
  const review = summary.reviewed * (costs.reviewPerItem ?? 0);
  const loss = summary.fp * (costs.scrapGood ?? 0) + summary.fn * (costs.missedDefect ?? 0);
  return {
    status: 'ok',
    issues,
    steps,
    sinks,
    summary,
    cost: { elements, review, loss, total: elements + review + loss },
    size,
  };
}

/** 取出某个对象经过的每一步 */
export function stepsOf(result: RunResult, itemId: string): Step[] {
  return result.steps.filter((s) => s.itemId === itemId);
}
