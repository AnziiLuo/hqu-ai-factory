/**
 * 生产线的布局。纯函数，不依赖界面。
 *
 * 规则（见《技术架构与开发规划》第 5.4 节）：
 * - 只有一个输出口的元件，下一个节点在右边一列、同一行。
 * - 有多个输出口的元件，第一个输出口留在同一行，其余输出口依次向下另起一行，
 *   行距由上方子树的高度决定。
 * - 同一列的节点左对齐，列宽取这一列里最宽的节点。
 * - 传送带画成横平竖直的折线。
 */

export type Pt = [number, number];

/** 布局的输入：一棵通用的树。生产线和学习机学到的闸门都先转成这种形式。 */
export interface TreeIn<D> {
  id: string;
  w: number;
  h: number;
  data: D;
  /** child 为 null 表示空槽位 */
  ports: { name: string; child: TreeIn<D> | null }[];
}

export interface Placed<D> {
  id: string;
  data: D;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  row: number;
}

export interface PlacedSlot {
  /** parent:port；整条线的起点是 'entry' */
  key: string;
  parent: string | null;
  port: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedEdge {
  /** parent:port；进入根节点的那一段是 'entry' */
  key: string;
  parent: string | null;
  port: string;
  /** 下游节点的编号，或空槽位的 key */
  child: string;
  toSlot: boolean;
  /** 从上游节点右边缘到下游节点左边缘的折线 */
  points: Pt[];
  /** 输出口名称（是、否……）写在哪里 */
  labelAt: Pt;
  /** 名称向哪边排：直行的写在线的上方，拐弯的写在竖线左边 */
  labelAnchor: 'start' | 'end';
  /** “在这里插入”的按钮放在哪里 */
  handleAt: Pt;
}

export interface TreeLayout<D> {
  nodes: Placed<D>[];
  byId: Map<string, Placed<D>>;
  slots: PlacedSlot[];
  edges: PlacedEdge[];
  edgeByKey: Map<string, PlacedEdge>;
  width: number;
  height: number;
  /** 来料入口的位置 */
  entry: Pt;
}

export interface LayoutOptions {
  colGap: number;
  rowGap: number;
  slotW: number;
  slotH: number;
  /** 根节点左边缘的横坐标；左边留给来料入口 */
  originX: number;
  padY: number;
  padRight: number;
}

export const LINE_LAYOUT: LayoutOptions = {
  colGap: 44,
  rowGap: 16,
  slotW: 52,
  slotH: 52,
  originX: 76,
  padY: 14,
  padRight: 16,
};

export const MODEL_LAYOUT: LayoutOptions = {
  colGap: 30,
  rowGap: 6,
  slotW: 0,
  slotH: 0,
  originX: 10,
  padY: 6,
  padRight: 10,
};

type Cell<D> =
  | { kind: 'node'; node: TreeIn<D>; col: number; row: number; parent: string | null; port: string }
  | { kind: 'slot'; col: number; row: number; parent: string | null; port: string };

export function layoutTree<D>(root: TreeIn<D> | null, o: LayoutOptions): TreeLayout<D> {
  const cells: Cell<D>[] = [];

  // 第一遍：给每个节点和空槽位分配列和行。返回值是这棵子树占了几行。
  const assign = (node: TreeIn<D> | null, col: number, row: number, parent: string | null, port: string): number => {
    if (!node) {
      cells.push({ kind: 'slot', col, row, parent, port });
      return 1;
    }
    cells.push({ kind: 'node', node, col, row, parent, port });
    let used = 0;
    for (const p of node.ports) used += assign(p.child, col + 1, row + used, node.id, p.name);
    return Math.max(1, used);
  };
  const rows = assign(root, 0, 0, null, 'root');

  const sizeOf = (c: Cell<D>): [number, number] => (c.kind === 'node' ? [c.node.w, c.node.h] : [o.slotW, o.slotH]);

  // 列宽和行高
  const colW: number[] = [];
  let rowH = 0;
  for (const c of cells) {
    const [w, h] = sizeOf(c);
    colW[c.col] = Math.max(colW[c.col] ?? 0, w);
    rowH = Math.max(rowH, h);
  }
  const colX: number[] = [];
  let x = o.originX;
  for (let c = 0; c < colW.length; c++) {
    colX[c] = x;
    x += colW[c] + o.colGap;
  }
  const rowY = (row: number) => o.padY + row * (rowH + o.rowGap);

  const nodes: Placed<D>[] = [];
  const byId = new Map<string, Placed<D>>();
  const slots: PlacedSlot[] = [];
  const boxes = new Map<Cell<D>, { x: number; y: number; w: number; h: number }>();

  for (const c of cells) {
    const [w, h] = sizeOf(c);
    const box = { x: colX[c.col], y: rowY(c.row) + (rowH - h) / 2, w, h };
    boxes.set(c, box);
    if (c.kind === 'node') {
      const placed: Placed<D> = { id: c.node.id, data: c.node.data, ...box, col: c.col, row: c.row };
      nodes.push(placed);
      byId.set(placed.id, placed);
    } else {
      const key = c.parent === null ? 'entry' : `${c.parent}:${c.port}`;
      slots.push({ key, parent: c.parent, port: c.port, ...box });
    }
  }

  // 传送带
  const edges: PlacedEdge[] = [];
  const edgeByKey = new Map<string, PlacedEdge>();
  const entryY = rowY(0) + rowH / 2;
  const entry: Pt = [Math.max(8, o.originX - o.colGap - 24), entryY];

  for (const c of cells) {
    const box = boxes.get(c)!;
    const cy = box.y + box.h / 2;
    const end: Pt = [box.x, cy];
    const childKey = c.kind === 'node' ? c.node.id : c.parent === null ? 'entry' : `${c.parent}:${c.port}`;
    let edge: PlacedEdge;
    if (c.parent === null) {
      edge = {
        key: 'entry',
        parent: null,
        port: 'root',
        child: childKey,
        toSlot: c.kind === 'slot',
        points: [entry, end],
        labelAt: [entry[0], cy - 10],
        labelAnchor: 'start',
        handleAt: [box.x - 14, cy],
      };
    } else {
      const p = byId.get(c.parent)!;
      const py = p.y + p.h / 2;
      const start: Pt = [p.x + p.w, py];
      const straight = Math.abs(py - cy) < 0.5;
      const xMid = box.x - o.colGap / 2;
      edge = {
        key: `${c.parent}:${c.port}`,
        parent: c.parent,
        port: c.port,
        child: childKey,
        toSlot: c.kind === 'slot',
        points: straight ? [start, end] : [start, [xMid, py], [xMid, cy], end],
        labelAt: straight ? [start[0] + 4, cy - 7] : [xMid - 5, cy - 5],
        labelAnchor: straight ? 'start' : 'end',
        handleAt: [box.x - 13, cy],
      };
    }
    edges.push(edge);
    edgeByKey.set(edge.key, edge);
  }

  let width = o.originX;
  for (const box of boxes.values()) width = Math.max(width, box.x + box.w);
  return {
    nodes,
    byId,
    slots,
    edges,
    edgeByKey,
    width: width + o.padRight,
    height: o.padY * 2 + rows * rowH + (rows - 1) * o.rowGap,
    entry,
  };
}

/** 折线的总长 */
export function polylineLength(points: Pt[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** 折线上按长度比例 f（0 到 1）取一点 */
export function pointAlong(points: Pt[], f: number): Pt {
  if (points.length === 0) return [0, 0];
  if (points.length === 1 || f <= 0) return points[0];
  if (f >= 1) return points[points.length - 1];
  let remaining = polylineLength(points) * f;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (remaining <= seg) {
      const k = seg === 0 ? 0 : remaining / seg;
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
    remaining -= seg;
  }
  return points[points.length - 1];
}

/** 折线写成 SVG 路径 */
export function toPath(points: Pt[]): string {
  return points.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px} ${py}`).join(' ');
}
