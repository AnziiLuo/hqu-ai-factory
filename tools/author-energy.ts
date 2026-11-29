/**
 * 生成能源站七关（E01—E07）的关卡 JSON 和能源站的术语表。
 * 班次数据由 core/energy/data.ts 的生成器按种子产生，写进关卡 JSON；通关门槛和评级参考线按参考方案的实际结果算出来，不手填。
 * 每一关逐个种子去试，取第一个让契约全部成立的，并报告前 100 个种子里成立的比例。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以文字和数值的调整请改这里。
 *
 * 用法：npx tsx tools/author-energy.ts
 */
import { join } from 'node:path';
import {
  checkEnergyContract,
  createRng,
  energyTasks,
  makeShifts,
  meanPower,
  parseEnergyLevel,
  runEnergy,
  type EnergyLevelInput,
  type EnergyPlan,
  type EnergyResult,
  type Shift,
} from '../src/core';
import { ceil1, pickSeed, round1 } from './author-kit';
import { glossaryClashes, LEVEL_DIR, ROOT, saveJson, type Glossary } from './lib';

const LAB = '线性回归与梯度下降';

const READINGS = {
  load: { name: '负载', meter: '负载表', unit: '%' },
  speed: { name: '转速', meter: '转速表', unit: '转/分' },
  temp: { name: '环境温度', meter: '温度计', unit: '℃' },
  crew: { name: '班组编号', meter: '班组牌' },
};

const WEEKS = { train: '上周的班次', test: '下周的班次' };
const NOISE = 8;

const rngOf = (seed: number, id: string) => createRng(`energy-${seed}`).fork(id);

/** 在一份还没定门槛的关卡上运行一份方案 */
function probe(draft: EnergyLevelInput, plan: EnergyPlan, taskId = 'main'): EnergyResult {
  const level = parseEnergyLevel(draft);
  const task = energyTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`${draft.id} 没有订单 ${taskId}`);
  return runEnergy(task, plan);
}

const weekOf = (seed: number, id: string, speed?: [number, number], train = 16) => {
  const rng = rngOf(seed, id);
  return {
    train: makeShifts(rng.fork('train'), { n: train, prefix: 'a', load: [20, 100], speed, noise: NOISE }),
    test: makeShifts(rng.fork('test'), { n: 12, prefix: 'b', load: [20, 100], speed, noise: NOISE }),
  };
};

/** 历史班次的平均功率，取到旋钮的一格（5 千瓦） */
const meanOnGrid = (train: Shift[]) => Math.round(meanPower(train) / 5) * 5;

// ---------- 第 1 关 ----------

const E01 = (seed: number): EnergyLevelInput => {
  const data = weekOf(seed, 'E01');
  const mean = meanOnGrid(data.train);
  const draft: EnergyLevelInput = {
    id: 'E01',
    version: 1,
    kind: 'energy',
    workshop: 'energy',
    title: '先报个数',
    intro: [
      '能源站每个班次开工前，要向电站预订这个班次的用电功率。订少了会跳闸，整条线停产；订多了，多出来的白白付费。',
      '你手上只有上周 16 个班次的实际功率。先用最笨的办法：所有班次订同一个数。',
    ],
    order: ['所有班次只能订同一个数。', ''],
    hints: [
      '拖动预订线，看“平均偏差”怎么变：线放得太高或太低，它都会变大。',
      '线放在这些柱子的中间位置时，偏差最小。',
      `把预订线放在上周各班次功率的平均数附近（大约 ${mean} 千瓦），再送检。`,
    ],
    debrief: [
      '你刚才做的是“数值预测”：要报的不是“合格还是缺陷”，而是一个数。这类问题叫“回归”。',
      '预估和实际差多少，叫“偏差”（误差）。把每个班次的偏差取绝对值再平均，就是“平均偏差”，术语叫 MAE。',
      '不管什么情况都报同一个数，是最简单的预估办法，叫“基线”。后面每做出一个新的预估器，都要回头和它比：比只报平均数好多少。',
      '只报一个数，偏差降不下去，因为各班次的功率本来就差得很远。要报得更准，得知道每个班次有什么不同。',
    ],
    terms: ['regression', 'prediction-error', 'mean-baseline', 'mae'],
    tags: ['regression', 'baseline'],
    labs: [LAB],
    mode: 'constant',
    data,
    sliders: { value: { min: 150, max: 450, step: 5 } },
    readings: READINGS,
    batchNames: WEEKS,
    plans: { mean: { value: mean }, low: { value: mean - 60 }, high: { value: mean + 60 }, bottom: { value: 150 } },
    start: { plan: 'bottom' },
    ratingNames: { quality: '偏差' },
  };
  const m = Math.ceil(probe(draft, { value: mean }).test.stats.mae);
  return {
    ...draft,
    order: ['所有班次只能订同一个数。', `下周 12 个班次，平均偏差不超过 ${m + 6} 千瓦。`],
    pass: [{ type: 'maxMae', value: m + 6 }],
    rating: { quality: { metric: 'mae', good: m + 3, excellent: m + 1 } },
    contract: [
      { name: '订上周的平均数：通过，偏差评为优秀', plan: 'mean', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '订得太低，偏差太大', plan: 'low', expect: { pass: false, violates: ['maxMae'] } },
      { name: '订得太高，偏差也太大', plan: 'high', expect: { pass: false, violates: ['maxMae'] } },
      { name: '只报一个数，平均偏差至少 30 千瓦', plan: 'mean', expectMetric: { mae: { min: 30 } } },
      { name: '订上周的平均数时，上周的 R² 是 0 左右', plan: 'mean', expectMetric: { trainR2: { min: -0.01, max: 0.01 } } },
    ],
  };
};

