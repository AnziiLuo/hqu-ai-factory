import type { LineNode } from './types';

/**
 * 用代码搭生产线的小工具。测试、离线工具和预置生产线都用它。
 * 节点编号按创建顺序自动分配。
 */
export function lineBuilder() {
  let n = 0;
  const id = () => `n${++n}`;
  return {
    sensor: (reading: string, next: LineNode | null): LineNode => ({
      id: id(),
      type: 'sensor',
      params: { reading },
      out: { next },
    }),
    gate: (
      reading: string,
      op: '>' | '<=' | '=',
      threshold: number | string,
      yes: LineNode | null,
      no: LineNode | null,
    ): LineNode => ({ id: id(), type: 'gate', params: { reading, op, threshold }, out: { yes, no } }),
    bin: (sink: 'ship' | 'scrap' | 'review'): LineNode => ({ id: id(), type: 'bin', params: { sink }, out: {} }),
    learner: (maxDepth: number, next: LineNode | null): LineNode => ({
      id: id(),
      type: 'learner',
      params: { algo: 'tree', maxDepth, model: null },
      out: { next },
    }),
    band: (
      low: number,
      high: number,
      lowNode: LineNode | null,
      midNode: LineNode | null,
      highNode: LineNode | null,
    ): LineNode => ({
      id: id(),
      type: 'band',
      params: { reading: 'score', low, high },
      out: { low: lowNode, mid: midNode, high: highNode },
    }),
  };
}

export type LineBuilder = ReturnType<typeof lineBuilder>;

/** 学习机后面按判断分流：判为缺陷的报废，其余发货 */
export function predGate(b: LineBuilder): LineNode {
  return b.gate('pred', '=', 1, b.bin('scrap'), b.bin('ship'));
}

/** 依次装上几台传感器，最后接到 tail */
export function sensors(b: LineBuilder, readings: string[], tail: LineNode | null): LineNode | null {
  return readings.reduceRight<LineNode | null>((next, reading) => b.sensor(reading, next), tail);
}
