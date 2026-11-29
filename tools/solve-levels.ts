/**
 * 枚举解法，给出每一关三项评级的参考线。
 *
 * 做法：在关卡的元件栏和限制范围内搜索生产线——
 *   手工闸门（一道或两道，阈值取自试产批的分布和预置生产线）、
 *   学习机（各种传感器组合 × 各档精细度）、
 *   学习机加三段闸门（各组阈值）、
 *   手工闸门加复核段。
 * 每条线要在所有验收批上都通关才算数，指标取各批中最差的一次，
 * 这样参考线在学生遇到的任何一个验收批上都达得到。
 *
 * 参考线的规则（由工具算出，不手填）：
 *   把通关的生产线在某项指标上取到的不同数值从小到大排列，
 *   “优秀”取最小值，“良好”取排在四成位置的值。
 *   某一项只有一种取值时，说明它在本关没有选择余地，不设参考线。
 * 搜索不保证找到最优，所以“优秀”是“已知能达到的最好值”。
 *
 * 用法：
 *   npx tsx tools/solve-levels.ts            打印各关的结果
 *   npx tsx tools/solve-levels.ts Q03        只算一关
 *   npx tsx tools/solve-levels.ts --write    写入 src/content/benchmarks.json
 */
import {
  CRACK_LIMIT,
  judge,
  levelBatches,
  lineBuilder,
  metricValue,
  predGate,
  presetFromNode,
  ROUND_LIMIT,
  roundTo,
  runLine,
  sensors,
  walk,
  type Level,
  type LevelBatches,
  type LineNode,
} from '../src/core';
import {
  BENCHMARK_PATH,
  hasFlag,
  loadBenchmarks,
  loadDatasets,
  loadLevels,
  saveJson,
  type BenchmarkEntry,
  type BenchmarkFile,
  type RatingDim,
} from './lib';

/** 不参加评级的关卡：第 2 关是纯教学关 */
const UNRATED = new Set(['Q02']);

function metricsFor(level: Level): Record<RatingDim, string> {
  // 有复核费和损失的关卡，成本看总成本；其余只看元件费
  const hasRunningCost = !!level.costs?.reviewPerItem;
  return { quality: 'errors', cost: hasRunningCost ? 'totalCost' : 'elementCost', simplicity: 'elementCount' };
}

interface Candidate {
  line: LineNode;
  fit: boolean;
}

function subsets<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let mask = 1; mask < 1 << items.length; mask++) out.push(items.filter((_, i) => mask & (1 << i)));
  return out;
}

const unique = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

function* candidates(level: Level, batches: LevelBatches): Generator<Candidate> {
  const specs = (batches.train ?? batches.test[0]).readings;
  const available = level.palette.filter((e) => e.type === 'sensor').map((e) => String(e.params?.reading));
  const numeric = available.filter((r) => specs[r]?.kind === 'number');
  const category = available.filter((r) => specs[r]?.kind === 'category' && !specs[r]?.postHoc);
  const has = (type: string) => level.palette.some((e) => e.type === type);
  const hasBin = (sink: string) => level.palette.some((e) => e.type === 'bin' && e.params?.sink === sink);
  const learnerEntry = level.palette.find((e) => e.type === 'learner');

  // 手工闸门的候选阈值：试产批 10%—90% 分位之间均匀取 17 个，再加上预置生产线里出现过的阈值
  const grid: Record<string, number[]> = {};
  const source = batches.train ?? batches.test[0];
  for (const r of numeric) {
    const values = source.items.map((i) => i.raw[r]).filter((v): v is number => typeof v === 'number');
    values.sort((a, b) => a - b);
    const lo = values[Math.floor(0.1 * (values.length - 1))];
    const hi = values[Math.floor(0.9 * (values.length - 1))];
    const digits = (specs[r].digits ?? 2) + 1;
    const points = Array.from({ length: 17 }, (_, i) => roundTo(lo + ((hi - lo) * i) / 16, digits));
    for (const root of Object.values(level.lines)) {
      for (const { node } of walk(root)) {
        if (node.type === 'gate' && node.params.reading === r && typeof node.params.threshold === 'number') {
          points.push(node.params.threshold);
        }
      }
    }
    grid[r] = unique(points);
  }

  if (has('gate')) {
    for (const r of numeric) {
      for (const t of grid[r]) {
        const b = lineBuilder();
        yield { line: b.sensor(r, b.gate(r, '>', t, b.bin('scrap'), b.bin('ship'))), fit: false };
      }
    }
    for (const r of category) {
      for (const v of specs[r].values ?? []) {
        const b = lineBuilder();
        yield { line: b.sensor(r, b.gate(r, '=', v, b.bin('scrap'), b.bin('ship'))), fit: false };
      }
    }
    for (const a of numeric) {
      for (const c of numeric) {
        if (a === c) continue;
        for (const ta of grid[a]) {
          for (const tc of grid[c]) {
            const b = lineBuilder();
            const tail = b.sensor(c, b.gate(c, '>', tc, b.bin('scrap'), b.bin('ship')));
            yield { line: b.sensor(a, b.gate(a, '>', ta, b.bin('scrap'), tail)), fit: false };
          }
        }
      }
    }
  }

  if (learnerEntry) {
    const locked = learnerEntry.locked?.includes('maxDepth') ? Number(learnerEntry.params?.maxDepth) : null;
    const depths = locked ? [locked] : [1, 2, 3, 4, 5, 6, 7, 8];
    const usable = available.filter((r) => !specs[r]?.postHoc);
    for (const subset of subsets(usable)) {
      for (const depth of depths) {
        const b = lineBuilder();
        yield { line: sensors(b, subset, b.learner(depth, predGate(b)))!, fit: true };
        if (has('band') && hasBin('review')) {
          const cuts = [0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5];
          for (const lo of cuts) {
            for (const hiCut of cuts) {
              const hi = roundTo(1 - hiCut, 2);
              const bb = lineBuilder();
              yield {
                line: sensors(bb, subset, bb.learner(depth, bb.band(lo, hi, bb.bin('ship'), bb.bin('review'), bb.bin('scrap'))))!,
                fit: true,
              };
            }
          }
        }
      }
    }
  }

  // 手工闸门加复核段：在标准判定线两侧各留一段
  if (has('gate') && hasBin('review') && numeric.includes('crack') && numeric.includes('round')) {
    for (const cm of [0.02, 0.04, 0.06, 0.08, 0.1]) {
      for (const rm of [0.002, 0.003, 0.004, 0.005, 0.006, 0.008]) {
        const b = lineBuilder();
        const roundPart = b.sensor(
          'round',
          b.gate(
            'round',
            '>',
            roundTo(ROUND_LIMIT + rm, 4),
            b.bin('scrap'),
            b.gate('round', '>', roundTo(ROUND_LIMIT - rm, 4), b.bin('review'), b.bin('ship')),
          ),
        );
        yield {
          line: b.sensor(
            'crack',
            b.gate(
              'crack',
              '>',
              roundTo(CRACK_LIMIT + cm, 4),
              b.bin('scrap'),
              b.gate('crack', '>', roundTo(CRACK_LIMIT - cm, 4), b.bin('review'), roundPart),
            ),
          ),
          fit: false,
        };
      }
    }
  }
}

