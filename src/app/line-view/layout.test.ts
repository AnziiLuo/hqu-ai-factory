import { describe, expect, it } from 'vitest';
import { lineBuilder, runLine, type Batch, type LineRules, type ReadingSpec } from '../../core';
import { LINE_LAYOUT, layoutTree, pointAlong, polylineLength, type Pt } from './layout';
import { lineTree } from './trees';
import { buildTimeline, landedBy, partPose, trackPosition } from './replay';

const O = LINE_LAYOUT;

function twoGates() {
  const b = lineBuilder();
  return b.sensor(
    'crack',
    b.gate('crack', '>', 0.8, b.bin('scrap'), b.sensor('round', b.gate('round', '>', 0.05, b.bin('scrap'), b.bin('ship')))),
  );
}

describe('layoutTree', () => {
  it('空生产线只有一个槽位', () => {
    const layout = layoutTree(lineTree(null), O);
    expect(layout.nodes).toEqual([]);
    expect(layout.slots).toHaveLength(1);
    expect(layout.slots[0].key).toBe('entry');
    expect(layout.edges[0].toSlot).toBe(true);
  });

  it('单输出口的元件向右排在同一行；多输出口的元件向下分行', () => {
    const root = twoGates();
    const layout = layoutTree(lineTree(root), O);
    const at = (id: string) => layout.byId.get(id)!;
    const sensor = at(root.id);
    const gate = at(root.out.next!.id);
    const scrap = at(root.out.next!.out.yes!.id);
    const sensor2 = at(root.out.next!.out.no!.id);
    const gate2 = at(root.out.next!.out.no!.out.next!.id);

    expect([sensor.col, sensor.row]).toEqual([0, 0]);
    expect([gate.col, gate.row]).toEqual([1, 0]);
    expect([scrap.col, scrap.row]).toEqual([2, 0]);
    // “否”这一边另起一行
    expect([sensor2.col, sensor2.row]).toEqual([2, 1]);
    expect([gate2.col, gate2.row]).toEqual([3, 1]);
    // 第二道闸门的两个箱子占第 1、2 行
    const rows = layout.nodes.filter((n) => n.col === 4).map((n) => n.row);
    expect(rows.sort()).toEqual([1, 2]);
  });

  it('同一列左对齐，节点互不重叠', () => {
    const layout = layoutTree(lineTree(twoGates()), O);
    const byCol = new Map<number, number[]>();
    for (const n of layout.nodes) byCol.set(n.col, [...(byCol.get(n.col) ?? []), n.x]);
    for (const xs of byCol.values()) expect(new Set(xs).size).toBe(1);

    const boxes = layout.nodes;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap).toBe(false);
      }
    }
    for (const n of boxes) {
      expect(n.x + n.w).toBeLessThanOrEqual(layout.width);
      expect(n.y + n.h).toBeLessThanOrEqual(layout.height);
    }
  });

  it('传送带只有横段和竖段，从上游的右边缘接到下游的左边缘', () => {
    const layout = layoutTree(lineTree(twoGates()), O);
    for (const edge of layout.edges) {
      for (let i = 1; i < edge.points.length; i++) {
        const [x0, y0] = edge.points[i - 1];
        const [x1, y1] = edge.points[i];
        expect(x0 === x1 || y0 === y1).toBe(true);
      }
      if (edge.parent) {
        const parent = layout.byId.get(edge.parent)!;
        expect(edge.points[0][0]).toBe(parent.x + parent.w);
        const child = layout.byId.get(edge.child)!;
        expect(edge.points[edge.points.length - 1][0]).toBe(child.x);
      }
    }
    // 每个节点恰好有一条进入它的传送带
    expect(layout.edges.filter((e) => !e.toSlot)).toHaveLength(layout.nodes.length);
  });

  it('空槽位出现在缺少下游的输出口上', () => {
    const b = lineBuilder();
    const root = b.sensor('crack', b.gate('crack', '>', 0.8, null, null));
    const layout = layoutTree(lineTree(root), O);
    const gateId = root.out.next!.id;
    expect(layout.slots.map((s) => s.key).sort()).toEqual([`${gateId}:no`, `${gateId}:yes`]);
  });
});

describe('折线', () => {
  const line: Pt[] = [
    [0, 0],
    [10, 0],
    [10, 10],
  ];
  it('长度与按比例取点', () => {
    expect(polylineLength(line)).toBe(20);
    expect(pointAlong(line, 0)).toEqual([0, 0]);
    expect(pointAlong(line, 0.25)).toEqual([5, 0]);
    expect(pointAlong(line, 0.5)).toEqual([10, 0]);
    expect(pointAlong(line, 0.75)).toEqual([10, 5]);
    expect(pointAlong(line, 1)).toEqual([10, 10]);
  });
});

