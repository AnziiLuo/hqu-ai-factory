/**
 * 生成质检线九关的关卡 JSON 和术语表。
 * 关卡的权威内容是 src/content/levels 下的 JSON 文件；这个脚本只是为了少手写预置生产线。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以数值调整请改这里。
 *
 * 用法：npx tsx tools/author-levels.ts
 */
import { join } from 'node:path';
import { lineBuilder, parseLevel, predGate, sensors, type LevelInput, type LineNode } from '../src/core';
import { LEVEL_DIR, loadBenchmarks, ROOT, saveJson } from './lib';

// ---------- 预置生产线 ----------

function crackGate(): LineNode {
  const b = lineBuilder();
  return b.sensor('crack', b.gate('crack', '>', 0.8, b.bin('scrap'), b.bin('ship')));
}

function roundGate(): LineNode {
  const b = lineBuilder();
  return b.sensor('round', b.gate('round', '>', 0.05, b.bin('scrap'), b.bin('ship')));
}

function twoGates(): LineNode {
  const b = lineBuilder();
  return b.sensor(
    'crack',
    b.gate('crack', '>', 0.8, b.bin('scrap'), b.sensor('round', b.gate('round', '>', 0.05, b.bin('scrap'), b.bin('ship')))),
  );
}

function trayOnly(): LineNode {
  const b = lineBuilder();
  return b.sensor('tray', b.gate('tray', '=', '灰', b.bin('scrap'), b.bin('ship')));
}

function shipAll(): LineNode {
  return lineBuilder().bin('ship');
}

function reviewAll(): LineNode {
  return lineBuilder().bin('review');
}

function learnerLine(readings: string[], depth: number): LineNode {
  const b = lineBuilder();
  return sensors(b, readings, b.learner(depth, predGate(b)))!;
}

function learnerBand(readings: string[], depth: number, low: number, high: number): LineNode {
  const b = lineBuilder();
  return sensors(b, readings, b.learner(depth, b.band(low, high, b.bin('ship'), b.bin('review'), b.bin('scrap'))))!;
}

/** 不用学习机：手工闸门，把判定线两侧各留出一段送复核 */
function manualReview(crackMargin: number, roundMargin: number): LineNode {
  const b = lineBuilder();
  const r4 = (x: number) => Number(x.toFixed(4));
  const roundPart = b.sensor(
    'round',
    b.gate(
      'round',
      '>',
      r4(0.05 + roundMargin),
      b.bin('scrap'),
      b.gate('round', '>', r4(0.05 - roundMargin), b.bin('review'), b.bin('ship')),
    ),
  );
  return b.sensor(
    'crack',
    b.gate('crack', '>', r4(0.8 + crackMargin), b.bin('scrap'), b.gate('crack', '>', r4(0.8 - crackMargin), b.bin('review'), roundPart)),
  );
}

// ---------- 公共片段 ----------

const SCORING = { kind: 'classification' as const, positive: '缺陷', negative: '合格' };

const BIN_SHIP = { type: 'bin', params: { sink: 'ship' } };
const BIN_SCRAP = { type: 'bin', params: { sink: 'scrap' } };
const BIN_REVIEW = { type: 'bin', params: { sink: 'review' } };
const sensorEntry = (reading: string, cost: number) => ({ type: 'sensor', params: { reading }, cost });
/** 精细度固定的学习机 */
const fixedLearner = (depth: number) => ({ type: 'learner', params: { maxDepth: depth }, locked: ['maxDepth'], max: 1 });

const pools = (file: string) => [1, 2, 3].map((k) => `${file}#test${k}`);
const CRACK_TEST = pools('quality-crack');
const OLD_TEST = pools('quality-old');
const NEW_TEST = pools('quality-new');
const BIG_TEST = pools('quality-big');

const FOUR = ['crack', 'round', 'rough', 'weight'];
const TWO = ['crack', 'round'];

