/**
 * 探索脚本（临时）：对比几个候选种子，挑一个现象最清楚的。
 * 用法：npx tsx tools/explore-cherry.ts 15 37 46 ...
 */
import {
  buildQualityDatasets,
  cherryPickForLevel,
  createRng,
  DEFAULT_QUALITY_OPTIONS,
  fitLine,
  judgeByReadings,
  levelBatches,
  lineBuilder,
  predGate,
  resolveBatch,
  runLine,
  sensors,
  type Batch,
  type LineNode,
  type LineRules,
} from '../src/core';
import { loadLevels } from './lib';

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

const levels = loadLevels();
const q07 = levels.find((l) => l.id === 'Q07')!;
const seeds = process.argv.slice(2).map(Number);

for (const seed of seeds) {
  const ds = buildQualityDatasets(seed, DEFAULT_QUALITY_OPTIONS);
  const errs = (line: LineNode | null, b: Batch) => {
    const r = runLine(RULES, line, b);
    return `${r.summary.fn}+${r.summary.fp}`;
  };
  const total = (line: LineNode | null, b: Batch) => {
    const r = runLine(RULES, line, b);
    return r.summary.fn + r.summary.fp;
  };
  const fit = (readings: string[], depth: number, train: Batch) => {
    const b = lineBuilder();
    return fitLine(RULES, sensors(b, readings, b.learner(depth, predGate(b))), train, createRng(seed)).root;
  };

  console.log(`\n===== 种子 ${seed} =====`);

  const sort = resolveBatch(ds, 'quality-first#sort', 'extra');
  const mismatched = sort.items.filter((p) => judgeByReadings(p) !== p.label);
  console.log(
    `Q01：${sort.items.length} 件，其中缺陷 ${sort.items.filter((p) => p.label === 1).length} 件，读数与真实不一致 ${mismatched.length} 件（${mismatched
      .map((p) => `${p.id} 裂纹${p.raw.crack}/真${p.truth?.crack} 圆度${p.raw.round}/真${p.truth?.round}`)
      .join('；')}）`,
  );

  const oldTrain = resolveBatch(ds, 'quality-old#train', 'train');
  const arrival = resolveBatch(ds, 'quality-new#arrival', 'extra');
  const newTest = resolveBatch(ds, 'quality-new#test1', 'test');
  const oldTest = resolveBatch(ds, 'quality-old#test1', 'test');
  const tray = fit(['crack', 'round', 'tray'], 2, oldTrain);
  const two = fit(['crack', 'round'], 2, oldTrain);
  console.log(
    `Q04/Q05（漏放+错杀，共 40 件）：带颜色仪 旧批次 ${errs(tray, oldTest)}，新到货 ${errs(tray, arrival)}，新验收 ${errs(tray, newTest)}｜拆掉颜色仪 新到货 ${errs(
      two,
      arrival,
    )}，新验收 ${errs(two, newTest)}`,
  );

  const night = resolveBatch(ds, 'quality-big#night', 'train');
  const val = resolveBatch(ds, 'quality-big#val', 'val');
  const bigTest = resolveBatch(ds, 'quality-big#test1', 'test');
  const four = ['crack', 'round', 'rough', 'weight'];
  const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => {
    const line = fit(four, d, night);
    return `${d}:${total(line, night)}/${total(line, val)}/${total(line, bigTest)}`;
  });
  console.log(`Q06 四台传感器（精细度:试产/抽检/验收 的错件数）：${rows.join('  ')}`);
  const rows2 = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => {
    const line = fit(['crack', 'round'], d, night);
    return `${d}:${total(line, night)}/${total(line, val)}/${total(line, bigTest)}`;
  });
  console.log(`Q07 两台传感器（精细度:试产/抽检/验收 的错件数）：${rows2.join('  ')}`);

  const cp = cherryPickForLevel(q07, levelBatches(q07, ds))!;
  const sorted = cp.onPicking.slice().sort((a, b) => a - b);
  console.log(
    `Q07 演示：${cp.onPicking.length} 个方案在验收批上错 ${sorted[0]}—${sorted[sorted.length - 1]} 件（中位数 ${sorted[Math.floor(sorted.length / 2)]}）；挑出的错 ${
      cp.onPicking[cp.best]
    } 件，在两个新批次上错 ${cp.bestOnFresh.join('、')} 件；全部方案在新批次平均错 ${cp.averageOnFresh.toFixed(1)} 件`,
  );

  const bigTrain = resolveBatch(ds, 'quality-big#train', 'train');
  const band = (lo: number, hi: number) => {
    const b = lineBuilder();
    return fitLine(
      RULES,
      sensors(b, ['crack', 'round'], b.learner(2, b.band(lo, hi, b.bin('ship'), b.bin('review'), b.bin('scrap')))),
      bigTrain,
      createRng(seed),
    ).root;
  };
  const show = (line: LineNode | null, b: Batch) => {
    const r = runLine(RULES, line, b);
    return `漏${r.summary.fn} 错${r.summary.fp} 复${r.summary.reviewed}`;
  };
  console.log(
    `Q08：起始线 抽检 ${show(band(0.5, 0.5), val)}，验收 ${show(band(0.5, 0.5), bigTest)}｜0.2—0.8 验收 ${show(band(0.2, 0.8), bigTest)}｜0.02—0.98 验收 ${show(
      band(0.02, 0.98),
      bigTest,
    )}｜0.001—0.999 验收 ${show(band(0.001, 0.999), bigTest)}`,
  );
}
