import type { Verdict } from './judge';
import type { Condition, Level } from './schema';

/**
 * 关卡会话的阶段流转。纯函数，不依赖界面。
 * 阶段说明见《技术架构与开发规划》第 5.1 节。
 */

export type Phase = 'intro' | 'build' | 'bet' | 'verdict' | 'rate';

export type FirstRun = 'pass' | 'fail' | 'halted';

export interface SessionState {
  phase: Phase;
  /** -1 是主任务，否则是 followUps 的下标 */
  followUp: number;
  /** 进入关卡后先运行的那一次的结果 */
  firstRun: FirstRun | null;
  /** 当前验收批已用的送检次数 */
  attemptsUsed: number;
  /** 当前使用第几个验收批 */
  poolIndex: number;
  /** 交付延期的次数 */
  delays: number;
  betChoice: number | null;
  betWon: boolean | null;
  verdict: Verdict | null;
  /** 刚才那次送检之后是否换了验收批 */
  rotated: boolean;
  /** 本关的送检因为哪些原因停过线，例如 missingReading */
  haltCodes: string[];
}

export type SessionEvent =
  | { type: 'begin' }
  | { type: 'firstRun'; outcome: FirstRun }
  | { type: 'requestSubmit' }
  | { type: 'placeBet'; choice: number }
  | { type: 'cancelBet' }
  | { type: 'submitted'; verdict: Verdict; betWon: boolean | null; haltCode?: string }
  | { type: 'continue'; followUp: number }
  /** 主任务不需要做（例如学生的生产线在新批次上本来就没出错），直接进入后续任务 */
  | { type: 'skipToFollowUp'; followUp: number };

export function initialSession(saved?: Partial<SessionState>): SessionState {
  return {
    phase: 'intro',
    followUp: -1,
    firstRun: null,
    attemptsUsed: 0,
    poolIndex: 0,
    delays: 0,
    betChoice: null,
    betWon: null,
    verdict: null,
    rotated: false,
    haltCodes: [],
    ...saved,
  };
}

export function reduceSession(level: Level, state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'begin':
      return state.phase === 'intro' ? { ...state, phase: 'build' } : state;

    case 'firstRun':
      return state.firstRun === null ? { ...state, firstRun: event.outcome } : state;

    case 'requestSubmit':
      if (state.phase !== 'build') return state;
      return { ...state, phase: 'bet', betChoice: null, betWon: null, rotated: false };

    case 'placeBet':
      return state.phase === 'bet' ? { ...state, betChoice: event.choice } : state;

    case 'cancelBet':
      return state.phase === 'bet' ? { ...state, phase: 'build', betChoice: null } : state;

    case 'submitted': {
      if (state.phase !== 'bet') return state;
      let { attemptsUsed, poolIndex, delays } = state;
      let rotated = false;
      // 停线的送检不扣次数：生产线没有运行，验收批没有透露任何信息
      if (event.verdict.status === 'fail') {
        attemptsUsed += 1;
        const limit = level.data.testAttempts;
        if (limit !== null && attemptsUsed >= limit) {
          attemptsUsed = 0;
          poolIndex = (poolIndex + 1) % Math.max(1, level.data.test.length);
          delays += 1;
          rotated = true;
        }
      }
      const haltCodes =
        event.verdict.status === 'halted' && event.haltCode && !state.haltCodes.includes(event.haltCode)
          ? [...state.haltCodes, event.haltCode]
          : state.haltCodes;
      return {
        ...state,
        phase: 'verdict',
        verdict: event.verdict,
        betWon: event.betWon,
        attemptsUsed,
        poolIndex,
        delays,
        rotated,
        haltCodes,
      };
    }

    case 'continue': {
      if (state.phase !== 'verdict' || !state.verdict) return state;
      if (state.verdict.status !== 'pass') return { ...state, phase: 'build' };
      // 通关：有后续任务就进入后续任务，否则进入评级
      if (state.followUp === -1 && event.followUp >= 0 && event.followUp < level.followUps.length) {
        return {
          ...state,
          phase: 'intro',
          followUp: event.followUp,
          attemptsUsed: 0,
          betChoice: null,
          betWon: null,
          verdict: null,
        };
      }
      return { ...state, phase: 'rate' };
    }

    case 'skipToFollowUp': {
      if (state.phase !== 'build' || state.followUp !== -1) return state;
      if (event.followUp < 0 || event.followUp >= level.followUps.length) return state;
      return {
        ...state,
        phase: 'intro',
        followUp: event.followUp,
        attemptsUsed: 0,
        betChoice: null,
        betWon: null,
        verdict: null,
      };
    }
  }
}

/** 还剩几次送检；不限次时返回 null */
export function attemptsLeft(level: Level, state: SessionState): number | null {
  const limit = level.data.testAttempts;
  return limit === null ? null : Math.max(0, limit - state.attemptsUsed);
}

export interface ConditionContext {
  firstRun: FirstRun | null;
  /** 当前生产线用到的读数 */
  usedReadings: string[];
  /** 本关的送检因为哪些原因停过线 */
  haltCodes: string[];
}

export function evalCondition(cond: Condition, ctx: ConditionContext): boolean {
  if ('firstRun' in cond) return ctx.firstRun === cond.firstRun;
  if ('usesReading' in cond) return ctx.usedReadings.includes(cond.usesReading);
  if ('haltedBy' in cond) return ctx.haltCodes.includes(cond.haltedBy);
  if ('all' in cond) return cond.all.every((c) => evalCondition(c, ctx));
  if ('any' in cond) return cond.any.some((c) => evalCondition(c, ctx));
  return !evalCondition(cond.not, ctx);
}

/** 某个时机下应该进入哪个后续任务；没有则返回 -1 */
export function pickFollowUp(level: Level, ctx: ConditionContext, at: 'start' | 'afterPass' = 'afterPass'): number {
  return level.followUps.findIndex((f) => f.at === at && evalCondition(f.when, ctx));
}

/** 下注是否命中 */
export function betHit(level: Level, choice: number, value: number): boolean {
  const range = level.bet?.ranges[choice];
  if (!range) return false;
  const [lo, hi] = range;
  return value >= lo && (hi === null || value <= hi);
}
