/**
 * 生成视觉工位五关（V01—V05）的关卡 JSON 和术语表。
 * 图由 core/vision 的生成器按种子产生；通关门槛和评级参考线按参考方案的实际结果算出来。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以文字和数值的调整请改这里。
 *
 * 用法：npx tsx tools/author-vision.ts
 */
import { join } from 'node:path';
import {
  bestThresholdErrors,
  checkVisionContract,
  createRng,
  makePictures,
  packPicture,
  parseVisionLevel,
  runVision,
  sweepThreshold,
  visionTasks,
  type Kernel,
  type Light,
  type PictureKind,
  type SweepPoint,
  type VisionLevelInput,
  type VisionPlan,
  type VisionResult,
} from '../src/core';
import { pickSeed } from './author-kit';
import { glossaryClashes, LEVEL_DIR, loadGlossary, ROOT, saveJson, type Glossary } from './lib';

const LAB = '钢材表面缺陷图像分类';
const rngOf = (seed: number, id: string) => createRng(`vision-${seed}`).fork(id);

const VERTICAL: Kernel = [-1, 2, -1, -1, 2, -1, -1, 2, -1];
const HORIZONTAL: Kernel = [-1, -1, -1, 2, 2, 2, -1, -1, -1];
const BRIGHT: Kernel = [1, 1, 1, 1, 1, 1, 1, 1, 1];
const TWO_ROWS: Kernel = [-1, 2, -1, -1, 2, -1, 0, 0, 0];

const KINDS: PictureKind[] = [
  { scratch: 'v', spot: false },
  { scratch: 'h', spot: false },
  { scratch: null, spot: true },
  { scratch: null, spot: false },
  { scratch: 'v', spot: true },
  { scratch: 'h', spot: true },
];

function batches(seed: number, id: string, n: number, lights: Light[], kinds = KINDS) {
  const rng = rngOf(seed, id);
  const mixed = kinds.flatMap((k) => lights.map((light) => ({ ...k, light })));
  return {
    train: makePictures(rng.fork('train'), { n, prefix: 'a', kinds: mixed }).map(packPicture),
    test: makePictures(rng.fork('test'), { n, prefix: 'b', kinds: mixed }).map(packPicture),
  };
}

function probe(draft: VisionLevelInput, plan: VisionPlan, taskId = 'main'): VisionResult {
  const level = parseVisionLevel(draft);
  const task = visionTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`${draft.id} 没有订单 ${taskId}`);
  return runVision(task, plan);
}

/** 离线检查的结果，和契约的结果放在一起看 */
const extra = (name: string, ok: boolean, detail: string) => ({ name, ok, detail });

// ---------- 第 1 关 ----------