// ---------- 第 2 关 ----------

const LINE_SLIDERS = { slope: { min: 0, max: 5, step: 0.1 }, intercept: { min: 0, max: 400, step: 5 } };

const E02 = (seed: number): EnergyLevelInput => {
  const data = weekOf(seed, 'E02');
  const mean = meanOnGrid(data.train);
  const draft: EnergyLevelInput = {
    id: 'E02',
    version: 1,
    kind: 'energy',
    workshop: 'energy',
    title: '拉一条线',
    intro: [
      '预估器到货了。它能在开工前读到这个班次计划的负载（设备出力的百分之几）。',
      '负载高的班次用电多。把这层关系告诉预估器：在图上拉一条线，它就按这条线给每个班次报数。',
    ],
    order: ['装上负载表，调好预估器的两个旋钮。', ''],
    hints: [
      '图上横着是负载，竖着是功率。点是上周各班次的实际功率，线是预估器报的数，点到线的竖直距离就是这个班次的偏差。',
      '“每 1% 负载多订几千瓦”决定线有多陡；“负载为 0 时订多少”把整条线抬高或压低。先让线和点的走向一样陡，再上下挪。',
      '试试每 1% 负载多订 2.4 千瓦、负载为 0 时订 150 千瓦，再送检。',
    ],
    debrief: [
      '预估功率 = 截距 + 斜率 × 负载。这种“读数乘以一个数，再加一个数”的预估器叫“线性模型”。',
      '斜率和截距是模型的“参数”。模型的样子（一条直线）是你定的，参数取多少决定这条线具体在哪儿。',
      '每个班次的实际功率减去预估功率，叫“残差”。线拉得好，残差就小，而且有正有负、不成规律。',
      '同样是报数，知道了负载，平均偏差从几十千瓦降到了几千瓦。多出来的这个读数，就是上一关缺的东西。',
    ],
    terms: ['linear-model', 'parameter', 'residual'],
    tags: ['regression', 'linear-model'],
    labs: [LAB],
    mode: 'line',
    data,
    sliders: LINE_SLIDERS,
    readings: READINGS,
    batchNames: WEEKS,
    plans: {
      flat: { slope: 0, intercept: mean },
      reference: { slope: 2.4, intercept: 150 },
      steep: { slope: 4, intercept: 150 },
      shifted: { slope: 2.4, intercept: 190 },
    },
    start: { plan: 'flat' },
    ratingNames: { quality: '偏差' },
  };
  const m = Math.ceil(probe(draft, draft.plans!.reference).test.stats.mae);
  return {
    ...draft,
    order: ['装上负载表，调好预估器的两个旋钮。', `下周 12 个班次，平均偏差不超过 ${m + 6} 千瓦。`],
    pass: [{ type: 'maxMae', value: m + 6 }],
    rating: { quality: { metric: 'mae', good: m + 3, excellent: m + 1 } },
    contract: [
      { name: '斜率 2.4、截距 150：通过，偏差评为优秀', plan: 'reference', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '水平线（只报平均数）过不了', plan: 'flat', expect: { pass: false, violates: ['maxMae'] } },
      { name: '线太陡过不了', plan: 'steep', expect: { pass: false, violates: ['maxMae'] } },
      { name: '陡度对了、整体高出 40 千瓦也过不了', plan: 'shifted', expect: { pass: false, violates: ['maxMae'] } },
      { name: '拉对了线，平均偏差比水平线至少小 25 千瓦', compare: { a: 'flat', b: 'reference', metric: 'mae', aMinusB: { min: 25 } } },
    ],
  };
};

// ---------- 第 3 关 ----------

const FIRST_E03 = '先交一条自己拉的线，“一键校准”才能按。';

