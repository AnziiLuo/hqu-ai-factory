import { useEffect, useState } from 'react';
import type { Constraint, Grade, RatingDim, StationTask, Verdict, Violation } from '../../core';
import { logEvent, useProgress } from '../store/progress';

/**
 * 工位关卡（能源站、维修站、视觉工位、拆机关、控制中心）共用的会话：订单的先后、提示、送检与验收、讲解与评级。
 * 画面在 Stage.tsx 里；每个车间自己的页面只管“这张订单上能做什么、结果怎么画”。
 *
 * 送检有两种走法：submit 是结果立刻出来；stage 是先把结果存着、让页面放一段回放（一个班次一个班次地过），
 * 放完了页面调用 settle，这时才出验收结果。回放期间不能改方案。
 * 一关只有几分钟，所以和物流区一样：会话状态留在页面组件里，不写草稿；通关和评级写进进度。
 */

export const DIM_TEXT: Record<RatingDim, string> = { quality: '质量', cost: '成本', simplicity: '简洁度' };
export const DIMS: RatingDim[] = ['quality', 'cost', 'simplicity'];

export interface StationLevelView {
  id: string;
  title: string;
  workshop: string;
  debrief?: string[];
  terms?: string[];
  rating?: Partial<Record<RatingDim, { metric: string; good: number; excellent: number }>>;
  ratingNames?: Partial<Record<RatingDim, string>>;
}

export interface Outcome<R> {
  verdict: Verdict;
  result: R;
  /** 教师模式下先不显示 */
  hidden: boolean;
}

/** 已经送检、回放还没有放完的结果 */
export interface Pending<R> {
  verdict: Verdict;
  result: R;
  /** 教师模式下先不显示：这时回放也先不放，等点了“揭晓” */
  concealed: boolean;
}

export interface StationSession<T extends StationTask, P, R> {
  level: StationLevelView;
  tasks: T[];
  task: T;
  taskIndex: number;
  phase: 'intro' | 'build' | 'rate';
  plan: P;
  /** 现在能不能改方案：做题阶段，没有开着验收结果，也没有在回放 */
  editable: boolean;
  outcome: Outcome<R> | null;
  /** 送检了、回放还没有放完；不在回放时是 null */
  pending: Pending<R> | null;
  /** 这张订单上最近一次送检的结果 */
  submitted: R | null;
  /** 通关时的结果，评级表里用 */
  finalResult: R | null;
  finalRating: Partial<Record<RatingDim, Grade>>;
  hintsShown: number;
  dialog: 'hints' | 'restart' | null;
  teacher: boolean;
  setPlan(next: P, log?: { type: string; data?: unknown }): void;
  submit(result: R, verdict: Verdict): void;
  /** 送检，但先不出验收结果：页面接着放回放，放完调用 settle */
  stage(result: R, verdict: Verdict): void;
  settle(): void;
  begin(): void;
  restart(): void;
  afterVerdict(): void;
  showHint(): void;
  setDialog(dialog: 'hints' | 'restart' | null): void;
  reveal(): void;
}

