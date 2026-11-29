import './elements'; // 保证元件已注册
import { getElement } from './registry';
import type { BuildContext, LineNode, LineRules, PaletteEntry } from './types';

/** 一个槽位：某个节点的某个输出口。parent 为 null 表示整条线的起点。 */
export interface SlotRef {
  parent: string | null;
  port: string;
}

export interface Visit {
  node: LineNode;
  parent: LineNode | null;
  /** 它挂在父节点的哪个输出口上；根节点为 'root' */
  port: string;
  depth: number;
  /** 从根到父节点 */
  ancestors: LineNode[];
}

/** 输出口的顺序以元件定义为准 */
export function portsOf(node: LineNode): string[] {
  const def = getElement(node.type);
  const declared = def ? [...def.ports] : [];
  const extra = Object.keys(node.out).filter((k) => !declared.includes(k));
  return [...declared, ...extra];
}

/** 先序遍历 */
export function walk(root: LineNode | null): Visit[] {
  const out: Visit[] = [];
  const visit = (node: LineNode, parent: LineNode | null, port: string, ancestors: LineNode[]) => {
    out.push({ node, parent, port, depth: ancestors.length, ancestors });
    const next = [...ancestors, node];
    for (const p of portsOf(node)) {
      const child = node.out[p];
      if (child) visit(child, node, p, next);
    }
  };
  if (root) visit(root, null, 'root', []);
  return out;
}

export function findVisit(root: LineNode | null, id: string): Visit | undefined {
  return walk(root).find((v) => v.node.id === id);
}

export function findNode(root: LineNode | null, id: string): LineNode | null {
  return findVisit(root, id)?.node ?? null;
}

/** 不可变地变换整棵树：先处理子节点，再处理自己 */
export function mapTree(root: LineNode | null, fn: (node: LineNode) => LineNode): LineNode | null {
  if (!root) return null;
  const out: Record<string, LineNode | null> = {};
  for (const [port, child] of Object.entries(root.out)) out[port] = mapTree(child, fn);
  return fn({ ...root, out });
}

/** 在槽位里放入节点；node 为 null 时清空槽位 */
export function setSlot(root: LineNode | null, slot: SlotRef, node: LineNode | null): LineNode | null {
  if (slot.parent === null) return node;
  return mapTree(root, (n) => (n.id === slot.parent ? { ...n, out: { ...n.out, [slot.port]: node } } : n));
}

export function updateParams(root: LineNode | null, id: string, patch: Record<string, unknown>): LineNode | null {
  return mapTree(root, (n) => (n.id === id ? { ...n, params: { ...n.params, ...patch } } : n));
}

export function slotOf(root: LineNode | null, id: string): SlotRef | null {
  const v = findVisit(root, id);
  if (!v) return null;
  return { parent: v.parent ? v.parent.id : null, port: v.port };
}

/** 移除一个节点，连同它的下游 */
export function removeNode(root: LineNode | null, id: string): LineNode | null {
  const slot = slotOf(root, id);
  return slot ? setSlot(root, slot, null) : root;
}

export function emptySlots(root: LineNode | null): SlotRef[] {
  if (!root) return [{ parent: null, port: 'root' }];
  const out: SlotRef[] = [];
  for (const v of walk(root)) {
    for (const p of portsOf(v.node)) {
      if (!v.node.out[p]) out.push({ parent: v.node.id, port: p });
    }
  }
  return out;
}

