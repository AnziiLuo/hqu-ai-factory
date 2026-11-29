/**
 * 生成拆机关三关（D01、D02、D03）的关卡 JSON 和术语表。
 * 零件由 core/neuron 的生成器按种子产生；复核名额按参考方案的实际结果算出来。
 * 第 3 关的起点也按种子产生，哪些学得会、哪些卡住是在这里真的训练一遍分出来的（探查见 tools/explore-train.ts）。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以文字和数值的调整请改这里。
 *
 * 用法：npx tsx tools/author-neuron.ts
 */
import { join } from 'node:path';
import {
  bestPlainErrors,
  bestSoftErrors,
  checkNeuronContract,
  createRng,
  flatten,
  judgeChip,
  makeParts,
  neuronTasks,
  parseNeuronLevel,
  randomChip,
  runNeuron,
  trainFrames,
  type ContractOutcome,
  type NeuronLevel,
  type NeuronLevelInput,
  type NeuronPlan,
  type NeuronResult,
  type SoftGate,
  type TrainSetup,
} from '../src/core';
import { pickSeed } from './author-kit';
import { glossaryClashes, LEVEL_DIR, loadGlossary, ROOT, saveJson, type Glossary } from './lib';

const LAB = '钢材表面缺陷图像分类';
const rngOf = (seed: number, id: string) => createRng(`neuron-${seed}`).fork(id);

function probe(draft: NeuronLevelInput, plan: NeuronPlan, taskId = 'main'): NeuronResult {
  const level = parseNeuronLevel(draft);
  const task = neuronTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`${draft.id} 没有订单 ${taskId}`);
  return runNeuron(task, plan);
}

const REF: SoftGate = [1, -1, -2];
const BANDS = [0.05, 0.1, 0.2, 0.3, 0.4];
/** 边界件：贴着下限多近、量具的误差多大。用这组数，前 100 个种子里约九成能造出“太窄不行、合适能过、太宽超名额”的一关 */
const EDGE = { count: 10, spread: 0.3, noise: 0.3 };

// ---------- 第 1 关 ----------

