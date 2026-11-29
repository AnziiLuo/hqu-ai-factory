import { createRng } from '../rng';

/**
 * 追查批次（维修站第 8 关）：一批零件依次经过几道工序，每道工序有几台设备，其中一台有毛病。
 * 学生能看到的是“线索”：经过每台设备的零件里有多少缺陷件（相关）。要“证实”，只能检修一台设备、重新生产一批，看缺陷有没有降下来（干预）。
 *
 * 路线不是均匀的：上一道工序用了哪台，下一道更常用哪台。所以没毛病的设备也可能和缺陷件“相关”——它只是常和有毛病的那台排在一条路线上。
 */

export interface TraceMachine {
  id: string;
  name: string;
}

export interface TraceConfig {
  stages: { name: string; machines: TraceMachine[] }[];
  /** 路线的习惯：上一道工序用的是 key 这台时，下一道工序各台被选中的可能。没写的各台均分 */
  follow: Record<string, Record<string, number>>;
  /** 真正有毛病的那台（学生看不到） */
  culprit: string;
  /** 一批生产多少件 */
  parts: number;
  /** 正常情况下一件零件出缺陷的可能；经过有毛病的设备时的可能 */
  baseRate: number;
  faultRate: number;
  seed: string;
  /** 最多可以检修几台 */
  budget: number;
  /** 别的线索：某台设备的工单、巡检记录 */
  clues: { machine: string; text: string }[];
  /** 设备当班的温度曲线（每小时一个数） */
  curves: Record<string, number[]>;
}

export interface MachineTally {
  id: string;
  /** 这一批里有多少件经过它，其中多少件是缺陷件 */
  passed: number;
  defects: number;
  /** 缺陷件的比例，百分数取整 */
  rate: number;
}

export interface BatchTally {
  n: number;
  defects: number;
  rate: number;
  machines: MachineTally[];
}

const pct = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 100));

export function traceMachines(config: TraceConfig): TraceMachine[] {
  return config.stages.flatMap((s) => s.machines);
}

/** 生产一批。repaired 是已经检修过的设备；run 是第几批（每一批的随机数互不相干） */
export function produceBatch(config: TraceConfig, repaired: readonly string[], run: number): BatchTally {
  const rng = createRng(`${config.seed}/run${run}`);
  const tally = new Map(traceMachines(config).map((m) => [m.id, { id: m.id, passed: 0, defects: 0 }]));
  let defects = 0;
  for (let i = 0; i < config.parts; i++) {
    const route: string[] = [];
    for (const stage of config.stages) {
      const habit = route.length > 0 ? config.follow[route[route.length - 1]] : undefined;
      let chosen = stage.machines[stage.machines.length - 1].id;
      if (habit && stage.machines.some((m) => habit[m.id] !== undefined)) {
        let u = rng.next();
        for (const m of stage.machines) {
          u -= habit[m.id] ?? 0;
          if (u < 0) {
            chosen = m.id;
            break;
          }
        }
      } else chosen = stage.machines[rng.int(stage.machines.length)].id;
      route.push(chosen);
    }
    const sick = route.includes(config.culprit) && !repaired.includes(config.culprit);
    const defect = rng.chance(sick ? config.faultRate : config.baseRate);
    if (defect) defects++;
    for (const id of route) {
      const t = tally.get(id)!;
      t.passed++;
      if (defect) t.defects++;
    }
  }
  return { n: config.parts, defects, rate: pct(defects, config.parts), machines: [...tally.values()].map((t) => ({ ...t, rate: pct(t.defects, t.passed) })) };
}

export interface TraceRun {
  /** 这一批之前刚检修的设备 */
  repaired: string;
  batch: BatchTally;
  /** 和上一批比，缺陷件是不是少了一半以上（上一批的缺陷已经降下来之后，再少几件不算） */
  dropped: boolean;
}

export interface TraceInfo {
  original: BatchTally;
  runs: TraceRun[];
  cause: string | null;
  /** 点名的设备检修之后，缺陷确实降下来了 */
  verified: boolean;
}

/** 依次检修 repairs 里的设备，每检修一台重新生产一批 */
export function investigate(config: TraceConfig, repairs: readonly string[], cause: string | null): TraceInfo {
  const original = produceBatch(config, [], 0);
  const runs: TraceRun[] = [];
  let before = original;
  repairs.forEach((id, i) => {
    const batch = produceBatch(config, repairs.slice(0, i + 1), i + 1);
    // 上一批还处在“有问题”的水平（缺陷件超过最初那一批的一半），这一批又少了一半以上，才算降下来了
    runs.push({ repaired: id, batch, dropped: before.defects * 2 > original.defects && batch.defects * 2 <= before.defects });
    before = batch;
  });
  return { original, runs, cause, verified: cause !== null && runs.some((r) => r.repaired === cause && r.dropped) };
}
