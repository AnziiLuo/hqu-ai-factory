import { roundTo } from '../data/types';
import type { Rng } from '../rng';

/**
 * 视觉工位的图像和计算：16×16 的灰度小图、3×3 卷积、亮度归一化、用梯度下降学一个卷积核、按亮点框出区域。
 * 手工探头和学到的探头用的是同一个 convolve。
 */

export const SIZE = 16;
/** 3×3 的探头在 16×16 的图上能放的位置：14×14 */
export const MAP = SIZE - 2;

export type Light = 'old' | 'new';
export type Orientation = 'v' | 'h';
/** 一个矩形区域，两头都包含：[左, 上, 右, 下] */
export type Box = [number, number, number, number];

export interface Picture {
  id: string;
  /** 16 行，每行 16 个像素，按行排开 */
  px: number[];
  /** 这张图上的划痕是竖的还是横的；没有划痕是 null */
  scratch: Orientation | null;
  /** 划痕所在的区域 */
  box: Box | null;
  spot: boolean;
  light: Light;
  /** 浅划痕：这道划痕的亮度（比正常的划痕暗）。正常的划痕不写 */
  faint?: number;
  /** 反光：一小段偏亮的条纹所在的区域。它不是缺陷 */
  glare?: Box;
  /** 麻点：一个像素大的亮点在哪（列、行） */
  dot?: [number, number];
}

export type Kernel = number[];

// ---------- 生成 ----------

/** 旧灯下的亮度：底色 1（偶尔 0 或 2），斑点 3，划痕 4。新灯下每个像素是原来的 3 倍。 */
export const LEVELS = { base: 1, spot: 3, scratch: 4, noise: 0.08, gain: 3 };

/** 后两关才有的几样东西：浅划痕的亮度和反光的亮度各从几档里随机取一档；反光长两格；麻点的亮度 */
export const EXTRAS = { faint: [2.5, 3, 3.5], glare: [3, 3.5, 4], glareLength: 2, dot: 5 };

export interface PictureKind {
  scratch: Orientation | null;
  spot: boolean;
  light?: Light;
  /** 划痕是浅的 */
  faint?: boolean;
  /** 图上另有一段反光，朝哪个方向 */
  glare?: Orientation;
  /** 图上有一个麻点 */
  dot?: boolean;
}

export interface PictureSpec {
  n: number;
  prefix: string;
  /** 每张图依次取这里的一种，循环使用 */
  kinds: PictureKind[];
}

function overlaps(a: Box, b: Box, gap: number): boolean {
  return a[0] - gap <= b[2] && b[0] - gap <= a[2] && a[1] - gap <= b[3] && b[1] - gap <= a[3];
}

export function makePictures(rng: Rng, spec: PictureSpec): Picture[] {
  const out: Picture[] = [];
  for (let i = 0; i < spec.n; i++) {
    const kind = spec.kinds[i % spec.kinds.length];
    const px = new Array<number>(SIZE * SIZE);
    for (let p = 0; p < px.length; p++) {
      const u = rng.next();
      px[p] = LEVELS.base + (u < LEVELS.noise ? -1 : u < LEVELS.noise * 2 ? 1 : 0);
    }
    let box: Box | null = null;
    // 浅划痕、反光、麻点是后加的：没有写这几项的图，随机数一个也不多用，生成出来的和以前一样
    const faint = kind.scratch && kind.faint ? EXTRAS.faint[rng.int(EXTRAS.faint.length)] : undefined;
    if (kind.scratch) {
      const length = 6 + rng.int(5);
      // 划痕离图的边至少两格：探头的中心够得着它的两头
      const along = 2 + rng.int(SIZE - 3 - length);
      const across = 2 + rng.int(SIZE - 4);
      box = kind.scratch === 'v' ? [across, along, across, along + length - 1] : [along, across, along + length - 1, across];
      for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) px[y * SIZE + x] = faint ?? LEVELS.scratch;
    }
    if (kind.spot) {
      let spot: Box | null = null;
      for (let guard = 0; guard < 200 && !spot; guard++) {
        const x = 1 + rng.int(SIZE - 4);
        const y = 1 + rng.int(SIZE - 4);
        const candidate: Box = [x, y, x + 2, y + 2];
        if (!box || !overlaps(candidate, box, 3)) spot = candidate;
      }
      if (spot) for (let y = spot[1]; y <= spot[3]; y++) for (let x = spot[0]; x <= spot[2]; x++) px[y * SIZE + x] = LEVELS.spot;
    }
    let glare: Box | undefined;
    if (kind.glare) {
      const value = EXTRAS.glare[rng.int(EXTRAS.glare.length)];
      for (let guard = 0; guard < 200 && !glare; guard++) {
        const along = 2 + rng.int(SIZE - 3 - EXTRAS.glareLength);
        const across = 2 + rng.int(SIZE - 4);
        const candidate: Box = kind.glare === 'v' ? [across, along, across, along + EXTRAS.glareLength - 1] : [along, across, along + EXTRAS.glareLength - 1, across];
        if (!box || !overlaps(candidate, box, 3)) glare = candidate;
      }
      if (glare) for (let y = glare[1]; y <= glare[3]; y++) for (let x = glare[0]; x <= glare[2]; x++) px[y * SIZE + x] = value;
    }
    let dot: [number, number] | undefined;
    if (kind.dot) {
      for (let guard = 0; guard < 200 && !dot; guard++) {
        const x = 2 + rng.int(SIZE - 4);
        const y = 2 + rng.int(SIZE - 4);
        if (!box || !overlaps([x, y, x, y], box, 3)) dot = [x, y];
      }
      if (dot) {
        // 麻点四周一圈是干净的底色：它是孤零零的一个亮点
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) px[(dot[1] + dy) * SIZE + dot[0] + dx] = LEVELS.base;
        px[dot[1] * SIZE + dot[0]] = EXTRAS.dot;
      }
    }
    const light = kind.light ?? 'old';
    out.push({
      id: `${spec.prefix}${String(i + 1).padStart(2, '0')}`,
      px: light === 'new' ? px.map((v) => v * LEVELS.gain) : px,
      scratch: kind.scratch,
      box,
      spot: kind.spot,
      light,
      ...(faint !== undefined ? { faint } : {}),
      ...(glare ? { glare } : {}),
      ...(dot ? { dot } : {}),
    });
  }
  return out;
}

