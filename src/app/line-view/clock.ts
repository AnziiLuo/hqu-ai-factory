import { useSyncExternalStore } from 'react';

/**
 * 回放的时钟。
 * 零件的位置每帧直接改 DOM，不经过 React 重新渲染；
 * 只有播放状态变化和“有零件落箱”这类时刻才通知 React。
 */

export interface ClockState {
  playing: boolean;
  speed: number;
  /** 回放已经到头 */
  done: boolean;
  /** 每越过一个标记时刻加一，用来让界面重新计算“已落箱的零件” */
  tick: number;
  /** 进度，0 到 1，按百分之一取整 */
  progress: number;
}

export const SPEEDS = [0.5, 1, 2, 4];

export class ReplayClock {
  private t = 0;
  private duration = 0;
  private raf = 0;
  private last = 0;
  private marks: number[] = [];
  private nextMark = 0;
  private frameListeners = new Set<(t: number) => void>();
  private stateListeners = new Set<() => void>();
  private state: ClockState = { playing: false, speed: 1, done: true, tick: 0, progress: 1 };
  /** 回放到头时调用 */
  onDone: (() => void) | null = null;

  now(): number {
    return this.t;
  }

  getState = (): ClockState => this.state;

  subscribeState = (fn: () => void): (() => void) => {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  };

  subscribeFrame(fn: (t: number) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  private setState(patch: Partial<ClockState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.stateListeners) fn();
  }

  private emitFrame(): void {
    for (const fn of this.frameListeners) fn(this.t);
  }

  private progress(): number {
    return this.duration <= 0 ? 1 : Math.round((100 * this.t) / this.duration) / 100;
  }

  /** 装入一段新的回放。marks 是需要通知界面的时刻（每个零件落箱的时刻）。 */
  load(duration: number, marks: number[]): void {
    cancelAnimationFrame(this.raf);
    this.duration = duration;
    this.marks = marks.slice().sort((a, b) => a - b);
    this.nextMark = 0;
    this.t = 0;
    this.setState({ playing: false, done: duration <= 0, tick: this.state.tick + 1, progress: this.progress() });
    this.emitFrame();
  }

  play(): void {
    if (this.state.playing) return;
    if (this.t >= this.duration) {
      this.t = 0;
      this.nextMark = 0;
    }
    this.last = performance.now();
    this.setState({ playing: true, done: false, tick: this.state.tick + 1 });
    this.raf = requestAnimationFrame(this.loop);
  }

  pause(): void {
    cancelAnimationFrame(this.raf);
    if (this.state.playing) this.setState({ playing: false });
  }

  toggle(): void {
    if (this.state.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: number): void {
    this.setState({ speed });
  }

  /** 直接跳到结尾 */
  finish(): void {
    cancelAnimationFrame(this.raf);
    this.t = this.duration;
    this.nextMark = this.marks.length;
    const wasDone = this.state.done;
    this.setState({ playing: false, done: true, tick: this.state.tick + 1, progress: 1 });
    this.emitFrame();
    if (!wasDone) this.onDone?.();
  }

  /** 单步：前进到下一个零件落箱的时刻 */
  step(): void {
    this.pause();
    const target = this.marks[this.nextMark];
    if (target === undefined) {
      this.finish();
      return;
    }
    this.advanceTo(target + 1e-6);
  }

  private advanceTo(t: number): void {
    this.t = Math.min(t, this.duration);
    let crossed = false;
    while (this.nextMark < this.marks.length && this.marks[this.nextMark] <= this.t) {
      this.nextMark++;
      crossed = true;
    }
    this.emitFrame();
    if (this.t >= this.duration) {
      this.finish();
      return;
    }
    const progress = this.progress();
    if (crossed || progress !== this.state.progress) {
      this.setState({ tick: crossed ? this.state.tick + 1 : this.state.tick, progress, done: false });
    }
  }

  private loop = (now: number): void => {
    if (!this.state.playing) return;
    // 页面切到后台再回来时，一帧可能隔了很久；限制单帧的步长
    const dt = Math.min(0.1, (now - this.last) / 1000) * this.state.speed;
    this.last = now;
    this.advanceTo(this.t + dt);
    if (this.state.playing) this.raf = requestAnimationFrame(this.loop);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.frameListeners.clear();
    this.stateListeners.clear();
    this.onDone = null;
  }
}

export function useClockState(clock: ReplayClock): ClockState {
  return useSyncExternalStore(clock.subscribeState, clock.getState);
}
