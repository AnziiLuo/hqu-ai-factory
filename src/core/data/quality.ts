import { createRng, type Rng } from '../rng';
import { roundTo, type Dataset, type DatasetMap, type Item, type ReadingSpec } from './types';

/**
 * 质检线的数据生成器 quality-v1。规则见《设计方案（二）》第 7.1 节：
 * - 标签按真实尺寸确定：裂纹真实长度大于 0.8，或圆度真实偏差大于 0.05，为缺陷。
 * - 传感器读数 = 真实尺寸 + 测量误差。学生和学习机只能看到读数。
 * - 旧批次里托盘颜色与质量高度一致（缺陷件大多来自 2 号工位，2 号工位用灰托盘）。
 * - 新批次的托盘颜色与质量无关。
 * - 已出厂的历史零件带客户复检单；验收批是待出厂的新零件，没有复检单。
 */

export const CRACK_LIMIT = 0.8;
export const ROUND_LIMIT = 0.05;

export interface QualityOptions {
  /** 测量误差的标准差 */
  noise: { crack: number; round: number };
  /** 旧批次：2 号工位和其他工位的缺陷率 */
  oldDefectRate: { station2: number; others: number };
  /** 新批次的缺陷率 */
  newDefectRate: number;
  /** 夜班目检记录里标签录错的比例 */
  nightLabelErrorRate: number;
  sizes: {
    /** 试产批 */
    train: number;
    /** 普通订单的验收批（第 2—5 关） */
    test: number;
    /** 新供应商第一批到货 */
    arrival: number;
    /** 大订单的抽检批和验收批（第 6—9 关） */
    big: number;
    /** 每关准备几个验收批 */
    pools: number;
    /** 第 1 关手动分拣的件数 */
    sort: number;
  };
}

/**
 * 默认参数。数值由 tools/explore-*.ts 的模拟确定：
 * - 试产批 120 件：60 件时学到的阈值不稳，第 4—6 关的现象只在六七成的种子上出现。
 * - 大订单每批 80 件：40 件时判定线附近的零件太少，“只靠闸门硬分不达标”不稳定。
 */
export const DEFAULT_QUALITY_OPTIONS: QualityOptions = {
  noise: { crack: 0.05, round: 0.004 },
  oldDefectRate: { station2: 0.93, others: 0.04 },
  newDefectRate: 0.36,
  nightLabelErrorRate: 0.15,
  sizes: { train: 120, test: 40, arrival: 40, big: 80, pools: 3, sort: 12 },
};

/** old：旧批次；new：新批次；crackOnly：只有裂纹类缺陷的简单批次，第 2 关用 */
export type Supply = 'old' | 'new' | 'crackOnly';

export function qualityReadings(opt: QualityOptions): Record<string, ReadingSpec> {
  return {
    crack: { kind: 'number', name: '裂纹长度', sensor: '裂纹仪', unit: 'mm', noise: opt.noise.crack, digits: 2 },
    round: { kind: 'number', name: '圆度偏差', sensor: '圆度仪', unit: 'mm', noise: opt.noise.round, digits: 3 },
    rough: { kind: 'number', name: '表面粗糙度', sensor: '粗糙度仪', unit: 'μm', digits: 1 },
    weight: { kind: 'number', name: '重量', sensor: '称重台', unit: 'g', digits: 1 },
    tray: { kind: 'category', name: '托盘颜色', sensor: '颜色仪', values: ['灰', '蓝'] },
    station: { kind: 'category', name: '来源工位', sensor: '工位读码器', values: ['1', '2', '3'] },
    recheck: {
      kind: 'category',
      name: '客户复检单',
      sensor: '复检单读取器',
      values: ['合格', '缺陷'],
      postHoc: true,
      missingNote: '复检单是客户收货以后才出具的。验收批是还没出厂的新零件，查不到复检单。',
    },
  };
}

export function makePart(rng: Rng, id: string, supply: Supply, opt: QualityOptions, withRecheck: boolean): Item {
  const station = rng.pick(['1', '2', '3']);
  let defectRate: number;
  let tray: string;
  if (supply === 'old') {
    defectRate = station === '2' ? opt.oldDefectRate.station2 : opt.oldDefectRate.others;
    tray = station === '2' ? '灰' : '蓝';
  } else {
    defectRate = opt.newDefectRate;
    tray = rng.chance(0.5) ? '灰' : '蓝';
  }

  // 缺陷类型：45% 只有裂纹，45% 只有圆度，10% 两者都有
  const defect = rng.chance(defectRate);
  const kind = rng.next();
  const crackBad = defect && (supply === 'crackOnly' || kind < 0.45 || kind >= 0.9);
  const roundBad = defect && supply !== 'crackOnly' && kind >= 0.45;

  // 真实尺寸先舍入，再据此确定标签，保证显示出来的真实尺寸与标签一致
  const crackTrue = roundTo(crackBad ? rng.range(0.801, 1.4) : rng.range(0.2, 0.8), 3);
  const roundTrue = roundTo(roundBad ? rng.range(0.0505, 0.09) : rng.range(0.01, 0.05), 4);
  const label: 0 | 1 = crackTrue > CRACK_LIMIT || roundTrue > ROUND_LIMIT ? 1 : 0;

  const crack = Math.max(0, roundTo(crackTrue + opt.noise.crack * rng.normal(), 2));
  const round = Math.max(0, roundTo(roundTrue + opt.noise.round * rng.normal(), 3));
  const rough = roundTo(rng.range(0.8, 3.2), 1);
  const weight = roundTo(152 + 1.5 * rng.normal(), 1);

  const boundary =
    Math.abs(crack - CRACK_LIMIT) <= opt.noise.crack || Math.abs(round - ROUND_LIMIT) <= opt.noise.round;

  const item: Item = {
    id,
    raw: {
      crack,
      round,
      rough,
      weight,
      tray,
      station,
      recheck: withRecheck ? (label === 1 ? '缺陷' : '合格') : null,
    },
    label,
    truth: { crack: crackTrue, round: roundTrue },
  };
  if (boundary) item.tags = ['boundary'];
  return item;
}

