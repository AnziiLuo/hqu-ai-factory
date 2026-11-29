import { roundTo } from '../data/types';
import { makeParts } from '../neuron/level';
import { makeEmbedding } from '../repair/data';
import { createRng } from '../rng';
import { backward, flatten, forward, KNOB_NAMES, randomChip, trainChip, update } from '../neuron/backprop';
import type { DemoLab } from './lab';

/**
 * 三个拆机演示的脚本。演示不是关卡：没有通关条件和评级，是一步一步往下看的讲解，中间有一两次“先猜再看”。
 * 每一步里出现的数字都是这里现算出来的；问题的答案也是算出来的，不是写死的。
 * 记忆带和谁在看谁各有一步“你来动手”（lab.ts）：学生自己调，要做到的几件事都做过一遍才能往下看。
 */

export interface DemoQuestion {
  prompt: string;
  options: string[];
  /** 正确的是第几个选项（从 0 数） */
  answer: number;
  /** 揭晓之后的说明 */
  explain: string;
}

export interface DemoTable {
  caption: string;
  head: string[];
  rows: (string | number)[][];
}

export type DemoFigure =
  | { kind: 'curve'; summary: string; xLabel: string; yLabel: string; points: { x: number; y: number }[] }
  | { kind: 'series'; summary: string; lines: { name: string; values: number[] }[]; threshold?: { value: number; name: string } }
  | { kind: 'words'; summary: string; words: { text: string; x: number; y: number }[]; highlight: string[]; /** 猜完才画出来的词 */ reveal: string[] }
  | { kind: 'weights'; summary: string; query: string; items: { text: string; weight: number; self?: boolean }[] };

export interface DemoStep {
  title: string;
  lines: string[];
  table?: DemoTable;
  figure?: DemoFigure;
  question?: DemoQuestion;
  /** 这一步由学生自己动手 */
  lab?: DemoLab;
}

export interface Demo {
  id: string;
  title: string;
  /** 从哪里接过来 */
  entry: string;
  /** 对应的关卡，地图上据此写“做完某一关再看” */
  after: string;
  concepts: string;
  steps: DemoStep[];
  /** 结尾的一句：这个演示省略了什么 */
  omitted: string;
  terms: string[];
}

const n2 = (v: number): number => roundTo(v, 2);
const n3 = (v: number): number => roundTo(v, 3);
const n4 = (v: number): number => roundTo(v, 4);
const pct = (v: number): string => `${Math.round(v * 100)}%`;

// ---------- 演示 1：误差往回传 ----------

export const BACKPROP = { seed: 1, rate: 1, epochs: 2000, parts: { n: 24, prefix: 'p', min: 2, max: 6, margin: 0.8 } };

export function backpropParts() {
  return makeParts(createRng('demo-backprop').fork('parts'), BACKPROP.parts);
}