const V01 = (seed: number): VisionLevelInput => ({
  id: 'V01',
  version: 1,
  kind: 'vision',
  workshop: 'vision',
  title: '相机上线',
  intro: [
    '新产品的表面有细小的划痕，原来的传感器测不出来。工位上装了一台相机，拍出来是 16×16 的灰度小图：每个格子是一个像素，数字越大越亮。',
    '相机配了一个 3×3 的“探头”。探头在图上一格一格地滑，每到一处，把九个数和盖住的九个像素对应相乘再相加，得到一个新的数。所有位置的结果拼成一张“特征图”，最亮的一格不低于阈值，就报“有划痕”。',
  ],
  order: ['填好探头里的九个数，让竖向的划痕“亮起来”。', '验收批 18 张图：有竖划痕的都要报，别的（横划痕、斑点、干净的）都不报。'],
  hints: [
    '点开一张有竖划痕的图：划痕那一列的像素是 4，两边是 1。探头要对“中间亮、两边暗”有反应，对一整片都亮（斑点）没有反应。',
    '中间一列填正数，左右两列填负数，而且九个数加起来是 0：这样盖在一片亮度相同的地方时，正负正好抵消，结果是 0。',
    '三行都填 −1、2、−1，阈值调到 13 左右。',
  ],
  debrief: [
    '探头在图上滑动、每到一处做一次“对应相乘再相加”，这个运算叫“卷积”。探头里的九个数叫“卷积核”，滑完得到的那张图叫“特征图”。',
    '特征图上的每一格只由它盖住的九个像素算出来，和图上别的地方无关。这叫“局部计算”：划痕出现在图的哪里，探头都是同一个。',
    '九个数加起来是 0 的探头，盖在亮度均匀的地方结果是 0。所以它不管这一片有多亮，只管亮度在哪里起了变化。',
    '把探头转 90 度，它找的就是横向的划痕。卷积核的样子，决定了它对什么样的图案有反应。',
  ],
  terms: ['convolution', 'conv-kernel', 'feature-map', 'local-computation'],
  tags: ['convolution', 'feature-map'],
  labs: [LAB],
  mode: 'detect',
  data: batches(seed, 'V01', 18, ['old']),
  target: 'v',
  threshold: { min: 0, max: 40, step: 1 },
  plans: {
    blank: { source: 'hand', kernel: [0, 0, 0, 0, 0, 0, 0, 0, 0], threshold: 0 },
    bright: { source: 'hand', kernel: BRIGHT, threshold: 15 },
    vertical: { source: 'hand', kernel: VERTICAL, threshold: 13 },
    'vertical-low': { source: 'hand', kernel: VERTICAL, threshold: 5 },
    'vertical-high': { source: 'hand', kernel: VERTICAL, threshold: 30 },
    'two-rows': { source: 'hand', kernel: TWO_ROWS, threshold: 9 },
    horizontal: { source: 'hand', kernel: HORIZONTAL, threshold: 13 },
  },
  start: { plan: 'blank' },
  pass: [{ type: 'maxErrors', value: 0 }],
  followUps: [
    {
      id: 'horizontal',
      intro: ['另一条线上的划痕是横向的。竖向的探头还装在相机上：先送检看看，再改。'],
      order: ['再做一个找横向划痕的探头。', '验收批 18 张图：有横划痕的都要报，别的都不报。'],
      hints: [
        '竖向的探头对横划痕没有反应：横划痕那一行，探头的 −1、2、−1 正好抵消。',
        '把“中间一列正、两边两列负”换成“中间一行正、上下两行负”。',
        '第一行填 −1、−1、−1，第二行填 2、2、2，第三行填 −1、−1、−1，阈值 13 左右。',
      ],
      target: 'h',
      pass: [{ type: 'maxErrors', value: 0 }],
      start: { plan: 'vertical' },
    },
  ],
  contract: [
    { name: '空白的探头：每张图都报', plan: 'blank', expect: { pass: false, violates: ['maxErrors'] } },
    { name: '九个数全填 1（只看亮不亮）：分不开划痕和斑点', plan: 'bright', expect: { pass: false, violates: ['maxErrors'] } },
    { name: '竖向探头、阈值 13：通过', plan: 'vertical', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 } } },
    { name: '只填两行的竖向探头：也通过', plan: 'two-rows', expect: { pass: true } },
    { name: '阈值太低：误报', plan: 'vertical-low', expect: { pass: false }, expectMetric: { falseAlarm: { min: 1 }, missed: { max: 0 } } },
    { name: '阈值太高：漏报', plan: 'vertical-high', expect: { pass: false }, expectMetric: { missed: { min: 1 }, falseAlarm: { max: 0 } } },
    { name: '横向探头找不到竖划痕', plan: 'horizontal', expect: { pass: false, violates: ['maxErrors'] } },
    { name: '第二张订单：竖向探头找不到横划痕', task: 'horizontal', plan: 'vertical', expect: { pass: false, violates: ['maxErrors'] } },
    { name: '第二张订单：横向探头通过', task: 'horizontal', plan: 'horizontal', expect: { pass: true } },
  ],
});

// ---------- 第 2 关 ----------

