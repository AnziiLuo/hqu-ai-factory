/**
 * 探索脚本：在选定的数据规模下，为每一关挑通关门槛。
 * 对每个候选门槛，报告“参考解达标”和“陷阱线不达标”的种子比例。
 * 用法：npx tsx tools/explore-thresholds.ts [种子数]
 */
import {
  buildQualityDatasets,
  createRng,
  DEFAULT_QUALITY_OPTIONS,
  fitLine,
  lineBuilder,
  predGate,
  resolveBatch,
  runLine,
  sensors,
  type Batch,
  type DatasetMap,
  type LineNode,
  type LineRules,
  type RunResult,
} from '../src/core';

const RULES: LineRules = {
  palette: [
    { type: 'sensor' },
    { type: 'gate' },
    { type: 'learner' },
    { type: 'band' },
    { type: 'bin', params: { sink: 'ship' } },
    { type: 'bin', params: { sink: 'scrap' } },
    { type: 'bin', params: { sink: 'review' } },
  ],
};

const share = (xs: boolean[]) => xs.filter(Boolean).length / Math.max(1, xs.length);
const pct = (x: number) => `${(100 * x).toFixed(0)}%`.padStart(4);

const learner = (readings: string[], depth: number): LineNode => {
  const b = lineBuilder();
  return sensors(b, readings, b.learner(depth, predGate(b)))!;
};
const learnerBand = (readings: string[], depth: number, low: number, high: number): LineNode => {
  const b = lineBuilder();
  return sensors(b, readings, b.learner(depth, b.band(low, high, b.bin('ship'), b.bin('review'), b.bin('scrap'))))!;
};
const twoGates = (): LineNode => {
  const b = lineBuilder();
  return b.sensor(
    'crack',
    b.gate('crack', '>', 0.8, b.bin('scrap'), b.sensor('round', b.gate('round', '>', 0.05, b.bin('scrap'), b.bin('ship')))),
  );
};
const crackGate = (): LineNode => {
  const b = lineBuilder();
  return b.sensor('crack', b.gate('crack', '>', 0.8, b.bin('scrap'), b.bin('ship')));
};
const trayOnly = (): LineNode => {
  const b = lineBuilder();
  return b.sensor('tray', b.gate('tray', '=', '灰', b.bin('scrap'), b.bin('ship')));
};
const manualReview = (cm: number, rm: number): LineNode => {
  const b = lineBuilder();
  const roundPart = b.sensor(
    'round',
    b.gate('round', '>', +(0.05 + rm).toFixed(4), b.bin('scrap'), b.gate('round', '>', +(0.05 - rm).toFixed(4), b.bin('review'), b.bin('ship'))),
  );
  return b.sensor(
    'crack',
    b.gate('crack', '>', +(0.8 + cm).toFixed(4), b.bin('scrap'), b.gate('crack', '>', +(0.8 - cm).toFixed(4), b.bin('review'), roundPart)),
  );
};

const fit = (line: LineNode, train: Batch, seed: number) => fitLine(RULES, line, train, createRng(seed)).root;
const pools = (ds: DatasetMap, file: string) => [1, 2, 3].map((k) => resolveBatch(ds, `${file}#test${k}`, 'test'));
const run = (line: LineNode | null, b: Batch) => runLine(RULES, line, b);

type Check = (r: RunResult) => boolean;
const mf = (m: number, f: number): Check => (r) => r.status === 'ok' && r.summary.fn <= m && r.summary.fp <= f;
const errs = (e: number): Check => (r) => r.status === 'ok' && r.summary.fn + r.summary.fp <= e;
const mfr = (m: number, f: number, cap: number): Check => (r) =>
  r.status === 'ok' && r.summary.fn <= m && r.summary.fp <= f && r.summary.reviewed <= cap;

const seeds = Number(process.argv[2] ?? 300);
const rows = new Map<string, boolean[]>();
const push = (key: string, v: boolean) => {
  if (!rows.has(key)) rows.set(key, []);
  rows.get(key)!.push(v);
};