const D01 = (seed: number): NeuronLevelInput | null => {
  const rng = rngOf(seed, 'D01');
  const data = {
    train: makeParts(rng.fork('train'), { n: 30, prefix: 'a', min: 2, margin: 0.6 }),
    test: makeParts(rng.fork('test'), { n: 24, prefix: 'b', min: 2, margin: 0.6 }),
  };
  const edgy = {
    train: makeParts(rng.fork('train2'), { n: 24, prefix: 'c', min: 2, margin: 1.5, edge: EDGE }),
    test: makeParts(rng.fork('test2'), { n: 20, prefix: 'd', min: 2, margin: 1.5, edge: EDGE }),
  };
  const draft: NeuronLevelInput = {
    id: 'D01',
    version: 1,
    kind: 'neuron',
    workshop: 'teardown',
    title: '斜着切',
    intro: [
      '新订单：轴承和轴配套出货。传感器量出孔径和轴径两个读数，孔径减轴径是“间隙”。间隙不到 2 的，轴装不进去。',
      '元件栏里多了一个“软闸门”，它可以拆开：里面有两个权重和一个偏置。先用熟悉的普通闸门试试，再拆开软闸门。',
    ],
    order: ['间隙不到 2 的装不进去，不能放行。', `验收批 ${data.test.length} 件，一件也不判错。`],
    hints: [
      '普通闸门只看一个读数。换着读数、挪着阈值试：图上的切分线只能是竖的或横的，而合格和不合格的分界是斜的。',
      '换成软闸门。它把两个读数各乘一个权重，再加上偏置，加权和不小于 0 就放行。两个权重决定线往哪边斜，偏置把线平移。',
      '间隙 = 孔径 − 轴径。要求间隙不小于 2，就是 孔径 − 轴径 − 2 ≥ 0：孔径的权重 +1，轴径的权重 −1，偏置 −2。',
    ],
    debrief: [
      '软闸门就是一个“神经元”：每个读数乘一个“权重”，加起来，再加一个“偏置”，最后过一道判定。',
      '两个权重决定切分线的方向，偏置决定线的位置。普通闸门是它的特例：只有一个权重不是 0，所以线只能横着或竖着。',
      '最后那道判定叫“激活函数”。“不小于 0 就放行”是一刀切的；平滑输出用的是 S 形函数，它把加权和压成 0 到 1 之间的一个分数，在线上正好是 0.5。',
      '权重和偏置同时乘以 2，切分线不动，平滑输出却更“果断”：同一个零件的分数离 0.5 更远。所以带宽要和权重一起看。',
      '这三个旋钮是你手调的。让机器自己把它们调出来，就是神经网络的训练，见拆机演示“误差往回传”。',
    ],
    terms: ['neuron', 'weight', 'bias', 'activation', 'decision-boundary'],
    tags: ['neuron', 'activation'],
    labs: [LAB],
    mode: 'cut',
    data,
    units: ['plain', 'soft'],
    spec: { min: 2 },
    plans: {
      'plain-hole': { unit: 'plain', reading: 'hole', threshold: 5 },
      'plain-shaft': { unit: 'plain', reading: 'shaft', threshold: 4 },
      flat: { unit: 'soft', gate: [1, 0, -5] },
      reference: { unit: 'soft', gate: REF },
      double: { unit: 'soft', gate: [2, -2, -4] },
      shifted: { unit: 'soft', gate: [1, -1, 0] },
      'smooth-narrow': { unit: 'soft', gate: REF, smooth: true, band: BANDS[0] },
      'smooth-wide': { unit: 'soft', gate: REF, smooth: true, band: 0.4 },
    },
    start: { plan: 'plain-hole' },
    ratingNames: { cost: '复核' },
  };

  // 复核带宽：参考闸门上，能让两批都不判错的最窄的一档
  const withEdges: NeuronLevelInput = {
    ...draft,
    followUps: [{ id: 'smooth', order: ['占位'], pass: [], data: edgy, units: ['soft'], bands: BANDS }],
  };
  const clean = (band: number) => {
    const r = probe(withEdges, { unit: 'soft', gate: REF, smooth: true, band }, 'smooth');
    return r.train.stats.errors + r.test.stats.errors === 0 ? r : null;
  };
  const band = BANDS.find((b) => clean(b));
  if (band === undefined || band === BANDS[0] || band === BANDS[BANDS.length - 1]) return null;
  const reviewed = clean(band)!.test.stats.reviewed;
  const wide = probe(withEdges, draft.plans!['smooth-wide'], 'smooth').test.stats.reviewed;
  if (wide < reviewed + 3) return null;
  const quota = reviewed + 1;

  return {
    ...draft,
    plans: { ...draft.plans, 'smooth-ref': { unit: 'soft', gate: REF, smooth: true, band } },
    pass: [{ type: 'maxErrors', value: 0 }],
    followUps: [
      {
        id: 'smooth',
        intro: [
          '新到的一批里，有些件的间隙正好在 2 上下。量具有误差：读数说合格的，不一定真合格。',
          '软闸门可以不直接判，改成输出一个 0 到 1 的分数。打分表把分数靠近 0.5 的送去复核。复核用精密量具，结论总是对的，但名额有限。',
        ],
        order: ['贴着线的件拿不准：打开平滑输出，把拿不准的送复核。', `验收批一件也不判错，送复核的不超过 ${quota} 件。`],
        hints: [
          '硬判定时，贴着线的件总有判错的：读数落在线的哪一边，和它真正合不合格不是一回事。线怎么挪都没用。',
          '打开“平滑输出”，再选复核带宽。带宽越大，送复核的越多；太小，拿不准的还是被直接判了。',
          `权重 +1、−1，偏置 −2，打开平滑输出，带宽选 ${band}。`,
        ],
        data: edgy,
        units: ['soft'],
        bands: BANDS,
        pass: [
          { type: 'maxErrors', value: 0 },
          { type: 'maxReviewed', value: quota },
        ],
        start: { plan: 'reference' },
      },
    ],
    rating: { cost: { metric: 'reviewed', good: quota, excellent: reviewed } },
    contract: [
      { name: '普通闸门看孔径：切不开', plan: 'plain-hole', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '普通闸门看轴径：切不开', plan: 'plain-shaft', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '软闸门只留一个权重，和普通闸门一样切不开', plan: 'flat', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '参考解 +1、−1、−2：通过', plan: 'reference', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 } } },
      { name: '另一组解 +2、−2、−4：通过', plan: 'double', expect: { pass: true } },
      { name: '方向对了、偏置不对：过不了', plan: 'shifted', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '第一张订单上不能用平滑输出', plan: 'smooth-ref', expect: { halted: true, issues: ['smoothNotAllowed'] } },
      { name: '边界件：硬判定有判错的', task: 'smooth', plan: 'reference', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '边界件：带宽太窄，还有判错的', task: 'smooth', plan: 'smooth-narrow', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '边界件：带宽合适，通过，复核评为优秀', task: 'smooth', plan: 'smooth-ref', expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '边界件：带宽太宽，复核名额不够', task: 'smooth', plan: 'smooth-wide', expect: { pass: false, violates: ['maxReviewed'] } },
      { name: '边界件：这张订单上没有普通闸门', task: 'smooth', plan: 'plain-hole', expect: { halted: true, issues: ['unitNotAllowed'] } },
    ],
  };
};

