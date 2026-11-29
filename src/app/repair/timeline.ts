import type { DiagRow, RepairResult } from '../../core';

/**
 * 诊断车间的回放时间表：一次送检一共放多少小步，每一小步对应哪张体检卡的哪一步。
 * 页面（Floor.tsx、RepairPage.tsx）和端到端测试用同一个函数，所以“放到第几步该看到什么”只有这一种说法。
 * 这里不算诊断结果，只是把内核算好的明细排成先后。
 */

export type FloorKind = 'line' | 'vote' | 'relay' | 'plain';

export function floorKind(result: RepairResult): FloorKind {
  if (result.bag) return 'vote';
  if (result.boost) return result.boost.method === 'relay' ? 'relay' : 'vote';
  if (result.line !== undefined) return 'line';
  return 'plain';
}

/** “稳不稳”那一段：每亮出一次重新训练的结果占几小步 */
const DRAW_TICKS = 2;

/** 回放放到某一小步时的样子 */
export interface FloorAt {
  /** 正在诊断线上的是第几张卡；没有时为 null */
  index: number | null;
  /** 这张卡走到了第几小步：0 是刚进来 */
  stage: number;
  /** 这张卡落箱了没有 */
  landed: boolean;
  /** 已经落箱的有几张 */
  revealed: number;
  /** 投票那一关：“每台都换一把数据重新学”的结果已经亮出几次 */
  draws: number;
}

/** 一张卡在诊断线上要走几小步：进来一步，每过一道闸门（一台机器）一步，落箱一步 */
function ticksOf(result: RepairResult, kind: FloorKind, row: DiagRow): number {
  if (kind === 'line') return row.path.length + 2;
  if (kind === 'relay') return (result.boost?.rounds.length ?? 0) + 2;
  if (kind === 'vote') return 3;
  return 2;
}

/**
 * 一次送检的回放一共多少小步，每一小步对应哪张卡的哪一步。
 * 页面和测试用同一个函数，所以“放到第几步该看到什么”只有这一种说法。
 */
export function floorTimeline(result: RepairResult): { total: number; cards: number; at(pos: number): FloorAt } {
  const rows = result.test?.rows ?? [];
  const kind = floorKind(result);
  const ends: number[] = [];
  let sum = 0;
  for (const row of rows) {
    sum += ticksOf(result, kind, row);
    ends.push(sum);
  }
  const drawCount = result.bag?.perDraw.length ?? 0;
  const total = sum + drawCount * DRAW_TICKS;
  return {
    total,
    cards: sum,
    at(pos) {
      if (pos >= sum) return { index: null, stage: 0, landed: true, revealed: rows.length, draws: Math.min(drawCount, Math.ceil((pos - sum) / DRAW_TICKS)) };
      let index = 0;
      while (ends[index] <= pos) index++;
      const start = index === 0 ? 0 : ends[index - 1];
      const landed = pos === ends[index] - 1;
      return { index, stage: pos - start, landed, revealed: index + (landed ? 1 : 0), draws: 0 };
    },
  };
}