function backpropDemo(): Demo {
  const parts = backpropParts();
  const start = randomChip(createRng(`demo-backprop-${BACKPROP.seed}`), 1);
  // 拿哪个零件来走一遍：要两个中间闸门的梯度都不太小的，这样每一步的数字都看得清（有的零件会让某个闸门“饱和”，梯度几乎是 0）
  const example = parts
    .map((p) => {
      const f = forward(start, p.hole, p.shaft, p.ok);
      const g = backward(start, p.hole, p.shaft, p.ok, f).grads;
      return { p, f, size: Math.min(Math.abs(g[0]), Math.abs(g[3])) };
    })
    .sort((a, b) => b.size - a.size)[0];
  const { p: part, f } = example;
  const b = backward(start, part.hole, part.shaft, part.ok, f);
  const next = update(start, b.grads, BACKPROP.rate);
  const f2 = forward(next, part.hole, part.shaft, part.ok);
  const trained = trainChip(start, parts, BACKPROP.rate, BACKPROP.epochs);
  const before = flatten(start);
  const after = flatten(next);
  const low = f.y < part.ok;
  const direction = (grad: number): number => (Math.abs(grad) < 1e-9 ? 2 : grad < 0 ? 0 : 1);
  const OPTIONS = ['变大', '变小', '不用动'];
  const firstCurve = trained.curve[0];
  const lastCurve = trained.curve[trained.curve.length - 1];
  const shown = trained.curve.filter((_, i, all) => i === 0 || i === all.length - 1 || i % Math.ceil(all.length / 6) === 0);

  return {
    id: 'demo-backprop',
    title: '误差往回传',
    entry: '拆机关第 2 关之后',
    after: 'D02',
    concepts: '损失、反向传播、参数更新',
    terms: ['forward-pass', 'backpropagation'],
    omitted:
      '这个演示省略了：实际训练常用别的损失函数和更讲究的更新办法，求导由程序自动完成，网络也远不止九个旋钮。另外，起点是事先挑过的：换一个起点，同样的过程可能要多走很多轮，也可能停在一个学不会的位置上。',
    steps: [
      {
        title: '九个旋钮，从乱摆开始',
        lines: [
          '上一关你亲手把双层芯片的九个旋钮调到了位。学习机不知道“间隙”是什么，它是怎么把这九个旋钮找出来的？',
          '它从一组乱摆的位置出发（下表），然后重复同一件事：拿一个零件算一遍，看输出离目标差多少，再把每个旋钮朝“让差距变小”的方向挪一点。',
          '为了能“挪一点”，三个闸门都用平滑输出：加权和过 S 形函数，得到 0 到 1 之间的数。硬判定只有 0 和 1，旋钮挪一点点时输出不变，就不知道该往哪边挪了。',
        ],
        table: { caption: '九个旋钮的起点', head: ['旋钮', '现在的位置'], rows: KNOB_NAMES.map((name, i) => [name, before[i]]) },
      },
      {
        title: '前向：从读数算到输出',
        lines: [
          `拿一个零件：孔径 ${part.hole}，轴径 ${part.shaft}，间隙 ${n2(part.hole - part.shaft)}，${part.ok ? '合格，目标是 1' : '不合格，目标是 0'}。`,
          '从左往右算：两个中间闸门各算出一个 0 到 1 之间的数，输出闸门再把这两个数合起来。',
        ],
        table: {
          caption: '这个零件的前向计算',
          head: ['算到哪', '加权和', '过 S 形函数之后'],
          rows: [
            ['中间闸门一', n3(f.z1), n3(f.h1)],
            ['中间闸门二', n3(f.z2), n3(f.h2)],
            ['输出闸门', n3(f.z), n3(f.y)],
          ],
        },
      },
      {
        title: '损失：离目标差多少',
        lines: [
          `输出是 ${n3(f.y)}，目标是 ${part.ok}。损失取“差的平方的一半”：(${n3(f.y)} − ${part.ok})² ÷ 2 = ${n4(f.loss)}。`,
          `输出比目标${low ? '低' : '高'}。接下来要回答的是：九个旋钮各自该往哪边挪，才能让输出${low ? '高' : '低'}一点。`,
        ],
        question: {
          prompt: `先看离输出最近的一个旋钮。输出比目标${low ? '低' : '高'}，“输出·偏置”应该变大还是变小？`,
          options: OPTIONS,
          answer: direction(b.grads[8]),
          explain: `偏置直接加在输出闸门的加权和上：偏置变大，输出就变大。现在输出偏${low ? '低' : '高'}，所以它该${OPTIONS[direction(b.grads[8])]}。算出来这个旋钮的梯度是 ${n4(b.grads[8])}，更新时朝梯度的反方向挪。`,
        },
      },
      {
        title: '往回传：把误差分给中间闸门',
        lines: [
          `输出闸门的“误差信号”是 ${n4(b.deltaOut)}：它等于（输出 − 目标）乘上 S 形函数在这里的斜率。`,
          '中间闸门没有自己的目标，不知道自己错了多少。办法是把输出闸门的误差信号顺着连线传回去：连线上的权重越大，分到的越多。',
          `中间闸门一分到 ${n4(b.delta1)}，中间闸门二分到 ${n4(b.delta2)}。有了各自的误差信号，中间闸门的旋钮就能像输出闸门的旋钮一样算梯度了。`,
        ],
        table: {
          caption: '误差信号',
          head: ['闸门', '误差信号', '怎么来的'],
          rows: [
            ['输出闸门', n4(b.deltaOut), '（输出 − 目标）× 输出 ×（1 − 输出）'],
            ['中间闸门一', n4(b.delta1), `输出的误差信号 × 连线的权重 ${before[6]} × 闸门一的斜率`],
            ['中间闸门二', n4(b.delta2), `输出的误差信号 × 连线的权重 ${before[7]} × 闸门二的斜率`],
          ],
        },
        question: {
          prompt: '再看离输出最远的一个旋钮：“闸门一·孔径的权重”应该变大还是变小？',
          options: OPTIONS,
          answer: direction(b.grads[0]),
          explain: `它的梯度 = 中间闸门一的误差信号 × 孔径 = ${n4(b.delta1)} × ${part.hole} = ${n4(b.grads[0])}。梯度是${b.grads[0] < 0 ? '负' : '正'}的，朝反方向挪，所以${OPTIONS[direction(b.grads[0])]}。注意它的方向取决于连线的权重（${before[6]}）是正是负：光看“输出偏${low ? '低' : '高'}”猜不出来，要一层一层往回算。`,
        },
      },
      {
        title: '更新：每个旋钮挪一步',
        lines: [`每个旋钮的新位置 = 原来的位置 − 步长 × 梯度。步长取 ${BACKPROP.rate}。`, '九个旋钮是同时挪的，用的都是刚才那一次前向计算的结果。'],
        table: { caption: '一步更新', head: ['旋钮', '原来', '梯度', '挪完'], rows: KNOB_NAMES.map((name, i) => [name, before[i], n4(b.grads[i]), n3(after[i])]) },
      },
      {
        title: '再算一遍：差距小了一点',
        lines: [
          `用挪过的旋钮把同一个零件再算一遍：输出从 ${n3(f.y)} 变成 ${n3(f2.y)}，损失从 ${n4(f.loss)} 变成 ${n4(f2.loss)}。`,
          '只小了一点。一步不够，而且只照顾了一个零件：对这个零件好的挪法，对别的零件不一定好。',
        ],
      },
      {
        title: `对所有零件，重复 ${BACKPROP.epochs} 轮`,
        lines: [
          `所以真正的训练是：每一轮把试产批的 ${parts.length} 个零件都算一遍，梯度取平均，九个旋钮挪一步；这样重复 ${BACKPROP.epochs} 轮。`,
          `平均损失从 ${firstCurve.loss} 降到 ${lastCurve.loss}；按“输出不低于 0.5 就放行”来判，判错的零件从 ${firstCurve.errors} 个降到 ${lastCurve.errors} 个。`,
          `学到的九个旋钮是：${flatten(trained.params).join('、')}。它们不是整数，和你上一关调的不一样，但同样把合格件夹在了中间。`,
        ],
        figure: {
          kind: 'curve',
          summary: `训练曲线：平均损失从 ${firstCurve.loss} 降到 ${lastCurve.loss}。`,
          xLabel: '第几轮',
          yLabel: '平均损失',
          points: trained.curve.map((c) => ({ x: c.epoch, y: c.loss })),
        },
        table: { caption: '训练过程', head: ['第几轮', '平均损失', '判错（个）'], rows: shown.map((c) => [c.epoch, c.loss, c.errors]) },
      },
    ],
  };
}

