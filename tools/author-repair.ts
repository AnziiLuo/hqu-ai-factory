/**
 * 生成维修站八关（M01—M08）的关卡 JSON 和维修站的术语表。
 * 体检卡和工单由 core/repair/data.ts 的生成器按种子产生，写进关卡 JSON；通关门槛按参考方案的实际结果定。
 * 每一关逐个种子去试，取第一个让契约全部成立的，并报告前 100 个种子里成立的比例。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以文字和数值的调整请改这里。
 *
 * 用法：npx tsx tools/author-repair.ts
 */
import { join } from 'node:path';
import {
  checkRepairContract,
  createRng,
  makeCards,
  makeEmbedding,
  makeTickets,
  parseRepairLevel,
  repairTasks,
  runRepair,
  type Card,
  type RepairLevelInput,
  type RepairPlan,
  type RepairResult,
  type Rule,
} from '../src/core';
import { pickSeed } from './author-kit';
import { glossaryClashes, LEVEL_DIR, ROOT, saveJson, type Glossary } from './lib';

const LAB_TREE = '决策树与集成学习';
const LAB_SEQ = '序列与文本';

const READINGS = {
  vib: { name: '振动', unit: '毫米/秒', min: 0, max: 12, step: 0.5 },
  temp: { name: '温度', unit: '℃', min: 40, max: 110, step: 5 },
  cur: { name: '电流', unit: '安', min: 10, max: 50, step: 2 },
};
const ALL_READINGS = ['vib', 'temp', 'cur'];
const SHIFTS = { train: '上个月的体检卡', test: '今天的体检卡' };

const rngOf = (seed: number, id: string) => createRng(`repair-${seed}`).fork(id);

function probe(draft: RepairLevelInput, plan: RepairPlan, taskId = 'main'): RepairResult {
  const level = parseRepairLevel(draft);
  const task = repairTasks(level).find((t) => t.id === taskId);
  if (!task) throw new Error(`${draft.id} 没有订单 ${taskId}`);
  return runRepair(task, plan);
}

const gate = (reading: string, threshold: number, yes: Rule, no: Rule): Rule => ({ reading, threshold, yes, no });

// ---------- 第 1 关 ----------

const M01 = (seed: number): RepairLevelInput | null => {
  const rng = rngOf(seed, 'M01');
  const data = { train: makeCards(rng.fork('train'), { n: 100, prefix: 'a', kind: 'vib' }), test: makeCards(rng.fork('test'), { n: 100, prefix: 'b', kind: 'vib' }) };
  const draft: RepairLevelInput = {
    id: 'M01',
    version: 1,
    kind: 'repair',
    workshop: 'repair',
    title: '九成准确率',
    intro: [
      '维修站每个班次结束给每台设备出一张体检卡：振动、温度、电流。诊断线看卡片决定：停机检修，还是放行。',
      '现在这条诊断线是上一任留下的，一道闸门也没有，所有设备一律放行。厂长只提了一个要求：准确率。',
    ],
    order: ['今天有 100 台设备等着诊断。', '诊断线的准确率不低于 85%。'],
    hints: [
      '先别动它，直接看结果：全部放行的诊断线，准确率是多少？',
      '100 台里大约只有 10 台是故障。全部放行，也就错这 10 台。',
      '什么都不用改，直接送检。',
    ],
    debrief: [
      '100 台里只有 10 台故障，这叫“类别不平衡”。这时一条什么都不干的诊断线也有 90% 的准确率。',
      '准确率把“正常判成正常”和“故障判成故障”混在一起算。故障很少时，它几乎只反映正常设备判得对不对，看不出故障抓没抓住。',
      '该看的是另一个数：真正的故障里抓住了百分之几，叫“召回率”（Recall）。全部放行的召回率是 0。',
      '把所有设备都判成停机，召回率是 100%，可是九十台好设备白白停产。所以抓故障和少误报要一起看，哪一个都不能单独拿来当成绩。',
    ],
    terms: ['class-imbalance', 'accuracy-paradox', 'recall'],
    tags: ['classification', 'imbalance', 'recall'],
    labs: [LAB_TREE],
    mode: 'rule',
    data,
    gates: { readings: ALL_READINGS, max: 1 },
    readings: READINGS,
    batchNames: SHIFTS,
    pass: [{ type: 'minAccuracy', value: 85 }],
    start: { plan: 'all-run' },
    plans: { 'all-run': { tree: 'run' }, 'all-stop': { tree: 'stop' } },
    ratingNames: { quality: '判错' },
  };
  // 在历史体检卡上挑一条判错最少的振动线（取在旋钮的格子上）
  const errorsAt = (reading: string, t: number) => probe(draft, { tree: gate(reading, t, 'stop', 'run') }).train!.stats.errors;
  const best = (reading: keyof typeof READINGS) => {
    const r = READINGS[reading];
    let at = r.min;
    for (let t = r.min; t <= r.max; t += r.step) if (errorsAt(reading, t) < errorsAt(reading, at)) at = t;
    return at;
  };
  const vibLine = best('vib');
  const tempLine = best('temp');
  const ref = probe(draft, { tree: gate('vib', vibLine, 'stop', 'run') }).test!.stats;
  if (ref.fn > 1 || ref.fp > 5) return null;
  return {
    ...draft,
    followUps: [
      {
        id: 'catch',
        intro: ['验收通过了。当天夜里，三台故障设备带病运转，烧了。', '准确率 90%，故障一台没抓到。厂长换了要求：这回要真的把故障抓出来。检修班组一个班最多查 8 台好设备，再多就排不过来了。'],
        order: ['今天的 100 台设备：漏掉的故障不超过 2 台，', '误报不超过 8 台。最多装一道闸门。'],
        hints: [
          '点“加一道闸门”，换不同的读数看图：故障设备（三角）和正常设备（圆点）在哪个读数上分得最开？',
          '故障设备的振动明显偏大。温度和电流上，两种设备混在一起。',
          `选振动，把阈值调到 ${vibLine} 左右：超过的停机检修，没超过的放行。再送检。`,
        ],
        pass: [
          { type: 'maxMissed', value: 2 },
          { type: 'maxFalseAlarm', value: 8 },
        ],
        start: { plan: 'all-run' },
      },
    ],
    plans: {
      ...draft.plans,
      'vib-gate': { tree: gate('vib', vibLine, 'stop', 'run') },
      'temp-gate': { tree: gate('temp', tempLine, 'stop', 'run') },
      'two-gates': { tree: gate('vib', vibLine, 'stop', gate('temp', tempLine, 'stop', 'run')) },
    },
    rating: { quality: { metric: 'errors', good: ref.errors + 2, excellent: ref.errors } },
    contract: [
      { name: '全部放行：准确率 90%，通过；可是故障一台也没抓到', plan: 'all-run', expect: { pass: true }, expectMetric: { accuracy: { min: 90, max: 90 }, missed: { min: 10 } } },
      { name: '全部停机：准确率只有 10%', plan: 'all-stop', expect: { pass: false, violates: ['minAccuracy'] } },
      { name: '抓故障：全部放行过不了', task: 'catch', plan: 'all-run', expect: { pass: false, violates: ['maxMissed'] } },
      { name: '抓故障：全部停机也过不了，误报太多', task: 'catch', plan: 'all-stop', expect: { pass: false, violates: ['maxFalseAlarm'] }, expectMetric: { missed: { max: 0 } } },
      { name: '抓故障：一道振动闸门，通过，判错评为优秀', task: 'catch', plan: 'vib-gate', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '抓故障：用温度切不开', task: 'catch', plan: 'temp-gate', expect: { pass: false } },
      { name: '抓故障：只许装一道闸门', task: 'catch', plan: 'two-gates', expect: { halted: true, issues: ['tooManyGates'] } },
    ],
  };
};