// ---------- 第 2 关 ----------

const D02 = (seed: number): NeuronLevelInput | null => {
  const rng = rngOf(seed, 'D02');
  const data = {
    train: makeParts(rng.fork('train'), { n: 36, prefix: 'a', min: 2, max: 6, margin: 0.6 }),
    test: makeParts(rng.fork('test'), { n: 28, prefix: 'b', min: 2, max: 6, margin: 0.6 }),
  };
  const H1: SoftGate = [1, -1, -2];
  const H2: SoftGate = [-1, 1, 6];
  const draft: NeuronLevelInput = {
    id: 'D02',
    version: 1,
    kind: 'neuron',
    workshop: 'teardown',
    title: '两刀夹住',
    intro: [
      '客户又提了一条：间隙太大的也不行，轴在孔里晃。合格的间隙是 2 到 6。',
      '这一关只有一个元件：双层芯片。里面有三个软闸门：两个中间闸门各看孔径和轴径；第三个闸门不看读数，只看前两个闸门的结果（放行记 1，拦下记 0）。',
    ],
    order: ['间隙在 2 到 6 之间的才放行，太小、太大都拦下。', `验收批 ${data.test.length} 件，一件也不判错。`],
    hints: [
      '一个软闸门只能切一刀。合格件夹在两条斜线中间，所以要两刀：一个中间闸门管“间隙不小于 2”，另一个管“间隙不大于 6”。',
      '两条线摆好之后，切到“中间闸门的输出”那张图：合格件全都落在（1，1）那个角上。第三个闸门要做的是“两个都放行才放行”。',
      '中间闸门一：+1、−1、−2；中间闸门二：−1、+1、+6；第三个闸门：+1、+1、−2。',
    ],
    debrief: [
      '一个神经元只能画一条直线。合格件夹在两条线中间，一条直线怎么摆都分不开。',
      '双层芯片是一个最小的“多层网络”。中间那两个闸门叫“隐藏层”：它们的输出不是最后的答案，而是给下一层用的新读数。',
      '在“中间闸门的输出”那张图上，原来夹在中间的合格件全落到了同一个角上，一刀就切开了。隐藏层做的事，是给数据换一种表示。',
      '这九个旋钮是你手调的。读数更多、层数更多时没法手调，要靠训练，见拆机演示“误差往回传”。',
    ],
    terms: ['multilayer-network', 'hidden-layer', 'nonlinearity', 'representation'],
    tags: ['multilayer', 'hidden-layer'],
    labs: [LAB],
    mode: 'chip',
    data,
    spec: { min: 2, max: 6 },
    plans: {
      blank: { h1: [0, 0, 0], h2: [0, 0, 0], out: [0, 0, 0] },
      reference: { h1: H1, h2: H2, out: [1, 1, -2] },
      swapped: { h1: H2, h2: H1, out: [2, 2, -4] },
      'one-line': { h1: H1, h2: [0, 0, 0], out: [1, 0, -1] },
      either: { h1: H1, h2: H2, out: [1, 1, -1] },
      'reference-linear': { h1: H1, h2: H2, out: [1, 1, -2], linear: true },
    },
    start: { plan: 'blank' },
    pass: [{ type: 'maxErrors', value: 0 }],
    contract: [
      { name: '参考解：通过', plan: 'reference', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 } } },
      { name: '两个中间闸门对调、第三个闸门加倍：也通过', plan: 'swapped', expect: { pass: true } },
      { name: '只用一条线：太大的拦不住', plan: 'one-line', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '第三个闸门调成“有一个放行就放行”：全放过去了', plan: 'either', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '去掉中间闸门的判定：两层退化成一条线，夹不住', plan: 'reference-linear', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '进来时的芯片什么都放行', plan: 'blank', expect: { pass: false, violates: ['maxErrors'] } },
    ],
  };
  return draft;
};