const E03 = (seed: number): EnergyLevelInput => {
  const data = weekOf(seed, 'E03');
  const mean = meanOnGrid(data.train);
  const draft: EnergyLevelInput = {
    id: 'E03',
    version: 2,
    kind: 'energy',
    workshop: 'energy',
    title: '自动校准',
    intro: [
      '换了一台设备，上一关调好的线不能直接用。预估器这次多了一个按钮：“一键校准”。',
      '进来时预估器还是一条水平线，订的是上周的平均数。师傅的规矩：先自己拉一条线交上来，“一键校准”才能按。按完之后两条线并排放着，比一比谁的更贴。',
    ],
    order: [FIRST_E03, ''],
    hints: [
      '先拖线的两头（或者拧两个旋钮），拉一条你觉得贴的线，点“送检”交上去。过不过都行；交过一次，“一键校准”才能按。',
      '按了“一键校准”之后，你的线还留在图上（灰色的虚线）。看两条线差在哪儿，再看右边的 R²：它说的是“比只报平均数好多少”，水平线是 0，线贴得越好越接近 1。',
      '交过自己的线之后，点“一键校准”，再送检。',
    ],
    debrief: [
      '“一键校准”找的是让“各班次偏差的平方加起来”最小的那条线。这个要它尽量小的数叫“损失函数”，这种找法叫“最小二乘”。',
      '它不是一点一点试出来的：对一条直线，最小二乘有现成的公式，一步就能算出斜率和截距。手调时旋钮一格一格跳，很难正好停在最好的位置。',
      'R² = 1 − 这条线的偏差平方和 ÷ 只报平均数时的偏差平方和。第 1 关你亲手做过“只报平均数”，它就是 R² 的参照物：R² 为 0 是和它一样，为 1 是分毫不差。',
      'R² 是在某一批班次上算出来的。在上周的班次上高，不保证换一批班次还高——所以验收看的是下周。',
    ],
    terms: ['loss-function', 'least-squares', 'r-squared'],
    tags: ['regression', 'least-squares', 'r2'],
    labs: [LAB],
    mode: 'line',
    autofit: true,
    stake: 'line',
    data,
    sliders: LINE_SLIDERS,
    readings: READINGS,
    batchNames: WEEKS,
    plans: {
      mean: { slope: 0, intercept: mean },
      auto: { auto: true },
      rough: { slope: 1.8, intercept: 190 },
    },
    start: { plan: 'mean' },
    ratingNames: { quality: '偏差' },
  };
  const auto = probe(draft, { auto: true }).test.stats;
  const floor = Math.floor(((auto.r2 ?? 0) - 0.03) * 100) / 100;
  return {
    ...draft,
    order: [FIRST_E03, `下周 12 个班次，R² 不低于 ${floor}。`],
    pass: [{ type: 'minR2', value: floor }],
    rating: { quality: { metric: 'mae', good: round1(auto.mae + 2), excellent: round1(auto.mae + 0.5) } },
    contract: [
      { name: '一键校准：通过，偏差评为优秀', plan: 'auto', expect: { pass: true, rating: { quality: 'excellent' } }, expectMetric: { r2: { min: 0.9 } } },
      { name: '只报平均数：下周的 R² 不超过 0.05', plan: 'mean', expect: { pass: false, violates: ['minR2'] }, expectMetric: { r2: { max: 0.05 } } },
      { name: '只报平均数：上周的 R² 正好是 0 左右', plan: 'mean', expectMetric: { trainR2: { min: -0.01, max: 0.01 } } },
      { name: '手调得马虎的线过不了', plan: 'rough', expect: { pass: false, violates: ['minR2'] } },
      { name: '在上周的班次上，一键校准的平均偏差不比马虎的线大', compare: { a: 'auto', b: 'rough', metric: 'trainRmse', aMinusB: { max: 0 } } },
    ],
  };
};

// ---------- 第 4 关 ----------

const E04 = (seed: number): EnergyLevelInput => {
  const data = weekOf(seed, 'E04');
  const draft: EnergyLevelInput = {
    id: 'E04',
    version: 2,
    kind: 'energy',
    workshop: 'energy',
    title: '一步一步调',
    intro: [
      '新来的一批预估器没有“一键校准”，只有一个校准旋钮：每按一下，它自己朝着偏差变小的方向挪一步。',
      '一步挪多大由你定，这叫步长。今天开工前只来得及按 10 下。预估器出厂时斜率和截距都是 0。',
      '车间里画着一道 U 形槽，槽里的小车就是预估器现在的位置：槽底是偏差最小的地方，小车离槽底越远，站得越高。',
    ],
    order: ['选一个步长，最多走 10 步。', ''],
    hints: [
      '选一个步长，一步一步走，看槽里的小车怎么动：是一点点往下挪，一下子下去一大截，还是冲到对面去了？',
      '步长太小，10 步爬不到槽底；步长太大，一步冲过槽底落到对面，再大就越冲越高。槽的高度是“偏差平方的平均数”，订单看的“平均偏差”在右边的看板上：小车越靠近槽底，两个数都越小。',
      '选步长 0.3，走完 10 步，再送检。',
    ],
    debrief: [
      '这种“朝着损失变小的方向一步一步挪”的办法叫“梯度下降”。梯度告诉它往哪边挪、该挪多少；它不知道终点在哪，只知道脚下哪边是下坡。那道槽的高度就是损失，这里用的是偏差平方的平均数。',
      '步长在术语里叫“学习率”。它不是预估器学出来的，是你事先定的。',
      '小车一步比一步低、最后停在槽底，叫“收敛”；越冲越高，叫“发散”。学习率太小收敛得慢，太大就发散。',
      '上一关的最小二乘一步到位，为什么还要学这个？因为模型一复杂（比如后面的神经网络），就没有现成的公式了，只能这样一步一步走。',
    ],
    terms: ['gradient-descent', 'learning-rate', 'convergence'],
    tags: ['regression', 'gradient-descent'],
    labs: [LAB],
    mode: 'descent',
    data,
    descent: { rates: [0.02, 0.1, 0.3, 0.9, 1.1], maxSteps: 10, start: { slope: 0, intercept: 0 } },
    readings: READINGS,
    batchNames: WEEKS,
    plans: {
      tiny: { rate: 0.02, steps: 10 },
      slow: { rate: 0.1, steps: 10 },
      steady: { rate: 0.3, steps: 10 },
      'steady-6': { rate: 0.3, steps: 6 },
      bouncy: { rate: 0.9, steps: 10 },
      wild: { rate: 1.1, steps: 10 },
      'not-started': { rate: 0.3, steps: 0 },
      eleven: { rate: 0.3, steps: 11 },
    },
    start: { plan: 'not-started' },
    ratingNames: { cost: '步数' },
  };
  const limit = Math.ceil(probe(draft, { rate: 0.3, steps: 10 }).train.stats.mae) + 4;
  return {
    ...draft,
    order: ['选一个步长，最多走 10 步。', `把上周班次上的平均偏差降到 ${limit} 千瓦以内。`],
    pass: [{ type: 'maxTrainMae', value: limit }],
    rating: { cost: { metric: 'steps', good: 8, excellent: 6 } },
    contract: [
      { name: '步长 0.3 走 10 步：收敛，通过', plan: 'steady', expect: { pass: true } },
      { name: '步长 0.3 走 6 步就够，步数评为优秀', plan: 'steady-6', expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '步长 0.02 太小，10 步走不到', plan: 'tiny', expect: { pass: false, violates: ['maxTrainMae'] }, expectMetric: { trainMae: { min: 100 } } },
      { name: '步长 0.1 也还差一截', plan: 'slow', expect: { pass: false, violates: ['maxTrainMae'] } },
      { name: '步长 0.9 来回跳，10 步还没稳住', plan: 'bouncy', expect: { pass: false, violates: ['maxTrainMae'] } },
      { name: '步长 1.1 越走越远：比出厂时还差', compare: { a: 'wild', b: 'not-started', metric: 'trainMae', aMinusB: { min: 100 } } },
      { name: '一步没走过不了', plan: 'not-started', expect: { pass: false } },
      { name: '超过 10 步不能运行', plan: 'eleven', expect: { halted: true, issues: ['badSteps'] } },
    ],
  };
};