// ---------- 第 2 关 ----------

const MANTRA: Rule = gate('vib', 6, 'stop', gate('temp', 80, gate('cur', 30, 'stop', 'run'), 'run'));

const M02 = (seed: number): RepairLevelInput => {
  const rng = rngOf(seed, 'M02');
  const data = { train: makeCards(rng.fork('train'), { n: 100, prefix: 'a', kind: 'rules' }), test: makeCards(rng.fork('test'), { n: 100, prefix: 'b', kind: 'rules' }) };
  return {
    id: 'M02',
    version: 1,
    kind: 'repair',
    workshop: 'repair',
    title: '师傅的口诀',
    intro: [
      '只看振动，抓不住另一类毛病：带着重负载过热的电机，振动一点不大。',
      '老师傅有三句口诀：“振动过 6，先停再说。振动不大，温度过 80、电流又过 30，也得停。别的放行。”把口诀搭成诊断线。',
    ],
    order: ['把师傅的口诀搭成诊断线，最多三道闸门。', '今天的 100 台设备：漏掉的故障不超过 1 台，误报不超过 2 台。'],
    hints: [
      '看每个位置上写的“流到这里的有几台、其中故障几台”：哪个位置上故障和正常还混在一起，就在那里接着装闸门。',
      '温度高的设备里，有的只是车间热；电流大的设备里，有的只是负载重。两样同时出现才是过热。所以温度闸门“是”的一边，还要再装一道电流闸门。',
      '第一道：振动 > 6，是则停机。否的一边：温度 > 80；是的一边再装：电流 > 30，是则停机，其余放行。',
    ],
    debrief: [
      '你搭出来的就是一棵“决策树”：每道闸门是一个“节点”，按一个读数把设备分成两边，叫一次“分裂”；末端的“停机”或“放行”是“叶子”。',
      '一个位置上如果全是故障或者全是正常，就说它很“纯”。分裂的目的，就是让分出来的两边一边比一边纯。',
      '“温度高而且电流大”这种要两个条件同时成立的规则，在树里是一道闸门接在另一道闸门的一边。树的层数越多，能表达的条件组合越细。',
      '口诀是师傅几十年攒下来的。下一关让机器自己从体检卡里找出这样的口诀。',
    ],
    terms: ['decision-tree', 'node-split-leaf', 'purity'],
    tags: ['decision-tree'],
    labs: [LAB_TREE],
    mode: 'rule',
    data,
    gates: { readings: ALL_READINGS, max: 3 },
    readings: READINGS,
    batchNames: SHIFTS,
    pass: [
      { type: 'maxMissed', value: 1 },
      { type: 'maxFalseAlarm', value: 2 },
    ],
    plans: {
      'all-run': { tree: 'run' },
      mantra: { tree: MANTRA },
      'vib-only': { tree: gate('vib', 6, 'stop', 'run') },
      'vib-temp': { tree: gate('vib', 6, 'stop', gate('temp', 80, 'stop', 'run')) },
      'vib-cur': { tree: gate('vib', 6, 'stop', gate('cur', 30, 'stop', 'run')) },
      'four-gates': { tree: gate('vib', 6, 'stop', gate('temp', 80, gate('cur', 30, 'stop', gate('vib', 3, 'stop', 'run')), 'run')) },
    },
    rating: { quality: { metric: 'errors', good: 1, excellent: 0 } },
    ratingNames: { quality: '判错' },
    contract: [
      { name: '按口诀搭的三道闸门：一台也不错', plan: 'mantra', expect: { pass: true, rating: { quality: 'excellent' } }, expectMetric: { errors: { max: 0 }, trainErrors: { max: 0 } } },
      { name: '只有振动闸门：漏掉过热的那一类', plan: 'vib-only', expect: { pass: false, violates: ['maxMissed'] }, expectMetric: { missed: { min: 5 } } },
      { name: '振动加温度：把车间热的好设备也停了', plan: 'vib-temp', expect: { pass: false, violates: ['maxFalseAlarm'] }, expectMetric: { missed: { max: 0 } } },
      { name: '振动加电流：把负载重的好设备也停了', plan: 'vib-cur', expect: { pass: false, violates: ['maxFalseAlarm'] } },
      { name: '最多三道闸门', plan: 'four-gates', expect: { halted: true, issues: ['tooManyGates'] } },
    ],
  };
};

// ---------- 第 3 关 ----------