const V02 = (seed: number): VisionLevelInput => ({
  id: 'V02',
  version: 1,
  kind: 'vision',
  workshop: 'vision',
  title: '换了灯',
  intro: [
    '车间换了一半的灯。新灯下拍的图，每个像素都是旧灯下的 3 倍亮。上一关的竖向探头和阈值原样装在这里。',
    '这一关多了一个“预处理”元件：亮度归一化。它在探头之前把整张图乘上一个数，让每张图的平均亮度都变成 2。',
  ],
  order: ['新灯、旧灯下拍的图混在一起，探头要都认得。', '验收批 24 张图，一张也不判错。'],
  hints: [
    '看新灯下的斑点图：亮度是 3 倍，探头算出来的数也是 3 倍，比旧灯下真正的划痕还高。阈值调高，旧灯下的划痕就漏了；调低，新灯下的斑点就误报。',
    '打开“亮度归一化”。归一化之后，同一种图在两种灯下算出来的数差不多，这时再调阈值。',
    '打开亮度归一化，阈值调到 22 左右。',
  ],
  debrief: [
    '探头算的是“对应相乘再相加”：像素亮 3 倍，结果就大 3 倍。阈值是按旧灯定的，换了灯就不合适了。',
    '亮度归一化是一种“图像预处理”：在探头之前，先把和缺陷无关的差别（这里是灯的亮度）去掉。',
    '学习机学到的九个数不是整数，也不像你填的那样整齐。它只管在试产批上把损失降下去，不管这些数好不好看。',
    '学习机是从几个不同的起点各学一遍，留下最好的一个。起点不同，学到的探头就不同，有的起点会停在很差的位置。',
    '这里的学习机只学一个探头。实验课上的卷积神经网络同时学很多个探头、叠好几层，道理相同，计算量大得多，所以放在实验课上用 Python 训练。',
  ],
  terms: ['image-preprocessing', 'brightness-normalization', 'learned-feature', 'local-minimum'],
  tags: ['preprocessing', 'learned-kernel'],
  labs: [LAB],
  mode: 'detect',
  data: batches(seed, 'V02', 24, ['old', 'new']),
  target: 'v',
  threshold: { min: 0, max: 60, step: 1 },
  canNormalize: true,
  plans: {
    'raw-13': { source: 'hand', kernel: VERTICAL, threshold: 13 },
    'raw-30': { source: 'hand', kernel: VERTICAL, threshold: 30 },
    'norm-13': { source: 'hand', kernel: VERTICAL, threshold: 13, normalize: true },
    'norm-22': { source: 'hand', kernel: VERTICAL, threshold: 22, normalize: true },
    'learned-norm': { source: 'learned', normalize: true },
    'learned-raw': { source: 'learned', normalize: false },
  },
  start: { plan: 'raw-13' },
  pass: [{ type: 'maxErrors', value: 0 }],
  followUps: [
    {
      id: 'learner',
      intro: [
        '探头里的九个数一定要人来填吗？这张订单多了一台学习机：它照着试产批，用梯度下降自己把九个数和阈值调出来。',
        '把探头换成“学习机学的”，看看它学到的九个数和你填的像不像。',
      ],
      order: ['换成学习机学出来的探头。', '验收批 24 张图，一张也不判错。'],
      hints: [
        '在“探头从哪来”里选“学习机学的”。学到的九个数和阈值显示在下面，不能手改。',
        '归一化开着和关着，学习机学到的探头不一样：它是照着它看到的图学的。两种都试试，看试产批上各判错几张。',
        '选“学习机学的”，打开亮度归一化，再送检。',
      ],
      // 这组参数是 explore-vision2.ts 试出来的：再多的起点、再多的轮数，学得好的种子也只有六成左右
      learner: { epochs: 200, rate: 0.1, restarts: 24, spread: 0.5, seed },
      pass: [{ type: 'maxErrors', value: 0 }],
      start: { plan: 'norm-22' },
    },
  ],
  contract: [
    { name: '上一关的探头和阈值，原样用：新灯下的图误报', plan: 'raw-13', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { falseAlarm: { min: 1 } } },
    { name: '阈值调高：旧灯下的划痕漏了', plan: 'raw-30', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { missed: { min: 1 } } },
    { name: '归一化之后还用原来的阈值：过不了', plan: 'norm-13', expect: { pass: false, violates: ['maxErrors'] } },
    { name: '归一化，阈值 22：通过', plan: 'norm-22', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 } } },
    { name: '第一张订单上没有学习机', plan: 'learned-norm', expect: { halted: true, issues: ['learnerNotAllowed'] } },
    { name: '学习机：归一化之后学到的探头通过，中间一列比两边高', task: 'learner', plan: 'learned-norm', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 }, centerContrast: { min: 0.5 } } },
    { name: '学习机：手填的探头在这张订单上照样通过', task: 'learner', plan: 'norm-22', expect: { pass: true } },
  ],
});

// ---------- 第 3 关 ----------

const ONE_SCRATCH: PictureKind[] = [
  { scratch: 'v', spot: false },
  { scratch: 'h', spot: true },
  { scratch: 'v', spot: true },
  { scratch: 'h', spot: false },
];

