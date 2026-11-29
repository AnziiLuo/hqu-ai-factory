import { roundTo } from '../data/types';

/**
 * 能源站的计算：班次数据、预估器（线性模型）、最小二乘、一步一步校准（梯度下降）、偏差的几种统计。
 * 约定见《技术架构与开发规划》第 3.14 节。全部是纯函数。
 */

/** 一个班次：开工前知道的几个读数，和这个班次实际用掉的功率 */
export interface Shift {
  id: string;
  /** 显示名称，例如“周一早班” */
  name: string;
  /** 读数：负载、转速等，按读数的编号存 */
  x: Record<string, number>;
  /** 实际功率，千瓦 */
  power: number;
  /** 例如 outlier：这个班次出过异常 */
  tags?: string[];
}

/** 预估器：预估功率 = 截距 + 各读数乘以各自的系数 */
export interface Predictor {
  intercept: number;
  weights: Record<string, number>;
}

export function predict(model: Predictor, shift: Shift): number {
  let sum = model.intercept;
  for (const [key, w] of Object.entries(model.weights)) sum += w * (shift.x[key] ?? 0);
  return sum;
}

export function meanPower(shifts: readonly Shift[]): number {
  return shifts.length === 0 ? 0 : shifts.reduce((s, r) => s + r.power, 0) / shifts.length;
}

/** 解线性方程组 A·x = b（高斯消元，选主元）。方程组解不出来时返回 null。 */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-9) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * 最小二乘：找出让“偏差的平方和”最小的截距和系数。
 * 读数先各自减去平均值再解方程，数值上更稳；没有读数时就是只报平均数。
 * 某个读数在这些班次里完全不变，或者几个读数互相能算出来时，解不出唯一的答案：这时这些读数的系数记为 0。
 */
export function fitLeastSquares(shifts: readonly Shift[], features: readonly string[]): Predictor {
  const yMean = meanPower(shifts);
  const used = features.filter((key) => {
    const first = shifts[0]?.x[key] ?? 0;
    return shifts.some((s) => (s.x[key] ?? 0) !== first);
  });
  const means = used.map((key) => shifts.reduce((s, r) => s + (r.x[key] ?? 0), 0) / Math.max(1, shifts.length));
  const a = used.map((ki, i) => used.map((kj, j) => shifts.reduce((s, r) => s + ((r.x[ki] ?? 0) - means[i]) * ((r.x[kj] ?? 0) - means[j]), 0)));
  const b = used.map((ki, i) => shifts.reduce((s, r) => s + ((r.x[ki] ?? 0) - means[i]) * (r.power - yMean), 0));
  const solved = used.length > 0 ? solve(a, b) : [];
  const weights: Record<string, number> = Object.fromEntries(features.map((key) => [key, 0]));
  if (!solved) return { intercept: yMean, weights };
  let intercept = yMean;
  used.forEach((key, i) => {
    weights[key] = solved[i];
    intercept -= solved[i] * means[i];
  });
  return { intercept, weights };
}

// ---------- 一步一步校准 ----------

export interface DescentStep {
  /** 走了几步之后；0 是出厂设置 */
  step: number;
  slope: number;
  intercept: number;
  /** 这时在历史班次上的平均偏差 */
  mae: number;
  /** 这时在历史班次上“偏差平方的平均数”：梯度下降实际在往下走的就是这个量（U 形槽的高度） */
  mse: number;
  /**
   * 离最好的位置（槽底）还有多远，带正负号：出发的那一侧是正的，冲到对面是负的。
   * 量的是标准化之后两个参数合起来的距离，单位是千瓦。每走一步它正好乘以 (1 − 2×步长)。
   */
  offset: number;
}

/** U 形槽的槽底：最小二乘的解，和在那里“偏差平方的平均数”还剩多少（噪声决定的，降不下去） */
export interface DescentBowl {
  slope: number;
  intercept: number;
  mse: number;
}

/** 只有一个读数时的槽底。槽在每个方向上都是抛物线：高出槽底的部分 = 离槽底的距离的平方 */
export function descentBowl(shifts: readonly Shift[], feature: string): DescentBowl {
  const best = fitLeastSquares(shifts, [feature]);
  const n = Math.max(1, shifts.length);
  const mse = shifts.reduce((s, r) => s + (predict(best, r) - r.power) ** 2, 0) / n;
  return { slope: best.weights[feature] ?? 0, intercept: best.intercept, mse: roundTo(mse, 2) };
}

/** 小车在槽里的位置：离槽底多远（带正负号）、比槽底高多少。都是内核算好的数，界面照着画 */
export function cartAt(step: DescentStep, bowl: DescentBowl): { offset: number; height: number } {
  return { offset: step.offset, height: roundTo(Math.max(0, step.mse - bowl.mse), 2) };
}