const M03 = (seed: number): RepairLevelInput | null => {
  const rng = rngOf(seed, 'M03');
  const data = { train: makeCards(rng.fork('train'), { n: 100, prefix: 'a', kind: 'rules' }), test: makeCards(rng.fork('test'), { n: 100, prefix: 'b', kind: 'rules' }) };
  const draft: RepairLevelInput = {
    id: 'M03',
    version: 1,
    kind: 'repair',
    workshop: 'repair',
    title: '让机器自己分',
    intro: [
      '学习机到了维修站。把上个月的体检卡喂给它，它自己长闸门，不用谁教口诀。',
      '它每长一道闸门，都要在几个候选里挑一个。在它动手之前，你先猜：它会挑哪个读数？',
    ],
    order: ['学习机要长三道闸门。', '每一道都猜出它选的是哪个读数。'],
    hints: [
      '每个候选都写着切完之后两边各有几台、其中故障几台。看哪个候选切出来的两边最“干净”。',
      '学习机只顾眼前这一刀：哪个候选让两边的不纯度降得最多，就选哪个。它不会为了后面的闸门留一手。',
      '第一道是振动：它一刀切出一堆全是故障的设备。后面两道，先温度、再电流。',
    ],
    debrief: [
      '学习机给每个候选算一个数：切完之后两边有多“不纯”（故障和正常混在一起的程度，这里用的是基尼不纯度）。降得最多的那个当选。这个标准叫“分裂准则”。',
      '它一道一道地长，每次只挑眼前最好的一刀，不回头改，这叫“贪心”。贪心长出来的树不一定是最好的树，但算得快，通常也够好。',
      '它长出来的三道闸门，和师傅的口诀几乎一样：振动、温度、电流。口诀是数据里本来就有的规律。',
      '让它一直长下去，它会把上个月的每一张卡都分对，连偶然的波动也记住——这就是质检线第 6 关见过的过拟合。所以要限制树的层数。',
    ],
    terms: ['split-criterion', 'greedy'],
    tags: ['decision-tree', 'split'],
    labs: [LAB_TREE],
    mode: 'guess',
    data,
    learner: { readings: ALL_READINGS, depth: 3, guess: 3 },
    readings: READINGS,
    batchNames: SHIFTS,
    pass: [{ type: 'maxUnguessed', value: 0 }],
    plans: {
      right: { picks: ['vib', 'temp', 'cur'] },
      stumble: { picks: ['temp', 'vib', 'cur', 'temp', 'cur'] },
      half: { picks: ['vib'] },
      none: { picks: [] },
    },
    rating: { quality: { metric: 'mistakes', good: 2, excellent: 0 } },
    ratingNames: { quality: '猜错' },
    contract: [
      { name: '学习机依次选振动、温度、电流；全猜对评为优秀，长出来的树在今天的设备上最多错 2 台', plan: 'right', expect: { pass: true, rating: { quality: 'excellent' } }, expectMetric: { errors: { max: 2 }, gates: { min: 3, max: 3 } } },
      { name: '猜错两次也能过，评级降一档', plan: 'stumble', expect: { pass: true, rating: { quality: 'good' } }, expectMetric: { mistakes: { min: 2, max: 2 } } },
      { name: '只猜出第一道不算完成', plan: 'half', expect: { pass: false, violates: ['maxUnguessed'] } },
      { name: '一道都没猜不算完成', plan: 'none', expect: { pass: false, violates: ['maxUnguessed'] } },
    ],
  };
  const info = probe(draft, { picks: [] }).guess!;
  // 三道闸门要正好是振动、温度、电流；第二道上温度要明显比电流好，学生看候选能判断出来
  if (info.nodes.map((n) => n.chosen).join() !== 'vib,temp,cur') return null;
  const second = info.nodes[1].candidates;
  const gain = (key: string) => second.find((c) => c.reading === key)?.gain ?? 0;
  if (gain('temp') - gain('cur') < 0.01) return null;
  return draft;
};

// ---------- 第 4 关 ----------

const SIZES = [1, 2, 3, 4, 5, 6, 7];
const SIZE_PLANS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'];

const M04 = (seed: number): RepairLevelInput | null => {
  const rng = rngOf(seed, 'M04');
  const data = { train: makeCards(rng.fork('train'), { n: 80, prefix: 'a', kind: 'blob' }), test: makeCards(rng.fork('test'), { n: 80, prefix: 'b', kind: 'blob' }) };
  const draft: RepairLevelInput = {
    id: 'M04',
    version: 2,
    kind: 'repair',
    workshop: 'repair',
    title: '三个臭皮匠',
    intro: [
      '重点监控名单上的这批老设备不好诊断：同样的读数，有的坏有的不坏。学习机学出来的树每次都不一样——换一把数据重新训练，判错的台数能差出好几台。',
      '新到的“学习机组”可以让几台学习机各抓一把数据、各学一棵树，诊断时投票，少数服从多数。先给第 1 台多抓几把，看它有多不稳；再一台一台往上加。',
    ],
    order: ['学习机组最多 7 台，每台各抓一把数据。', ''],
    hints: [
      '先只用一台：多点几次“抓一把”，看它的第一道闸门、它没学过的那些卡上判错几张，是不是每一把都不一样。',
      '每台学习机抓到的数据不一样，学偏的方向也不一样。几台一起投票，各自的偏差互相抵掉一部分。',
      '', // 由下面按实际结果填
    ],
    debrief: [
      '“抓一把”是有放回地抽：抽出来的和原来一样多，但有的卡被抽到好几次，有的一次也没抽到。这叫“有放回抽样”（自助抽样）。',
      '几台学习机各用一把抽出来的数据训练、再投票，这种办法叫 Bagging。随机森林就是在它的基础上做的。',
      '单棵树很“不稳定”：数据稍微一变，树就变。投票没有让每一棵树变聪明，它减小的是这种波动——所以最差的那一次好了很多。',
      '机器不是越多越好：头几台加上去改善明显，再往上加，花的钱多了，结果差不多。',
    ],
    terms: ['bootstrap', 'bagging', 'model-variance'],
    tags: ['ensemble', 'bagging'],
    labs: [LAB_TREE],
    mode: 'ensemble',
    data,
    learner: { readings: ALL_READINGS, depth: 4 },
    ensemble: { sizes: SIZES, draws: 10, seed: `bag-${seed}` },
    readings: READINGS,
    batchNames: { train: '上个月的体检卡', test: '今天的 80 台设备' },
    plans: {
      ...Object.fromEntries(SIZES.map((size, i) => [SIZE_PLANS[i], { size }])),
      // 一台，换成第 3 把：它自己变了，“稳不稳”的考核不变
      regrab: { grabs: [3] },
      // 新加的一台还没抓数据
      empty: { grabs: [0, -1] },
      eight: { size: 8 },
    },
    start: { plan: 'one' },
    ratingNames: { cost: '学习机台数' },
  };
  const bags = Object.fromEntries(SIZES.map((size) => [size, probe(draft, { size }).bag!]));
  const limit = bags[5].worst;
  if (bags[1].worst < limit + 3 || bags[1].worst - bags[1].best < 4) return null;
  // 够用的台数往上都得稳：不能加一台反而过不了
  const passing = SIZES.filter((size) => bags[size].worst <= limit);
  const first = passing[0];
  if (first < 3 || SIZES.some((size) => size >= first && bags[size].worst > limit)) return null;
  // 一台的时候，学生动手抓十把就看得出不稳：它没学过的卡上判错的张数、第一道闸门都要变
  const solo = Array.from({ length: 10 }, (_, grab) => probe(draft, { grabs: [grab] }).bag!.machines[0]);
  const unseenRate = solo.map((m) => m.unseenErrors / Math.max(1, m.unseen));
  if (Math.max(...unseenRate) - Math.min(...unseenRate) < 0.12 || new Set(solo.map((m) => `${m.reading}>${m.threshold}`)).size < 3) return null;
  const hints = [...draft.hints!];
  hints[2] = `点“加一台”加到 ${first} 台，新加的每一台都点“抓一把”，再送检。`;
  const second = passing[1] ?? first;
  return {
    ...draft,
    hints,
    order: ['学习机组最多 7 台，每台各抓一把数据。', `每台都换 10 把数据重新学：最差的一次，今天的 80 台设备判错也不超过 ${limit} 台。`],
    pass: [{ type: 'maxWorstErrors', value: limit }],
    rating: { cost: { metric: 'machines', good: second, excellent: first } },
    contract: [
      { name: '一台学习机：最好和最差的一次至少差 4 台，最差的一次过不了', plan: 'one', expect: { pass: false, violates: ['maxWorstErrors'] }, expectMetric: { spread: { min: 4 } } },
      { name: '一台换一把数据：它自己变了，还是过不了', plan: 'regrab', expect: { pass: false, violates: ['maxWorstErrors'] } },
      { name: '五台投票：通过', plan: 'five', expect: { pass: true } },
      { name: '七台投票：也通过', plan: 'seven', expect: { pass: true } },
      { name: '五台投票，最差的一次比一台时至少少错 3 台', compare: { a: 'one', b: 'five', metric: 'worstErrors', aMinusB: { min: 3 } } },
      { name: `台数评为优秀的是 ${first} 台`, plan: SIZE_PLANS[first - 1], expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '新加的学习机没抓数据：不能运行', plan: 'empty', expect: { halted: true, issues: ['emptyMachine'] } },
      { name: '最多 7 台', plan: 'eight', expect: { halted: true, issues: ['badSize'] } },
    ],
  };
};

