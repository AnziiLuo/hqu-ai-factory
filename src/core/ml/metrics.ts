/** 混淆矩阵的四格。正类是“缺陷”。 */
export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export function confusion(pairs: Iterable<{ truth: 0 | 1; pred: 0 | 1 }>): Confusion {
  const c: Confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const { truth, pred } of pairs) {
    if (truth === 1 && pred === 1) c.tp++;
    else if (truth === 0 && pred === 1) c.fp++;
    else if (truth === 0 && pred === 0) c.tn++;
    else c.fn++;
  }
  return c;
}

export function total(c: Confusion): number {
  return c.tp + c.fp + c.tn + c.fn;
}

/** 以下指标在分母为零时返回 null，界面显示为“未定义” */
export function accuracy(c: Confusion): number | null {
  const n = total(c);
  return n === 0 ? null : (c.tp + c.tn) / n;
}

export function precision(c: Confusion): number | null {
  const d = c.tp + c.fp;
  return d === 0 ? null : c.tp / d;
}

export function recall(c: Confusion): number | null {
  const d = c.tp + c.fn;
  return d === 0 ? null : c.tp / d;
}

export function f1(c: Confusion): number | null {
  const d = 2 * c.tp + c.fp + c.fn;
  return d === 0 ? null : (2 * c.tp) / d;
}