const V03 = (seed: number): VisionLevelInput | null => {
  const draft: VisionLevelInput = {
    id: 'V03',
    version: 1,
    kind: 'vision',
    workshop: 'vision',
    title: '划痕在哪',
    intro: [
      '打磨机械臂要去把划痕磨掉。只告诉它“这张图有划痕”不够，它要知道划痕在哪一块。',
      '特征图上已经有位置了：哪一格亮，就是探头在哪里碰到了划痕。把够亮的格子框成一个矩形，交给机械臂。框得准不准，用“重叠程度”衡量：框出来的区域和真实区域重叠的面积，除以两者合起来的面积。',
    ],
    order: ['这一批的图上都有一道划痕，竖的横的都有。框出它在哪。', ''],
    hints: [
      '只装竖向探头，横划痕的图上一格也不亮，框不出来。两个探头都装上。',
      '“亮到多少算数”调低，斑点和杂点也被框进去，框变得很大；调高，划痕两头不够亮的格子被丢掉，框变短。看图上实线框和虚线框差多少。',
      '两个探头都装上，“亮到多少算数”调到 {spark}。',
    ],
    debrief: [
      '“这张图有没有划痕”是“图像分类”：一张图一个答案。“划痕在哪”是“目标检测”：答案里带着位置。',
      '特征图保留了位置：卷积是在每个位置上各算一次，所以哪里有反应是知道的。分类时取“最亮的一格”，把位置丢掉了；定位时不能丢。',
      '重叠程度的术语是“交并比”（IoU）：两个区域的交集除以并集。完全重合是 1，一点不沾是 0。框大了、框小了、框偏了，都会让它变小。',
      '划痕两头的格子，探头只盖住了划痕的一截，算出来的数比中间小。所以“亮到多少算数”不能按中间最亮的地方定。',
    ],
    terms: ['image-classification', 'object-detection', 'iou'],
    tags: ['detection', 'iou'],
    labs: [LAB],
    mode: 'locate',
    data: batches(seed, 'V03', 16, ['old'], ONE_SCRATCH),
    spark: { min: 1, max: 24, step: 1 },
    probes: { vertical: { name: '竖向探头', kernel: VERTICAL }, horizontal: { name: '横向探头', kernel: HORIZONTAL } },
    plans: {
      'vertical-only': { probes: ['vertical'], spark: 11 },
      'both-low': { probes: ['vertical', 'horizontal'], spark: 5 },
      'both-high': { probes: ['vertical', 'horizontal'], spark: 17 },
    },
    start: { plan: 'vertical-only' },
    ratingNames: { quality: '重叠' },
  };

  // 参考方案：两个探头都装，亮点阈值取两批图上平均重叠程度最高的一档
  let best: { spark: number; score: number; result: VisionResult } | null = null;
  for (let spark = 7; spark <= 15; spark++) {
    const result = probe(draft, { probes: ['vertical', 'horizontal'], spark });
    const score = result.train.stats.meanIou + result.test.stats.meanIou;
    if (!best || score > best.score) best = { spark, score, result };
  }
  if (!best) return null;
  const ref = best.result.test.stats;
  const high = probe(draft, draft.plans!['both-high']).test.stats;
  const low = probe(draft, draft.plans!['both-low']).test.stats;
  // 参考方案要明显比“调得太高”“调得太低”好，门槛才定得下来
  const floor = Math.round((ref.meanIou - 0.08) * 100) / 100;
  if (ref.unlocated > 0 || ref.worstIou < 0.6 || Math.max(high.meanIou, low.meanIou) > floor - 0.04) return null;
  const gap = Math.round((1 - ref.meanIou) * 100) / 100;

  return {
    ...draft,
    order: ['这一批的图上都有一道划痕，竖的横的都有。框出它在哪。', `验收批 16 张图：每一张都要框出来，平均重叠程度不低于 ${floor}。`],
    hints: draft.hints!.map((h) => h.replace('{spark}', String(best!.spark))),
    plans: { ...draft.plans, reference: { probes: ['vertical', 'horizontal'], spark: best.spark } },
    pass: [
      { type: 'maxUnlocated', value: 0 },
      { type: 'minMeanIou', value: floor },
    ],
    rating: { quality: { metric: 'overlapGap', good: Math.round((gap + 0.05) * 100) / 100, excellent: Math.round((gap + 0.01) * 100) / 100 } },
    contract: [
      { name: '只装竖向探头：横划痕框不出来', plan: 'vertical-only', expect: { pass: false, violates: ['maxUnlocated'] }, expectMetric: { unlocated: { min: 4 } } },
      { name: '两个探头、阈值太低：框进了别的东西，重叠程度不够', plan: 'both-low', expect: { pass: false, violates: ['minMeanIou'] }, expectMetric: { unlocated: { max: 0 } } },
      { name: '两个探头、阈值太高：框短了或者框不出来', plan: 'both-high', expect: { pass: false } },
      { name: '参考方案：通过，重叠评为优秀', plan: 'reference', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '参考方案比阈值太高时平均重叠程度至少高 0.1', compare: { a: 'reference', b: 'both-high', metric: 'meanIou', aMinusB: { min: 0.1 } } },
    ],
  };
};

// ---------- 第 4 关 ----------

/** 八张一轮：正常的竖划痕 1 张，浅的竖划痕 2 张，带反光的 3 张（其中一张另有横划痕），干净的 1 张，带斑点的 1 张 */
const FAINT_AND_GLARE: PictureKind[] = [
  { scratch: 'v', spot: false },
  { scratch: 'v', spot: false, faint: true },
  { scratch: null, spot: false, glare: 'v' },
  { scratch: null, spot: false },
  { scratch: 'v', spot: false, faint: true },
  { scratch: null, spot: false, glare: 'v' },
  { scratch: null, spot: true },
  { scratch: 'h', spot: false, glare: 'v' },
];

/** 出口件：漏检贵。普通件：误检贵 */
const EXPORT_PRICES = { missed: 500, falseAlarm: 50 };
const COMMON_PRICES = { missed: 50, falseAlarm: 300 };