// ---------- 第 5 关 ----------

const MAX_ROUNDS = 7;

/** 第 5 关的数据要让“接力一台比一台好”看得出来。返回接力、投票逐台之后的判错台数，和附加条件成立没有 */
function relayShape(draft: RepairLevelInput) {
  const relay = probe(draft, { method: 'relay', rounds: MAX_ROUNDS }).boost!.rounds;
  const vote = probe(draft, { method: 'vote', rounds: MAX_ROUNDS }).boost!.rounds;
  const test = relay.map((r) => r.testErrors);
  const train = relay.map((r) => r.trainErrors);
  const votes = vote.map((r) => r.testErrors);
  const drops = test.filter((e, i) => i > 0 && e < test[i - 1]).length;
  const rise = Math.max(...test.map((e, i) => (i > 0 ? e - test[i - 1] : 0)));
  // 方案里要的：1 台 > 3 台 > 5 台，中间至少有两次下降
  const downhill = test[0] > test[2] && test[2] > test[4] && drops >= 2;
  // 门槛：五台起都过得了
  const limit = Math.max(...test.slice(4));
  let enough = MAX_ROUNDS;
  while (enough > 1 && test[enough - 2] <= limit) enough--;
  // 另外提的：加一台最多多错 1 台；上个月的卡上也是 1 台 > 3 台 > 5 台；至少三台才够；一台、投票都离门槛远
  const steady = rise <= 1 && train[0] > train[2] && train[2] > train[4] && enough >= 3 && test[0] >= limit + 5 && Math.min(...votes) >= limit + 4;
  return { test, train, votes, downhill, steady, limit, enough };
}

const m05Tally = { downhill: 0, steady: 0 };

const M05 = (seed: number): RepairLevelInput | null => {
  const rng = rngOf(seed, 'M05');
  const data = { train: makeCards(rng.fork('train'), { n: 80, prefix: 'a', kind: 'mix' }), test: makeCards(rng.fork('test'), { n: 60, prefix: 'b', kind: 'mix' }) };
  const draft: RepairLevelInput = {
    id: 'M05',
    version: 2,
    kind: 'repair',
    workshop: 'repair',
    title: '专攻疑难',
    intro: [
      '这条线上只有最便宜的小学习机：每台只会切一刀。这批设备的毛病却是振动和温度凑到一起才出的：振动大一点、温度高一点，合起来过了头就坏。横着一刀、竖着一刀，都切不干净。',
      '学习机组有两种接法。“投票”：各抓一把数据、各切一刀、少数服从多数。“接力”：一台接一台，前一台判错的体检卡变大，传给下一台重点学。',
    ],
    order: [`用只会切一刀的小学习机，一台一台接，最多 ${MAX_ROUNDS} 台。`, ''],
    hints: [
      '先试“投票”，加到三四台，看每台切的是哪一刀：它们是不是都切在差不多的地方？',
      '投票的几台各学各的，切的都是最划算的那一刀，剩下的谁也不管。接力的后一台，眼里前面判错的卡变大了，它会换一个地方切。',
      '', // 由下面按实际结果填
    ],
    debrief: [
      '接力时，前一台判错的体检卡在后一台眼里分量变重（图上画得更大），这个分量叫“样本权重”。',
      '一台接一台、每一台专攻前面判错的，最后按各自的把握加权表决，这种办法叫 Boosting（这里用的是 AdaBoost）。',
      '每台只切一刀，几刀拼起来就成了台阶，一级一级贴近那条斜的分界线，所以接上去的台数多了，判错的就少了。两台意见不同时听分量重的那一台，所以第二台常常看不出效果，第三台来了台阶才拼得出来。',
      '投票（Bagging）和接力（Boosting）解决的是两种不同的问题。上一关的树太不稳定，投票让它稳下来；这一关的学习机太简单，一刀切不开，投票帮不上忙，接力才能把几刀拼起来。',
      '接力的代价：它盯着判错的设备学，如果那些“判错”其实是记录本身写错了，它会越学越偏。所以数据脏的时候要小心。',
    ],
    terms: ['sample-weight', 'boosting', 'weak-learner'],
    tags: ['ensemble', 'boosting'],
    labs: [LAB_TREE],
    mode: 'boost',
    data,
    learner: { readings: ['vib', 'temp'], depth: 1 },
    boost: { maxRounds: MAX_ROUNDS, seed: `boost-${seed}` },
    readings: READINGS,
    batchNames: { train: '上个月的体检卡', test: '今天的 60 台设备' },
    start: { plan: 'single' },
    ratingNames: { cost: '学习机台数' },
  };
  const shape = relayShape(draft);
  if (shape.downhill) m05Tally.downhill++;
  if (!shape.downhill || !shape.steady) return null;
  m05Tally.steady++;
  const { limit, enough } = shape;
  const hints = [...draft.hints!];
  hints[2] = `选“接力”，点“再接一台”一直接到 ${enough} 台，再送检。`;
  return {
    ...draft,
    hints,
    order: [`用只会切一刀的小学习机，一台一台接，最多 ${MAX_ROUNDS} 台。`, `今天的 60 台设备，判错不超过 ${limit} 台。`],
    pass: [{ type: 'maxErrors', value: limit }],
    plans: {
      single: { method: 'relay', rounds: 1 },
      'vote-3': { method: 'vote', rounds: 3 },
      'vote-7': { method: 'vote', rounds: MAX_ROUNDS },
      'relay-3': { method: 'relay', rounds: 3 },
      'relay-5': { method: 'relay', rounds: 5 },
      'relay-enough': { method: 'relay', rounds: enough },
      'relay-7': { method: 'relay', rounds: MAX_ROUNDS },
      'relay-8': { method: 'relay', rounds: MAX_ROUNDS + 1 },
    },
    rating: { cost: { metric: 'machines', good: Math.min(MAX_ROUNDS, enough + 1), excellent: enough } },
    contract: [
      { name: '一台小学习机只能切一刀，离门槛至少差 5 台', plan: 'single', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: limit + 5 } } },
      { name: '三台投票：还是那一刀，过不了', plan: 'vote-3', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '七台投票：也过不了', plan: 'vote-7', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '接力 3 台比 1 台判错少', compare: { a: 'single', b: 'relay-3', metric: 'errors', aMinusB: { min: 1 } } },
      { name: '接力 5 台比 3 台判错又少', compare: { a: 'relay-3', b: 'relay-5', metric: 'errors', aMinusB: { min: 1 } } },
      { name: `接力 ${enough} 台：通过，台数评为优秀`, plan: 'relay-enough', expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '接力 7 台：也通过', plan: 'relay-7', expect: { pass: true } },
      { name: '同样是七台，接力比投票至少少错 4 台', compare: { a: 'vote-7', b: 'relay-7', metric: 'errors', aMinusB: { min: 4 } } },
      { name: '最多 7 台', plan: 'relay-8', expect: { halted: true, issues: ['badRounds'] } },
    ],
  };
};

