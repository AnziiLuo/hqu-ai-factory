import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 按步走的回放：一步一步往前走。物流区的探查和开车、工位关卡里一个班次一个班次地过，都用它。
 * 一共只有几十步，所以直接用 React 的状态，不必每帧改 DOM。零件连续流动的那种回放用 line-view/clock.ts。
 *
 * 可以在中间设一个“停点”：放到那里停下，等页面让学生做完一件事（例如接手几步）再放行。
 * 停着的时候播放、单步、跳到结尾都不起作用；页面用 nudge 一步一步往前挪，做完了调用 release。
 */

export const STEP_SPEEDS = [0.5, 1, 2, 4];

/** 速度为 1 时每一步的间隔（毫秒） */
const STEP_MS = 140;

export interface Playback {
  /** 已经放到第几步，0 到 total */
  pos: number;
  total: number;
  playing: boolean;
  speed: number;
  /** 正在回放、还没有到头 */
  active: boolean;
  /** 停在停点上（或者过了停点、还没有放行），等页面放行 */
  held: boolean;
  /** 装入一段新的回放；animate 为 false 时直接到结尾（有停点时到停点）。hold 是停点的位置 */
  load(total: number, animate: boolean, hold?: number | null): void;
  toggle(): void;
  step(): void;
  finish(): void;
  setSpeed(speed: number): void;
  /** 停着的时候往前挪一步 */
  nudge(): void;
  /** 去掉停点，接着放；装入时没有要动画的，直接到结尾 */
  release(): void;
}

interface State {
  pos: number;
  total: number;
  playing: boolean;
  speed: number;
  hold: number | null;
  animate: boolean;
}

const heldAt = (s: State): boolean => s.hold !== null && s.pos >= s.hold && s.pos < s.total;

export function usePlayback(): Playback {
  const [state, setState] = useState<State>({
    pos: 0,
    total: 0,
    playing: false,
    speed: 1,
    hold: null,
    animate: true,
  });
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (!state.playing) return;
    timer.current = setInterval(() => {
      setState((s) => {
        if (!s.playing) return s;
        const pos = Math.min(s.total, s.pos + 1);
        const next = { ...s, pos };
        return { ...next, playing: pos < s.total && !heldAt(next) };
      });
    }, STEP_MS / state.speed);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [state.playing, state.speed]);

  const load = useCallback((total: number, animate: boolean, hold: number | null = null) => {
    setState((s) => {
      const stop = hold !== null && hold < total ? hold : null;
      const pos = animate ? 0 : (stop ?? total);
      const next = { ...s, total, pos, hold: stop, animate };
      return { ...next, playing: animate && total > 0 && !heldAt(next) };
    });
  }, []);
  const toggle = useCallback(() => {
    setState((s) =>
      heldAt(s)
        ? s
        : s.pos >= s.total
          ? { ...s, pos: 0, playing: s.total > 0 }
          : { ...s, playing: !s.playing },
    );
  }, []);
  const step = useCallback(() => {
    setState((s) => (heldAt(s) ? s : { ...s, playing: false, pos: Math.min(s.total, s.pos + 1) }));
  }, []);
  const finish = useCallback(() => {
    setState((s) =>
      heldAt(s) ? s : { ...s, playing: false, pos: s.hold !== null && s.pos < s.hold ? s.hold : s.total },
    );
  }, []);
  const setSpeed = useCallback((speed: number) => {
    setState((s) => ({ ...s, speed }));
  }, []);
  const nudge = useCallback(() => {
    setState((s) => ({ ...s, playing: false, pos: Math.min(s.total, s.pos + 1) }));
  }, []);
  const release = useCallback(() => {
    setState((s) => ({
      ...s,
      hold: null,
      pos: s.animate ? s.pos : s.total,
      playing: s.animate && s.pos < s.total,
    }));
  }, []);

  return {
    pos: state.pos,
    total: state.total,
    playing: state.playing,
    speed: state.speed,
    active: state.pos < state.total,
    held: heldAt(state),
    load,
    toggle,
    step,
    finish,
    setSpeed,
    nudge,
    release,
  };
}

/** 现在该不该放动画：设置里关掉了，或者系统要求减少动态效果时，都不放 */
export function motionAllowed(settingOn: boolean): boolean {
  if (!settingOn) return false;
  return !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}
