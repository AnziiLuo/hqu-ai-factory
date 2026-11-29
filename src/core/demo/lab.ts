import { roundTo } from '../data/types';
import { attend, firstAlarm, runTape } from './script';

/**
 * 拆机演示里“你来动手”的一步。演示别的步骤是固定的讲解；这一步学生自己调，板子上的图和数跟着变。
 * 板子上列着要做到的几件事，都做到过一遍才能往下看。演示仍然不计入评级。
 *
 * 这里和别的内核代码一样：给一个状态，算出该显示什么，界面不自己算。给学生看的句子也在这里。
 */

/** 记忆带：自己调“记住多少” */
export interface TapeLab {
  kind: 'tape';
  series: number[];
  threshold: number;
  /** “记住多少”的旋钮 */
  keep: { min: number; max: number; step: number };
  /** 进来时旋钮的位置 */
  start: number;
  /** 毛刺是第几个读数（从 0 数） */
  spikeAt: number;
  /** 读数自己从第几小时起一直不低于报警线（从 1 数）：在这之前报警，就是被毛刺骗了 */
  riseAt: number;
  /** 持续升温最晚第几小时报出来才算跟上了（从 1 数） */
  latest: number;
}

/** 谁在看谁：自己挪那个字，自己开关“看位置” */
export interface AttentionLab {
  kind: 'attention';
  /** 句子里别的词，按先后 */
  words: string[];
  /** 被挪来挪去的那个字 */
  query: string;
  /** 进来时它插在第几个空里（0 是句首） */
  start: number;
  /** 要学生让它最关注的那个词 */
  target: string;
}

export type DemoLab = TapeLab | AttentionLab;

/**
 * 学生调到哪了，和已经做过什么。做过的事记在状态里，所以“做到了没有”只看状态，再调走也不收回。
 * - 记忆带：旋钮现在的位置，和记下来的几档（按记的先后）。光拧过去不算，要“记下这一档”才算试过。
 * - 谁在看谁：那个字在第几个空里、看不看位置；开着“看位置”时到过要找的那个位置没有；关着的时候挪过几格。
 */
export type LabState = { kind: 'tape'; keep: number; tried: number[] } | { kind: 'attention'; slot: number; position: boolean; aimed: boolean; blindMoves: number };

export interface LabTarget {
  id: string;
  text: string;
  met: boolean;
}

export function initialLabState(lab: DemoLab): LabState {
  return lab.kind === 'tape' ? { kind: 'tape', keep: lab.start, tried: [] } : { kind: 'attention', slot: lab.start, position: true, aimed: false, blindMoves: 0 };
}

type TapeState = Extract<LabState, { kind: 'tape' }>;
type AttentionState = Extract<LabState, { kind: 'attention' }>;

/** 拧旋钮 */
export function tapeTurn(state: TapeState, keep: number): TapeState {
  return { ...state, keep };
}

/** 把旋钮现在这一档记下来；记过的不重复记 */
export function tapeRecord(state: TapeState): TapeState {
  return state.tried.includes(state.keep) ? state : { ...state, tried: [...state.tried, state.keep] };
}

/** 把那个字挪 by 格（负数往前）；到头了就不动 */
export function attentionMove(lab: AttentionLab, state: AttentionState, by: number): AttentionState {
  const slot = Math.min(lab.words.length, Math.max(0, state.slot + by));
  if (slot === state.slot) return state;
  return withAim(lab, { ...state, slot, blindMoves: state.blindMoves + (state.position ? 0 : 1) });
}

/** 开、关“看位置” */
export function attentionSwitch(lab: AttentionLab, state: AttentionState, position: boolean): AttentionState {
  return position === state.position ? state : withAim(lab, { ...state, position });
}

function withAim(lab: AttentionLab, state: AttentionState): AttentionState {
  return state.aimed || !state.position || attentionView(lab, state.slot, true).top !== lab.target ? state : { ...state, aimed: true };
}

// ---------- 记忆带 ----------

export interface TapeView {
  keep: number;
  states: number[];
  /** 每个小时报没报 */
  alarms: boolean[];
  /** 升温之前就报了：被毛刺骗了 */
  fooled: boolean;
  /** 持续升温是第几小时报出来的（从 1 数）；一直没报是 null */
  rise: number | null;
  /** 没被骗，但升温报晚了或者没报 */
  late: boolean;
  /** 没被骗，升温也按时报了 */
  ok: boolean;
}

export function tapeView(lab: TapeLab, keep: number): TapeView {
  const states = runTape(lab.series, keep);
  const alarms = states.map((h) => h >= lab.threshold);
  const fooled = alarms.slice(0, lab.riseAt - 1).some(Boolean);
  const after = firstAlarm(states.slice(lab.riseAt - 1), lab.threshold);
  const rise = after === null ? null : after + lab.riseAt - 1;
  const late = !fooled && (rise === null || rise > lab.latest);
  return { keep, states, alarms, fooled, rise, late, ok: !fooled && !late };
}

/** 旋钮上能取的每一档 */
export function tapeKeeps(lab: TapeLab): number[] {
  const n = Math.round((lab.keep.max - lab.keep.min) / lab.keep.step);
  return Array.from({ length: n + 1 }, (_, i) => roundTo(lab.keep.min + i * lab.keep.step, 4));
}