export function useStation<T extends StationTask, P, R>(level: StationLevelView, tasks: T[], initialPlan: (task: T) => P): StationSession<T, P, R> {
  const settings = useProgress((p) => p.settings);
  const [taskIndex, setTaskIndex] = useState(0);
  const [phase, setPhase] = useState<'intro' | 'build' | 'rate'>('intro');
  const [plan, setPlanState] = useState<P>(() => initialPlan(tasks[0]));
  const [outcome, setOutcome] = useState<Outcome<R> | null>(null);
  const [pending, setPending] = useState<Pending<R> | null>(null);
  const [submitted, setSubmitted] = useState<R | null>(null);
  const [finalResult, setFinalResult] = useState<R | null>(null);
  const [finalRating, setFinalRating] = useState<Partial<Record<RatingDim, Grade>>>({});
  const [hints, setHints] = useState<Record<string, number>>({});
  const [dialog, setDialog] = useState<'hints' | 'restart' | null>(null);

  const task = tasks[taskIndex];
  const editable = phase === 'build' && !outcome && !pending;

  // 进入关卡：记一条进度和一条日志
  useEffect(() => {
    const progress = useProgress.getState();
    if (!progress.levels[level.id]) progress.touchLevel(level.id, {});
    logEvent(level.id, 'enter', { resumed: false });
    // 只在进入时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enterTask = (index: number) => {
    setTaskIndex(index);
    setPlanState(initialPlan(tasks[index]));
    setOutcome(null);
    setPending(null);
    setSubmitted(null);
  };

  return {
    level,
    tasks,
    task,
    taskIndex,
    phase,
    plan,
    editable,
    outcome,
    pending,
    submitted,
    finalResult,
    finalRating,
    hintsShown: hints[task.id] ?? 0,
    dialog,
    teacher: settings.teacher,
    setPlan(next, log) {
      if (!editable) return;
      setPlanState(next);
      if (log) logEvent(level.id, log.type, log.data);
    },
    submit(result, verdict) {
      if (!editable) return;
      setSubmitted(result);
      setOutcome({ verdict, result, hidden: settings.teacher && settings.hideResults });
      logEvent(level.id, 'submit', { task: task.id, status: verdict.status, violations: verdict.violations, plan });
    },
    stage(result, verdict) {
      if (!editable) return;
      setPending({ verdict, result, concealed: settings.teacher && settings.hideResults });
      logEvent(level.id, 'submit', { task: task.id, status: verdict.status, violations: verdict.violations, plan });
    },
    settle() {
      if (!pending) return;
      setSubmitted(pending.result);
      // 回放已经把结果放给大家看了，验收结果不用再藏一次
      setOutcome({ verdict: pending.verdict, result: pending.result, hidden: false });
      setPending(null);
    },
    begin() {
      setPhase('build');
      logEvent(level.id, 'begin', { task: task.id });
    },
    restart() {
      enterTask(0);
      setPhase('intro');
      setFinalRating({});
      setFinalResult(null);
      setDialog(null);
      logEvent(level.id, 'restart');
    },
    afterVerdict() {
      if (!outcome) return;
      const passed = outcome.verdict.status === 'pass';
      setOutcome(null);
      if (!passed) return;
      if (!task.last) {
        enterTask(taskIndex + 1);
        setPhase('intro');
        logEvent(level.id, 'followUp', { index: taskIndex + 1, at: 'afterPass' });
        return;
      }
      const rating = outcome.verdict.rating ?? {};
      setFinalRating(rating);
      setFinalResult(outcome.result);
      setPhase('rate');
      useProgress.getState().markPassed(level.id, rating);
      logEvent(level.id, 'pass', { rating });
    },
    showHint() {
      const seen = Math.min(task.hints.length, (hints[task.id] ?? 0) + 1);
      setHints((h) => ({ ...h, [task.id]: seen }));
      const stored = useProgress.getState().levels[level.id]?.hints ?? 0;
      if (seen > stored) useProgress.getState().touchLevel(level.id, { hints: Math.min(3, seen) });
      logEvent(level.id, 'hint', { task: task.id, layer: seen });
    },
    setDialog,
    reveal() {
      if (pending) setPending({ ...pending, concealed: false });
      if (outcome) setOutcome({ ...outcome, hidden: false });
    },
  };
}

export interface StationTexts<R> {
  /** 评级表里各项指标叫什么 */
  metricText: Record<string, string>;
  /** 某项指标在一次结果里的值 */
  metricValue(metric: string, result: R): number;
  constraintText(c: Constraint): string;
  violationText(v: Violation): string;
  /** 方案不能运行时的说明 */
  haltedText(result: R): string;
  /** 通过时的第一句：这一批上的成绩 */
  passText(result: R): string;
}

export interface KnobRange {
  min: number;
  max: number;
  step: number;
}

/** 把一个数挪到旋钮的格子上 */
export function snapTo(value: number, s: KnobRange): number {
  const clamped = Math.min(s.max, Math.max(s.min, value));
  const digits = Math.max(0, -Math.floor(Math.log10(s.step)));
  return Number((s.min + Math.round((clamped - s.min) / s.step) * s.step).toFixed(digits));
}