// ---------- 第 5 关 ----------

const E05 = (seed: number): EnergyLevelInput => {
  const data = weekOf(seed, 'E05', [900, 2100], 20);
  const draft: EnergyLevelInput = {
    id: 'E05',
    version: 1,
    kind: 'energy',
    workshop: 'energy',
    title: '该装哪些表',
    intro: [
      '这条线的设备不光负载在变，转速也在变。只看负载，预估器报不准了。',
      '仓库里有四块表可以装，各有各的价钱。装上之后预估器会自动校准，每块表对应一个系数。',
    ],
    order: ['在预算 9 以内选装仪表。', ''],
    hints: [
      '一块一块地装上、拆下，看“平均偏差”变了多少。变化很小的那块表，就是没有帮上忙。',
      '看“影响”那一栏：这块表的读数从最低变到最高，预估功率会变多少千瓦。不要直接比系数的大小——转速的系数很小，是因为转速的数字本身很大。',
      '装负载表和转速表，其余两块不装，再送检。',
    ],
    debrief: [
      '预估功率 = 截距 + 系数₁ × 负载 + 系数₂ × 转速。用好几个读数一起预估，叫“多元回归”。',
      '环境温度和班组编号与功率没有关系。装上它们，预估器照样会给一个系数，但偏差几乎不变——这样的读数叫“无关特征”，白花钱，还可能把预估带偏。',
      '系数的大小不能直接比。负载在 20 到 100 之间变，转速在 900 到 2100 之间变，单位和范围都不一样，这叫“特征尺度”不同。要比谁影响大，得看读数变动一整个范围时功率变多少。',
      '班组编号是 1、2、3、4，看着是数，其实只是个代号。把代号当成大小来用，本身就不合适。',
    ],
    terms: ['multiple-regression', 'irrelevant-feature', 'feature-scale'],
    tags: ['regression', 'feature-selection'],
    labs: [LAB],
    mode: 'meters',
    data,
    meters: [
      { key: 'load', cost: 4 },
      { key: 'speed', cost: 4 },
      { key: 'temp', cost: 2 },
      { key: 'crew', cost: 1 },
    ],
    budget: 9,
    readings: READINGS,
    batchNames: WEEKS,
    plans: {
      none: { meters: [] },
      'load-only': { meters: ['load'] },
      'speed-only': { meters: ['speed'] },
      'load-speed': { meters: ['load', 'speed'] },
      'load-speed-crew': { meters: ['load', 'speed', 'crew'] },
      'cheap-three': { meters: ['load', 'temp', 'crew'] },
      all: { meters: ['load', 'speed', 'temp', 'crew'] },
    },
    start: { plan: 'load-only' },
    ratingNames: { cost: '仪表花费', simplicity: '仪表数' },
  };
  const limit = Math.ceil(probe(draft, { meters: ['load', 'speed'] }).test.stats.mae) + 4;
  return {
    ...draft,
    order: ['在预算 9 以内选装仪表。', `下周 12 个班次，平均偏差不超过 ${limit} 千瓦。`],
    pass: [{ type: 'maxMae', value: limit }],
    rating: { cost: { metric: 'meterCost', good: 9, excellent: 8 }, simplicity: { metric: 'meterCount', good: 3, excellent: 2 } },
    contract: [
      { name: '负载表加转速表：通过，两项都是优秀', plan: 'load-speed', expect: { pass: true, rating: { cost: 'excellent', simplicity: 'excellent' } } },
      { name: '只装负载表过不了', plan: 'load-only', expect: { pass: false, violates: ['maxMae'] } },
      { name: '只装转速表过不了', plan: 'speed-only', expect: { pass: false, violates: ['maxMae'] } },
      { name: '一块表都不装（只报平均数）过不了', plan: 'none', expect: { pass: false, violates: ['maxMae'] } },
      { name: '负载表配两块便宜的表也过不了', plan: 'cheap-three', expect: { pass: false, violates: ['maxMae'] } },
      { name: '再加一块班组牌也能过，但评级降一档', plan: 'load-speed-crew', expect: { pass: true, rating: { cost: 'good', simplicity: 'good' } } },
      { name: '加不加班组牌，平均偏差相差不到 1.5 千瓦', compare: { a: 'load-speed-crew', b: 'load-speed', metric: 'mae', aMinusB: { min: -1.5, max: 1.5 } } },
      { name: '四块全装超出预算，不能运行', plan: 'all', expect: { halted: true, issues: ['overBudget'] } },
    ],
  };
};

