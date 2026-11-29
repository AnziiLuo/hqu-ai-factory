import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import type { DefectClass, ProbeClass, VisionIssueCode, VisionMode } from './level';

/** 视觉工位给学生看的名称和句子。界面、导出文字的工具和校验工具共用。 */

export const VISION_MODE_NAMES: Record<VisionMode, string> = { detect: '有没有划痕', locate: '划痕在哪', classify: '是哪种缺陷' };

/** 一张图是哪一种 */
export const DEFECT_NAMES: Record<DefectClass, string> = { v: '竖划痕', h: '横划痕', spot: '斑点', ok: '合格' };
/** 三个探头 */
export const PROBE_NAMES: Record<ProbeClass, string> = { v: '竖向探头', h: '横向探头', spot: '斑点探头' };

export const ORIENTATION_NAMES = { v: '竖向', h: '横向' } as const;

export const VISION_METRIC_TEXT: Record<string, string> = {
  errors: '验收批判错（张）',
  missed: '漏报（张）',
  falseAlarm: '误报（张）',
  trainErrors: '试产批判错（张）',
  cost: '验收批的代价（元）',
  trainCost: '试产批的代价（元）',
  meanIou: '平均重叠程度',
  worstIou: '最差的一张的重叠程度',
  unlocated: '没框出来（张）',
  overlapGap: '平均重叠程度离 1 还差多少',
  probes: '用了几个探头',
};

export function visionConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxErrors':
      return c.value === 0 ? '一张也不判错' : `判错不超过 ${c.value} 张`;
    case 'maxMissed':
      return c.value === 0 ? '有划痕的一张也不漏' : `漏报不超过 ${c.value} 张`;
    case 'maxFalseAlarm':
      return c.value === 0 ? '没有划痕的一张也不误报' : `误报不超过 ${c.value} 张`;
    case 'maxCost':
      return `漏检、误检的代价合计不超过 ${c.value} 元`;
    case 'minMeanIou':
      return `平均重叠程度不低于 ${c.value}`;
    case 'minWorstIou':
      return `每一张的重叠程度都不低于 ${c.value}`;
    case 'maxUnlocated':
      return c.value === 0 ? '每一张都要框出区域' : `没框出来的不超过 ${c.value} 张`;
    default:
      return `${c.type} ${c.value}`;
  }
}

export function visionViolationText(v: Violation): string {
  switch (v.type) {
    case 'maxErrors':
      return v.limit === 0 ? `判错了 ${v.value} 张，要求一张也不错` : `判错了 ${v.value} 张，上限是 ${v.limit} 张`;
    case 'maxMissed':
      return `漏报了 ${v.value} 张，上限是 ${v.limit} 张`;
    case 'maxFalseAlarm':
      return `误报了 ${v.value} 张，上限是 ${v.limit} 张`;
    case 'maxCost':
      return `漏检、误检的代价合计 ${v.value} 元，上限是 ${v.limit} 元`;
    case 'minMeanIou':
      return `平均重叠程度只有 ${v.value}，要求不低于 ${v.limit}`;
    case 'minWorstIou':
      return `最差的一张重叠程度只有 ${v.value}，要求不低于 ${v.limit}`;
    case 'maxUnlocated':
      return `有 ${v.value} 张没有框出区域`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const VISION_ISSUE_TEXT: Record<VisionIssueCode, string> = {
  incomplete: '方案还没有填完。',
  badKnob: '探头里的数要是允许范围里的整数，阈值要在旋钮的范围里。',
  normalizeNotAllowed: '这张订单上没有预处理元件。',
  learnerNotAllowed: '这张订单上没有学习机。',
  badProbe: '用了这一关没有的探头，或者这一关缺一个现成的探头。',
  noProbe: '一个探头也没有装。至少装一个。',
};

/** 分类时一张图的判定，写成一句话 */
export function classVerdictText(scores: Record<ProbeClass, number>, pred: DefectClass, truth: DefectClass, threshold: number): string {
  const list = (['v', 'h', 'spot'] as const).map((c) => `${PROBE_NAMES[c]} ${scores[c]}`).join('、');
  const why = pred === 'ok' ? `三个都低于阈值 ${threshold}，判成“合格”` : `${PROBE_NAMES[pred]}最亮，不低于阈值 ${threshold}，判成“${DEFECT_NAMES[pred]}”`;
  return `三个探头最亮的一格：${list}。${why}。实际是“${DEFECT_NAMES[truth]}”，${pred === truth ? '判对了' : '判错了'}。`;
}

/** 这张订单上漏检、误检各多少钱，写成一句话 */
export function pricesText(prices: { missed: number; falseAlarm: number }): string {
  return `漏检一张 ${prices.missed} 元，误检一张 ${prices.falseAlarm} 元`;
}