// ---------- 第 3 关 ----------

/** 步长三档：太小（到上限也走不到）、合适、太大（损失来回跳） */
const RATES = [0.3, 3, 100] as const;
const TRAIN = { batch: 250, maxEpochs: 2000, every: 10 };
/** 候选起点的个数；从里面挑出学得会的 4 个、卡住的 2 个 */
const CANDIDATES = 36;
const LEARNERS = 4;
const STUCK = 2;
/** 训练满上限后试产批上还判错这么多件，才算“卡住” */
const STUCK_ERRORS = 5;
/** 损失“来回跳”：相邻两次记录之间变大超过这么多，算跳了一次 */
const JUMP = 0.0005;

/** 种子不合用的原因各出现了几次，写出时报告 */
const skipped: Record<string, number> = {};
const skip = (why: string): null => {
  skipped[why] = (skipped[why] ?? 0) + 1;
  return null;
};

/** 训练满上限（200 次记录）里，跳了不少于这么多次算“来回跳”，不多于这么多次算“不跳” */
const BIG_JUMPS = 20;
const CALM_JUMPS = 2;

const jumps = (losses: number[]): number => losses.filter((v, i) => i > 0 && v > losses[i - 1] + JUMP).length;

const D03 = (seed: number): NeuronLevelInput | null => {
  const rng = rngOf(seed, 'D03');
  const data = {
    train: makeParts(rng.fork('train'), { n: 30, prefix: 'a', min: 2, max: 6, margin: 0.8 }),
    test: makeParts(rng.fork('test'), { n: 24, prefix: 'b', min: 2, max: 6, margin: 0.8 }),
  };
  const [slow, ref, big] = RATES;
  const { batch, maxEpochs } = TRAIN;

  // 候选起点：每个都在三档步长下训练满上限，看结果
  const pool = Array.from({ length: CANDIDATES }, (_, i) => ({ id: i + 1, knobs: flatten(randomChip(rng.fork(`start-${i + 1}`), 1)) }));
  const all: TrainSetup = { ...TRAIN, rates: [...RATES], starts: pool };
  const draftOf = (starts: TrainSetup['starts']): NeuronLevelInput => ({
    id: 'D03',
    version: 1,
    kind: 'neuron',
    workshop: 'teardown',
    title: '让它自己调',
    order: ['占位'],
    mode: 'train',
    data,
    spec: { min: 2, max: 6 },
    train: { ...TRAIN, rates: [...RATES], starts },
  });
  // 直接取训练的各帧来判：同一批零件上的训练有缓存，候选起点各只训练一次
  const outcomeOf = (setup: TrainSetup) => (start: number, rate: number, epochs = maxEpochs) => {
    const knobs = trainFrames(data.train, setup, rate, start)[epochs / TRAIN.every].knobs;
    return { train: judgeChip(knobs, data.train), test: judgeChip(knobs, data.test) };
  };
  const full = outcomeOf(all);
  // 只留“现象干净”的候选：最大的步长下损失来回跳、学不会；另外两档不乱跳
  const lossJumps = (start: number, rate: number) => jumps(trainFrames(data.train, all, rate, start).map((fr) => fr.loss));
  const clean = pool.filter((c) => lossJumps(c.id, big) >= BIG_JUMPS && full(c.id, big).train.stats.errors >= STUCK_ERRORS && lossJumps(c.id, slow) <= CALM_JUMPS && lossJumps(c.id, ref) <= CALM_JUMPS);
  const learners = clean.filter((c) => {
    const r = full(c.id, ref);
    return r.train.stats.errors === 0 && r.test.stats.errors === 0;
  });
  const stuck = clean.filter((c) => RATES.every((rate) => full(c.id, rate).train.stats.errors >= STUCK_ERRORS && full(c.id, rate).test.stats.errors > 0));
  // 参考起点：合适的步长学得会，太小的步长到上限还没学会
  const good = learners.find((c) => full(c.id, slow).test.stats.errors > 0);
  if (learners.length < LEARNERS) return skip('学得会的起点不够');
  if (stuck.length < STUCK) return skip('三档步长下都卡住的起点不够');
  if (!good) return skip('没有“步长太小就学不会”的起点');
  const picked = [good, ...learners.filter((c) => c !== good).slice(0, LEARNERS - 1), ...stuck.slice(0, STUCK)].sort((a, b) => a.id - b.id);
  // 重新编号：1 到 6，学得会的和卡住的混在一起
  const starts = picked.map((c, i) => ({ id: i + 1, knobs: c.knobs }));
  const idOf = (c: { knobs: number[] }) => starts.find((st) => st.knobs === c.knobs)!.id;
  const goodId = idOf(good);
  const stuckIds = stuck.slice(0, STUCK).map(idOf);
  const stuckId = stuckIds[0];
  const draft = draftOf(starts);
  const run = outcomeOf(draft.train!);

  // 参考方案：训练到试产批、验收批都一件不错的那一批为止
  let learned = 0;
  for (let e = batch; e <= maxEpochs && learned === 0; e += batch) {
    const r = run(goodId, ref, e);
    if (r.train.stats.errors === 0 && r.test.stats.errors === 0) learned = e;
  }
  if (learned === 0 || learned <= batch) return skip('参考起点一批就学会了');
  // “卡住”的门槛：比卡住的起点实际判错的件数低两件；学得会的起点都在门槛以下
  const stuckErrors = Math.min(...stuckIds.map((id) => run(id, ref).train.stats.errors));
  const floor = Math.max(3, stuckErrors - 2);
  if (starts.some((st) => !stuckIds.includes(st.id) && run(st.id, ref).train.stats.errors >= floor)) return skip('门槛分不开卡住的和学得会的');

  return {
    ...draft,
    intro: [
      '第 2 关你手调过九个旋钮。读数再多一些、闸门再多一些，就没法手调了。这一关让双层芯片自己调：给它一批标好合格、不合格的试产件，它每一轮把这批件算一遍，看错了多少，九个数各朝着“错得少一点”的方向挪一小步。',
      '要自己调，三个闸门都得换成平滑输出（第 1 关第二张订单见过）。硬判定只说“对”或“错”，不说差多少，芯片不知道该往哪边挪；平滑输出给的是 0 到 1 的分数，数挪一点点，分数就变一点点。最后的分数不低于 0.5 的放行。',
      '你只定两样：步长（每一步挪多大），和从哪里出发（几个编了号的起点，每个起点是随手拧的九个数）。',
    ],
    order: ['间隙在 2 到 6 之间的才放行。这次不手调：选好步长和起点，让芯片自己训练。', `最多训练 ${maxEpochs} 轮。验收批 ${data.test.length} 件，一件也不判错。`],
    hints: [
      `先点“训练 ${batch} 轮”，看损失曲线和图上的两条线。损失降得很慢，是步长太小：到了上限也走不到。损失忽高忽低，是步长太大：每一步都迈过了头。`,
      '步长合适了，损失却停在半路不动，还有判错的？看图上是不是只有一条线在干活。这是起点的问题：换一个起点，从头训练。',
      `步长选 ${ref}，起点选 ${goodId} 号，训练 ${learned} 轮，试产批上一件不错了，再送检。`,
    ],
    debrief: [
      '这就是神经网络的“训练”：把试产件算一遍（前向计算），看错了多少（损失），把误差往回传、算出每个数该往哪边挪（梯度），九个数各挪一小步；这样重复很多轮。这个办法叫“梯度下降”，每一步里的算式见拆机演示“误差往回传”。',
      '步长在这里叫“学习率”。太小，走得慢，到了上限还在半路；太大，每一步都迈过头，损失忽高忽低，停不下来。',
      '平滑输出是训练的前提。硬判定下，旋钮挪一点点，判定多半不变，芯片看不出哪边更好；平滑输出的分数会跟着变一点点，才知道往哪边挪。',
      '训练不一定成功，和从哪儿出发有关。卡住的起点上，只有一条线在干活，损失停在半路：四周看起来都不比这儿更好，芯片就几乎不动了。实际训练时常常换几个起点多试几次。',
      '训练出来的九个数是小数，不在第 2 关旋钮的档位上；这一关的三个闸门都是平滑输出，第 2 关是硬判定。两关各用各的，不能互相填。',
    ],
    terms: ['training', 'loss-function', 'gradient-descent', 'learning-rate', 'initialization', 'plateau'],
    tags: ['training', 'gradient-descent'],
    labs: [LAB],
    plans: {
      // 进来时摆的是学得会的那个起点、最小的步长：第一张订单先碰到“步长”，第二张订单再去找卡住的起点
      fresh: { rate: slow, start: goodId, epochs: 0 },
      untrained: { rate: ref, start: goodId, epochs: 0 },
      reference: { rate: ref, start: goodId, epochs: learned },
      'reference-full': { rate: ref, start: goodId, epochs: maxEpochs },
      'one-batch': { rate: ref, start: goodId, epochs: batch },
      slow: { rate: slow, start: goodId, epochs: maxEpochs },
      big: { rate: big, start: goodId, epochs: maxEpochs },
      'stuck-slow': { rate: slow, start: stuckId, epochs: maxEpochs },
      stuck: { rate: ref, start: stuckId, epochs: maxEpochs },
      'stuck-big': { rate: big, start: stuckId, epochs: maxEpochs },
      'stuck-short': { rate: ref, start: stuckId, epochs: maxEpochs - batch },
      'stuck-other': { rate: ref, start: stuckIds[1], epochs: maxEpochs },
      'off-grid': { rate: ref, start: goodId, epochs: batch + 1 },
    },
    start: { plan: 'fresh' },
    pass: [{ type: 'maxErrors', value: 0 }],
    followUps: [
      {
        id: 'trap',
        intro: [
          '同一块芯片、同一批零件、同一个步长，换一个起点，结果可能完全不一样。',
          `这张订单倒过来，你来出题：找一个让它学不会的起点。步长固定在 ${ref}，就是刚才学得会的那一档。`,
        ],
        order: [`找出一个会卡住的起点。步长已经定在 ${ref}。`, `训练满 ${maxEpochs} 轮，试产批上还判错不少于 ${floor} 件。`],
        hints: [
          `一个起点一个起点地试：选起点，训练满 ${maxEpochs} 轮，看试产批上还判错几件。`,
          '卡住的样子：损失降到半路就平了；图上只有一条线切在合格件的一边，另一条线没有派上用场。',
          `起点选 ${stuckId} 号，训练满 ${maxEpochs} 轮：试产批上还判错 ${run(stuckId, ref).train.stats.errors} 件。`,
        ],
        train: { ...TRAIN, rates: [ref], starts },
        pass: [
          { type: 'minEpochs', value: maxEpochs },
          { type: 'minTrainErrors', value: floor },
        ],
        start: { plan: 'untrained' },
      },
    ],
    contract: [
      { name: '进来时还没有训练：过不了', plan: 'fresh', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '参考的步长和起点：上限之内学会，通过', plan: 'reference', expect: { pass: true }, expectMetric: { trainErrors: { max: 0 }, epochs: { max: maxEpochs } } },
      { name: '参考的步长和起点训练满上限：也通过', plan: 'reference-full', expect: { pass: true } },
      { name: '参考的步长和起点只训练一批：还没学会', plan: 'one-batch', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '步长太小：到上限还没学会', plan: 'slow', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '步长太大：学不会', plan: 'big', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { trainErrors: { min: STUCK_ERRORS } } },
      { name: '卡住的起点，步长太小：学不会', plan: 'stuck-slow', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { trainErrors: { min: STUCK_ERRORS } } },
      { name: '卡住的起点，步长合适：学不会', plan: 'stuck', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { trainErrors: { min: STUCK_ERRORS } } },
      { name: '卡住的起点，步长太大：学不会', plan: 'stuck-big', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { trainErrors: { min: STUCK_ERRORS } } },
      { name: '轮数不是一批的整数倍：不能运行', plan: 'off-grid', expect: { halted: true, issues: ['badKnob'] } },
      { name: '出题：卡住的起点训练满上限，通过', task: 'trap', plan: 'stuck', expect: { pass: true } },
      { name: '出题：另一个卡住的起点也通过', task: 'trap', plan: 'stuck-other', expect: { pass: true } },
      { name: '出题：学得会的起点不算', task: 'trap', plan: 'reference-full', expect: { pass: false, violates: ['minTrainErrors'] } },
      { name: '出题：进来时还没有训练', task: 'trap', plan: 'untrained', expect: { pass: false, violates: ['minEpochs'] } },
      { name: '出题：没训练满上限不算', task: 'trap', plan: 'stuck-short', expect: { pass: false, violates: ['minEpochs'] } },
      { name: '出题：这张订单上步长是定死的', task: 'trap', plan: 'stuck-big', expect: { halted: true, issues: ['badKnob'] } },
    ],
  };
};