// ---------- 演示 2：记忆带 ----------

export const MEMORY = {
  /** 每小时的温度：第 6 小时有一个毛刺，最后几个小时持续升温 */
  series: [60, 61, 60, 62, 61, 75, 61, 62, 64, 67, 70, 73, 76],
  keep: 0.7,
  slow: 0.95,
  threshold: 67,
  /** “你来拧”那一步：旋钮的范围，和进来时的位置（不记） */
  knob: { min: 0, max: 0.95, step: 0.05 },
  start: 0,
};

/** 记忆带：状态 = 记住多少 × 上一个状态 +（1 − 记住多少）× 这一小时的读数。第一个小时的状态就是读数 */
export function runTape(series: readonly number[], keep: number): number[] {
  const out: number[] = [];
  for (const [t, x] of series.entries()) out.push(t === 0 ? x : roundTo(keep * out[t - 1] + (1 - keep) * x, 2));
  return out;
}

/** 状态第一次不低于报警线是第几小时（从 1 数）；一直没有是 null */
export function firstAlarm(states: readonly number[], threshold: number): number | null {
  const at = states.findIndex((h) => h >= threshold);
  return at < 0 ? null : at + 1;
}

function memoryDemo(): Demo {
  const { series, keep, slow, threshold } = MEMORY;
  const spikeAt = series.indexOf(Math.max(...series.slice(0, 8)));
  const none = runTape(series, 0);
  const mid = runTape(series, keep);
  const slowStates = runTape(series, slow);
  const alarm = { none: firstAlarm(none, threshold), mid: firstAlarm(mid, threshold), slow: firstAlarm(slowStates, threshold) };
  const hour = (v: number | null) => (v === null ? '一直没有报' : `第 ${v} 小时`);
  const moved = n2(mid[spikeAt] - mid[spikeAt - 1]);
  const jump = series[spikeAt] - series[spikeAt - 1];
  const laterIndex = alarm.slow === null || (alarm.mid !== null && alarm.slow > alarm.mid) ? 1 : alarm.slow === alarm.mid ? 2 : 0;
  // 读数自己从第几小时起一直不低于报警线：这之前报警的，都是被毛刺骗了
  const riseAt = series.length - [...series].reverse().findIndex((x) => x < threshold) + 1;
  // “跟上了”的标准：不比记住 keep 时报得晚
  const latest = alarm.mid ?? series.length;

  return {
    id: 'demo-rnn',
    title: '记忆带',
    entry: '维修站第 6 关的趋势探头',
    after: 'M06',
    concepts: 'RNN、隐状态、序列输出',
    terms: ['rnn', 'hidden-state', 'sequence-output'],
    omitted:
      '这个演示省略了：真正的循环神经网络里，状态是一组数而不是一个数；“记住多少”和“读数占多少”这些系数是训练出来的，每一步还要过一个激活函数。长的序列上它会忘事，所以后来有了 LSTM 这类带“闸门”的结构。',
    steps: [
      {
        title: '探头里有一条记忆带',
        lines: [
          '维修站第 6 关的趋势探头，看的是“过去一段时间里温度怎么变”。把它拆开：里面不是存着一整段温度记录，而是只带着一个数，叫“状态”。',
          `每过一个小时，来一个新读数，状态就更新一次：新状态 = ${keep} × 旧状态 + ${n2(1 - keep)} × 新读数。旧状态占多少，就是它“记住多少”。`,
          '下面是开头几个小时：状态跟着读数走，但走得比读数慢。',
        ],
        table: {
          caption: '开头几个小时',
          head: ['第几小时', '温度读数', '状态', '怎么算的'],
          rows: series.slice(0, 4).map((x, t) => [t + 1, x, mid[t], t === 0 ? '第一个小时，状态就是读数' : `${keep} × ${mid[t - 1]} + ${n2(1 - keep)} × ${x}`]),
        },
      },
      {
        title: '来了一个毛刺',
        lines: [`第 ${spikeAt + 1} 小时，读数突然从 ${series[spikeAt - 1]} 跳到 ${series[spikeAt]}，下一个小时又回到 ${series[spikeAt + 1]}。这是传感器的毛刺，不是设备真的热了。`],
        question: {
          prompt: `读数跳了 ${jump} 度。状态会怎么变？`,
          options: [`跟着跳 ${jump} 度`, '只挪一小步', '完全不动'],
          answer: 1,
          explain: `新读数只占 ${n2(1 - keep)}：状态从 ${mid[spikeAt - 1]} 变到 ${mid[spikeAt]}，只挪了 ${moved} 度，没有到报警线 ${threshold}。如果探头没有记忆、只看当前读数，这个小时就报警了。`,
        },
      },
      {
        title: '每个小时都有一个输出',
        lines: [
          `把整段记录走完。每个小时，探头都拿当时的状态和报警线 ${threshold} 比一次，所以每个小时都有一个输出：报，或者不报。`,
          `最后几个小时温度是持续上升的。状态跟着往上走，在${hour(alarm.mid)}越过报警线。毛刺没有骗到它，真正的升温它跟上了。`,
        ],
        figure: {
          kind: 'series',
          summary: `温度读数和状态随时间的变化。读数在第 ${spikeAt + 1} 小时有一个毛刺，状态只挪了一小步；最后几个小时两者都在上升，状态在${hour(alarm.mid)}越过报警线。`,
          lines: [
            { name: '温度读数', values: series },
            { name: `状态（记住 ${keep}）`, values: mid },
          ],
          threshold: { value: threshold, name: '报警线' },
        },
        table: { caption: '每个小时的读数、状态和输出', head: ['第几小时', '温度读数', '状态', '输出'], rows: series.map((x, t) => [t + 1, x, mid[t], mid[t] >= threshold ? '报警' : '不报']) },
      },
      {
        title: '记得太牢会怎样',
        lines: [`“记住多少”现在是 ${keep}。把它调到 ${slow}：旧状态占 ${slow}，新读数只占 ${n2(1 - slow)}。`],
        question: {
          prompt: '最后那段持续升温，探头报警的时间会怎么变？',
          options: ['报得更早', '报得更晚，或者干脆不报', '和原来一样'],
          answer: laterIndex,
          explain: `记住 ${slow} 时，状态几乎不动：${hour(alarm.slow)}${alarm.slow === null ? '，到记录结束时状态才到 ' + slowStates[slowStates.length - 1] : '越过报警线'}。记得太牢，新情况进不来。`,
        },
      },
      {
        title: '你来拧：记住多少才合用',
        lines: [
          '记得太少，毛刺一来就误报；记得太牢，真的升温了也报不出来。合用的在中间，现在你自己把它找出来。',
          `拧下面的旋钮，图、每个小时的灯和算式都跟着变。读数自己是第 ${riseAt} 小时过报警线的；探头最晚第 ${latest} 小时报出来，才算跟上了。`,
          '看明白了一档，就点“记下这一档”，它会记进下面的表里。太小的、太牢的、合用的，各记下一档。',
          '点一个小时的灯，看那个小时的状态是怎么算出来的；点“从头走一遍”，看状态一个小时一个小时地更新。',
        ],
        lab: { kind: 'tape', series: [...series], threshold, keep: { ...MEMORY.knob }, start: MEMORY.start, spikeAt, riseAt, latest },
      },
      {
        title: '三种记法放在一起',
        lines: ['不记（只看当前读数）：毛刺一来就误报。记得太牢：真的升温了也反应不过来。合适的“记住多少”在两者之间，它该取多少，要看数据。'],
        table: {
          caption: '三种“记住多少”',
          head: ['记住多少', '毛刺那个小时的状态', '第一次报警'],
          rows: [
            ['0（不记）', none[spikeAt], hour(alarm.none)],
            [keep, mid[spikeAt], hour(alarm.mid)],
            [slow, slowStates[spikeAt], hour(alarm.slow)],
          ],
        },
        figure: {
          kind: 'series',
          summary: `三种记法的状态。不记时状态就是读数；记住 ${keep} 时平滑地跟着走；记住 ${slow} 时几乎不动。`,
          lines: [
            { name: '不记', values: none },
            { name: `记住 ${keep}`, values: mid },
            { name: `记住 ${slow}`, values: slowStates },
          ],
          threshold: { value: threshold, name: '报警线' },
        },
      },
    ],
  };
}