/** 产生不与现有节点重复的编号 */
export function idGenerator(root: LineNode | null): () => string {
  let max = 0;
  for (const v of walk(root)) {
    const m = /^n(\d+)$/.exec(v.node.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return () => `n${++max}`;
}

function providedBy(node: LineNode): string[] {
  const def = getElement(node.type);
  if (!def || def.role !== 'annotate') return [];
  const parsed = def.params.safeParse(node.params);
  return parsed.success ? def.provides(parsed.data) : [];
}

/** 某个节点上游已有的读数（不含它自己提供的） */
export function upstreamReadings(root: LineNode | null, id: string): string[] {
  const v = findVisit(root, id);
  if (!v) return [];
  const out: string[] = [];
  for (const a of v.ancestors) {
    for (const r of providedBy(a)) if (!out.includes(r)) out.push(r);
  }
  return out;
}

/** 某个槽位上可用的读数 */
export function readingsAtSlot(root: LineNode | null, slot: SlotRef): string[] {
  if (slot.parent === null) return [];
  const parent = findNode(root, slot.parent);
  if (!parent) return [];
  const out = upstreamReadings(root, slot.parent);
  for (const r of providedBy(parent)) if (!out.includes(r)) out.push(r);
  return out;
}

export function isDescendant(root: LineNode | null, ancestorId: string, id: string): boolean {
  const v = findVisit(root, id);
  return !!v && v.ancestors.some((a) => a.id === ancestorId);
}

/** 按元件栏里的一项新建节点，放进指定槽位时调用。bare 为 true 时不带出下游节点。 */
export function createNode(
  rules: LineRules,
  root: LineNode | null,
  slot: SlotRef,
  entry: PaletteEntry,
  opts: { bare?: boolean } = {},
): LineNode {
  const def = getElement(entry.type);
  if (!def) throw new Error(`未知元件 ${entry.type}`);
  const newId = idGenerator(root);
  const upstream = readingsAtSlot(root, slot);
  const ctx: BuildContext = { rules, upstream, newId };
  const id = newId();
  const params = { ...def.defaults(ctx), ...(entry.params ?? {}) } as Record<string, unknown>;
  const out: Record<string, LineNode | null> = {};
  for (const p of def.ports) out[p] = null;
  if (def.scaffold && !opts.bare) {
    const provided = def.role === 'annotate' ? def.provides(params) : [];
    Object.assign(out, def.scaffold({ rules, newId, upstream: [...upstream, ...provided] }));
  }
  return { id, type: entry.type, params, out };
}

/**
 * 摘除一个节点。只有一个输出口的元件（传感器、学习机）被摘掉后，下游接到它原来的位置；
 * 其他元件连同下游一起移除。返回新的树和发生改动的槽位。
 */
export function detachNode(root: LineNode | null, id: string): { root: LineNode | null; slot: SlotRef } | null {
  const slot = slotOf(root, id);
  const node = findNode(root, id);
  if (!slot || !node) return null;
  const ports = portsOf(node);
  const replacement = ports.length === 1 ? (node.out[ports[0]] ?? null) : null;
  return { root: setSlot(root, slot, replacement), slot };
}

/** 在一个已有节点的前面插入新元件：新元件的第一个输出口接上原来的节点 */
export function insertBefore(
  rules: LineRules,
  root: LineNode | null,
  targetId: string,
  entry: PaletteEntry,
): { root: LineNode | null; slot: SlotRef; node: LineNode } | null {
  const slot = slotOf(root, targetId);
  const target = findNode(root, targetId);
  const def = getElement(entry.type);
  if (!slot || !target || !def || def.ports.length === 0) return null;
  const node = createNode(rules, root, slot, entry, { bare: true });
  const placed: LineNode = { ...node, out: { ...node.out, [def.ports[0]]: target } };
  return { root: setSlot(root, slot, placed), slot, node: placed };
}

/** 用新元件替换一个已有节点，原节点连同下游一起移除 */
export function replaceNode(
  rules: LineRules,
  root: LineNode | null,
  targetId: string,
  entry: PaletteEntry,
): { root: LineNode | null; slot: SlotRef; node: LineNode } | null {
  const slot = slotOf(root, targetId);
  if (!slot) return null;
  const cleared = setSlot(root, slot, null);
  const node = createNode(rules, cleared, slot, entry);
  return { root: setSlot(cleared, slot, node), slot, node };
}

/**
 * 编辑之后，把受影响的训练结果清掉。
 * 只有改动发生在某台学习机的下游时，它的训练结果才保留。
 */
export function invalidateModels(root: LineNode | null, edited: SlotRef | { nodeId: string }): LineNode | null {
  const anchor = 'nodeId' in edited ? edited.nodeId : edited.parent;
  return mapTree(root, (n) => {
    const def = getElement(n.type);
    if (!def?.reset) return n;
    const downstreamOfThis = anchor !== null && anchor !== n.id && isDescendant(root, n.id, anchor);
    const slotBelowThis = !('nodeId' in edited) && anchor === n.id;
    if (downstreamOfThis || slotBelowThis) return n;
    const parsed = def.params.safeParse(n.params);
    return parsed.success ? { ...n, params: def.reset(parsed.data) } : n;
  });
}