/** 第 3 关另外查的几条（方案文档第 4.6 节）：这些说的是全部起点，写不成“某一份预置方案”的契约 */
function trainChecks(level: NeuronLevel): ContractOutcome[] {
  const task = neuronTasks(level)[0];
  const setup = task.train;
  if (!setup) return [{ name: '训练的设置', ok: false, detail: '没有 train' }];
  const big = Math.max(...setup.rates);
  const last = (rate: number, start: number) => {
    const frames = trainFrames(task.data.train, setup, rate, start);
    return { errors: frames[frames.length - 1].errors, jumps: jumps(frames.map((fr) => fr.loss)) };
  };
  const stuckAll = setup.starts.filter((st) => setup.rates.every((rate) => last(rate, st.id).errors >= STUCK_ERRORS)).map((st) => st.id);
  const bigRuns = setup.starts.map((st) => ({ id: st.id, ...last(big, st.id) }));
  const calm = setup.rates.filter((rate) => rate !== big).flatMap((rate) => setup.starts.map((st) => last(rate, st.id).jumps));
  return [
    { name: '至少一个起点在所有步长下都卡住', ok: stuckAll.length > 0, detail: `都卡住的起点：${stuckAll.join('、') || '没有'}` },
    {
      name: '步长最大的一档：每个起点都学不会，损失来回跳',
      ok: bigRuns.every((r) => r.errors >= STUCK_ERRORS && r.jumps >= BIG_JUMPS),
      detail: bigRuns.map((r) => `起点 ${r.id} 判错 ${r.errors} 件、损失变大 ${r.jumps} 次`).join('；'),
    },
    { name: '另外两档步长：损失不来回跳', ok: calm.every((n) => n <= CALM_JUMPS), detail: `损失变大的次数最多 ${Math.max(...calm)} 次` },
  ];
}