/** 只看读数、按标准判断，会得到什么结论 */
export function judgeByReadings(item: Item): 0 | 1 {
  return Number(item.raw.crack) > CRACK_LIMIT || Number(item.raw.round) > ROUND_LIMIT ? 1 : 0;
}

/**
 * 第 1 关手动分拣用的零件：2 件读数与真实结果不一致的边界件，其余是清楚的件。
 */
function sortingParts(rng: Rng, opt: QualityOptions): Item[] {
  const pool = Array.from({ length: 600 }, (_, i) => makePart(rng.fork(`pool/${i}`), `P${i}`, 'new', opt, false));
  const mismatched = pool.filter((p) => judgeByReadings(p) !== p.label);
  const clear = pool.filter((p) => judgeByReadings(p) === p.label && !p.tags?.includes('boundary'));

  const picks: Item[] = [];
  const hidden = mismatched.find((p) => p.label === 1); // 读数合格，实际是缺陷
  const falseAlarm = mismatched.find((p) => p.label === 0); // 读数超标，实际合格
  if (hidden) picks.push(hidden);
  if (falseAlarm) picks.push(falseAlarm);

  const clearBad = clear.filter((p) => p.label === 1);
  const crackBad = clearBad.filter((p) => (p.truth?.crack ?? 0) > CRACK_LIMIT).slice(0, 2);
  const roundBad = clearBad.filter((p) => !crackBad.includes(p) && (p.truth?.round ?? 0) > ROUND_LIMIT).slice(0, 2);
  picks.push(...crackBad, ...roundBad);

  const clearGood = clear.filter((p) => p.label === 0);
  picks.push(...clearGood.slice(0, Math.max(0, opt.sizes.sort - picks.length)));

  return rng
    .fork('order')
    .shuffle(picks)
    .map((p, i) => ({ ...p, id: `S${String(i + 1).padStart(2, '0')}` }));
}

/**
 * 夜班目检记录：把一部分标签记错。真实尺寸不变，被记错的零件带 'mislabeled' 标记。
 * 记错的件数固定为“件数 × 比例”四舍五入，不随种子波动。
 */
export function withLabelErrors(items: Item[], rate: number, rng: Rng): Item[] {
  const count = Math.round(items.length * rate);
  const wrong = new Set(rng.shuffle(items.map((_, i) => i)).slice(0, count));
  return items.map((item, i) =>
    wrong.has(i)
      ? { ...item, label: item.label === 1 ? 0 : 1, tags: [...(item.tags ?? []), 'mislabeled'] }
      : item,
  );
}

/** 生成质检线九关用到的全部数据集 */
export function buildQualityDatasets(
  seed: number | string,
  opt: QualityOptions = DEFAULT_QUALITY_OPTIONS,
): DatasetMap {
  const rng = createRng(`quality-v1/${seed}`);
  const readings = qualityReadings(opt);
  const generator = { name: 'quality-v1', seed, params: { ...opt } as Record<string, unknown> };

  const make = (stream: string, prefix: string, n: number, supply: Supply, recheck: boolean): Item[] =>
    Array.from({ length: n }, (_, i) =>
      makePart(rng.fork(`${stream}/${i}`), `${prefix}${String(i + 1).padStart(3, '0')}`, supply, opt, recheck),
    );

  const pools = (stream: string, supply: Supply, size = opt.sizes.test): Record<string, Item[]> => {
    const out: Record<string, Item[]> = {};
    for (let k = 1; k <= opt.sizes.pools; k++) {
      out[`test${k}`] = make(`${stream}/test${k}`, `A${k}-`, size, supply, false);
    }
    return out;
  };

  const dataset = (id: string, batches: Record<string, Item[]>): Dataset => ({ id, generator, readings, batches });

  return {
    'quality-first': dataset('quality-first', { sort: sortingParts(rng.fork('first'), opt) }),
    // 只有裂纹问题的来料。第 2 关用。
    'quality-crack': dataset('quality-crack', {
      train: make('crack/train', 'T', opt.sizes.train, 'crackOnly', true),
      ...pools('crack', 'crackOnly'),
    }),
    // 旧供应商：托盘颜色与质量高度一致。第 3、4 关用，第 5 关的学习机也在它上面训练。
    'quality-old': dataset('quality-old', {
      train: make('old/train', 'T', opt.sizes.train, 'old', true),
      ...pools('old', 'old'),
    }),
    // 新供应商的第一批货：托盘颜色与质量无关。第 5 关用。
    'quality-new': dataset('quality-new', {
      arrival: make('new/arrival', 'R', opt.sizes.arrival, 'new', true),
      ...pools('new', 'new'),
    }),
    // 新供应商的大订单：每批件数更多。第 6—9 关用。
    'quality-big': dataset('quality-big', {
      train: make('big/train', 'T', opt.sizes.train, 'new', true),
      // 夜班目检记录：零件是另一批，标签有一部分记错。第 6、7 关的试产批。
      night: withLabelErrors(
        make('big/night', 'N', opt.sizes.train, 'new', true),
        opt.nightLabelErrorRate,
        rng.fork('big/night/errors'),
      ),
      val: make('big/val', 'V', opt.sizes.big, 'new', true),
      ...pools('big', 'new', opt.sizes.big),
    }),
  };
}