/** 第 t 个小时（从 0 数）状态是怎么算出来的 */
export function tapeHourText(lab: TapeLab, view: TapeView, t: number): string {
  const x = lab.series[t];
  const state = view.states[t];
  const out = state >= lab.threshold ? `到了报警线 ${lab.threshold}，报警` : `没到报警线 ${lab.threshold}，不报`;
  if (t === 0) return `第 1 小时：第一个读数，状态就是读数 ${x}，${out}。`;
  return `第 ${t + 1} 小时：${view.keep} × ${view.states[t - 1]} + ${roundTo(1 - view.keep, 2)} × ${x} = ${state}，${out}。`;
}

/** 这一档“记住多少”合不合用，一句话 */
export function tapeVerdictText(lab: TapeLab, view: TapeView): string {
  const spike = lab.spikeAt;
  if (view.fooled) return `毛刺骗到它了：第 ${spike + 1} 小时读数跳到 ${lab.series[spike]}，状态跟到 ${view.states[spike]}，过了报警线，误报一次。记得再牢一点试试。`;
  const kept = `毛刺没骗到它（第 ${spike + 1} 小时状态只到 ${view.states[spike]}）`;
  if (view.rise === null) return `${kept}，可是真的升温了它也没报：到最后一个小时状态才 ${view.states[view.states.length - 1]}。记得太牢，新情况进不来。`;
  if (view.late) return `${kept}，但升温到第 ${view.rise} 小时才报，比要求的第 ${lab.latest} 小时晚。记得松一点试试。`;
  return `${kept}，升温在第 ${view.rise} 小时报了出来（读数自己是第 ${lab.riseAt} 小时过线的，晚了 ${view.rise - lab.riseAt} 小时）。这一档合用。`;
}

// ---------- 谁在看谁 ----------

export interface AttentionView {
  sentence: string[];
  /** 那个字现在在句子里的第几个位置（从 0 数） */
  at: number;
  position: boolean;
  weights: { text: string; weight: number }[];
  /** 它最关注的词和权重 */
  top: string;
  topWeight: number;
}

export function attentionSentence(lab: AttentionLab, slot: number): string[] {
  return [...lab.words.slice(0, slot), lab.query, ...lab.words.slice(slot)];
}

export function attentionView(lab: AttentionLab, slot: number, position: boolean): AttentionView {
  const sentence = attentionSentence(lab, slot);
  const weights = attend(sentence, slot, undefined, position).map(({ text, weight }) => ({ text, weight }));
  const top = weights.reduce((best, w, i) => (i !== slot && (best < 0 || w.weight > weights[best].weight) ? i : best), -1);
  return { sentence, at: slot, position, weights, top: weights[top].text, topWeight: weights[top].weight };
}

export function attentionText(lab: AttentionLab, view: AttentionView): string {
  const share = `${Math.round(view.topWeight * 100)}%`;
  if (!view.position) return `不看位置：“${lab.query}”最关注“${view.top}”（${share}），挪到哪都是这个数。只剩“意思相近”这一条，它分不出自己挨着谁。`;
  return `“${lab.query}”现在最关注“${view.top}”（${share}）：它主要看挨着自己的词；左右两边都挨着时，再比谁的意思离它近。`;
}

// ---------- 要做到的几件事 ----------

export function labTargets(lab: DemoLab, state: LabState): LabTarget[] {
  if (lab.kind === 'tape' && state.kind === 'tape') {
    const tried = state.tried.map((keep) => tapeView(lab, keep));
    return [
      { id: 'fooled', text: '记下一档被毛刺骗到的：“记住多少”太小。', met: tried.some((v) => v.fooled) },
      { id: 'late', text: '记下一档记得太牢的：真的升温了，它却报晚了，或者干脆没报。', met: tried.some((v) => v.late) },
      { id: 'fit', text: `记下一档合用的：毛刺那个小时不报，持续升温最晚第 ${lab.latest} 小时报出来。`, met: tried.some((v) => v.ok) },
    ];
  }
  if (lab.kind === 'attention' && state.kind === 'attention') {
    return [
      { id: 'aim', text: `开着“看位置”，把“${lab.query}”字挪到它最关注“${lab.target}”的地方。`, met: state.aimed },
      { id: 'blind', text: `关掉“看位置”，再把“${lab.query}”字挪一格，看权重变不变。`, met: state.blindMoves > 0 },
    ];
  }
  return [];
}

/** “试过的几档”表里的一行 */
export interface TapeRow {
  keep: number;
  /** 毛刺那个小时的状态 */
  spike: number;
  /** 毛刺骗到它没有、升温第几小时报的，写成字 */
  fooled: string;
  rise: string;
  /** 这一档算哪种 */
  kind: 'fooled' | 'late' | 'ok';
  verdict: string;
}

export function tapeRows(lab: TapeLab, state: Extract<LabState, { kind: 'tape' }>): TapeRow[] {
  return state.tried.map((keep) => {
    const v = tapeView(lab, keep);
    const kind = v.fooled ? 'fooled' : v.late ? 'late' : 'ok';
    return {
      keep,
      spike: v.states[lab.spikeAt],
      fooled: v.fooled ? '骗到了，误报' : '没骗到',
      rise: v.rise === null ? '一直没报' : `第 ${v.rise} 小时`,
      kind,
      verdict: kind === 'fooled' ? '记得太少' : kind === 'late' ? '记得太牢' : '合用',
    };
  });
}