// ---------- 第 6 关 ----------

const MARGIN = { min: 0, max: 60, step: 2 };

const FIRST_E06 = '找出该放到一边的班次（最多 2 个），重新校准。';

const E06 = (seed: number): EnergyLevelInput | null => {
  const data = weekOf(seed, 'E06');
  // 负载最高的那个班次出了事：设备卡滞，功率比正常高出一大截
  const worst = data.train.reduce((a, b) => (b.x.load > a.x.load ? b : a));
  // 班次的名字上不写“设备卡滞”：哪个班次异常，要学生自己找出来
  data.train = data.train.map((s) => (s === worst ? { ...s, power: s.power + 180, tags: ['outlier'] } : s));
  const worstNo = data.train.findIndex((s) => s.id === worst.id) + 1;
  // 最容易被错当成异常的正常班次：负载第二高的那个
  const decoy = data.train.filter((s) => s.id !== worst.id).reduce((a, b) => (b.x.load > a.x.load ? b : a));
  const third = data.train.find((s) => s.id !== worst.id && s.id !== decoy.id)!;

  const draft: EnergyLevelInput = {
    id: 'E06',
    version: 2,
    kind: 'energy',
    workshop: 'energy',
    title: '一次大失误',
    intro: [
      '上周有一个班次设备卡滞，功率比平时高出一大截，当场跳闸停产。预估器是一键校准的，校准时把这个班次也算进去了。值班记录上没写是哪一个班次。',
      '在图上的点或者图下面的开关上点一下，就把这个班次放到一边，校准时不算它；再点一下放回来。最多放 2 个。',
      '结果里有两种偏差的算法：平均偏差，和均方根偏差（偏差先平方、取平均、再开方）。看看放对了、放错了，线和这两个数各怎么变。',
    ],
    order: [FIRST_E06, ''],
    hints: [
      '在图上找离线最远的点，点它（或者点它下面的开关）把它放到一边，看线怎么动：放错了，线还是歪着，偏差降不下来；放对了，线明显落回点里。',
      '放到一边之后，看板上多出“含、不含你放到一边的班次”两行：平均偏差和均方根偏差，哪一个被这个班次拉高得更多？一键校准要让偏差的平方和最小，一个差了一百多千瓦的班次，平方之后顶得上几百个正常的班次，线会被它拽过去。',
      `把负载最高的那个班次（第 ${worstNo} 只开关，${worst.name}）放到一边，别的都放回来，再送检。`,
    ],
    debrief: [
      '偏差先平方、再平均、再开方，叫“均方根偏差”（RMSE）。平方会把大的偏差放得更大，所以一次大失误对 RMSE 的影响远大于对 MAE 的影响。',
      `明显不合常规的记录叫“异常值”。最小二乘用的是平方，所以特别容易被异常值带偏。去掉之前要先弄清原因：${worst.name}那一班是设备卡滞，不是正常用电，所以不该拿来校准。只是离线稍远一点的正常班次不该去掉——你也看到了，去掉它偏差降不下来。`,
      '该看 MAE 还是 RMSE，取决于你怕什么：怕偶尔一次大错，看 RMSE；只关心平常差多少，看 MAE。',
      '订少了跳闸停产，订多了只是多付电费：两个方向的错，代价差得很远，这叫“不对称代价”。这时不该瞄着“偏差最小”，而要故意往代价小的那一边偏——加“安全余量”。',
      '余量加多少，是拿多付的电费换不停产。它是一个要权衡的决定，不是算出来的唯一答案。',
    ],
    terms: ['rmse', 'outlier', 'asymmetric-cost', 'safety-margin'],
    tags: ['regression', 'metrics', 'cost'],
    labs: [LAB],
    mode: 'clean',
    data,
    fixedMeters: ['load'],
    maxExclude: 2,
    readings: READINGS,
    batchNames: WEEKS,
    plans: {
      keep: { drop: false },
      drop: { drop: true },
      'pick-right': { exclude: [worst.id] },
      'pick-wrong': { exclude: [decoy.id] },
      'pick-both': { exclude: [worst.id, decoy.id] },
      'pick-three': { exclude: [worst.id, decoy.id, third.id] },
    },
    start: { plan: 'keep' },
    ratingNames: { cost: '多订的电' },
  };
  const keep = probe(draft, { drop: false });
  const drop = probe(draft, { drop: true });
  if (keep.test.stats.mae - drop.test.stats.mae < 3) return null;
  const limit = round1((keep.test.stats.mae + drop.test.stats.mae) / 2);
  // 学生可以放任意一两个班次：只有放到一边的班次里有那个异常班次，才过得了；光放正常班次，怎么放都过不了
  const ids = data.train.map((s) => s.id);
  const picks: string[][] = [...ids.map((a) => [a]), ...ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]))];
  if (picks.some((exclude) => probe(draft, { exclude }).test.stats.mae <= limit !== exclude.includes(worst.id))) return null;

  // 第二张订单：加安全余量。先看每一档余量在下周和上周（不算异常班次）各跳闸几次
  const withMargin = { ...draft, sliders: { margin: MARGIN } };
  const levels: number[] = [];
  for (let m = MARGIN.min; m <= MARGIN.max; m += MARGIN.step) levels.push(m);
  const at = (m: number) => probe(withMargin, { drop: true, margin: m });
  const cleanTrips = (r: EnergyResult) => r.train.rows.filter((row) => row.trip && row.id !== worst.id).length;
  const enough = levels.find((m) => at(m).test.stats.trips === 0);
  const byHistory = levels.find((m) => cleanTrips(at(m)) === 0);
  // 照着上周调到不跳闸的余量，下周也要够用，而且不能多出太多
  if (enough === undefined || byHistory === undefined || enough < 6 || byHistory < enough || byHistory > enough + 6 || enough + 6 > 40) return null;
  const wasteLimit = ceil1(at(enough + 6).test.stats.avgWaste);

  return {
    ...draft,
    order: [FIRST_E06, `下周 12 个班次，平均偏差不超过 ${limit} 千瓦。`],
    pass: [{ type: 'maxMae', value: limit }],
    followUps: [
      {
        id: 'margin',
        intro: [
          '线校准好了。可是照着线订，差不多有一半的班次实际功率会比预估高一点——高一点就跳闸。',
          '跳一次闸，整条线停产半个班；多订 1 千瓦，只是多付一点电费。给预估器加上安全余量：每个班次在预估的基础上再多订一些。',
        ],
        order: ['加安全余量：下周 12 个班次一个也不能跳闸；', `平均每班多订不超过 ${wasteLimit} 千瓦。`],
        hints: [
          '拖动安全余量，看上周有几个班次跳闸、平均每班多订了多少。',
          '余量太小还会跳闸；余量太大，多订的电超出要求。你放到一边的那个卡滞的班次不用管它：那不是预估器的错，加多少余量也兜不住。',
          `把余量加到上周除了放到一边的班次以外都不跳闸为止（${byHistory} 千瓦），再送检。`,
        ],
        sliders: { margin: MARGIN },
        pass: [
          { type: 'maxTrips', value: 0 },
          { type: 'maxAvgWaste', value: wasteLimit },
        ],
        start: { plan: 'no-margin' },
      },
    ],
    plans: {
      ...draft.plans,
      'no-margin': { drop: true, margin: 0 },
      snug: { drop: true, margin: enough },
      'by-history': { drop: true, margin: byHistory },
      'picked-by-history': { exclude: [worst.id], margin: byHistory },
      fat: { drop: true, margin: 60 },
    },
    rating: { cost: { metric: 'avgWaste', good: ceil1(at(enough + 4).test.stats.avgWaste), excellent: ceil1(at(enough + 2).test.stats.avgWaste) } },
    contract: [
      { name: '带着异常班次校准：下周的偏差太大', plan: 'keep', expect: { pass: false, violates: ['maxMae'] } },
      { name: '不带异常班次校准：通过', plan: 'drop', expect: { pass: true } },
      { name: '自己把异常班次放到一边：通过', plan: 'pick-right', expect: { pass: true } },
      { name: '自己放对了，和按标记去掉异常班次结果一样', compare: { a: 'pick-right', b: 'drop', metric: 'mae', aMinusB: { min: 0, max: 0 } } },
      { name: '放错了：放到一边的是一个正常班次，过不了', plan: 'pick-wrong', expect: { pass: false, violates: ['maxMae'] } },
      { name: '放错了一个正常班次，偏差降不下来：下周的平均偏差比放对了至少大 3 千瓦', compare: { a: 'pick-wrong', b: 'pick-right', metric: 'mae', aMinusB: { min: 3 } } },
      { name: '异常班次和一个正常班次都放到一边：也能过', plan: 'pick-both', expect: { pass: true } },
      { name: '放到一边的超过 2 个，不能运行', plan: 'pick-three', expect: { halted: true, issues: ['tooManyExcluded'] } },
      { name: '带着异常班次，上周的均方根偏差比平均偏差大 10 千瓦以上', plan: 'keep', expectMetric: { trainRmse: { min: keep.train.stats.mae + 10 } } },
      { name: '余量：一点余量都不加，下周有班次跳闸', task: 'margin', plan: 'no-margin', expect: { pass: false, violates: ['maxTrips'] } },
      { name: '余量：加到刚好够，通过，多订的电评为优秀', task: 'margin', plan: 'snug', expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '余量：照着上周调到不跳闸（第三层提示），下周也通过', task: 'margin', plan: 'by-history', expect: { pass: true } },
      { name: '余量：沿用自己放到一边的选择，照着上周调到不跳闸，下周也通过', task: 'margin', plan: 'picked-by-history', expect: { pass: true } },
      { name: '余量：加到 60 千瓦，不跳闸，但多订得太多', task: 'margin', plan: 'fat', expect: { pass: false, violates: ['maxAvgWaste'] }, expectMetric: { trips: { max: 0 } } },
    ],
  };
};