// ---------- 术语表 ----------

const glossary: Glossary = {
  neuron: { term: '神经元', text: '神经网络里最小的计算单元：每个输入乘一个权重，加起来，再加偏置，最后过一个激活函数。游戏里叫“软闸门”。' },
  weight: { term: '权重', text: '神经元给每个输入乘的那个数。它决定这个输入起多大作用、往哪个方向起作用。' },
  bias: { term: '偏置', text: '加权和之外另加的一个数。它不改变切分线的方向，只把线平移。' },
  activation: { term: '激活函数', text: '神经元最后那道处理。一刀切的叫阶跃函数；S 形函数（sigmoid）把加权和压成 0 到 1 之间的分数，变化是平滑的，才能一点一点地调。' },
  'decision-boundary': { term: '决策边界', text: '模型把“放行”和“拦下”分开的那条线。一个神经元的决策边界是一条直线（读数更多时是一个平面）。' },
  'multilayer-network': { term: '多层网络', text: '把神经元一层一层接起来：前一层的输出是后一层的输入。游戏里的“双层芯片”是最小的一个。' },
  'hidden-layer': { term: '隐藏层', text: '夹在输入和输出之间的那些神经元。它们的输出不是最后的答案，而是给后面用的中间结果。' },
  nonlinearity: { term: '非线性', text: '激活函数带来的“拐弯”。没有它，多少层加权求和叠在一起都还是一个加权和，只能画出一条直线。' },
  initialization: { term: '初始值', text: '训练开始之前，各个参数先取的数，通常是随机的。从不同的初始值出发，训练可能走到不同的地方：有的学会了，有的卡在半路。' },
  plateau: { term: '平台', text: '损失几乎不再变化的一段。四周看起来都不比这儿更好，梯度很小，参数几乎不动。训练可能在这里停很久，也可能再也出不来。' },
  representation: { term: '表示', text: '同一批数据换一组坐标来看。隐藏层学到的就是一种新的表示：在原来的读数上分不开的，在新的表示里可能一刀就分开了。' },
};