export function solveLevel(level: Level, batches: LevelBatches): BenchmarkEntry | null {
  const metrics = metricsFor(level);
  // 评级参考线本身不参与通关判定，这里去掉它，避免旧的参考线影响结果
  const plain: Level = { ...level, rating: undefined };
  const dims: RatingDim[] = ['quality', 'cost', 'simplicity'];
  const values: Record<RatingDim, number[]> = { quality: [], cost: [], simplicity: [] };
  const best: Partial<Record<RatingDim, { value: number; candidate: Candidate }>> = {};
  let searched = 0;
  let passing = 0;

  for (const candidate of candidates(level, batches)) {
    searched++;
    const prepared = presetFromNode(plain, batches, candidate.line, candidate.fit);
    if (prepared.error) continue;
    // 学生可能在任何一个验收批上交付，所以要求每一批都通关，指标取各批中最差的
    const results = batches.test.map((batch) => runLine(plain, prepared.root, batch));
    if (!results.every((r) => judge(plain, r).status === 'pass')) continue;
    passing++;
    for (const dim of dims) {
      const value = Math.max(...results.map((r) => metricValue(metrics[dim], r)));
      values[dim].push(value);
      const current = best[dim];
      if (!current || value < current.value) best[dim] = { value, candidate };
    }
  }
  if (passing === 0) return null;

  const rating: BenchmarkEntry['rating'] = {};
  const witnesses: BenchmarkEntry['witnesses'] = {};
  for (const dim of dims) {
    const distinct = unique(values[dim]);
    // 只有一种取值说明这一项在本关没有选择余地，不设参考线
    if (distinct.length < 2) continue;
    rating[dim] = {
      metric: metrics[dim],
      good: distinct[Math.ceil((distinct.length - 1) * 0.4)],
      excellent: distinct[0],
    };
    witnesses[dim] = best[dim]!.candidate;
  }
  return { rating, witnesses, searched, passing };
}

// ---------- 主流程 ----------

const only = process.argv.slice(2).find((a) => /^[A-Z]\d{2}$/.test(a));
const datasets = loadDatasets();
const file: BenchmarkFile = (hasFlag('write') && only ? loadBenchmarks() : null) ?? {};

for (const level of loadLevels()) {
  if (level.kind !== 'line' || UNRATED.has(level.id) || (only && level.id !== only)) continue;
  const entry = solveLevel(level, levelBatches(level, datasets));
  if (!entry) {
    console.log(`${level.id}  ${level.title}：没有找到通关的生产线`);
    continue;
  }
  file[level.id] = entry;
  const show = (dim: RatingDim, label: string) => {
    const r = entry.rating[dim];
    return r ? `${label} ${r.metric} 良好≤${r.good} 优秀≤${r.excellent}` : `${label} 不设`;
  };
  console.log(
    `${level.id}  ${level.title}：搜索 ${entry.searched} 条，三批都通关 ${entry.passing} 条｜${show('quality', '质量')}｜${show('cost', '成本')}｜${show('simplicity', '简洁')}`,
  );
}

if (hasFlag('write')) {
  saveJson(BENCHMARK_PATH, file);
  console.log(`\n已写入 src/content/benchmarks.json。请再运行一次 npx tsx tools/author-levels.ts，把参考线写进关卡。`);
}