// ---------- 第 6 关 ----------

const WINDOWS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const M06 = (seed: number): RepairLevelInput | null => {
  const rng = rngOf(seed, 'M06');
  const data = {
    train: makeCards(rng.fork('train'), { n: 80, prefix: 'a', kind: 'trend', history: true }),
    test: makeCards(rng.fork('test'), { n: 60, prefix: 'b', kind: 'trend', history: false }),
  };
  // 图上重点画两台：现在的温度差不多，一台正常、一台快要坏了
  const now = (card: Card) => card.series![card.series!.length - 1];
  let spotlight: [Card, Card] | null = null;
  for (const bad of data.train.filter((c) => c.fault === 1)) {
    for (const good of data.train.filter((c) => c.fault === 0)) {
      if (!spotlight || Math.abs(now(bad) - now(good)) < Math.abs(now(spotlight[0]) - now(spotlight[1]))) spotlight = [bad, good];
    }
  }
  if (!spotlight) return null;

  const draft: RepairLevelInput = {
    id: 'M06',
    version: 2,
    kind: 'repair',
    workshop: 'repair',
    title: '看趋势',
    intro: [
      '两台电机现在的温度一模一样，一台好好的，另一台两个小时之后烧了。只看体检卡上“现在”的读数，分不开它们。',
      '设备每小时记一次温度。新到的“趋势探头”不读某一刻的温度，读的是一段时间里温度每小时变多少。学习机再按探头读出的数切一刀。',
    ],
    order: ['装好探头：看现在的温度，还是看一段时间的趋势；在温度曲线上拖出看多长的一段。', ''],
    hints: [
      '看图上那两台设备：现在的温度差不多，过去十几个小时的走法一样吗？',
      '快要坏的设备是最近几个小时才开始升温的。窗口太短，一两个读数的偶然波动就能把它带偏；窗口太长，把很久以前平稳的那一段也算进来，最近的升温就被冲淡了。',
      '', // 由下面按实际结果填
    ],
    debrief: [
      '单独一个时刻的读数丢掉了“先后”。把一段时间里的读数按顺序放在一起看，才看得出变化，这叫“序列信息”。',
      '看多长的一段，叫“时间窗口”。窗口的长短要和你想抓的变化对得上：这里的故障是几个小时内的升温，窗口就该是几个小时。',
      '“以现在为中心”的窗口在历史记录上判得更准，因为它用到了“之后”的温度——快要坏的设备，之后当然更烫。可是真到了要诊断的那一刻，之后的温度还没有发生。这和质检线第 9 关的复检单是同一类错误：用了预测时拿不到的信息。',
      '所以带时间的数据要按时间先后来划分：用以前的记录训练，在以后的记录上检验，而且每一个读数都要问一句——到要判断的那一刻，它存在了吗？',
    ],
    terms: ['sequence-data', 'time-window', 'time-split'],
    tags: ['sequence', 'time-window', 'leakage'],
    labs: [LAB_SEQ],
    mode: 'trend',
    data,
    trend: { windows: WINDOWS, centered: true, spotlight: [spotlight[0].id, spotlight[1].id] },
    readings: { temp: READINGS.temp },
    batchNames: { train: '上个月的记录', test: '今天的 60 台设备' },
    start: { plan: 'now' },
    ratingNames: { quality: '判错' },
  };
  const errors = Object.fromEntries(WINDOWS.map((w) => [w, probe(draft, { probe: 'trend', window: w, align: 'past' }).test!.stats.errors]));
  const nowErrors = probe(draft, { probe: 'now' }).test!.stats.errors;
  const bestWindow = WINDOWS.reduce((a, b) => (errors[b] < errors[a] ? b : a));
  const limit = errors[bestWindow] + 2;
  if (bestWindow === 2 || bestWindow === 12 || nowErrors < limit + 6 || errors[2] < limit + 3 || errors[12] < limit + 3) return null;
  const centered = probe(draft, { probe: 'trend', window: 4, align: 'centered' });
  // 伸到“之后”的窗口，在历史记录上要显得很准
  if (centered.status !== 'halted' || !centered.train || centered.train.stats.errors > 3) return null;
  const hints = [...draft.hints!];
  hints[2] = `选“一段时间的趋势”，在温度曲线上把窗口的左边沿拖到 ${bestWindow - 1} 小时前（窗口 ${bestWindow} 小时，全在过去），再送检。`;
  return {
    ...draft,
    hints,
    order: ['装好探头：看现在的温度，还是看一段时间的趋势；在温度曲线上拖出看多长的一段。', `今天的 60 台设备，判错不超过 ${limit} 台。`],
    pass: [{ type: 'maxErrors', value: limit }],
    plans: {
      now: { probe: 'now' },
      'trend-2': { probe: 'trend', window: 2, align: 'past' },
      'trend-best': { probe: 'trend', window: bestWindow, align: 'past' },
      'trend-12': { probe: 'trend', window: 12, align: 'past' },
      'centered-4': { probe: 'trend', window: 4, align: 'centered' },
      'trend-13': { probe: 'trend', window: 13, align: 'past' },
    },
    rating: { quality: { metric: 'errors', good: errors[bestWindow] + 1, excellent: errors[bestWindow] } },
    contract: [
      { name: '只看现在的温度：分不开', plan: 'now', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '窗口 2 小时：太短，被偶然的波动带偏', plan: 'trend-2', expect: { pass: false, violates: ['maxErrors'] } },
      { name: `窗口 ${bestWindow} 小时：通过，判错评为优秀`, plan: 'trend-best', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '窗口 12 小时：太长，最近的升温被冲淡了', plan: 'trend-12', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '以现在为中心的窗口：今天的设备没有“之后”的读数，诊断线停下', plan: 'centered-4', expect: { halted: true, issues: ['futureReading'] } },
      { name: '窗口最长 12 小时：再长就没有记录了', plan: 'trend-13', expect: { halted: true, issues: ['badWindow'] } },
      { name: '看趋势比只看现在至少少错 6 台', compare: { a: 'now', b: 'trend-best', metric: 'errors', aMinusB: { min: 6 } } },
    ],
  };
};

// ---------- 第 7 关 ----------