// ---------- 卷积 ----------

/** 把探头放到每一个位置上，算“九个数对应相乘再相加”。结果是 14×14 的特征图，按行排开 */
export function convolve(px: readonly number[], kernel: readonly number[]): number[] {
  const out = new Array<number>(MAP * MAP);
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      let sum = 0;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) sum += kernel[i * 3 + j] * px[(y + i) * SIZE + x + j];
      out[y * MAP + x] = roundTo(sum, 2);
    }
  }
  return out;
}

export interface WindowDetail {
  /** 探头盖住的九个像素，按行排开 */
  pixels: number[];
  /** 探头里的九个数 */
  weights: number[];
  /** 九个乘积 */
  products: number[];
  /** 九个乘积的和：就是特征图上这一格的数 */
  sum: number;
}

/**
 * 探头放在特征图的第 at 格上时的明细：盖住的九个像素、九个乘积和它们的和。
 * 和 convolve 用同一份输入、同样的顺序相加，所以 sum 和特征图上这一格的数一模一样。
 */
export function windowAt(px: readonly number[], kernel: readonly number[], at: number): WindowDetail {
  const x = at % MAP;
  const y = Math.floor(at / MAP);
  const pixels: number[] = [];
  const products: number[] = [];
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const p = px[(y + i) * SIZE + x + j];
      const product = kernel[i * 3 + j] * p;
      pixels.push(p);
      products.push(roundTo(product, 4));
      sum += product;
    }
  }
  return { pixels, weights: kernel.slice(0, 9), products, sum: roundTo(sum, 2) };
}

/** 特征图上最亮的一格：值和位置 */
export function peak(map: readonly number[]): { value: number; at: number } {
  let at = 0;
  for (let i = 1; i < map.length; i++) if (map[i] > map[at]) at = i;
  return { value: map[at], at };
}

/** 归一化之后，每张图的平均亮度都是这个数 */
export const TARGET_MEAN = 2;

/** 亮度归一化：整张图乘上一个数，让平均亮度等于 TARGET_MEAN。灯亮了几倍，这一步就除回去几倍 */
export function normalize(px: readonly number[]): number[] {
  const mean = px.reduce((s, v) => s + v, 0) / px.length;
  const k = mean > 0 ? TARGET_MEAN / mean : 1;
  return px.map((v) => roundTo(v * k, 2));
}

// ---------- 学一个探头 ----------

export interface KernelLearnConfig {
  epochs: number;
  rate: number;
  seed: number;
  /** 从几个不同的起点各学一遍，留下试产批上最好的一个。不写是 1 */
  restarts?: number;
  /** 起点的九个数在正负多少之间随机取。不写是 0.1 */
  spread?: number;
}

export interface Learned {
  kernel: Kernel;
  threshold: number;
  /** 每隔几轮记一次：这一轮开始时试产批上判错几张、损失多少 */
  curve: { epoch: number; errors: number; loss: number }[];
  /** 和 curve 一行对一行：记下的那一轮开始时探头的九个数和阈值。最后一行是取整之后学成的那一组。回放用 */
  steps: { kernel: Kernel; threshold: number }[];
  /** 试了几个起点，留下的是第几个（从 1 数） */
  restarts: number;
  chosen: number;
}