// 普通订单每批 40 件
const SMALL_PASS = [
  { type: 'maxMissed', value: 4 },
  { type: 'maxFalseAlarm', value: 4 },
];
// 大订单每批 80 件
const NIGHT_PASS = [{ type: 'maxErrors', value: 10 }];
/** 复核工位每批的名额。数值由 tools/explore-cherry.ts 的模拟确定。 */
const REVIEW_CAP = 28;
const REVIEW_PASS = [
  { type: 'maxMissed', value: 1 },
  { type: 'maxFalseAlarm', value: 1 },
  { type: 'maxReview', value: REVIEW_CAP },
];
const REVIEW_COSTS = { reviewPerItem: 1, scrapGood: 2, missedDefect: 10 };
/** 第 8、9 关的参考阈值 */
const REF_BAND: [number, number] = [0.02, 0.98];

// ---------- 九关 ----------

const levels: LevelInput[] = [
  {
    id: 'Q01',
    version: 1,
    kind: 'manual',
    workshop: 'quality',
    title: '上岗第一天',
    order: ['第一张订单到了，传感器还没装好。', '请对照师傅的标准卡，把这 12 件零件分到发货箱和报废箱。'],
    scoring: SCORING,
    data: {},
    manual: {
      batch: 'quality-first#sort',
      show: ['crack', 'round'],
      standard: ['裂纹长度超过 0.80 mm，判为缺陷', '圆度偏差超过 0.050 mm，判为缺陷', '两项都没超过，判为合格'],
    },
    hints: [
      '先看裂纹长度有没有超过 0.80。',
      '裂纹没超过的，再看圆度偏差有没有超过 0.050。',
      '两个读数都没超过标准的放进发货箱，其余放进报废箱。',
    ],
    debrief: [
      '你分拣的每一件零件是一个“样本”，你给它定的合格或缺陷是它的“标签”。',
      '和师傅不一致的零件，读数都落在判定线附近。你看到的是传感器读数，带有测量误差；师傅用精密量具量的是真实尺寸，所以结论可能不同。这样的零件叫“边界件”。',
    ],
    terms: ['sample', 'label', 'boundary'],
    tags: ['basics'],
  },

  {
    id: 'Q02',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '第一道闸门',
    intro: ['裂纹仪和圆度仪到货了。机器人等着你告诉它怎么分拣。'],
    order: ['这批来料的问题只出在裂纹上。', '装一台传感器和一道闸门，让机器替你分拣。', '验收批 40 件，最多漏放 3 件、错杀 3 件。'],
    scoring: SCORING,
    palette: [sensorEntry('crack', 0), sensorEntry('round', 0), { type: 'gate' }, BIN_SHIP, BIN_SCRAP],
    limits: { maxElements: 2 },
    data: { train: 'quality-crack#train', test: CRACK_TEST, testAttempts: null },
    pass: [
      { type: 'maxMissed', value: 3 },
      { type: 'maxFalseAlarm', value: 3 },
    ],
    lines: { 'crack-gate': crackGate(), 'round-gate': roundGate() },
    hints: [
      '先把一台传感器放进第一个槽位，再在它后面放一道闸门。',
      '这批来料只有裂纹问题，哪台传感器的读数有用？',
      '装裂纹仪，闸门设为“裂纹长度大于 0.80”，“是”接报废箱，“否”接发货箱。',
    ],
    debrief: [
      '传感器读到的数叫“特征”。机器只能依据它装了传感器的特征做判断。',
      '“裂纹长度大于 0.80 就报废”是一条“规则”，0.80 是它的“阈值”。',
      '如果有几件判错了，点开看看：它们的读数和真实尺寸差了一点。只凭读数，边界件总有判错的可能。',
    ],
    terms: ['feature', 'rule', 'threshold'],
    tags: ['basics'],
    contract: [
      { name: '装裂纹仪的一道闸门达标', line: 'crack-gate', on: 'test', expect: { pass: true } },
      { name: '装圆度仪的一道闸门不达标', line: 'round-gate', on: 'test', expect: { pass: false } },
    ],
  },

  {
    id: 'Q03',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '预算有限',
    order: ['新订单的零件还可能有圆度问题。', '传感器要花钱了：本单预算为 9。', '验收批 40 件，最多漏放 4 件、错杀 4 件。'],
    scoring: SCORING,
    palette: [sensorEntry('crack', 5), sensorEntry('round', 4), sensorEntry('tray', 1), { type: 'gate' }, BIN_SHIP, BIN_SCRAP],
    limits: { maxElements: 4, maxElementCost: 9 },
    data: { train: 'quality-old#train', test: OLD_TEST, testAttempts: null },
    pass: SMALL_PASS,
    lines: { 'two-gates': twoGates(), 'tray-only': trayOnly(), 'crack-gate': crackGate() },
    hints: [
      '点开退货箱里的零件，看它是在哪一道闸门被放行的。',
      '只看一个读数，能把两类坏件都拦下来吗？',
      '在第一道闸门“否”的一边，再装一台传感器和一道闸门。',
    ],
    debrief: [
      '选哪些读数交给机器，叫“特征选择”。每种读数都有成本，选的时候要看它对判断有没有帮助。',
      '两道闸门串起来，表达的是“裂纹超标，或者圆度超标，就报废”。',
    ],
    terms: ['feature-selection'],
    tags: ['feature-selection'],
    contract: [
      { name: '两道闸门的参考解达标', line: 'two-gates', on: 'test', expect: { pass: true } },
      // 有意保留：只看托盘颜色在旧批次上也能达标，而且又便宜又简洁。第 5 关的翻车建立在这一点上。
      { name: '只看托盘颜色在旧批次上也能达标', line: 'tray-only', on: 'test', expect: { pass: true } },
      { name: '只装裂纹仪的一道闸门不达标', line: 'crack-gate', on: 'test1', expect: { pass: false } },
    ],
  },

  {
    id: 'Q04',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '学习机到货',
    intro: ['学习机到货了。它不需要你告诉它规则，只需要一批标好的零件。'],
    order: ['把试产批喂给学习机，让它自己长出闸门。', '本单预算为 10，学习机免费试用。', '验收批 40 件，最多漏放 4 件、错杀 4 件。'],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      sensorEntry('tray', 1),
      fixedLearner(2),
      { type: 'gate', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
    ],
    limits: { maxElementCost: 10, requires: ['learner'] },
    data: { train: 'quality-old#train', test: OLD_TEST, testAttempts: null },
    pass: SMALL_PASS,
    bet: { metric: 'missed', ranges: [[0, 1], [2, 4], [5, null]] },
    baselines: [
      { label: '全部放行', line: 'ship-all' },
      { label: '你在第 3 关搭的线', carryFrom: 'Q03' },
    ],
    lines: {
      'learner-all': learnerLine(['crack', 'round', 'tray'], 2),
      'learner-two': learnerLine(TWO, 2),
      'learner-crack': learnerLine(['crack'], 2),
      'ship-all': shipAll(),
    },
    hints: [
      '先装传感器，再把学习机放在传感器后面，然后点“训练学习机”。',
      '学习机只能用它前面的传感器读数。',
      '装好传感器和学习机后训练，再和“全部放行”对照，看它学到了多少。',
    ],
    debrief: [
      '你没有告诉学习机任何规则，只给了它带标签的零件。从样本里找规则的过程叫“训练”。',
      '怎样挑闸门的方法是“算法”，训练出来的这组闸门是“模型”。同一个算法，喂不同的数据，会得到不同的模型。',
      '“全部放行”是一条基线。一个方案至少要比基线好，才算学到了东西。',
    ],
    terms: ['training', 'model', 'baseline'],
    tags: ['learning'],
    contract: [
      { name: '三台传感器加学习机在旧批次上达标', line: 'learner-all', fit: true, on: 'test', expect: { pass: true } },
      { name: '装有颜色仪时学习机第一道闸门选托盘颜色', line: 'learner-all', fit: true, expectModel: { rootReading: 'tray' } },
      { name: '只装裂纹仪和圆度仪的学习机达标', line: 'learner-two', fit: true, on: 'test', expect: { pass: true } },
      { name: '只装裂纹仪的学习机不达标', line: 'learner-crack', fit: true, on: 'test1', expect: { pass: false } },
      { name: '全部放行不达标', line: 'ship-all', relaxed: true, on: 'test', expect: { pass: false } },
    ],
  },

  {
    id: 'Q05',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '第一张退货单',
    intro: ['换了一家供应商，第一批货进厂了。生产线照常运行。'],
    order: ['新供应商的货进厂后，客户退回了一批。', '查出生产线为什么出错，把它修好。', '验收批 40 件，最多漏放 4 件、错杀 4 件。'],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      sensorEntry('tray', 1),
      fixedLearner(2),
      { type: 'gate', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
    ],
    limits: { maxElementCost: 10, requires: ['learner'] },
    data: {
      train: 'quality-old#train',
      extra: { arrival: 'quality-new#arrival' },
      test: NEW_TEST,
      testAttempts: null,
      names: { train: '试产批（旧供应商）', arrival: '被退回的这批货' },
    },
    start: { carryFrom: 'Q04', fallback: 'learner-all', runOn: 'arrival' },
    pass: SMALL_PASS,
    bet: { metric: 'missed', ranges: [[0, 1], [2, 4], [5, null]] },
    followUps: [
      {
        id: 'neighbor-line',
        // 学生自己的生产线在新批次上没有出错：主任务不成立，直接去排查隔壁的生产线
        when: { firstRun: 'pass' },
        at: 'start',
        intro: ['你的生产线没有依赖托盘颜色，新批次照样分得对。', '隔壁 2 号线就没这么幸运了。'],
        order: ['隔壁 2 号线被客户退货了。', '查出它为什么出错，把它修好。', '验收批 40 件，最多漏放 4 件、错杀 4 件。'],
        start: { preset: 'learner-all', runOn: 'arrival' },
      },
    ],
    lines: {
      'learner-all': learnerLine(['crack', 'round', 'tray'], 2),
      'learner-two': learnerLine(TWO, 2),
      'learner-crack': learnerLine(['crack'], 2),
    },
    hints: [
      '点开退货箱和报废箱里的错件，看学习机是按什么把它们分走的。',
      '新批次的托盘颜色和零件质量还有关系吗？',
      '拆掉颜色仪，让学习机重新训练。',
    ],
    debrief: [
      '学习机在旧批次上学到“灰托盘就是坏件”。这在旧批次里恰好成立，但托盘颜色并不决定质量。这种碰巧成立的关系叫“伪相关”。',
      '模型在没见过的数据上还能不能用，叫“泛化”。试产批如果不能代表以后要处理的零件，模型学到的规律就靠不住。',
    ],
    terms: ['generalization', 'spurious'],
    tags: ['generalization'],
    contract: [
      { name: '装有颜色仪时学习机第一道闸门选托盘颜色', line: 'learner-all', fit: true, expectModel: { rootReading: 'tray' } },
      { name: '依赖托盘颜色的线在新到的批次上不达标', line: 'learner-all', fit: true, on: 'arrival', expect: { pass: false } },
      { name: '依赖托盘颜色的线在新批次的验收批上不达标', line: 'learner-all', fit: true, on: 'test', expect: { pass: false } },
      { name: '只装裂纹仪和圆度仪的学习机在新到的批次上达标', line: 'learner-two', fit: true, on: 'arrival', expect: { pass: true } },
      { name: '只装裂纹仪和圆度仪的学习机在新批次的验收批上达标', line: 'learner-two', fit: true, on: 'test', expect: { pass: true } },
      { name: '只装裂纹仪的学习机在新批次上不达标', line: 'learner-crack', fit: true, on: 'test1', expect: { pass: false } },
    ],
  },

  {
    id: 'Q06',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '越精细越好吗',
    intro: [
      '接到一张大订单。新装了粗糙度仪和称重台，学习机也多了一个“精细度”旋钮：它决定学习机最多长出几层闸门。',
      '质检科每批另外抽 80 件，用师傅的标准单独检验，叫“抽检批”。学习机不会用它来训练。',
    ],
    order: [
      '这批试产零件的标签是夜班目检记录的，不如师傅的标准卡可靠。',
      '把精细度调到合适的位置。抽检批可以反复运行。',
      '验收批 80 件，最多判错 10 件。',
    ],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      sensorEntry('rough', 2),
      sensorEntry('weight', 2),
      { type: 'learner', max: 1 },
      { type: 'gate', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
    ],
    limits: { requires: ['learner'] },
    data: {
      train: 'quality-big#night',
      val: 'quality-big#val',
      test: BIG_TEST,
      testAttempts: null,
      unreliableLabels: true,
      names: { train: '试产批（夜班记录）' },
    },
    charts: ['depthCurve'],
    start: { preset: 'night-d8', runOn: 'val' },
    pass: NIGHT_PASS,
    bet: { metric: 'errors', ranges: [[0, 5], [6, 10], [11, null]] },
    lines: {
      'night-d2': learnerLine(FOUR, 2),
      'night-d8': learnerLine(FOUR, 8),
    },
    hints: [
      '把精细度调到最高，对比试产批和抽检批各错了几件。',
      '试产批全对，不等于学得好。抽检批是学习机没见过的零件。',
      '从低到高试一遍精细度，选抽检批错得最少的那一档。',
    ],
    debrief: [
      '精细度调高后，学习机把试产批里记错的标签也当成了规律，为它们单独长出闸门。这叫“过拟合”。',
      '精细度是训练之前由人设定的，这类设置叫“超参数”。',
      '抽检批不参加训练，专门用来挑选超参数。它的作用相当于“验证集”。',
    ],
    terms: ['overfitting', 'hyperparameter', 'validation'],
    tags: ['overfitting'],
    contract: [
      { name: '精细度最高时试产批接近全对', line: 'night-d8', fit: true, on: 'train', expectMetric: { accuracy: { min: 0.95 } } },
      {
        name: '精细度最高时抽检批明显变差',
        compare: { a: 'night-d8', b: 'night-d2', fit: true, on: 'val', metric: 'errors', aMinusB: { min: 4 } },
      },
      { name: '精细度为 2 时验收达标', line: 'night-d2', fit: true, on: 'test', expect: { pass: true } },
      // 本关不限送检次数，验收批不会更换，所以只要求第一个验收批
      { name: '精细度最高时在第一个验收批上不达标', line: 'night-d8', fit: true, on: 'test1', expect: { pass: false } },
    ],
  },

  {
    id: 'Q07',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '只能送检三次',
    intro: ['预算被砍了，客户也定了新规矩。'],
    order: [
      '传感器预算降到 9，现在的生产线超支了。',
      '每个验收批只能送检 3 次。3 次都没通过，就换一批重新验收，并记一次交付延期。',
      '验收批 80 件，最多判错 10 件。',
    ],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      sensorEntry('rough', 2),
      sensorEntry('weight', 2),
      { type: 'learner', max: 1 },
      { type: 'gate', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
    ],
    limits: { maxElementCost: 9, requires: ['learner'] },
    data: {
      train: 'quality-big#night',
      val: 'quality-big#val',
      test: BIG_TEST,
      testAttempts: 3,
      unreliableLabels: true,
      names: { train: '试产批（夜班记录）' },
    },
    charts: ['depthCurve'],
    start: { preset: 'night-d8' },
    pass: NIGHT_PASS,
    bet: { metric: 'errors', ranges: [[0, 5], [6, 10], [11, null]] },
    extensions: ['q07.cherryPick'],
    lines: {
      'night-d8': learnerLine(FOUR, 8),
      'night-two-d2': learnerLine(TWO, 2),
      'night-two-d8': learnerLine(TWO, 8),
    },
    hints: [
      '先拆掉对判断没有帮助的传感器，把成本降到 9 以内。',
      '送检之前，在抽检批上把方案调好。抽检批可以无限次运行，验收批不行。',
      '只留裂纹仪和圆度仪，选抽检批上错得最少的精细度，再送检。',
    ],
    debrief: [
      '验收批相当于“测试集”：它只用来回答“这个方案到底行不行”。',
      '如果反复送检、挑最好的一次，挑出来的方案只是碰巧适合这一批。验收批的信息漏进了方案里，这叫“数据泄漏”。',
      '所以调整方案用抽检批，验收批只在最后用。',
    ],
    terms: ['test-set', 'leakage'],
    tags: ['evaluation'],
    contract: [
      { name: '起始生产线超出预算，无法运行', line: 'night-d8', on: 'val', expect: { halted: true, issues: ['overCost'] } },
      { name: '只留裂纹仪和圆度仪、精细度为 2 时验收达标', line: 'night-two-d2', fit: true, on: 'test', expect: { pass: true } },
      { name: '只留裂纹仪和圆度仪、精细度最高时在第一个验收批上不达标', line: 'night-two-d8', fit: true, on: 'test1', expect: { pass: false } },
    ],
  },

  {
    id: 'Q08',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: `复核工位只有 ${REVIEW_CAP} 个名额`,
    intro: ['客户提高了要求。只靠闸门硬分，边界件总有判错的。', '学习机现在会给每个零件打一个“缺陷可能性”分数，拿不准的可以送人工复核。'],
    order: ['验收批 80 件，最多漏放 1 件、错杀 1 件。', `复核工位每批最多处理 ${REVIEW_CAP} 件。`],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      { type: 'learner', max: 1 },
      { type: 'gate' },
      { type: 'band', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
      BIN_REVIEW,
    ],
    data: { train: 'quality-big#train', val: 'quality-big#val', test: BIG_TEST, testAttempts: 3 },
    charts: ['scores', 'confusion'],
    costs: REVIEW_COSTS,
    start: { preset: 'band-narrow', runOn: 'val' },
    pass: REVIEW_PASS,
    bet: { metric: 'missed', ranges: [[0, 0], [1, 1], [2, null]] },
    lines: {
      // 起始线：两条阈值线都在 0.5，没有复核段，等于硬判定
      'band-narrow': learnerBand(TWO, 2, 0.5, 0.5),
      'band-ref': learnerBand(TWO, 2, REF_BAND[0], REF_BAND[1]),
      'manual-review': manualReview(0.08, 0.006),
      'review-all': reviewAll(),
    },
    hints: [
      '点开三段闸门，把两条阈值线拉开，看复核工位的件数怎么变。',
      '分数接近 0 或 1 的零件是有把握的，中间的才需要复核。两条线离得太近，错件会漏过去；离得太远，复核工位排不下。',
      `试试把两条线设在 ${REF_BAND[0]} 和 ${REF_BAND[1]}，再在抽检批上运行。`,
    ],
    debrief: [
      '把坏件放出去叫“漏报”（假负例），把好件报废叫“误报”（假正例）。两种错误的代价通常不一样。',
      '四个格子合在一起是“混淆矩阵”。准确率只看判对的比例，看不出错在哪一边。',
      '阈值往一边挪，漏报减少，误报或复核就增加。选哪个位置，取决于两种错误各自的代价和复核能力。',
    ],
    terms: ['fn-fp', 'confusion-matrix', 'precision-recall'],
    tags: ['evaluation'],
    contract: [
      { name: '起始线（没有复核段）在抽检批上不达标', line: 'band-narrow', fit: true, on: 'val', expect: { pass: false } },
      { name: '起始线（没有复核段）在第一个验收批上不达标', line: 'band-narrow', fit: true, on: 'test1', expect: { pass: false } },
      { name: '学习机加三段闸门的参考解达标', line: 'band-ref', fit: true, on: 'test', expect: { pass: true } },
      { name: '手工闸门加复核箱达标', line: 'manual-review', on: 'test', expect: { pass: true } },
      { name: '全部送复核超出名额', line: 'review-all', relaxed: true, on: 'test', expect: { pass: false, violates: ['maxReview'] } },
    ],
  },

  {
    id: 'Q09',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '复检单接进车间',
    intro: ['信息系统接通了。每个已出厂的零件，都能查到客户的复检结论。'],
    order: ['元件栏多了一个免费的“复检单读取器”。', `要求不变：验收批最多漏放 1 件、错杀 1 件，复核不超过 ${REVIEW_CAP} 件。`],
    scoring: SCORING,
    palette: [
      sensorEntry('crack', 5),
      sensorEntry('round', 4),
      sensorEntry('recheck', 0),
      { type: 'learner', max: 1 },
      { type: 'gate' },
      { type: 'band', max: 1 },
      BIN_SHIP,
      BIN_SCRAP,
      BIN_REVIEW,
    ],
    data: { train: 'quality-big#train', val: 'quality-big#val', test: BIG_TEST, testAttempts: 3 },
    charts: ['scores', 'confusion'],
    costs: REVIEW_COSTS,
    start: { carryFrom: 'Q08', fallback: 'band-ref' },
    pass: REVIEW_PASS,
    bet: { metric: 'missed', ranges: [[0, 0], [1, 1], [2, null]] },
    followUps: [
      {
        id: 'neighbor-reader',
        // 学生自己没有因为读取器停过线，才需要去排查隔壁的生产线
        when: { not: { haltedBy: 'missingReading' } },
        intro: ['你没有用复检单读取器，生产线正常通过了验收。', '隔壁 2 号线装了读取器，结果出了状况。'],
        order: ['隔壁 2 号线送检时停线了。', '查出原因并修好它。', `要求不变：最多漏放 1 件、错杀 1 件，复核不超过 ${REVIEW_CAP} 件。`],
        start: { preset: 'band-recheck', runOn: 'val' },
      },
    ],
    lines: {
      'band-ref': learnerBand(TWO, 2, REF_BAND[0], REF_BAND[1]),
      'band-recheck': learnerBand(['crack', 'round', 'recheck'], 2, REF_BAND[0], REF_BAND[1]),
    },
    hints: [
      '看看读取器在验收批的零件上读到了什么。',
      '复检单是客户收货以后才出具的。验收批的零件出厂了吗？',
      '拆掉复检单读取器，只用出厂前就能得到的读数。',
    ],
    debrief: [
      '复检单在历史零件上和真实质量完全一致，所以学习机第一个就选了它。但它是零件出厂以后才有的“事后信息”。',
      '模型上线时要对还没出厂的零件做判断，那时拿不到复检单。训练时能用、预测时拿不到的信息，不能交给模型。',
      '学习机不知道哪些信息上线时拿不到，这要由工程师把关。',
    ],
    terms: ['post-hoc'],
    tags: ['problem-formulation'],
    contract: [
      { name: '装有读取器时学习机第一道闸门选复检单', line: 'band-recheck', fit: true, expectModel: { rootReading: 'recheck' } },
      { name: '装有读取器的线在抽检批上全对', line: 'band-recheck', fit: true, on: 'val', expectMetric: { errors: { max: 0 }, reviewed: { max: 0 } } },
      { name: '装有读取器的线在验收批上停线', line: 'band-recheck', fit: true, on: 'test', expect: { halted: true } },
      { name: '不装读取器的参考解达标', line: 'band-ref', fit: true, on: 'test', expect: { pass: true } },
    ],
  },
];