const M07 = (seed: number): RepairLevelInput => {
  const rng = rngOf(seed, 'M07');
  const train = makeTickets(rng.fork('train'), { n: 60, prefix: 'a' });
  const text = { embedding: makeEmbedding(), radius: 0.8 };
  // 先表态用的样张：上个月的头三张工单。隐私词是每张开头的姓名和工号
  const sample = train.slice(0, 3);
  const marks = sample.flatMap((card) => (card.tokens ?? []).flatMap((token, i) => (token.pii ? [`${card.id}:${i}`] : [])));
  // 先表态要配的三个新词，和各自的候选
  const ask = [
    { word: '杂音', options: ['异响', '过热', '漏油', '抖动'] },
    { word: '显著', options: ['平稳', '明显', '好转', '未见'] },
    { word: '稳定', options: ['明显', '运行', '平稳', '好转'] },
  ];
  const twins = { 杂音: '异响', 显著: '明显', 稳定: '平稳' };
  return {
    id: 'M07',
    version: 2,
    kind: 'repair',
    workshop: 'repair',
    title: '读工单',
    intro: [
      '巡检工每个班次给设备写一张工单。工单是文字，学习机读不了，要先用“文字探头”把它变成特征。',
      '工单开头有巡检工的姓名和工号。按厂里的规定，个人信息不能交给学习机——探头前面要先装“脱敏器”。不装，验收直接判合规不通过。',
    ],
    order: ['读工单，判断哪些设备要检修。先在样张上点出隐私词：人名和工号不能交给学习机；', '今天的 40 张工单，判错不超过 2 张。'],
    hints: [
      '先表态：在三张样张上点出你认为不该交给学习机的词，再装上脱敏器，看它抹掉的和你点的一样不一样。',
      '装了脱敏器还判错的那些工单：“异响不明显，运行平稳”和“异响明显，运行不平稳”用的词一模一样，只是“不”字的位置不同。关键词探头只看出现了哪些词，不看先后，所以分不开。',
      '样张上点出每张开头的姓名和工号，装脱敏器，换成双词探头（它还看每两个挨着的词），再送检。',
    ],
    debrief: [
      '只数出现了哪些词、不管先后，叫“词袋”。它简单好用，但“不明显”和“明显……不平稳”在它眼里是一回事。',
      '把每两个挨着的词也当作特征（“不+明显”“不+平稳”），叫 2-gram，更一般的说法是 n-gram。它保住了一点点词序。',
      '换了一个班组，“异响”写成“杂音”，“平稳”写成“稳定”。对词袋和 n-gram 来说这是从没见过的新词，等于没写。“词向量”把每个词放到一个空间里，意思相近的词离得近，于是没见过的词也能找到它的近义词。',
      '这里的词向量是手工摆在平面上的示意。真正的词向量有几百维，是从大量文本里训练出来的。',
      '去掉姓名和工号叫“数据脱敏”。它是硬性要求：模型判得再准，也不能拿合规去换。而且人名本来就不该是判断依据——“张伟写的工单多半有故障”这种规律，学到了反而有害。',
    ],
    terms: ['bag-of-words', 'n-gram', 'word-vector', 'data-masking'],
    tags: ['text', 'bag-of-words', 'n-gram', 'word-vector'],
    labs: [LAB_SEQ],
    mode: 'text',
    data: { train, test: makeTickets(rng.fork('test'), { n: 40, prefix: 'b' }) },
    text: { ...text, readers: ['word', 'pair'], sample: sample.map((card) => card.id) },
    batchNames: { train: '上个月的工单', test: '今天的工单' },
    pass: [
      { type: 'maxUnstated', value: 0 },
      { type: 'maxPiiLeaks', value: 0 },
      { type: 'maxErrors', value: 2 },
    ],
    start: { plan: 'raw-word' },
    followUps: [
      {
        id: 'synonyms',
        intro: ['夜班换了一个班组。他们写工单用的是另一套说法：“异响”写成“杂音”，“明显”写成“显著”，“平稳”写成“稳定”。', '学习机还是用上个月的工单训练的。仓库里新到了一种“词向量探头”。'],
        order: ['夜班的 40 张工单，换了说法。先给三个新词各配一个意思最近的老词；', '判错不超过 2 张；人名和工号照样不能交给学习机。'],
        hints: [
          '看判错的工单里标着“不认识”的词：双词探头拿这些词怎么办？',
          '训练时没见过的词，对关键词探头和双词探头来说等于没写。先表态：三个新词，你觉得各自和哪个老词是一回事？词向量探头会替每个新词找一个挨得最近的老词。',
          '三个新词都配好（杂音配异响、显著配明显、稳定配平稳），换成词向量探头，脱敏器留着，再送检。',
        ],
        data: { train, test: makeTickets(rng.fork('night'), { n: 40, prefix: 'c', synonyms: true }) },
        text: { ...text, readers: ['word', 'pair', 'vector'], ask },
        pass: [
          { type: 'maxUnstated', value: 0 },
          { type: 'maxPiiLeaks', value: 0 },
          { type: 'maxErrors', value: 2 },
        ],
        start: { plan: 'pair' },
      },
    ],
    plans: {
      'raw-word': { scrub: false, reader: 'word' },
      word: { scrub: true, reader: 'word', marks },
      'raw-pair': { scrub: false, reader: 'pair', marks },
      pair: { scrub: true, reader: 'pair', marks },
      // 没有先表态就直接装脱敏器
      'pair-silent': { scrub: true, reader: 'pair' },
      // 表态点错了：漏了一个工号，多点了一个普通的词
      'pair-sloppy': { scrub: true, reader: 'pair', marks: [...marks.slice(1), `${sample[0].id}:3`] },
      vector: { scrub: true, reader: 'vector', marks, twins },
      'raw-vector': { scrub: false, reader: 'vector', marks, twins },
      'vector-silent': { scrub: true, reader: 'vector', marks },
      // 配错了一个
      'vector-off': { scrub: true, reader: 'vector', marks, twins: { ...twins, 稳定: '明显' } },
    },
    rating: { quality: { metric: 'errors', good: 1, excellent: 0 }, cost: { metric: 'statedErrors', good: 1, excellent: 0 } },
    ratingNames: { quality: '判错', cost: '配错的词' },
    contract: [
      { name: '不脱敏：合规不通过', plan: 'raw-word', expect: { pass: false, violates: ['maxPiiLeaks'] }, expectMetric: { piiLeaks: { min: 200 } } },
      { name: '关键词探头：分不开“不明显”和“不平稳”，判错 8 张以上', plan: 'word', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 8 }, piiLeaks: { max: 0 } } },
      { name: '双词探头判得准，但不脱敏照样不通过', plan: 'raw-pair', expect: { pass: false, violates: ['maxPiiLeaks'] } },
      { name: '脱敏加双词探头：通过', plan: 'pair', expect: { pass: true }, expectMetric: { errors: { max: 0 }, statedErrors: { max: 0 } } },
      { name: '没有先在样张上表态：不通过', plan: 'pair-silent', expect: { pass: false, violates: ['maxUnstated'] } },
      { name: '表态点错了两处也能过：对照是给学生自己看的', plan: 'pair-sloppy', expect: { pass: true }, expectMetric: { statedErrors: { min: 2, max: 2 } } },
      { name: '第一张订单上还没有词向量探头', plan: 'vector', expect: { halted: true, issues: ['badReader'] } },
      { name: '换了说法：双词探头判错 8 张以上', task: 'synonyms', plan: 'pair', expect: { pass: false, violates: ['maxErrors'] }, expectMetric: { errors: { min: 8 } } },
      { name: '换了说法：关键词探头也不行', task: 'synonyms', plan: 'word', expect: { pass: false, violates: ['maxErrors'] } },
      { name: '换了说法：词向量探头认得近义词，通过，判错评为优秀', task: 'synonyms', plan: 'vector', expect: { pass: true, rating: { quality: 'excellent' } } },
      { name: '换了说法：词向量探头不脱敏也不通过', task: 'synonyms', plan: 'raw-vector', expect: { pass: false, violates: ['maxPiiLeaks'] } },
      { name: '换了说法：没有先给新词配近义词，不通过', task: 'synonyms', plan: 'vector-silent', expect: { pass: false, violates: ['maxUnstated'] }, expectMetric: { unstated: { min: 3, max: 3 } } },
      { name: '换了说法：配错一个也能过，评级降一档', task: 'synonyms', plan: 'vector-off', expect: { pass: true, rating: { cost: 'good' } } },
    ],
  };
};