/**
 * 用梯度下降学一个 3×3 的探头和一个阈值。
 * 模型：分数 = 特征图上最亮的一格 − 阈值，过 S 形函数得到“有划痕”的可能性；损失是对数损失。
 * 梯度只沿着“最亮的那一格”往回传（最大值的梯度就是这样）。
 * 这个损失不是一个碗：起点不同，会停在不同的地方，有的停在很差的位置。所以从几个起点各学一遍，
 * 留下试产批上判错最少的（一样多时取损失小的）。起点由种子决定。
 */
export function learnKernel(images: readonly number[][], labels: readonly (0 | 1)[], config: KernelLearnConfig, rng: Rng): Learned {
  const restarts = Math.max(1, config.restarts ?? 1);
  let best: Learned | null = null;
  for (let r = 0; r < restarts; r++) {
    const one = learnOnce(images, labels, config, rng.fork(`start-${r}`));
    const last = one.curve[one.curve.length - 1];
    const bestLast = best?.curve[best.curve.length - 1];
    if (!bestLast || last.errors < bestLast.errors || (last.errors === bestLast.errors && last.loss < bestLast.loss)) best = { ...one, restarts, chosen: r + 1 };
  }
  return best!;
}

function learnOnce(images: readonly number[][], labels: readonly (0 | 1)[], config: KernelLearnConfig, rng: Rng): Learned {
  const spread = config.spread ?? 0.1;
  const kernel = Array.from({ length: 9 }, () => rng.range(-spread, spread));
  let threshold = 0;
  const curve: Learned['curve'] = [];
  const steps: Learned['steps'] = [];
  const n = images.length;
  const every = Math.max(1, Math.floor(config.epochs / 20));
  for (let epoch = 1; epoch <= config.epochs; epoch++) {
    const gradK = new Array<number>(9).fill(0);
    let gradT = 0;
    let loss = 0;
    let errors = 0;
    for (let i = 0; i < n; i++) {
      const px = images[i];
      // 找最亮的一格（不取整，训练时要精确的数）
      let best = -Infinity;
      let bx = 0;
      let by = 0;
      for (let y = 0; y < MAP; y++) {
        for (let x = 0; x < MAP; x++) {
          let sum = 0;
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) sum += kernel[a * 3 + b] * px[(y + a) * SIZE + x + b];
          if (sum > best) {
            best = sum;
            bx = x;
            by = y;
          }
        }
      }
      const z = best - threshold;
      const p = 1 / (1 + Math.exp(-z));
      const y = labels[i];
      loss += -(y === 1 ? Math.log(Math.max(p, 1e-12)) : Math.log(Math.max(1 - p, 1e-12)));
      if ((z >= 0 ? 1 : 0) !== y) errors++;
      const d = p - y;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) gradK[a * 3 + b] += d * px[(by + a) * SIZE + bx + b];
      gradT -= d;
    }
    if (epoch % every === 0 || epoch === 1) {
      curve.push({ epoch, errors, loss: roundTo(loss / n, 4) });
      steps.push({ kernel: kernel.map((v) => roundTo(v, 2)), threshold: roundTo(threshold, 2) });
    }
    for (let k = 0; k < 9; k++) kernel[k] -= (config.rate * gradK[k]) / n;
    threshold -= (config.rate * gradT) / n;
  }
  // 最后按取整之后的探头再量一遍：界面上显示的、送检时用的都是这一组数
  const out = { kernel: kernel.map((v) => roundTo(v, 2)), threshold: roundTo(threshold, 2) };
  let errors = 0;
  let loss = 0;
  for (let i = 0; i < n; i++) {
    const z = peak(convolve(images[i], out.kernel)).value - out.threshold;
    const p = 1 / (1 + Math.exp(-z));
    loss += -(labels[i] === 1 ? Math.log(Math.max(p, 1e-12)) : Math.log(Math.max(1 - p, 1e-12)));
    if ((z >= 0 ? 1 : 0) !== labels[i]) errors++;
  }
  curve.push({ epoch: config.epochs + 1, errors, loss: roundTo(loss / n, 4) });
  steps.push({ kernel: out.kernel, threshold: out.threshold });
  return { ...out, curve, steps, restarts: 1, chosen: 1 };
}

// ---------- 定位 ----------

/** 特征图上不低于 spark 的格子（探头的中心落在图上的哪个像素），框成一个矩形；一格也没有时是 null */
export function litBox(maps: readonly (readonly number[])[], spark: number): Box | null {
  let box: Box | null = null;
  for (const map of maps) {
    for (let i = 0; i < map.length; i++) {
      if (map[i] < spark) continue;
      const x = (i % MAP) + 1;
      const y = Math.floor(i / MAP) + 1;
      box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
    }
  }
  return box;
}

const area = (b: Box): number => (b[2] - b[0] + 1) * (b[3] - b[1] + 1);

/** 重叠程度：两个区域重叠的面积 ÷ 合起来的面积（IoU） */
export function overlap(a: Box | null, b: Box | null): number {
  if (!a || !b) return 0;
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + 1;
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + 1;
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return roundTo(inter / (area(a) + area(b) - inter), 3);
}