const V04 = (seed: number): VisionLevelInput | null => {
  const draft: VisionLevelInput = {
    id: 'V04',
    version: 1,
    kind: 'vision',
    workshop: 'vision',
    title: '误检和漏检',
    intro: [
      '这一批零件不好判。有的划痕很浅，在特征图上不够亮；有的零件表面有一小段反光，不是缺陷，在特征图上却有点亮。两样分不干净。',
      '阈值放低，反光被当成划痕，零件白白送去打磨一次，这叫“误检”（也叫误报）。阈值抬高，浅划痕被放过去，客户收到了要退货，这叫“漏检”（也叫漏报）。两种错各要赔多少钱，写在订单上。',
      '探头是第 1 关的竖向探头，已经装好了。你只调阈值：每调一个阈值，点一次“试产运行”，墙上的图就多一对点。',
    ],
    order: ['这一批是出口件：漏检一张赔 500 元，误检一张白打磨一次 50 元。', '探头是现成的，你只调阈值。', ''],
    hints: [
      '多试几个阈值，每个都点“试产运行”。看墙上的图：阈值越低，误检越多、漏检越少；阈值越高正好反过来。没有哪个阈值能让两样都是 0。',
      '这张订单上漏检一张的钱顶十张误检。宁可多打磨几张，也别放过浅划痕：阈值往低处调，直到漏检是 0。',
      '把阈值调到 {t}。',
    ],
    debrief: [
      '探头给每张照片一个分数（特征图上最亮的一格），阈值在分数上切一刀。浅划痕和反光的分数混在一起，这一刀切在哪都会错几张：往低处切，误检多；往高处切，漏检多。',
      '同一批照片、同一个探头，两张订单最合适的阈值不一样。因为两种错的代价不一样：出口件怕漏检，阈值要低；打磨工位排不过来时怕误检，阈值要高。',
      '所以阈值不是“模型算出来的一个数”，是按代价定的。只说“判错了几张”不够，要把漏检和误检分开数，再各乘上它的代价。',
      '实验课上做缺陷分类时也要这样看：不只看准确率，还要分开看漏掉了几个、多报了几个。把阈值从低到高扫一遍，画出两条线，就是在做误检漏检分析。',
    ],
    terms: ['fn-fp', 'asymmetric-cost', 'threshold-tradeoff'],
    tags: ['false-positive', 'false-negative', 'threshold'],
    labs: [LAB],
    mode: 'detect',
    data: batches(seed, 'V04', 24, ['old'], FAINT_AND_GLARE),
    target: 'v',
    threshold: { min: 4, max: 20, step: 1 },
    given: VERTICAL,
    prices: EXPORT_PRICES,
    plans: {
      'from-v01': { source: 'hand', threshold: 13 },
      low: { source: 'hand', threshold: 5 },
      high: { source: 'hand', threshold: 20 },
    },
    start: { plan: 'from-v01' },
    pass: [{ type: 'maxCost', value: 0 }],
    followUps: [
      {
        id: 'common',
        intro: [
          '同一批照片，同一个探头，换了一张订单。这一批是普通件，漏检一张赔得不多；可是打磨工位排不过来，每误检一张都要占掉一个工时。',
          '上一张订单的阈值原样留在这里：先送检看看，再改。',
        ],
        order: ['这一批是普通件：漏检一张赔 50 元，误检一张占用打磨工位 300 元。', '还是只调阈值。', ''],
        hints: [
          '上一张订单的阈值很低，误检了好几张。在这张订单上，每一张误检是 300 元。',
          '这张订单上误检比漏检贵得多。阈值往高处调，直到误检降下来；这时会漏掉几张浅划痕，每张只赔 50 元。',
          '把阈值调到 {t}。',
        ],
        prices: COMMON_PRICES,
        pass: [{ type: 'maxCost', value: 0 }],
        start: { plan: 'export-best' },
      },
    ],
  };

  const tasks = visionTasks(parseVisionLevel(draft));
  const sweeps = tasks.map((task) => sweepThreshold(task, { source: 'hand' }));
  /**
   * 试产批上代价最小的那些阈值（可能不止一个），和通关的上限：它们在验收批上最高的代价，再放宽一张便宜的错。
   * 放宽这一点，是因为验收批和试产批不是同一批图，差一张是常事；不放宽的话常常只有唯一的一个阈值能过。
   */
  const bestOf = (sweep: SweepPoint[], i: number) => {
    const prices = tasks[i].prices!;
    const least = Math.min(...sweep.map((p) => p.train.cost));
    const ties = sweep.filter((p) => p.train.cost === least);
    return { ties, pick: ties[Math.floor((ties.length - 1) / 2)], limit: Math.max(...ties.map((p) => p.test.cost)) + Math.min(prices.missed, prices.falseAlarm) };
  };
  const [a, b] = sweeps.map(bestOf);
  const at = (sweep: SweepPoint[], t: number) => sweep.find((p) => p.threshold === t)!;
  // 学生按试产批挑出来的阈值，不管挑的是并列的哪一个，验收批上都要过；它拿到另一张订单上要过不了
  if (a.pick.threshold >= b.pick.threshold) return null;
  if (a.ties.some((p) => at(sweeps[1], p.threshold).test.cost <= b.limit)) return null;
  if (b.ties.some((p) => at(sweeps[0], p.threshold).test.cost <= a.limit)) return null;
  // 两张订单上都得有可挑的余地：最好的阈值不在旋钮的两头，而且真的要拿一种错去换另一种
  if (a.pick.threshold <= 5 || b.pick.threshold >= 20) return null;
  if (a.pick.train.falseAlarm === 0 || b.pick.train.missed === 0) return null;

  const fill = (lines: string[], t: number) => lines.map((line) => line.replace('{t}', String(t)));
  return {
    ...draft,
    order: [draft.order[0], draft.order[1], `验收批 24 张：漏检、误检的代价合计不超过 ${a.limit} 元。`],
    hints: fill(draft.hints!, a.pick.threshold),
    pass: [{ type: 'maxCost', value: a.limit }],
    plans: { ...draft.plans, 'export-best': { source: 'hand', threshold: a.pick.threshold }, 'common-best': { source: 'hand', threshold: b.pick.threshold } },
    followUps: draft.followUps!.map((f) => ({
      ...f,
      order: [f.order[0], f.order[1], `验收批 24 张：漏检、误检的代价合计不超过 ${b.limit} 元。`],
      hints: fill(f.hints!, b.pick.threshold),
      pass: [{ type: 'maxCost', value: b.limit }],
    })),
    contract: [
      { name: '第 1 关的阈值 13：漏掉了浅划痕，出口件赔不起', plan: 'from-v01', expect: { pass: false, violates: ['maxCost'] }, expectMetric: { missed: { min: 1 } } },
      { name: '阈值拧到很低：一张不漏，可是误检太多', plan: 'low', expect: { pass: false, violates: ['maxCost'] }, expectMetric: { missed: { max: 0 }, falseAlarm: { min: 6 } } },
      { name: '出口件：按试产批挑出来的阈值通过', plan: 'export-best', expect: { pass: true } },
      { name: '出口件：用普通件的阈值过不了', plan: 'common-best', expect: { pass: false, violates: ['maxCost'] } },
      { name: '普通件：用出口件的阈值过不了', task: 'common', plan: 'export-best', expect: { pass: false, violates: ['maxCost'] } },
      { name: '普通件：按试产批挑出来的阈值通过', task: 'common', plan: 'common-best', expect: { pass: true } },
      { name: '普通件：阈值拧到头，一张不误检，可是连正常的划痕都漏了', task: 'common', plan: 'high', expect: { pass: false, violates: ['maxCost'] }, expectMetric: { falseAlarm: { max: 0 }, missed: { min: 7 } } },
      { name: '出口件的阈值比普通件的误检多', compare: { a: 'export-best', b: 'common-best', metric: 'falseAlarm', aMinusB: { min: 1 } } },
      { name: '出口件的阈值比普通件的漏检少', compare: { a: 'export-best', b: 'common-best', metric: 'missed', aMinusB: { max: -1 } } },
    ],
  };
};