// ---------- 演示 3：谁在看谁 ----------

export const ATTENTION = {
  /** 两句工单用的词一模一样，只是“不”字的位置不同 */
  sentences: [
    ['巡检', '异响', '明显', '运行', '不', '平稳'],
    ['巡检', '异响', '不', '明显', '运行', '平稳'],
  ],
  query: '不',
  /** 意思的远近、位置的远近各占多大分量：数越小，这一项越要紧 */
  meaningScale: 4,
  positionScale: 0.2,
  nearest: { word: '杂音', options: ['异响', '过热', '平稳'] },
  /** “你来挪”那一步：要学生让“不”字最关注的词 */
  aim: '明显',
};

const dist2 = (a: [number, number], b: [number, number]): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/**
 * 一个词对句子里别的词的关注权重（单头注意力，打分规则是手工定的）：
 * 分数 = −意思的距离² ÷ meaningScale − 位置的距离² ÷ positionScale，再用 softmax 变成加起来是 1 的权重。
 * position 为假时去掉位置那一项，只按意思打分：这时一个词挪到哪，权重都不变。
 */
export function attend(sentence: readonly string[], at: number, embedding: Record<string, [number, number]> = makeEmbedding(), position = true): { text: string; weight: number; score: number }[] {
  const scores = sentence.map((word, j) => (j === at ? -Infinity : -dist2(embedding[sentence[at]], embedding[word]) / ATTENTION.meaningScale - (position ? (j - at) ** 2 / ATTENTION.positionScale : 0)));
  const top = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - top));
  const sum = exps.reduce((a, b) => a + b, 0);
  return sentence.map((text, j) => ({ text, weight: roundTo(exps[j] / sum, 3), score: roundTo(scores[j], 2) }));
}