// ---------- 写出 ----------

const clash = glossaryClashes(glossary, 'glossary-teardown');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

const builders: [string, (seed: number) => NeuronLevelInput | null][] = [
  ['D01', D01],
  ['D02', D02],
  ['D03', D03],
];

const shared = loadGlossary();

console.log('拆机关：');
for (const [id, build] of builders) {
  const { level: input, seed } = pickSeed(id, build, (candidate) => {
    const level = parseNeuronLevel(candidate);
    const tasks = neuronTasks(level);
    // 离线检查（方案文档第 4.6 节）：第 1 关只用普通闸门达不到；第 2 关只用一个软闸门达不到
    if (id === 'D03') {
      const outcomes = [...checkNeuronContract(level), ...trainChecks(level)];
      const broken = outcomes.find((o) => !o.ok);
      if (broken) skip(`契约“${broken.name}”不成立`);
      return outcomes;
    }
    const extra = id === 'D01' ? bestPlainErrors(tasks[0]) : bestSoftErrors(tasks[0]);
    return [...checkNeuronContract(level), { name: '穷举：更简单的元件切不开', ok: extra > 0, detail: `最少判错 ${extra} 件` }];
  });
  const level = parseNeuronLevel(input);
  // 第 3 关还用到别的车间已经讲过的术语（训练、损失函数、梯度下降、学习率）
  for (const term of level.terms ?? []) if (!glossary[term] && !shared[term]) throw new Error(`${id} 引用了没有的术语 ${term}`);
  saveJson(join(LEVEL_DIR, `${id}.json`), { ...input, seed });
}
saveJson(join(ROOT, 'src/content/text/glossary-teardown.json'), glossary);
if (Object.keys(skipped).length > 0) console.log(`  D03 不合用的种子：${Object.entries(skipped).map(([why, n]) => `${why} ${n} 个`).join('，')}`);
console.log(`已写出 ${builders.length} 个关卡和 ${Object.keys(glossary).length} 条术语。`);