// ---------- 第 5 关 ----------

/** 四张一轮：竖划痕、横划痕、麻点、合格，各占四分之一 */
const THREE_DEFECTS: PictureKind[] = [
  { scratch: 'v', spot: false },
  { scratch: 'h', spot: false },
  { scratch: null, spot: false, dot: true },
  { scratch: null, spot: false },
];

const SPOT: Kernel = [0, -1, 0, -1, 4, -1, 0, -1, 0];
const SPOT_WEAK: Kernel = [0, -1, 0, -1, 2, -1, 0, -1, 0];

const V05 = (seed: number): VisionLevelInput => ({
  id: 'V05',
  version: 1,
  kind: 'vision',
  workshop: 'vision',
  title: '三种缺陷',
  intro: [
    '打磨工位要知道的不只是“有没有缺陷”，还有“是哪一种”：竖划痕、横划痕要顺着方向磨，斑点要点磨。这一批的斑点很小，只有一个像素那么大，比划痕还亮一点。',
    '办法是三个探头各管一种。每张照片让三个探头各滑一遍，各取最亮的一格，哪个探头最亮就判成哪一种；三个都低于阈值，就是合格。',
    '竖向、横向两个探头是第 1 关做过的，已经装好了。斑点探头空着，由你来填。这一关每个数可以填 −4 到 4。',
  ],
  order: ['填好斑点探头的九个数，让三个探头把三种缺陷分开。', '验收批 24 张（竖划痕、横划痕、斑点、合格各 6 张），一张也不判错。'],
  hints: [
    '看混淆矩阵的“斑点”那一行：实际是斑点的照片被判成了什么。再点开一张斑点的照片：亮点是 5，四周是 1。斑点探头要对“中间亮、四周暗”有反应。',
    '竖向探头在亮点上也有 8 那么亮。斑点探头在亮点上要比 8 亮得多才抢得过它：中间的数要填大；上下左右填负数，这样压在划痕上时正负抵消，不会和竖向、横向探头抢划痕。',
    '中间填 4，上下左右填 −1，四个角填 0，阈值留在 10。',
  ],
  debrief: [
    '“有没有划痕”只有两种答案。“是哪一种缺陷”有好几种答案，叫“多分类”。做法是给每一类算一个分数，取分数最高的那一类。',
    '这里每一类的分数就是一个探头的特征图上最亮的一格。实验课上的卷积神经网络也是这个路子：前面一层层的卷积核提取特征，最后给每一类一个分数，取最大的。',
    '那张表叫“混淆矩阵”：每一行是实际的类别，每一列是判成的类别。对角线上是判对的，其余的格子告诉你“哪一类被错当成了哪一类”，比一个“判错几张”有用得多。',
    '探头的样子决定它认什么：竖向探头中间一列亮，斑点探头中间一点亮、四周暗。把竖向探头照搬过来当斑点探头，它在亮点上不比原来的竖向探头亮，斑点还是分不出来。',
  ],
  terms: ['multi-class', 'class-score', 'multi-class-confusion'],
  tags: ['multi-class', 'confusion-matrix'],
  labs: [LAB],
  mode: 'classify',
  data: batches(seed, 'V05', 24, ['old'], THREE_DEFECTS),
  threshold: { min: 0, max: 30, step: 1 },
  kernelRange: { min: -4, max: 4 },
  probes: { vertical: { name: '竖向探头', kernel: VERTICAL }, horizontal: { name: '横向探头', kernel: HORIZONTAL } },
  plans: {
    blank: { kernel: [0, 0, 0, 0, 0, 0, 0, 0, 0], threshold: 10 },
    'copy-vertical': { kernel: VERTICAL, threshold: 10 },
    'copy-vertical-low': { kernel: VERTICAL, threshold: 8 },
    'copy-horizontal': { kernel: HORIZONTAL, threshold: 8 },
    weak: { kernel: SPOT_WEAK, threshold: 10 },
    reference: { kernel: SPOT, threshold: 10 },
    'reference-low': { kernel: SPOT, threshold: 3 },
  },
  start: { plan: 'blank' },
  pass: [{ type: 'maxErrors', value: 0 }],
  contract: [
    { name: '斑点探头空着：斑点一张也认不出来', plan: 'blank', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 6 } } },
    { name: '照搬竖向探头：斑点还是分不出来', plan: 'copy-vertical', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 6 } } },
    { name: '照搬竖向探头、阈值调低：斑点被判成竖划痕', plan: 'copy-vertical-low', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 6 } } },
    { name: '照搬横向探头：过不了', plan: 'copy-horizontal', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 6 } } },
    { name: '中间只填 2：在亮点上抢不过竖向探头', plan: 'weak', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 6 } } },
    { name: '参考的斑点探头：通过，试产批也一张不错', plan: 'reference', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 } } },
    { name: '参考的斑点探头、阈值太低：合格的被判成有缺陷', plan: 'reference-low', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { falseAlarm: { min: 1 }, missed: { max: 0 } } },
  ],
});

