/**
 * 搜索满足全部关卡契约的数据种子，并报告每条契约的满足比例。
 *
 * 比例应当过半。如果只有极少数种子满足，说明现象太脆弱，
 * 应该调整生成参数或关卡设计，而不是只挑一个凑巧的种子。
 *
 * 用法：
 *   npx tsx tools/screen-seeds.ts                 统计 300 个种子
 *   npx tsx tools/screen-seeds.ts --seeds 1000    统计 1000 个种子
 *   npx tsx tools/screen-seeds.ts --write 17      把 17 号种子的数据集写入 src/content/datasets
 *   npx tsx tools/screen-seeds.ts --write first   写入第一个满足全部条件的种子
 */
import { buildQualityDatasets, checkContract, checkExtensions, DEFAULT_QUALITY_OPTIONS } from '../src/core';
import { argValue, loadLevels, saveDatasets } from './lib';

const total = Number(argValue('seeds') ?? 300);
const write = argValue('write');
const levels = loadLevels().filter((l) => l.kind === 'line');

interface Tally {
  level: string;
  name: string;
  ok: number;
  sample: string;
}

const tallies = new Map<string, Tally>();
const accepted: number[] = [];
const perLevelOk = new Map<string, number>();

for (let seed = 1; seed <= total; seed++) {
  const datasets = buildQualityDatasets(seed, DEFAULT_QUALITY_OPTIONS);
  let allOk = true;
  for (const level of levels) {
    let levelOk = true;
    for (const outcome of [...checkContract(level, datasets), ...checkExtensions(level, datasets)]) {
      const key = `${level.id}/${outcome.name}`;
      const t = tallies.get(key) ?? { level: level.id, name: outcome.name, ok: 0, sample: '' };
      if (outcome.ok) t.ok++;
      else {
        levelOk = false;
        if (!t.sample) t.sample = `种子 ${seed}：${outcome.detail}`;
      }
      tallies.set(key, t);
    }
    if (levelOk) perLevelOk.set(level.id, (perLevelOk.get(level.id) ?? 0) + 1);
    else allOk = false;
  }
  if (allOk) accepted.push(seed);
}

const pct = (n: number) => `${((100 * n) / total).toFixed(0)}%`.padStart(4);
const sizes = DEFAULT_QUALITY_OPTIONS.sizes;

console.log(
  `统计了 ${total} 个种子。测量误差：裂纹 ${DEFAULT_QUALITY_OPTIONS.noise.crack}，圆度 ${DEFAULT_QUALITY_OPTIONS.noise.round}；` +
    `试产批 ${sizes.train} 件，普通验收批 ${sizes.test} 件，大订单每批 ${sizes.big} 件。\n`,
);
console.log('各条契约的满足比例：');
for (const t of tallies.values()) {
  console.log(`  ${pct(t.ok)}  ${t.level}  ${t.name}`);
  if (t.ok < total && t.sample) console.log(`          不满足的例子——${t.sample}`);
}
console.log('\n各关全部条件同时满足的比例：');
for (const level of levels) console.log(`  ${pct(perLevelOk.get(level.id) ?? 0)}  ${level.id}  ${level.title}`);
console.log(`\n全部关卡的条件同时满足的种子：${accepted.length} 个（${pct(accepted.length).trim()}）`);
console.log(`前几个：${accepted.slice(0, 20).join('、') || '无'}`);

if (write) {
  const seed = write === 'first' ? accepted[0] : Number(write);
  if (!seed) {
    console.error('没有可写入的种子。');
    process.exit(1);
  }
  saveDatasets(buildQualityDatasets(seed, DEFAULT_QUALITY_OPTIONS));
  console.log(`\n已把 ${seed} 号种子的数据集写入 src/content/datasets。`);
}