/**
 * 梯度下降，只有一个读数。损失是偏差平方的平均数。
 * 读数先标准化（减平均值、除以标准差）再走，所以步长的好坏不取决于读数的单位：
 * 这时每走一步，离最好的位置还差的距离乘以 (1 − 2×步长)。步长 0.5 一步到位，超过 1 就越走越远。
 * 返回的斜率和截距已经换算回原来的单位。
 */
export function descend(shifts: readonly Shift[], feature: string, rate: number, steps: number, start: { slope: number; intercept: number }): DescentStep[] {
  const n = Math.max(1, shifts.length);
  const xs = shifts.map((s) => s.x[feature] ?? 0);
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const std = Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / n) || 1;
  const z = xs.map((v) => (v - mean) / std);
  // 标准化之后的两个参数：b 是读数取平均值时的预估，w 是读数变动一个标准差时预估变多少
  let b = start.intercept + start.slope * mean;
  let w = start.slope * std;
  // 槽底（标准化之后）：b 是平均功率，w 是读数和功率的协方差。出发时朝着它的方向记为正
  const bBest = shifts.reduce((s, r) => s + r.power, 0) / n;
  const wBest = shifts.reduce((s, r, i) => s + z[i] * r.power, 0) / n;
  const from = { b: b - bBest, w: w - wBest };
  const snapshot = (step: number): DescentStep => {
    const slope = w / std;
    const intercept = b - slope * mean;
    const mae = shifts.reduce((s, r, i) => s + Math.abs(b + w * z[i] - r.power), 0) / n;
    const mse = shifts.reduce((s, r, i) => s + (b + w * z[i] - r.power) ** 2, 0) / n;
    const side = (b - bBest) * from.b + (w - wBest) * from.w < 0 ? -1 : 1;
    const offset = side * Math.hypot(b - bBest, w - wBest);
    return { step, slope, intercept, mae: roundTo(mae, 2), mse: roundTo(mse, 2), offset: roundTo(offset, 2) };
  };
  const path = [snapshot(0)];
  for (let k = 1; k <= steps; k++) {
    let gb = 0;
    let gw = 0;
    shifts.forEach((r, i) => {
      const e = b + w * z[i] - r.power;
      gb += e;
      gw += e * z[i];
    });
    b -= rate * ((2 * gb) / n);
    w -= rate * ((2 * gw) / n);
    path.push(snapshot(k));
  }
  return path;
}

// ---------- 偏差的统计 ----------

export interface ShiftRow {
  id: string;
  actual: number;
  /** 预估器报的数；超出适用范围、改按铭牌功率订的班次，这里就是铭牌功率 */
  predicted: number;
  /** 预订的电量：预估加安全余量 */
  reserved: number;
  /** 预订减实际：负数就是订少了 */
  gap: number;
  /** 订少了，跳闸 */
  trip: boolean;
  /** 这个班次超出了预估器的适用范围，按铭牌功率订的 */
  rated: boolean;
}

export interface EnergyStats {
  n: number;
  /** 平均偏差：|预估 − 实际| 的平均数 */
  mae: number;
  /** 均方根偏差：偏差先平方、取平均、再开方。大的偏差在里面占的分量更重 */
  rmse: number;
  /** 比只报平均数好多少：1 − 偏差平方和 ÷ 只报平均数时的偏差平方和。实际功率全都一样时没有定义 */
  r2: number | null;
  /** 跳闸的班次数 */
  trips: number;
  /** 平均每个班次多订了多少（跳闸的班次按 0 算） */
  avgWaste: number;
}

export function statsOf(rows: readonly ShiftRow[]): EnergyStats {
  const n = rows.length;
  if (n === 0) return { n: 0, mae: 0, rmse: 0, r2: null, trips: 0, avgWaste: 0 };
  const mean = rows.reduce((s, r) => s + r.actual, 0) / n;
  let abs = 0;
  let sq = 0;
  let total = 0;
  let waste = 0;
  let trips = 0;
  for (const r of rows) {
    const e = r.predicted - r.actual;
    abs += Math.abs(e);
    sq += e * e;
    total += (r.actual - mean) ** 2;
    if (r.trip) trips++;
    else waste += r.reserved - r.actual;
  }
  return {
    n,
    mae: roundTo(abs / n, 2),
    rmse: roundTo(Math.sqrt(sq / n), 2),
    r2: total === 0 ? null : roundTo(1 - sq / total, 3),
    trips,
    avgWaste: roundTo(waste / n, 2),
  };
}