// ---------- 术语表 ----------

const glossary: Glossary = {
  convolution: { term: '卷积', text: '拿一个小模板在图上滑动，每到一处，把模板里的数和它盖住的像素对应相乘再相加。游戏里的“探头”做的就是这个运算。' },
  'conv-kernel': { term: '卷积核', text: '卷积用的那个小模板，例如 3×3 的九个数。这九个数决定了它对什么样的图案有反应。' },
  'feature-map': { term: '特征图', text: '卷积核在整张图上滑一遍得到的结果。哪里亮，说明那里有卷积核要找的图案。' },
  'local-computation': { term: '局部计算', text: '特征图上的每一格只由它盖住的那一小块像素算出来。同一个卷积核用在图的每个位置上，图案出现在哪里都认得。' },
  'image-preprocessing': { term: '图像预处理', text: '在提取特征之前先对图做的处理，用来去掉和任务无关的差别，例如光照的明暗。' },
  'brightness-normalization': { term: '亮度归一化', text: '把每张图的整体亮度调到同一个水平。这样灯亮一点暗一点，后面的计算结果不跟着变。' },
  'learned-feature': { term: '学到的特征', text: '卷积核里的数不由人来填，而是用训练数据和梯度下降调出来的。卷积神经网络里的卷积核都是这样得到的。' },
  'local-minimum': { term: '局部最优', text: '损失比周围都小，却不是最小的位置。梯度下降从不同的起点出发，可能停在不同的局部最优上。' },
  'image-classification': { term: '图像分类', text: '给整张图一个类别，例如“有划痕”或“没有划痕”。' },
  'object-detection': { term: '目标检测', text: '不仅说出图上有什么，还要框出它在哪里。' },
  iou: { term: '交并比（IoU）', text: '框出来的区域和真实区域的重叠面积，除以两者合起来的面积。完全重合是 1，不沾边是 0。游戏里叫“重叠程度”。' },
  'threshold-tradeoff': { term: '阈值的取舍', text: '分数不低于阈值就报“有缺陷”。阈值调低，漏检少了、误检多了；调高则反过来。阈值定在哪，要看两种错各自的代价。' },
  'multi-class': { term: '多分类', text: '答案不止两种的分类，例如“竖划痕、横划痕、斑点、合格”。常见的做法是给每一类算一个分数，取最高的。' },
  'multi-class-confusion': { term: '多分类的混淆矩阵', text: '类别不止两种时，混淆矩阵有几类就是几行几列：每一行是实际的类别，每一列是判成的类别。对角线上是判对的，别的格子说明哪一类被错当成了哪一类。' },
  'class-score': { term: '类别分数', text: '模型给每一个类别打的分。分数最高的那一类就是它的判断。游戏里每一类的分数是一个探头的特征图上最亮的一格。' },
};