// ---------- 第 8 关 ----------

const M08 = (seed: number): RepairLevelInput => {
  const rng = rngOf(seed, 'M08');
  const flat = (level: number) => Array.from({ length: 12 }, () => Math.round((level + 1.1 * rng.normal()) * 10) / 10);
  const rising = (level: number) => Array.from({ length: 12 }, (_, i) => Math.round((level + 2.6 * Math.max(0, i - 6) + 1.1 * rng.normal()) * 10) / 10);
  return {
    id: 'M08',
    version: 1,
    kind: 'repair',
    workshop: 'repair',
    title: '追查批次',
    intro: [
      '还记得质检线上被客户退回来的那一批轴承吗？质检线只管拦下坏件，没人知道坏件是哪台设备做出来的。',
      '这一批 80 件依次经过车削、磨削、清洗三道工序，每道工序有两台设备。把源头找出来。检修一台设备要停一个班，最多检修两台。',
    ],
    order: ['找出造成这批缺陷件的那台设备。', '点名之前要证实：检修它、重新生产一批，缺陷件确实少下来。最多检修 2 台。'],
    hints: [
      '看“经过这台设备的零件里，缺陷件占百分之几”。占比高的不止一台——为什么？再看路线：从 2 号车床出来的零件，多半去了哪台磨床？',
      '两台设备常排在同一条路线上，一台有毛病，另一台的零件也跟着缺陷多。光看占比分不出谁是源头。工单和温度曲线也只是线索：有异响的设备不一定做坏零件。',
      '检修 2 号磨床，重新生产一批，看缺陷件是不是少下来了；然后点名 2 号磨床，再送检。',
    ],
    debrief: [
      '把生产路线、缺陷记录、温度曲线和工单放在一起看，叫“多源数据关联”。它能把怀疑的范围缩小到一两台设备。',
      '2 号车床的零件缺陷也多，是因为它的零件大多送去了 2 号磨床。两件事一起出现，叫“相关”；一件事造成另一件事，叫“因果”。相关不等于因果。',
      '工单上的“异响”、缺陷件的占比、升高的温度，都是线索。线索只能告诉你该先查谁。',
      '要证实，就得动手改变它：检修这一台、别的都不动，重新生产一批。缺陷降下来了，才能说是它。这叫“干预”。检修了 2 号车床而缺陷没变，同样是一个结论：不是它。',
      '温度升高的那台确实是源头——但这一点是检修之后才知道的。事先看，2 号车床的“异响”听上去同样可疑。',
    ],
    terms: ['data-linkage', 'correlation-causation', 'intervention'],
    tags: ['transfer', 'causality'],
    labs: [LAB_TREE],
    mode: 'trace',
    trace: {
      stages: [
        { name: '车削', machines: [{ id: 'L1', name: '1 号车床' }, { id: 'L2', name: '2 号车床' }] },
        { name: '磨削', machines: [{ id: 'G1', name: '1 号磨床' }, { id: 'G2', name: '2 号磨床' }] },
        { name: '清洗', machines: [{ id: 'W1', name: '1 号清洗机' }, { id: 'W2', name: '2 号清洗机' }] },
      ],
      // 2 号车床的零件八成送去 2 号磨床，1 号车床的零件八成送去 1 号磨床
      follow: { L1: { G1: 0.8, G2: 0.2 }, L2: { G1: 0.2, G2: 0.8 } },
      culprit: 'G2',
      parts: 80,
      baseRate: 0.04,
      faultRate: 0.5,
      seed: `trace-${seed}`,
      budget: 2,
      clues: [
        { machine: 'L2', text: '工单：2 号车床防护罩有异响，已报修，未处理。' },
        { machine: 'G2', text: '工单：2 号磨床砂轮到期，更换推迟到下周。' },
        { machine: 'W1', text: '巡检：1 号清洗机液位正常。' },
      ],
      curves: { G1: flat(62), G2: rising(60), L2: flat(58) },
    },
    batchNames: { train: '被退回的这一批', test: '重新生产的一批' },
    pass: [
      { type: 'maxUnverified', value: 0 },
      { type: 'maxRepairs', value: 2 },
    ],
    plans: {
      'just-name': { repairs: [], cause: 'G2' },
      'fix-l2': { repairs: ['L2'], cause: 'L2' },
      'fix-g2': { repairs: ['G2'], cause: 'G2' },
      'l2-then-g2': { repairs: ['L2', 'G2'], cause: 'G2' },
      'g2-blame-l2': { repairs: ['G2', 'L2'], cause: 'L2' },
      three: { repairs: ['L1', 'L2', 'G2'], cause: 'G2' },
      nothing: { repairs: [] },
    },
    rating: { cost: { metric: 'repairs', good: 2, excellent: 1 } },
    ratingNames: { cost: '检修台数' },
    contract: [
      { name: '只凭线索点名 2 号磨床：猜对了也不算，还没证实', plan: 'just-name', expect: { pass: false, violates: ['maxUnverified'] } },
      { name: '检修 2 号车床：缺陷没少，点名它不通过', plan: 'fix-l2', expect: { pass: false, violates: ['maxUnverified'] } },
      { name: '检修 2 号磨床：缺陷降下来了，通过，检修台数评为优秀', plan: 'fix-g2', expect: { pass: true, rating: { cost: 'excellent' } } },
      { name: '先查了 2 号车床，再查 2 号磨床：也通过，评级降一档', plan: 'l2-then-g2', expect: { pass: true, rating: { cost: 'good' } } },
      { name: '修好 2 号磨床之后再修 2 号车床，不能把功劳算在车床头上', plan: 'g2-blame-l2', expect: { pass: false, violates: ['maxUnverified'] } },
      { name: '检修三台超出了限制', plan: 'three', expect: { pass: false, violates: ['maxRepairs'] } },
      { name: '什么都不做不通过', plan: 'nothing', expect: { pass: false, violates: ['maxUnverified'] } },
    ],
  };
};

