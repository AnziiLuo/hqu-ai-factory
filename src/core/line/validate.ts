import './elements'; // 保证元件已注册：校验、运行、训练都经过这里
import { getElement } from './registry';
import { upstreamReadings, walk } from './ops';
import type { LineNode, LineRules, PaletteEntry } from './types';

export type IssueCode =
  | 'emptyLine'
  | 'emptySlot'
  | 'unknownElement'
  | 'duplicateId'
  | 'badParams'
  | 'notInPalette'
  | 'tooMany'
  | 'lockedParam'
  | 'missingUpstream'
  | 'missingReading'
  | 'untrained'
  | 'missingRequired'
  | 'overElements'
  | 'overCost';

export interface BuildIssue {
  code: IssueCode;
  nodeId?: string;
  port?: string;
  detail?: string;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 节点对应元件栏里的哪一项；找不到返回 -1 */
export function matchPalette(rules: LineRules, node: LineNode): number {
  const def = getElement(node.type);
  const identity = def?.identity ?? [];
  return rules.palette.findIndex((entry) => {
    if (entry.type !== node.type) return false;
    return identity.every((key) => {
      const preset = entry.params?.[key];
      return preset === undefined || sameValue(preset, node.params[key]);
    });
  });
}

export function paletteEntryOf(rules: LineRules, node: LineNode): PaletteEntry | undefined {
  const i = matchPalette(rules, node);
  return i < 0 ? undefined : rules.palette[i];
}

/** 一个节点的安装成本，取自元件栏 */
export function nodeCost(rules: LineRules, node: LineNode): number {
  return paletteEntryOf(rules, node)?.cost ?? 0;
}

export function elementCost(rules: LineRules, root: LineNode | null): number {
  let sum = 0;
  for (const v of walk(root)) sum += nodeCost(rules, v.node);
  return sum;
}

/** 占用槽位的元件数：箱子不算 */
export function elementCount(root: LineNode | null): number {
  let n = 0;
  for (const v of walk(root)) {
    if (getElement(v.node.type)?.role !== 'sink') n++;
  }
  return n;
}

/**
 * 检查一条生产线能不能运行。返回空数组表示可以。
 * allowUntrained 用于训练前的检查：此时学习机还没有模型是正常的。
 */
export function validateLine(
  rules: LineRules,
  root: LineNode | null,
  opts: { allowUntrained?: boolean } = {},
): BuildIssue[] {
  if (!root) return [{ code: 'emptyLine' }];
  const issues: BuildIssue[] = [];
  const perEntry = new Map<number, number>();
  const seen = new Set<string>();

  for (const { node } of walk(root)) {
    // 节点编号必须唯一，轨迹和界面都靠它定位
    if (seen.has(node.id)) issues.push({ code: 'duplicateId', nodeId: node.id });
    seen.add(node.id);

    const def = getElement(node.type);
    if (!def) {
      issues.push({ code: 'unknownElement', nodeId: node.id, detail: node.type });
      continue;
    }
    const parsed = def.params.safeParse(node.params);
    if (!parsed.success) {
      issues.push({ code: 'badParams', nodeId: node.id });
      continue;
    }
    const params = parsed.data;

    const entryIndex = matchPalette(rules, node);
    if (entryIndex < 0) {
      issues.push({ code: 'notInPalette', nodeId: node.id, detail: node.type });
    } else {
      const entry = rules.palette[entryIndex];
      const used = (perEntry.get(entryIndex) ?? 0) + 1;
      perEntry.set(entryIndex, used);
      if (entry.max !== undefined && used > entry.max) {
        issues.push({ code: 'tooMany', nodeId: node.id, detail: node.type });
      }
      for (const key of entry.locked ?? []) {
        const preset = entry.params?.[key];
        if (preset !== undefined && !sameValue(preset, node.params[key])) {
          issues.push({ code: 'lockedParam', nodeId: node.id, detail: key });
        }
      }
    }

    for (const port of def.ports) {
      if (!node.out[port]) issues.push({ code: 'emptySlot', nodeId: node.id, port });
    }

    const upstream = upstreamReadings(root, node.id);
    for (const need of def.requires(params)) {
      if (!upstream.includes(need)) {
        issues.push({ code: 'missingUpstream', nodeId: node.id, detail: need });
      }
    }

    if (!opts.allowUntrained && def.ready && !def.ready(params)) {
      issues.push({ code: 'untrained', nodeId: node.id });
    }
  }

  const limits = rules.limits;
  for (const type of limits?.requires ?? []) {
    if (!walk(root).some((v) => v.node.type === type)) {
      issues.push({ code: 'missingRequired', detail: type });
    }
  }
  if (limits?.maxElements !== undefined && elementCount(root) > limits.maxElements) {
    issues.push({ code: 'overElements', detail: String(limits.maxElements) });
  }
  if (limits?.maxElementCost !== undefined && elementCost(rules, root) > limits.maxElementCost) {
    issues.push({ code: 'overCost', detail: String(limits.maxElementCost) });
  }
  return issues;
}