// ---------- 写出 ----------

const clash = glossaryClashes(glossary, 'glossary-vision');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

/** 每一关除了契约之外的离线检查 */
function offline(id: string, input: VisionLevelInput) {
  const tasks = visionTasks(parseVisionLevel(input));
  if (id === 'V01') {
    const bright = bestThresholdErrors(tasks[0], BRIGHT, false);
    return [extra('穷举：只看亮不亮的探头，阈值取多少都分不开', bright.errors > 0, `最少判错 ${bright.errors} 张`)];
  }
  if (id === 'V02') {
    const raw = bestThresholdErrors(tasks[0], VERTICAL, false);
    return [extra('穷举：不做归一化，竖向探头的阈值取多少都过不了', raw.errors > 0, `最少判错 ${raw.errors} 张（阈值 ${raw.threshold}）`)];
  }
  if (id === 'V04') {
    // 把阈值从头拧到尾：两张订单各自能过的阈值，一个也不重合；两批图合起来看，最省钱的阈值也不是同一个
    const sweeps = tasks.map((task) => sweepThreshold(task, { source: 'hand' }));
    const passing = sweeps.map((sweep, i) => sweep.filter((p) => p.test.cost <= tasks[i].pass[0].value).map((p) => p.threshold));
    const shared = passing[0].filter((t) => passing[1].includes(t));
    const cheapest = sweeps.map((sweep) => {
      const least = Math.min(...sweep.map((p) => p.train.cost + p.test.cost));
      return sweep.filter((p) => p.train.cost + p.test.cost === least).map((p) => p.threshold);
    });
    return [
      extra('穷举：没有一个阈值能两张订单都过', shared.length === 0 && passing.every((list) => list.length > 0), `出口件能过的阈值 ${passing[0].join('、')}；普通件能过的 ${passing[1].join('、')}`),
      extra('穷举：两张订单各自最省钱的阈值不同', cheapest[0].every((t) => !cheapest[1].includes(t)), `出口件 ${cheapest[0].join('、')}；普通件 ${cheapest[1].join('、')}`),
      extra('穷举：出口件没有哪个阈值能漏检、误检都是 0', sweeps[0].every((p) => p.train.missed + p.train.falseAlarm > 0 && p.test.missed + p.test.falseAlarm > 0), ''),
    ];
  }
  return [];
}

const builders: [string, (seed: number) => VisionLevelInput | null][] = [
  ['V01', V01],
  ['V02', V02],
  ['V03', V03],
  ['V04', V04],
  ['V05', V05],
];

const shared = loadGlossary();
console.log('视觉工位：');
for (const [id, build] of builders) {
  // 第 2 关每个种子都要训练两次学习机，少试一些
  const sample = id === 'V02' ? 40 : 100;
  const { level: input, seed } = pickSeed(id, build, (candidate) => [...checkVisionContract(parseVisionLevel(candidate)), ...offline(id, candidate)], sample);
  const level = parseVisionLevel(input);
  // 术语可以是别的车间已经讲过的（例如质检线的“漏报与误报”“混淆矩阵”）
  for (const term of level.terms ?? []) if (!glossary[term] && !shared[term]) throw new Error(`${id} 引用了没有的术语 ${term}`);
  saveJson(join(LEVEL_DIR, `${id}.json`), { ...input, seed });
}
saveJson(join(ROOT, 'src/content/text/glossary-vision.json'), glossary);
console.log(`已写出 ${builders.length} 个关卡和 ${Object.keys(glossary).length} 条术语。`);