// ---------- 第 7 关 ----------

const KINK = { at: 75, extra: 3 };
const NAMEPLATE = 620;

const E07 = (seed: number): EnergyLevelInput | null => {
  const rng = rngOf(seed, 'E07');
  const data = {
    train: makeShifts(rng.fork('train'), { n: 16, prefix: 'a', load: [20, 70], noise: NOISE }),
    test: makeShifts(rng.fork('test'), { n: 12, prefix: 'b', load: [80, 118], noise: NOISE, kink: KINK }),
    extra: makeShifts(rng.fork('extra'), { n: 10, prefix: 'c', load: [78, 120], noise: NOISE, kink: KINK, ends: true }),
  };
  const draft: EnergyLevelInput = {
    id: 'E07',
    version: 2,
    kind: 'energy',
    workshop: 'energy',
    title: '新设备进厂',
    intro: [
      '新设备进厂了，明天开始满负荷试产：负载在 80% 到 118% 之间。老设备的负载从来没有超过 70%。',
      '手上的预估器是用老设备的班次校准的，在那些班次上 R² 很高。它能不能直接用在新设备上？设备铭牌上写着最大功率 620 千瓦。',
      '开工前师傅要你先猜一猜：照样预估，新设备的 12 个班次会跳闸几个。猜错了不要紧，猜完才能送检。',
    ],
    order: ['明天就开工，来不及采新数据。先猜，再送检。', '新设备的 12 个班次，一个也不能跳闸。'],
    hints: [
      '先在控制台上回答师傅的问题，再点“送检”看开工：开关会不会一个接一个跳下来？图上老设备的点都在左边，新设备要去的是右边那一片，那里一个点也没有，线伸过去只是照着原来的方向接着画。',
      '预估器只在校准过的范围里验证过。超出范围的班次，它报的数没有任何依据。',
      '选“超出范围的班次按铭牌功率订”，再送检。',
    ],
    debrief: [
      '在校准过的范围之外用模型，叫“外推”。模型在范围里再准，也说明不了范围外的事：新设备在高负载下散热风机全开，功率涨得比原来快得多。',
      '每个模型都有“适用范围”：校准它的数据覆盖到哪里，它就只能用到哪里。超出范围时，老老实实用保守的办法（按铭牌订），比相信一条伸出去的线可靠。',
      'R² 高只说明在那一批数据上贴得好。老设备上的 R² 再高，也不是新设备上的成绩单。',
      '想在新范围里也报得准，只能去采新范围的数据。把新老数据硬凑在一起拉一条直线也不行：两段的规律不一样，一条直线两头都顾不上。',
    ],
    terms: ['extrapolation', 'applicable-range'],
    tags: ['regression', 'transfer', 'extrapolation'],
    labs: [LAB],
    mode: 'transfer',
    data,
    sources: ['old'],
    stake: 'trips',
    nameplate: NAMEPLATE,
    readings: READINGS,
    batchNames: { train: '老设备的班次', test: '新设备下周的班次', extra: '新设备试运行的班次' },
    plans: {
      'old-all': { source: 'old', scope: 'all' },
      'old-range': { source: 'old', scope: 'range' },
      'new-all': { source: 'new', scope: 'all' },
      'new-range': { source: 'new', scope: 'range' },
      'both-all': { source: 'both', scope: 'all' },
    },
    start: { plan: 'old-all' },
    ratingNames: { quality: '偏差' },
  };
  // 第一张订单只许用老数据，这里要算的是第二张订单上的结果：临时放开
  const open = { ...draft, sources: ['old', 'new', 'both'] as ('old' | 'new' | 'both')[] };
  const mNew = probe(open, { source: 'new', scope: 'all' }).test.stats.mae;
  const mBoth = probe(open, { source: 'both', scope: 'all' }).test.stats.mae;
  if (mBoth - mNew < 4) return null;
  const limit = round1((mNew + mBoth) / 2);

  return {
    ...draft,
    pass: [{ type: 'maxTrips', value: 0 }],
    followUps: [
      {
        id: 'recalibrate',
        intro: [
          '按铭牌订，一次闸也没跳，可是每个班次都白白多订了一百多千瓦。',
          '试运行一周，攒下了新设备 10 个班次的数据。现在可以选用哪些数据来校准了。',
        ],
        order: ['用上新设备试运行的数据。', `新设备下周的 12 个班次，平均偏差不超过 ${limit} 千瓦。`],
        hints: [
          '三种校准数据逐个试，看图上的线和右边那些新设备的点贴不贴。',
          '新老两批点不在一条直线上：老设备那一段平缓，新设备那一段陡。合在一起拉一条线，两头都贴不上。',
          '选“只用新设备试运行的班次”，范围选“照样预估”，再送检。',
        ],
        sources: ['old', 'new', 'both'],
        pass: [{ type: 'maxMae', value: limit }],
        start: { plan: 'old-range' },
      },
    ],
    rating: { quality: { metric: 'mae', good: limit, excellent: round1(mNew + 0.5) } },
    contract: [
      { name: '老预估器直接用到新设备上：每个班次都跳闸', plan: 'old-all', expect: { pass: false, violates: ['maxTrips'] }, expectMetric: { trips: { min: 12 } } },
      { name: '老预估器在老设备的班次上 R² 很高', plan: 'old-all', expectMetric: { trainR2: { min: 0.9 } } },
      { name: '超出范围按铭牌订：一个也不跳闸，通过', plan: 'old-range', expect: { pass: true }, expectMetric: { avgWaste: { min: 60 } } },
      { name: '第一张订单上还不能用新数据', plan: 'new-all', expect: { halted: true, issues: ['sourceNotAllowed'] } },
      { name: '重新校准：按铭牌订，偏差太大', task: 'recalibrate', plan: 'old-range', expect: { pass: false, violates: ['maxMae'] }, expectMetric: { mae: { min: 60 } } },
      { name: '重新校准：老预估器照样预估，偏差也太大', task: 'recalibrate', plan: 'old-all', expect: { pass: false, violates: ['maxMae'] } },
      { name: '重新校准：只用新设备的数据，通过，偏差评为优秀', task: 'recalibrate', plan: 'new-all', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '重新校准：新数据盖住了下周的负载范围，限不限范围结果一样', task: 'recalibrate', compare: { a: 'new-range', b: 'new-all', metric: 'mae', aMinusB: { min: 0, max: 0 } } },
      { name: '重新校准：新老数据合在一起拉一条线，过不了', task: 'recalibrate', plan: 'both-all', expect: { pass: false, violates: ['maxMae'] } },
    ],
  };
};

