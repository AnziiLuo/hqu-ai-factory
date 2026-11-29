import { roundTo } from '../data/types';
import type { Part } from './level';
import type { Rng } from '../rng';

/**
 * 拆机演示“误差往回传”和拆机关第 3 关“让它自己调”共用的计算：一个双层芯片（两个中间闸门、一个输出闸门，共九个旋钮），输出都是平滑的。
 * 前向计算、损失、每个旋钮的梯度、更新，全部按这里的式子真实计算；界面上显示的数字都从这里来。
 */

/** 九个旋钮：h1、h2 各是（孔径的权重，轴径的权重，偏置），out 是（h1 的权重，h2 的权重，偏置） */
export interface ChipParams {
  h1: [number, number, number];
  h2: [number, number, number];
  out: [number, number, number];
}

export const KNOB_NAMES = ['闸门一·孔径的权重', '闸门一·轴径的权重', '闸门一·偏置', '闸门二·孔径的权重', '闸门二·轴径的权重', '闸门二·偏置', '输出·闸门一的权重', '输出·闸门二的权重', '输出·偏置'] as const;

export const flatten = (p: ChipParams): number[] => [...p.h1, ...p.h2, ...p.out];
export const unflatten = (v: readonly number[]): ChipParams => ({ h1: [v[0], v[1], v[2]], h2: [v[3], v[4], v[5]], out: [v[6], v[7], v[8]] });

const sig = (z: number): number => 1 / (1 + Math.exp(-z));

export interface Forward {
  z1: number;
  h1: number;
  z2: number;
  h2: number;
  z: number;
  y: number;
  /** 损失：输出和目标之差的平方的一半 */
  loss: number;
}

export function forward(p: ChipParams, hole: number, shaft: number, target: number): Forward {
  const z1 = p.h1[0] * hole + p.h1[1] * shaft + p.h1[2];
  const h1 = sig(z1);
  const z2 = p.h2[0] * hole + p.h2[1] * shaft + p.h2[2];
  const h2 = sig(z2);
  const z = p.out[0] * h1 + p.out[1] * h2 + p.out[2];
  const y = sig(z);
  return { z1, h1, z2, h2, z, y, loss: 0.5 * (y - target) ** 2 };
}

export interface Backward {
  /** 输出闸门的“误差信号”：损失对它的加权和的导数 */
  deltaOut: number;
  /** 两个中间闸门的误差信号：从输出那里按权重传回来的 */
  delta1: number;
  delta2: number;
  /** 九个旋钮各自的梯度，顺序同 KNOB_NAMES */
  grads: number[];
}

/** 一个零件上的反向传播 */
export function backward(p: ChipParams, hole: number, shaft: number, target: number, f: Forward = forward(p, hole, shaft, target)): Backward {
  const deltaOut = (f.y - target) * f.y * (1 - f.y);
  const delta1 = deltaOut * p.out[0] * f.h1 * (1 - f.h1);
  const delta2 = deltaOut * p.out[1] * f.h2 * (1 - f.h2);
  return {
    deltaOut,
    delta1,
    delta2,
    grads: [delta1 * hole, delta1 * shaft, delta1, delta2 * hole, delta2 * shaft, delta2, deltaOut * f.h1, deltaOut * f.h2, deltaOut],
  };
}

/** 每个旋钮朝梯度的反方向挪一步 */
export function update(p: ChipParams, grads: readonly number[], rate: number): ChipParams {
  return unflatten(flatten(p).map((v, i) => v - rate * grads[i]));
}

export function randomChip(rng: Rng, spread = 1): ChipParams {
  return unflatten(Array.from({ length: 9 }, () => roundTo(rng.range(-spread, spread), 2)));
}

export interface TrainPoint {
  epoch: number;
  loss: number;
  errors: number;
}

/** 在一批零件上的平均损失和判错件数（输出不低于 0.5 算放行） */
export function evaluate(p: ChipParams, parts: readonly Part[]): { loss: number; errors: number } {
  let loss = 0;
  let errors = 0;
  for (const part of parts) {
    const f = forward(p, part.hole, part.shaft, part.ok);
    loss += f.loss;
    if ((f.y >= 0.5 ? 1 : 0) !== part.ok) errors++;
  }
  return { loss: roundTo(loss / parts.length, 4), errors };
}

/**
 * 对整批零件重复“前向、往回传、更新”。每一轮把所有零件的梯度取平均再更新一次。
 * 返回最后的旋钮，和每隔一段记一次的损失与判错件数。
 * keep 为真时另外返回 frames：和 curve 一一对应，是每次记录时的九个数（保留三位小数，顺序同 KNOB_NAMES），回放用。
 */
export function trainChip(start: ChipParams, parts: readonly Part[], rate: number, epochs: number, every = Math.max(1, Math.floor(epochs / 40)), keep = false): { params: ChipParams; curve: TrainPoint[]; frames?: number[][] } {
  let p = start;
  const curve: TrainPoint[] = [{ epoch: 0, ...evaluate(p, parts) }];
  const snap = (): number[] => flatten(p).map((v) => roundTo(v, 3));
  const frames: number[][] = keep ? [snap()] : [];
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const sum = new Array<number>(9).fill(0);
    for (const part of parts) {
      const g = backward(p, part.hole, part.shaft, part.ok).grads;
      for (let i = 0; i < 9; i++) sum[i] += g[i];
    }
    p = update(p, sum.map((g) => g / parts.length), rate);
    if (epoch % every === 0 || epoch === epochs) {
      curve.push({ epoch, ...evaluate(p, parts) });
      if (keep) frames.push(snap());
    }
  }
  const params = unflatten(flatten(p).map((v) => roundTo(v, 3)));
  return keep ? { params, curve, frames } : { params, curve };
}
