import { portsOf, type LineNode, type TreeNode } from '../../core';
import type { TreeIn } from './layout';

/** 各种元件在生产线上占多大 */
export const NODE_SIZE: Record<string, [number, number]> = {
  sensor: [108, 52],
  gate: [160, 52],
  learner: [128, 52],
  band: [128, 52],
  bin: [100, 52],
};

const FALLBACK_SIZE: [number, number] = [120, 52];

/** 把生产线转成布局用的树 */
export function lineTree(root: LineNode | null): TreeIn<LineNode> | null {
  if (!root) return null;
  const [w, h] = NODE_SIZE[root.type] ?? FALLBACK_SIZE;
  return {
    id: root.id,
    w,
    h,
    data: root,
    ports: portsOf(root).map((name) => ({ name, child: lineTree(root.out[name] ?? null) })),
  };
}

/** 学习机学到的一个节点：一道闸门，或者一个结论 */
export interface ModelCell {
  /** 从根到这里的路径，Y 表示“是”，N 表示“否” */
  path: string;
  node: TreeNode;
  /** 先序遍历里的序号，训练回放按它依次出现 */
  order: number;
}

/** 把学习机学到的树转成布局用的树 */
export function modelTree(model: TreeNode): TreeIn<ModelCell> {
  let order = 0;
  const build = (node: TreeNode, path: string): TreeIn<ModelCell> => {
    const cell: ModelCell = { path, node, order: order++ };
    if (node.leaf) return { id: `m${path}`, w: 92, h: 24, data: cell, ports: [] };
    return {
      id: `m${path}`,
      w: 152,
      h: 26,
      data: cell,
      ports: [
        { name: 'yes', child: build(node.yes, path + 'Y') },
        { name: 'no', child: build(node.no, path + 'N') },
      ],
    };
  };
  return build(model, '');
}

/** 一个对象在学习机里走过的路径，写成节点编号 */
export function modelPathIds(taken: ('yes' | 'no')[]): string[] {
  const ids = ['m'];
  let path = '';
  for (const t of taken) {
    path += t === 'yes' ? 'Y' : 'N';
    ids.push(`m${path}`);
  }
  return ids;
}