for (let seed = 1; seed <= seeds; seed++) {
  const ds = buildQualityDatasets(seed, DEFAULT_QUALITY_OPTIONS);
  const crackPools = pools(ds, 'quality-crack');
  const oldTrain = resolveBatch(ds, 'quality-old#train', 'train');
  const oldPools = pools(ds, 'quality-old');
  const arrival = resolveBatch(ds, 'quality-new#arrival', 'extra');
  const newPools = pools(ds, 'quality-new');
  const bigTrain = resolveBatch(ds, 'quality-big#train', 'train');
  const night = resolveBatch(ds, 'quality-big#night', 'train');
  const bigVal = resolveBatch(ds, 'quality-big#val', 'val');
  const bigPools = pools(ds, 'quality-big');

  // Q02
  for (const [m, f] of [[2, 2], [2, 3], [3, 3]] as const) {
    push(`Q02 漏≤${m} 错≤${f}｜裂纹闸门三批都达标`, crackPools.every((p) => mf(m, f)(run(crackGate(), p))));
  }

  // Q03、Q04、Q05：精细度锁定为 2
  const all = fit(learner(['crack', 'round', 'tray'], 2), oldTrain, seed);
  const two = fit(learner(['crack', 'round'], 2), oldTrain, seed);
  for (const [m, f] of [[3, 3], [3, 4], [4, 4]] as const) {
    const ok = mf(m, f);
    push(`Q03 漏≤${m} 错≤${f}｜两道闸门三批都达标`, oldPools.every((p) => ok(run(twoGates(), p))));
    push(`Q03 漏≤${m} 错≤${f}｜只看托盘三批都达标`, oldPools.every((p) => ok(run(trayOnly(), p))));
    push(`Q04 漏≤${m} 错≤${f}｜三台传感器的学习机三批都达标`, oldPools.every((p) => ok(run(all, p))));
    push(`Q04 漏≤${m} 错≤${f}｜两台传感器的学习机三批都达标`, oldPools.every((p) => ok(run(two, p))));
    push(`Q05 漏≤${m} 错≤${f}｜陷阱线在新到批次不达标`, !ok(run(all, arrival)));
    push(`Q05 漏≤${m} 错≤${f}｜陷阱线三个验收批都不达标`, newPools.every((p) => !ok(run(all, p))));
    push(`Q05 漏≤${m} 错≤${f}｜拆掉颜色仪后三批都达标`, newPools.every((p) => ok(run(two, p))));
    push(`Q05 漏≤${m} 错≤${f}｜拆掉颜色仪后在新到批次达标`, ok(run(two, arrival)));
  }

  // Q06、Q07：夜班记录，四台传感器
  const four = ['crack', 'round', 'rough', 'weight'];
  const shallow = fit(learner(four, 2), night, seed);
  const deep = fit(learner(four, 8), night, seed);
  const e = (line: LineNode | null, b: Batch) => {
    const r = run(line, b);
    return r.summary.fn + r.summary.fp;
  };
  push('Q06 深树试产批接近全对（≥97%）', e(deep, night) <= night.items.length * 0.03);
  for (const gap of [3, 4, 5, 6]) push(`Q06 抽检批上深树比浅树多错≥${gap}`, e(deep, bigVal) - e(shallow, bigVal) >= gap);
  for (const limit of [6, 8, 10, 12]) {
    push(`Q06 判错≤${limit}｜浅树三批都达标`, bigPools.every((p) => errs(limit)(run(shallow, p))));
    push(`Q06 判错≤${limit}｜深树三批都不达标`, bigPools.every((p) => !errs(limit)(run(deep, p))));
    push(`Q06 判错≤${limit}｜深树第一批不达标`, !errs(limit)(run(deep, bigPools[0])));
  }

  // Q08、Q09：大订单
  const hard = fit(learner(['crack', 'round'], 2), bigTrain, seed);
  for (const [m, f, cap] of [[1, 1, 24], [1, 2, 24], [1, 2, 20], [2, 2, 20], [2, 2, 16], [2, 3, 16]] as const) {
    const ok = mfr(m, f, cap);
    const tag = `Q08 漏≤${m} 错≤${f} 复核≤${cap}`;
    push(`${tag}｜硬判定的学习机第一批不达标`, !ok(run(hard, bigPools[0])));
    push(`${tag}｜硬判定的学习机三批都不达标`, bigPools.every((p) => !ok(run(hard, p))));
    for (const [lo, hi] of [[0.1, 0.9], [0.05, 0.95], [0.03, 0.97]] as const) {
      const band = fit(learnerBand(['crack', 'round'], 2, lo, hi), bigTrain, seed);
      push(`${tag}｜三段闸门 ${lo}—${hi} 三批都达标`, bigPools.every((p) => ok(run(band, p))));
    }
    for (const [cm, rm] of [[0.06, 0.005], [0.08, 0.006], [0.1, 0.008]] as const) {
      push(`${tag}｜手工复核 ±${cm}/±${rm} 三批都达标`, bigPools.every((p) => ok(run(manualReview(cm, rm), p))));
    }
  }
}

console.log(`${seeds} 个种子。数据规模：试产批 ${DEFAULT_QUALITY_OPTIONS.sizes.train}，普通验收批 ${DEFAULT_QUALITY_OPTIONS.sizes.test}，大订单每批 ${DEFAULT_QUALITY_OPTIONS.sizes.big}。`);
let last = '';
for (const [key, xs] of rows) {
  const group = key.slice(0, 3);
  if (group !== last) console.log('');
  last = group;
  console.log(`${pct(share(xs))}  ${key}`);
}