describe('回放时间轴', () => {
  const readings: Record<string, ReadingSpec> = {
    crack: { kind: 'number', name: '裂纹长度' },
    round: { kind: 'number', name: '圆度偏差' },
    recheck: { kind: 'category', name: '客户复检单' },
  };
  const rules: LineRules = {
    palette: [
      { type: 'sensor' },
      { type: 'gate' },
      { type: 'learner' },
      { type: 'bin', params: { sink: 'ship' } },
      { type: 'bin', params: { sink: 'scrap' } },
    ],
  };
  const batch: Batch = {
    ref: 'x#t',
    role: 'test',
    readings,
    items: [
      { id: 'a', raw: { crack: 0.9, round: 0.02, recheck: null }, label: 1 },
      { id: 'b', raw: { crack: 0.5, round: 0.07, recheck: null }, label: 1 },
      { id: 'c', raw: { crack: 0.5, round: 0.02, recheck: null }, label: 0 },
    ],
  };

  it('对象按间隔进入，每经过一个元件用一段时长', () => {
    const root = twoGates();
    const layout = layoutTree(lineTree(root), O);
    const result = runLine(rules, root, batch);
    const timeline = buildTimeline(result, layout, { interval: 1, hop: 2 });

    const a = timeline.byItem.get('a')!; // 传感器、闸门、报废箱：3 段
    const b = timeline.byItem.get('b')!; // 5 段
    expect(a.hops).toHaveLength(3);
    expect(b.hops).toHaveLength(5);
    expect([a.start, a.end]).toEqual([0, 6]);
    expect([b.start, b.end]).toEqual([1, 11]);
    expect(timeline.duration).toBe(2 + 5 * 2);
    expect(a.sink).toBe('scrap');
    expect(a.stuck).toBe(false);

    // 每一段首尾相接
    for (const track of timeline.tracks) {
      for (let i = 1; i < track.hops.length; i++) {
        const prev = track.hops[i - 1];
        expect(track.hops[i][0]).toEqual(prev[prev.length - 1]);
      }
    }
  });

  it('位置：没进入时为空，途中在路上，落箱后消失', () => {
    const root = twoGates();
    const layout = layoutTree(lineTree(root), O);
    const timeline = buildTimeline(runLine(rules, root, batch), layout, { interval: 1, hop: 2 });
    const b = timeline.byItem.get('b')!;
    expect(trackPosition(b, 0.5, 2)).toBeNull();
    expect(trackPosition(b, 1, 2)).toEqual(b.hops[0][0]);
    const sensor = layout.byId.get(root.id)!;
    expect(trackPosition(b, 3, 2)).toEqual([sensor.x + sensor.w / 2, sensor.y + sensor.h / 2]);
    expect(trackPosition(b, 11, 2)).toBeNull();

    expect([...landedBy(timeline, 5.9)]).toEqual([]);
    expect([...landedBy(timeline, 6)]).toEqual(['a']);
    expect(landedBy(timeline, 100).size).toBe(3);
  });

  it('停线：对象停在读不到数的元件上', () => {
    const b = lineBuilder();
    const root = b.sensor('recheck', b.bin('ship'));
    const layout = layoutTree(lineTree(root), O);
    const result = runLine(rules, root, batch);
    expect(result.status).toBe('halted');
    const timeline = buildTimeline(result, layout, { interval: 1, hop: 2 });
    expect(timeline.tracks).toHaveLength(1);
    const track = timeline.tracks[0];
    expect(track.stuck).toBe(true);
    const sensor = layout.byId.get(root.id)!;
    expect(trackPosition(track, 99, 2)).toEqual([sensor.x + sensor.w / 2, sensor.y + sensor.h / 2]);
    expect(landedBy(timeline, 99).size).toBe(0);
    // 画面上它停在这台设备的入口，不被设备盖住
    expect(partPose(track, 99, 2)).toEqual({ at: [sensor.x, sensor.y + sensor.h / 2], toss: null });
  });

  it('画面上的位置：在设备里面不画，在传送带上画，最后抛进箱子', () => {
    const root = twoGates();
    const layout = layoutTree(lineTree(root), O);
    const timeline = buildTimeline(runLine(rules, root, batch), layout, { interval: 1, hop: 2 });
    const a = timeline.byItem.get('a')!; // 0 到 6：来料口 → 传感器 → 闸门 → 报废箱
    const sensor = layout.byId.get(root.id)!;
    const gate = layout.byId.get(root.out.next!.id)!;
    const scrap = layout.byId.get(root.out.next!.out.yes!.id)!;
    const cy = sensor.y + sensor.h / 2;

    expect(partPose(a, -0.1, 2)).toBeNull();
    // 第一段从来料口出发，一开始就在传送带上
    expect(partPose(a, 0, 2)).toEqual({ at: layout.entry, toss: null });
    const onFirstBelt = partPose(a, 1, 2)!;
    expect(onFirstBelt.at[1]).toBe(cy);
    expect(onFirstBelt.at[0]).toBeGreaterThan(layout.entry[0]);
    expect(onFirstBelt.at[0]).toBeLessThan(sensor.x);
    // 进了传感器、还没从另一头出来：不画
    expect(partPose(a, 1.9, 2)).toBeNull();
    expect(partPose(a, 2.1, 2)).toBeNull();
    const onSecondBelt = partPose(a, 3, 2)!;
    expect(onSecondBelt.at[0]).toBeGreaterThan(sensor.x + sensor.w);
    expect(onSecondBelt.at[0]).toBeLessThan(gate.x);
    expect(onSecondBelt.toss).toBeNull();
    // 最后一段的末尾：从箱子的边上抛进去
    const tossing = partPose(a, 5.9, 2)!;
    expect(tossing.at).toEqual([scrap.x, scrap.y + scrap.h / 2]);
    expect(tossing.toss).toBeGreaterThan(0.5);
    expect(tossing.toss).toBeLessThan(1);
    // 落箱的时刻和时间轴一致
    expect(partPose(a, 6, 2)).toBeNull();
  });
});
