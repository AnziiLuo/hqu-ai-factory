import type { RunResult } from '../../core';
import { pointAlong, type Pt, type TreeLayout } from './layout';

/**
 * 回放的时间轴。纯函数。
 *
 * 内核一次算出完整轨迹；这里把轨迹排成时间轴：
 * 对象按固定间隔进入生产线，每经过一段传送带用固定时长。
 * 界面只需要问“t 时刻这个对象在哪里”。
 */

export interface Track {
  itemId: string;
  /** 进入生产线的时刻 */
  start: number;
  /** 每一段路的折线：从上一个节点的中心到下一个节点的中心 */
  hops: Pt[][];
  /** 落进箱子的时刻；没有落箱（停线）时是走完已有路程的时刻 */
  end: number;
  /** 落进了哪个箱子节点 */
  sinkNode: string | null;
  sink: string | null;
  /** 停线：这个对象停在了半路 */
  stuck: boolean;
}

export interface Timeline {
  tracks: Track[];
  byItem: Map<string, Track>;
  duration: number;
  /** 走一段路的时长 */
  hop: number;
}

export interface ReplayPace {
  /** 相邻两个对象进入生产线的间隔，秒 */
  interval: number;
  /** 走一段路的时长，秒 */
  hop: number;
}

export const DEFAULT_PACE: ReplayPace = { interval: 0.12, hop: 0.42 };

function centerOf(layout: TreeLayout<unknown>, id: string): Pt | null {
  const n = layout.byId.get(id);
  return n ? [n.x + n.w / 2, n.y + n.h / 2] : null;
}

export function buildTimeline(result: RunResult, layout: TreeLayout<unknown>, pace: ReplayPace = DEFAULT_PACE): Timeline {
  // 按对象分组，保持轨迹里的先后顺序
  const order: string[] = [];
  const stepsByItem = new Map<string, RunResult['steps']>();
  for (const step of result.steps) {
    if (!stepsByItem.has(step.itemId)) {
      stepsByItem.set(step.itemId, []);
      order.push(step.itemId);
    }
    stepsByItem.get(step.itemId)!.push(step);
  }

  const tracks: Track[] = [];
  const byItem = new Map<string, Track>();
  let duration = 0;

  order.forEach((itemId, index) => {
    const steps = stepsByItem.get(itemId)!;
    const hops: Pt[][] = [];
    let previous: string | null = null;
    let previousPort = 'root';
    for (const step of steps) {
      const edge = layout.edgeByKey.get(previous === null ? 'entry' : `${previous}:${previousPort}`);
      const to = centerOf(layout, step.nodeId);
      if (edge && to) {
        const from = previous === null ? edge.points[0] : (centerOf(layout, previous) ?? edge.points[0]);
        hops.push([from, ...edge.points, to]);
      }
      previous = step.nodeId;
      previousPort = step.port ?? 'next';
    }
    const last = steps[steps.length - 1];
    const start = index * pace.interval;
    const end = start + hops.length * pace.hop;
    const track: Track = {
      itemId,
      start,
      hops,
      end,
      sinkNode: last?.sink ? last.nodeId : null,
      sink: last?.sink ?? null,
      stuck: !last?.sink,
    };
    tracks.push(track);
    byItem.set(itemId, track);
    duration = Math.max(duration, end);
  });

  return { tracks, byItem, duration, hop: pace.hop };
}

/** t 时刻这个对象在哪里。还没进入、或者已经落箱，返回 null。停线的对象停在最后的位置。 */
export function trackPosition(track: Track, t: number, hop: number): Pt | null {
  if (t < track.start || track.hops.length === 0) return null;
  if (t >= track.end) {
    if (!track.stuck) return null;
    const lastHop = track.hops[track.hops.length - 1];
    return lastHop[lastHop.length - 1];
  }
  const progress = (t - track.start) / hop;
  const index = Math.min(track.hops.length - 1, Math.floor(progress));
  return pointAlong(track.hops[index], progress - index);
}

/** 一段路里，零件在设备里面的那一小截占多少时间 */
const INSIDE = 0.15;
/** 最后一段路的末尾，抛进箱子占多少时间 */
const TOSS = 0.32;

export interface PartPose {
  /** 零件在哪里。正在抛进箱子时，是它离开传送带的那一点 */
  at: Pt;
  /** 正在抛进箱子：从 0 到 1；不在抛的时候是 null */
  toss: number | null;
}

/**
 * 画面上零件在哪里。和 trackPosition 走的是同一条路、同样的起止时刻，只是不匀速：
 * - 零件在设备里面的那一小截不画出来（返回 null），省下的时间都花在传送带上，看得清它往哪边走；
 * - 最后一段路的末尾是抛进箱子，toss 从 0 走到 1；
 * - 停线的零件停在出事那台设备的入口。
 */
export function partPose(track: Track, t: number, hop: number): PartPose | null {
  const count = track.hops.length;
  if (t < track.start || count === 0) return null;
  if (t >= track.end) {
    if (!track.stuck) return null;
    const lastHop = track.hops[count - 1];
    return { at: lastHop[Math.max(0, lastHop.length - 2)], toss: null };
  }
  const progress = (t - track.start) / hop;
  const index = Math.min(count - 1, Math.floor(progress));
  const f = progress - index;
  const points = track.hops[index];
  // 一段路是“上一台设备的中心、传送带上的几个点、下一台设备的中心”，中间那几个点是传送带
  const belt = points.length > 2 ? points.slice(1, -1) : points;
  const isLast = index === count - 1;
  // 第一段路从来料口出发，前面没有设备
  const head = index === 0 ? 0 : INSIDE;
  const tail = isLast && !track.stuck ? TOSS : INSIDE;
  if (f < head) return null;
  if (f < 1 - tail) return { at: pointAlong(belt, (f - head) / (1 - head - tail)), toss: null };
  if (!isLast) return null;
  const exit = belt[belt.length - 1];
  return track.stuck ? { at: exit, toss: null } : { at: exit, toss: (f - (1 - tail)) / tail };
}

/** t 时刻已经落箱的对象 */
export function landedBy(timeline: Timeline, t: number): Set<string> {
  const out = new Set<string>();
  for (const track of timeline.tracks) {
    if (!track.stuck && t >= track.end) out.add(track.itemId);
  }
  return out;
}