/** 第 8 关另外的条件：两台设备的缺陷占比都很高，光看占比分不出谁是源头 */
const M08Checked = (seed: number): RepairLevelInput | null => {
  const level = M08(seed);
  const original = probe(level, { repairs: [] }).trace!.original;
  const rate = (id: string) => original.machines.find((m) => m.id === id)!.rate;
  if (rate('G2') < 40 || rate('L2') < 30 || rate('G2') - rate('L2') > 15 || rate('G1') > 15) return null;
  return level;
};

// ---------- 术语表 ----------

const glossary: Glossary = {
  'class-imbalance': { term: '类别不平衡', text: '两类样本的数量差得很远，例如 100 台设备里只有 10 台故障。这时很多平常好用的指标会失灵。' },
  'accuracy-paradox': { term: '准确率的局限', text: '准确率是判对的占全部的比例。类别不平衡时，什么都不干、全判成多数那一类，准确率也很高，所以它不能单独说明模型好不好。' },
  recall: { term: '召回率（Recall）', text: '真正的故障里抓住了百分之几。它不管误报了多少，所以要和误报（或 Precision）一起看。' },
  'decision-tree': { term: '决策树', text: '一连串“读数超过阈值吗”的判断，一道接一道，最后得出结论。形状像一棵倒过来的树。' },
  'node-split-leaf': { term: '节点、分裂、叶子', text: '树里的每一道判断是一个节点；按一个读数把样本分成两边，叫一次分裂；不再往下分、直接给出结论的末端叫叶子。' },
  purity: { term: '纯度', text: '一个节点里的样本是不是属于同一类。全是故障或全是正常，最纯；一半一半，最不纯。' },
  'split-criterion': { term: '分裂准则', text: '学习机挑选分裂的标准：哪一刀能让分出来的两边“不纯度”降得最多。常用的不纯度有基尼不纯度和熵。' },
  greedy: { term: '贪心', text: '每一步只挑眼前最好的选择，不回头修改。决策树就是这样一道一道长出来的；它快，但不保证整棵树是最好的。' },
  bootstrap: { term: '有放回抽样', text: '从数据里一张一张地抽，抽完放回去再抽，直到抽出和原来一样多。有的样本被抽到好几次，有的一次也没有。也叫自助抽样。' },
  bagging: { term: 'Bagging', text: '用有放回抽样得到好几份数据，各训练一个模型，预测时投票。它不让单个模型变强，而是让结果更稳定。随机森林是它的一种。' },
  'model-variance': { term: '稳定性（方差）', text: '训练数据稍微一变，模型的结果变化有多大。变化大叫方差大、不稳定。很深的决策树就是这样。' },
  'sample-weight': { term: '样本权重', text: '训练时每个样本的分量。分量重的样本判错了代价更大，模型会优先把它们判对。' },
  boosting: { term: 'Boosting', text: '一个接一个地训练模型，后一个专门去学前面判错的样本（给它们加权重），最后加权表决。它能把很多简单的模型拼成一个强的。AdaBoost 是其中一种。' },
  'weak-learner': { term: '弱学习器', text: '只比瞎猜好一点的简单模型，例如只会切一刀的小决策树。Boosting 用的就是它们。' },
  'sequence-data': { term: '序列数据', text: '有先后顺序的一串读数，例如每小时一次的温度。顺序本身带着信息：同样的几个数，先低后高和先高后低是两回事。' },
  'time-window': { term: '时间窗口', text: '从序列里截出来的一段，用它算出一个特征（例如这一段里每小时升了多少度）。窗口太短容易被偶然的波动带偏，太长又会把要抓的变化冲淡。' },
  'time-split': { term: '按时间划分数据', text: '带时间的数据，要用早的记录训练、晚的记录检验，而且特征里不能用到“要预测的那一刻之后”才有的读数，否则就是用未来的信息预测现在。' },
  'bag-of-words': { term: '词袋', text: '把一段文字看成一袋词：只记出现了哪些词（或各出现几次），不管先后顺序。' },
  'n-gram': { term: 'n-gram', text: '把连着的 n 个词当作一个特征。两个词连在一起叫 2-gram，例如“不+平稳”。它保留了一部分词序。' },
  'word-vector': { term: '词向量', text: '把每个词表示成一串数（空间里的一个点），意思相近的词离得近。这样模型遇到没见过的词，也能借用它的近义词。' },
  'data-masking': { term: '数据脱敏', text: '在数据交给模型之前，去掉或替换其中的个人信息，例如姓名和工号。这是合规要求，不能用模型的效果来抵。' },
  'data-linkage': { term: '多源数据关联', text: '把来自不同地方的记录（生产路线、质检结果、温度曲线、工单）按批次、设备或时间对到一起看。' },
  'correlation-causation': { term: '相关与因果', text: '两件事常常一起出现，叫相关；一件事造成了另一件事，叫因果。相关可能只是因为它们碰巧走了同一条路线。' },
  intervention: { term: '干预', text: '主动改变一个因素、其他的保持不变，再看结果变不变。这是把“线索”变成“证实”的办法。' },
};

// ---------- 写出 ----------

const clash = glossaryClashes(glossary, 'glossary-repair');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

const builders: [string, (seed: number) => RepairLevelInput | null][] = [
  ['M01', M01],
  ['M02', M02],
  ['M03', M03],
  ['M04', M04],
  ['M05', M05],
  ['M06', M06],
  ['M07', M07],
  ['M08', M08Checked],
];

const only = process.argv.slice(2).filter((a) => /^M\d{2}$/.test(a));
console.log('维修站：');
for (const [id, build] of builders) {
  if (only.length > 0 && !only.includes(id)) continue;
  const { level: input, seed } = pickSeed(id, build, (candidate) => checkRepairContract(parseRepairLevel(candidate)));
  if (id === 'M05') console.log(`       其中“接力 1 台 > 3 台 > 5 台、至少两次下降”成立的有 ${m05Tally.downhill} 个；再加上“加一台最多多错 1 台、上个月的卡上也往下走、一台和投票都离门槛远”的有 ${m05Tally.steady} 个`);
  const level = parseRepairLevel(input);
  for (const term of level.terms ?? []) if (!glossary[term]) throw new Error(`${id} 引用了没有的术语 ${term}`);
  saveJson(join(LEVEL_DIR, `${id}.json`), { ...input, seed });
}
saveJson(join(ROOT, 'src/content/text/glossary-repair.json'), glossary);
console.log(`已写出关卡和 ${Object.keys(glossary).length} 条术语。`);