// ---------- 术语表 ----------

const glossary: Record<string, { term: string; text: string }> = {
  sample: { term: '样本', text: '一个被观察的对象。在质检线上，一件零件就是一个样本。' },
  label: { term: '标签', text: '样本的正确答案，例如“合格”或“缺陷”。标签通常由人或更可靠的手段给出，也可能有错。' },
  boundary: { term: '边界件', text: '读数落在判定线附近的零件。传感器有测量误差，只凭读数无法确定它们的好坏。' },
  feature: { term: '特征', text: '用来做判断的输入信息。在质检线上，就是传感器给出的读数。' },
  rule: { term: '规则', text: '人直接写出来的判断方法，例如“裂纹长度大于 0.80 就报废”。' },
  threshold: { term: '阈值', text: '规则里用来比较的那个数。读数越过它，判断就改变。' },
  'feature-selection': { term: '特征选择', text: '决定把哪些读数交给机器。每种读数都有成本；对判断没有帮助的读数还可能带来麻烦。' },
  training: { term: '训练', text: '让算法从带标签的样本里找出判断方法的过程。' },
  model: { term: '模型', text: '训练得到的具体结果，例如一组闸门。算法是找闸门的方法，模型是找到的那组闸门。' },
  baseline: { term: '基线', text: '最简单的参照方案，例如“全部放行”。一个方案至少要比基线好。' },
  generalization: { term: '泛化', text: '模型在没有见过的数据上仍然有效的能力。' },
  spurious: { term: '伪相关', text: '在手头的数据里碰巧成立、但并不反映真实原因的关系，例如托盘颜色与零件质量。' },
  overfitting: { term: '过拟合', text: '模型把训练数据里的偶然情况和错误也学了进去，在训练数据上很好，在新数据上变差。' },
  hyperparameter: { term: '超参数', text: '训练之前由人设定的选项，例如学习机的精细度。它不是从数据里学出来的。' },
  validation: { term: '验证集', text: '不参加训练、专门用来比较和挑选方案的数据。在工厂里叫抽检批。' },
  'test-set': { term: '测试集', text: '只在最后用、用来评价最终方案的数据。在工厂里叫验收批。' },
  leakage: { term: '数据泄漏', text: '本不该被用到的信息进入了方案，使评价结果虚高。反复在测试集上挑方案、使用事后信息，都是泄漏。' },
  'fn-fp': { term: '漏报与误报', text: '漏报（假负例）是把坏件当成好件放走；误报（假正例）是把好件当成坏件拦下。' },
  'confusion-matrix': { term: '混淆矩阵', text: '把“真实情况”和“判断结果”交叉列出的四个格子：判对的坏件、误报、判对的好件、漏报。' },
  'precision-recall': {
    term: 'Precision、Recall 与 F1',
    text: 'Precision 是被判为缺陷的零件里真正有缺陷的比例；Recall 是全部缺陷件里被找出来的比例；F1 把两者合成一个数。',
  },
  'post-hoc': { term: '事后信息', text: '在需要做判断的那一刻还不存在的信息，例如零件出厂以后才有的客户复检单。它不能作为模型的输入。' },
};

// ---------- 写出 ----------

// 评级参考线由 tools/solve-levels.ts 算出，存在 benchmarks.json 里，这里并入关卡
const benchmarks = loadBenchmarks() ?? {};
let rated = 0;
for (const level of levels) {
  const entry = benchmarks[level.id];
  const out: LevelInput = entry ? { ...level, rating: entry.rating } : level;
  if (entry) rated++;
  parseLevel(out); // 格式不对时在这里报错
  saveJson(join(LEVEL_DIR, `${level.id}.json`), out);
}
saveJson(join(ROOT, 'src/content/text/glossary.json'), glossary);
console.log(`已写出 ${levels.length} 个关卡（其中 ${rated} 个带评级参考线）和 ${Object.keys(glossary).length} 条术语。`);
