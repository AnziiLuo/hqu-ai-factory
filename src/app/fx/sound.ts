import { useProgress } from '../store/progress';

/**
 * 音效。全部由浏览器现场合成，不带音频文件，单文件版不会因此变大。
 * 设置里关掉声音、或者浏览器不给用音频时，什么也不做。
 * 浏览器要求先有一次用户操作才能出声，所以第一次调用发生在点击之后才会真的响。
 */

export type Sfx =
  /** 点了一下 */
  | 'tap'
  /** 设备落位 */
  | 'place'
  /** 拆掉、撤销 */
  | 'remove'
  /** 零件落进箱子 */
  | 'drop'
  /** 放错箱子的零件落箱 */
  | 'dropBad'
  /** 传送带启动 */
  | 'start'
  /** 盖章 */
  | 'stamp'
  /** 通过 */
  | 'pass'
  /** 没有通过 */
  | 'fail'
  /** 得到一枚奖章 */
  | 'medal'
  /** 配电房：一个班次订够了，多订的掉进浪费箱 */
  | 'coin'
  /** 配电房：订少了，总开关跳下来 */
  | 'trip';

interface Note {
  /** 频率，赫兹 */
  f: number;
  /** 滑到这个频率 */
  to?: number;
  /** 从第几秒开始 */
  at: number;
  /** 持续几秒 */
  d: number;
  wave?: OscillatorType;
  /** 音量，0—1 */
  v?: number;
}

const SCORE: Record<Sfx, Note[]> = {
  tap: [{ f: 660, at: 0, d: 0.05, wave: 'triangle', v: 0.12 }],
  place: [
    { f: 180, to: 90, at: 0, d: 0.09, wave: 'square', v: 0.14 },
    { f: 520, at: 0.05, d: 0.06, wave: 'triangle', v: 0.1 },
  ],
  remove: [{ f: 320, to: 160, at: 0, d: 0.1, wave: 'triangle', v: 0.12 }],
  drop: [{ f: 880, to: 620, at: 0, d: 0.07, wave: 'sine', v: 0.14 }],
  dropBad: [{ f: 200, to: 110, at: 0, d: 0.14, wave: 'sawtooth', v: 0.1 }],
  start: [
    { f: 110, to: 220, at: 0, d: 0.25, wave: 'sawtooth', v: 0.07 },
    { f: 440, at: 0.2, d: 0.08, wave: 'triangle', v: 0.1 },
  ],
  stamp: [
    { f: 120, to: 50, at: 0, d: 0.16, wave: 'square', v: 0.2 },
    { f: 70, to: 40, at: 0.02, d: 0.2, wave: 'sine', v: 0.25 },
  ],
  pass: [
    { f: 523, at: 0, d: 0.12, wave: 'triangle', v: 0.16 },
    { f: 659, at: 0.11, d: 0.12, wave: 'triangle', v: 0.16 },
    { f: 784, at: 0.22, d: 0.12, wave: 'triangle', v: 0.16 },
    { f: 1047, at: 0.33, d: 0.3, wave: 'triangle', v: 0.18 },
  ],
  fail: [
    { f: 330, at: 0, d: 0.16, wave: 'triangle', v: 0.14 },
    { f: 247, at: 0.15, d: 0.28, wave: 'triangle', v: 0.14 },
  ],
  medal: [
    { f: 988, at: 0, d: 0.07, wave: 'sine', v: 0.14 },
    { f: 1319, at: 0.07, d: 0.2, wave: 'sine', v: 0.14 },
  ],
  coin: [{ f: 1245, to: 1568, at: 0, d: 0.06, wave: 'square', v: 0.05 }],
  trip: [
    { f: 150, to: 60, at: 0, d: 0.12, wave: 'square', v: 0.2 },
    { f: 90, to: 45, at: 0.05, d: 0.22, wave: 'sawtooth', v: 0.12 },
  ],
};

let ctx: AudioContext | null = null;
let broken = false;

function audio(): AudioContext | null {
  if (broken) return null;
  if (ctx) return ctx;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      broken = true;
      return null;
    }
    ctx = new Ctor();
    return ctx;
  } catch {
    broken = true;
    return null;
  }
}

/** 同一种声音最近一次是什么时候响的：一批零件同时落箱时不叠成一片噪声 */
const lastAt = new Map<Sfx, number>();

export function play(name: Sfx, delay = 0): void {
  if (!useProgress.getState().settings.sound) return;
  const ac = audio();
  if (!ac) return;
  const nowMs = performance.now();
  if (delay === 0 && nowMs - (lastAt.get(name) ?? -1e9) < 45) return;
  lastAt.set(name, nowMs);
  try {
    if (ac.state === 'suspended') void ac.resume();
    const t0 = ac.currentTime + delay;
    for (const n of SCORE[name]) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = n.wave ?? 'sine';
      osc.frequency.setValueAtTime(n.f, t0 + n.at);
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, t0 + n.at + n.d);
      const v = n.v ?? 0.12;
      gain.gain.setValueAtTime(0.0001, t0 + n.at);
      gain.gain.exponentialRampToValueAtTime(v, t0 + n.at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.d);
      osc.connect(gain).connect(ac.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.d + 0.02);
    }
  } catch {
    broken = true;
  }
}