// ---------- 术语表 ----------

const glossary: Glossary = {
  regression: { term: '回归', text: '要预测的是一个数（例如功率是多少千瓦），而不是一个类别（合格还是缺陷）。' },
  'prediction-error': { term: '误差（偏差）', text: '预测的数和实际的数差多少。游戏里叫“偏差”。' },
  'mean-baseline': { term: '平均值基线', text: '不看任何读数，永远报历史数据的平均数。它是最简单的预测办法，别的办法都要先和它比。' },
  mae: { term: '平均绝对误差（MAE）', text: '每一次的偏差取绝对值，再求平均。它说的是“平常大概差多少”，每一次的偏差分量相同。游戏里叫“平均偏差”。' },
  'linear-model': { term: '线性模型', text: '预测值 = 截距 + 系数 × 读数。只有一个读数时，画出来是一条直线。' },
  parameter: { term: '参数', text: '模型里要靠数据定下来的数，例如直线的斜率和截距。模型的形式是人选的，参数是校准（训练）出来的。' },
  residual: { term: '残差', text: '实际值减去预测值。模型合适时，残差小，而且有正有负、看不出规律。' },
  'loss-function': { term: '损失函数', text: '衡量“模型现在差多少”的一个数，校准的目标就是让它尽量小。线性回归通常用偏差平方的平均数。' },
  'least-squares': { term: '最小二乘', text: '找出让偏差平方和最小的那组参数。对线性模型有现成的公式，一步就能算出来。游戏里是“一键校准”。' },
  'r-squared': { term: 'R²（决定系数）', text: '比只报平均数好多少：1 − 模型的偏差平方和 ÷ 只报平均数时的偏差平方和。0 是和只报平均数一样，1 是分毫不差。它是在某一批数据上算的，换一批数据要重新算。' },
  'gradient-descent': { term: '梯度下降', text: '不直接算出答案，而是从一个起点出发，每次朝着损失变小得最快的方向挪一小步，一步一步逼近。' },
  'learning-rate': { term: '学习率', text: '梯度下降每一步挪多大。太小，走得慢；太大，会迈过头，在最好的位置两边来回跳，甚至越走越远。游戏里叫“步长”。' },
  convergence: { term: '收敛与发散', text: '损失一步比一步小、最后稳定下来，叫收敛；越走越大，叫发散。' },
  'multiple-regression': { term: '多元回归', text: '用好几个读数一起预测：预测值 = 截距 + 系数₁ × 读数₁ + 系数₂ × 读数₂ + ……' },
  'irrelevant-feature': { term: '无关特征', text: '和要预测的量没有关系的读数。加进模型后偏差几乎不变，却增加成本，还可能让模型去迎合偶然的波动。' },
  'feature-scale': { term: '特征尺度', text: '各个读数的单位和变动范围不一样。系数的大小受尺度影响，不能直接拿来比较谁更重要。' },
  rmse: { term: '均方根误差（RMSE）', text: '偏差先平方、求平均、再开方。平方把大的偏差放得更大，所以它对偶尔一次的大失误很敏感。游戏里叫“均方根偏差”。' },
  outlier: { term: '异常值', text: '明显不合常规的记录，例如设备卡滞的那个班次。它会把按平方算的校准结果带偏；要不要去掉，先看它是怎么来的。' },
  'asymmetric-cost': { term: '不对称代价', text: '报高了和报低了，后果不一样重。订少了跳闸停产，订多了只是多付电费。' },
  'safety-margin': { term: '安全余量', text: '在预测值上故意多留的一部分，用多付的小代价避开大代价。留多少是权衡出来的，不是唯一的正确答案。' },
  extrapolation: { term: '外推', text: '把模型用在校准数据没有覆盖的范围里。模型在那里的表现没有验证过，原来的规律也可能已经变了。' },
  'applicable-range': { term: '适用范围', text: '校准模型的数据覆盖到的范围。模型只应该在这个范围里使用；超出时要么换保守的办法，要么去采新的数据。' },
};

// ---------- 写出 ----------

const clash = glossaryClashes(glossary, 'glossary-energy');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

const builders: [string, (seed: number) => EnergyLevelInput | null][] = [
  ['E01', E01],
  ['E02', E02],
  ['E03', E03],
  ['E04', E04],
  ['E05', E05],
  ['E06', E06],
  ['E07', E07],
];

console.log('能源站：');
for (const [id, build] of builders) {
  const { level: input, seed } = pickSeed(id, build, (candidate) => checkEnergyContract(parseEnergyLevel(candidate)));
  const level = parseEnergyLevel(input);
  for (const term of level.terms ?? []) if (!glossary[term]) throw new Error(`${id} 引用了没有的术语 ${term}`);
  saveJson(join(LEVEL_DIR, `${id}.json`), { ...input, seed });
}
saveJson(join(ROOT, 'src/content/text/glossary-energy.json'), glossary);
console.log(`已写出 ${builders.length} 个关卡和 ${Object.keys(glossary).length} 条术语。`);