function attentionDemo(): Demo {
  const embedding = makeEmbedding();
  const words = Object.entries(embedding).map(([text, [x, y]]) => ({ text, x, y }));
  const { word, options } = ATTENTION.nearest;
  const nearest = options.map((o) => dist2(embedding[word], embedding[o])).reduce((best, d, i, all) => (d < all[best] ? i : best), 0);
  const rows = ATTENTION.sentences.map((sentence) => {
    const at = sentence.indexOf(ATTENTION.query);
    const weights = attend(sentence, at, embedding);
    const top = weights.reduce((best, w, i) => (w.weight > weights[best].weight ? i : best), at === 0 ? 1 : 0);
    return { sentence, at, weights, top: sentence[top] };
  });
  const [first, second] = rows;
  const secondOptions = [...new Set([first.top, second.top, '运行', '明显', '平稳'])].slice(0, 3);
  const weightTable = (r: (typeof rows)[number]): DemoTable => ({
    caption: `“${r.sentence.join(' ')}”里，“${ATTENTION.query}”对每个词的关注`,
    head: ['词', '在句子里的位置', '关注权重'],
    rows: r.weights.map((w, j) => [w.text, j + 1, j === r.at ? '（自己）' : pct(w.weight)]),
  });
  const weightFigure = (r: (typeof rows)[number]): DemoFigure => ({
    kind: 'weights',
    summary: `“${ATTENTION.query}”最关注的词是“${r.top}”。`,
    query: ATTENTION.query,
    items: r.weights.map((w, j) => ({ text: w.text, weight: w.weight, self: j === r.at })),
  });

  return {
    id: 'demo-attention',
    title: '谁在看谁',
    entry: '维修站第 7 关的词向量探头',
    after: 'M07',
    concepts: '词向量、位置与上下文、注意力',
    terms: ['attention', 'positional-info', 'transformer'],
    omitted:
      '这个演示省略了：这里的词向量只有两个数，位置是手工摆的；打分规则也是手工定的。真正的 Transformer 里，词向量有几百上千个数，“谁该看谁”的打分是训练出来的，而且同时有很多组（多头），一层叠一层。这里只演示了其中一组权重是怎么算出来的。',
    steps: [
      {
        title: '词在图上的位置',
        lines: [
          '维修站第 7 关的词向量探头，把每个词变成平面上的一个点（两个数）。意思相近的词挨在一起：白班写“异响”，夜班写“杂音”，这两个点几乎重合。',
          '所以夜班换了说法之后，认关键词的探头不认识“杂音”，词向量探头却知道它和“异响”是一回事。',
        ],
        figure: { kind: 'words', summary: '词向量图：每个词是平面上的一个点，近义词成对地挨在一起。', words, highlight: [word, options[nearest]], reveal: [word] },
        question: {
          prompt: `图上还没有画出“${word}”。猜一猜：它离下面哪个词最近？`,
          options,
          answer: nearest,
          explain: `“${word}”在（${embedding[word].join('，')}），“${options[nearest]}”在（${embedding[options[nearest]].join('，')}），两个点几乎重合。词向量把“写法不同、意思相同”变成了“位置相近”。`,
        },
      },
      {
        title: '一句话里，每个词在看谁',
        lines: [
          `光知道每个词的意思还不够。看这句工单：“${first.sentence.join(' ')}”。“${ATTENTION.query}”字管的是哪个词？`,
          '注意力的做法是：让每个词给句子里别的词打分，分数高的就多“看”一点。这里的打分规则有两条：意思相近的加分，位置挨得近的加分。打完分，把分数换算成加起来是 100% 的权重。',
          `“${ATTENTION.query}”的权重在下面：它主要在看“${first.top}”。`,
        ],
        figure: weightFigure(first),
        table: weightTable(first),
      },
      {
        title: '同样的词，换个位置',
        lines: [`再看另一句：“${second.sentence.join(' ')}”。六个词一个没换，只是“${ATTENTION.query}”字往前挪了两格。`],
        question: {
          prompt: `在这一句里，“${ATTENTION.query}”最关注的词是哪个？`,
          options: secondOptions,
          answer: secondOptions.indexOf(second.top),
          explain: `是“${second.top}”，权重 ${pct(second.weights[second.sentence.indexOf(second.top)].weight)}。上一句里它看的是“${first.top}”。词一样，位置不同，谁在看谁就不同：一句是“${ATTENTION.query}${first.top}”，一句是“${ATTENTION.query}${second.top}”，意思正好相反。`,
        },
      },
      {
        title: `你来挪：“${ATTENTION.query}”字放在哪`,
        lines: [
          `还是这六个词。现在“${ATTENTION.query}”字由你来挪：往前、往后一格一格地挪，下面的权重跟着变。`,
          '打分的两条规矩里，“位置挨得近的加分”这一条可以关掉。关掉之后再挪挪看，就知道位置这一条管的是什么。',
        ],
        lab: { kind: 'attention', words: first.sentence.filter((w) => w !== ATTENTION.query), query: ATTENTION.query, start: first.at, target: ATTENTION.aim },
      },
      {
        title: '位置留住了什么',
        lines: [
          '维修站第 7 关里，只数词、不看先后的探头分不开这两句：它们用的词一模一样。',
          '注意力把位置也算进了打分，所以它知道“不”字挨着谁、管着谁。这就是上下文：同一个词，放在不同的句子里，关注的对象不同，起的作用也不同。',
        ],
        figure: weightFigure(second),
        table: weightTable(second),
      },
    ],
  };
}

/** 三个拆机演示，按建议的先后 */
export function buildDemos(): Demo[] {
  return [backpropDemo(), memoryDemo(), attentionDemo()];
}
