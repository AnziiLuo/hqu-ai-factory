import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import type { NeuronIssueCode, NeuronMode, SoftGate, TrainTrend } from './level';

/** 拆机关给学生看的名称和句子。界面、导出文字的工具和校验工具共用。 */

export const NEURON_MODE_NAMES: Record<NeuronMode, string> = { cut: '一个元件切一刀', chip: '双层芯片', train: '让芯片自己调' };

export const NEURON_READING_NAMES = { hole: '孔径', shaft: '轴径' } as const;

export const NEURON_METRIC_TEXT: Record<string, string> = {
  errors: '验收批判错（件）',
  missed: '放行了不合格的（件）',
  falseReject: '拦下了合格的（件）',
  reviewed: '送复核（件）',
  trainErrors: '试产批判错（件）',
  gates: '软闸门的个数',
  epochs: '训练了几轮',
};

export function neuronConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxErrors':
      return c.value === 0 ? '一件也不判错' : `判错不超过 ${c.value} 件`;
    case 'maxMissed':
      return c.value === 0 ? '不合格的一件也不放行' : `放行的不合格件不超过 ${c.value} 件`;
    case 'maxReviewed':
      return `送复核的不超过 ${c.value} 件`;
    case 'minTrainErrors':
      return `训练之后，试产批上还判错不少于 ${c.value} 件`;
    case 'minEpochs':
      return `训练满 ${c.value} 轮`;
    default:
      return `${c.type} ${c.value}`;
  }
}

export function neuronViolationText(v: Violation): string {
  switch (v.type) {
    case 'maxErrors':
      return v.limit === 0 ? `判错了 ${v.value} 件，要求一件也不错` : `判错了 ${v.value} 件，上限是 ${v.limit} 件`;
    case 'maxMissed':
      return `放行了 ${v.value} 件不合格的，上限是 ${v.limit} 件`;
    case 'maxReviewed':
      return `送复核 ${v.value} 件，名额只有 ${v.limit} 件`;
    case 'minTrainErrors':
      return v.value === 0 ? `这个起点学会了，试产批上一件也没判错；要找的是还判错不少于 ${v.limit} 件的起点` : `试产批上只判错 ${v.value} 件，要不少于 ${v.limit} 件才算卡住`;
    case 'minEpochs':
      return `只训练了 ${v.value} 轮，要训练满 ${v.limit} 轮才知道它是不是真的卡住了`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const NEURON_ISSUE_TEXT: Record<NeuronIssueCode, string> = {
  unitNotAllowed: '这张订单上没有这种元件。',
  badKnob: '有一个旋钮不在档位上。',
  smoothNotAllowed: '这张订单上不能这样用平滑输出。',
  incomplete: '方案还没有填完。',
};

const signed = (v: number, name: string): string => (v === 0 ? '' : `${v < 0 ? '−' : '+'} ${Math.abs(v) === 1 ? '' : `${Math.abs(v)} × `}${name}`);

/** 软闸门写成一个式子，例如 孔径 − 轴径 − 2 ≥ 0 */
export function softGateText(g: SoftGate, a = '孔径', b = '轴径'): string {
  const terms = [signed(g[0], a), signed(g[1], b), g[2] === 0 ? '' : `${g[2] < 0 ? '−' : '+'} ${Math.abs(g[2])}`].filter(Boolean).join(' ');
  const body = terms.replace(/^\+ /, '').replace(/^− /, '−');
  return `${body || '0'} ≥ 0 时放行`;
}

/** 训练到现在是什么情形，一句话 */
export const TRAIN_TREND_TEXT: Record<TrainTrend, string> = {
  start: '还没有训练。',
  learned: '学会了：试产批上一件也不判错。',
  bouncing: '损失忽高忽低：步长太大，每一步都迈过了头。',
  flat: '损失几乎不动了，可还有判错的：要么步长太小、挪得太慢，要么卡在半路上了。',
  falling: '损失还在往下走，还没有学会。',
};

const num = (v: number): string => (v < 0 ? `−${Math.abs(v)}` : String(v));

/** 自己调出来的闸门写成一个式子（权重是小数），例如 1.7 × 孔径 − 2.18 × 轴径 − 1.61 */
export function trainedGateText(g: readonly number[], a = '孔径', b = '轴径'): string {
  const term = (v: number, name: string) => `${v < 0 ? '−' : '+'} ${Math.abs(v)} × ${name}`;
  return `${num(g[0])} × ${a} ${term(g[1], b)} ${g[2] < 0 ? '−' : '+'} ${Math.abs(g[2])}`;
}
