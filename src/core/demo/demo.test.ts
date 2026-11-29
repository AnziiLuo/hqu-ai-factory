import { describe, expect, it } from 'vitest';
import { makeEmbedding } from '../repair/data';
import { createRng } from '../rng';
import { backward, evaluate, flatten, forward, randomChip, trainChip, unflatten, update } from '../neuron/backprop';
import {
  attentionMove,
  attentionSentence,
  attentionSwitch,
  attentionText,
  attentionView,
  initialLabState,
  labTargets,
  tapeHourText,
  tapeKeeps,
  tapeRecord,
  tapeRows,
  tapeTurn,
  tapeVerdictText,
  tapeView,
  type AttentionLab,
  type DemoLab,
  type LabState,
  type TapeLab,
} from './lab';
import { attend, ATTENTION, BACKPROP, backpropParts, buildDemos, firstAlarm, MEMORY, runTape } from './script';

describe('误差往回传：计算', () => {
  const chip = unflatten([0.3, -0.2, 0.1, -0.4, 0.5, 0.2, 0.7, -0.6, 0.1]);

  it('前向计算与手算一致', () => {
    const f = forward(chip, 2, 1, 1);
    // z1 = 0.3×2 − 0.2×1 + 0.1 = 0.5
    expect(f.z1).toBeCloseTo(0.5, 12);
    expect(f.h1).toBeCloseTo(1 / (1 + Math.exp(-0.5)), 12);
    expect(f.z2).toBeCloseTo(-0.1, 12);
    expect(f.z).toBeCloseTo(0.7 * f.h1 - 0.6 * f.h2 + 0.1, 12);
    expect(f.loss).toBeCloseTo(0.5 * (f.y - 1) ** 2, 12);
  });

  it('九个梯度都和“把旋钮挪一点点、看损失变多少”量出来的一致', () => {
    const base = flatten(chip);
    const analytic = backward(chip, 2, 1, 1).grads;
    const eps = 1e-6;
    base.forEach((_, i) => {
      const up = base.slice();
      const down = base.slice();
      up[i] += eps;
      down[i] -= eps;
      const numeric = (forward(unflatten(up), 2, 1, 1).loss - forward(unflatten(down), 2, 1, 1).loss) / (2 * eps);
      expect(analytic[i]).toBeCloseTo(numeric, 7);
    });
  });

  it('朝梯度的反方向挪一小步，这个零件上的损失变小', () => {
    const before = forward(chip, 2, 1, 1).loss;
    const next = update(chip, backward(chip, 2, 1, 1).grads, 0.5);
    expect(forward(next, 2, 1, 1).loss).toBeLessThan(before);
  });
});

describe('误差往回传：演示用的起点能学会', () => {
  const parts = backpropParts();
  const start = randomChip(createRng(`demo-backprop-${BACKPROP.seed}`), 1);

  it('起点判错不少；训练之后一个也不判错，损失降到原来的五分之一以下', () => {
    const before = evaluate(start, parts);
    const { params, curve } = trainChip(start, parts, BACKPROP.rate, BACKPROP.epochs);
    const after = evaluate(params, parts);
    expect(before.errors).toBeGreaterThan(3);
    expect(after.errors).toBe(0);
    expect(after.loss).toBeLessThan(before.loss / 5);
    expect(curve[0].epoch).toBe(0);
    expect(curve[curve.length - 1].epoch).toBe(BACKPROP.epochs);
  });

  it('同样的起点，训练结果完全相同', () => {
    expect(trainChip(start, parts, BACKPROP.rate, 200)).toEqual(trainChip(start, parts, BACKPROP.rate, 200));
  });
});

describe('记忆带', () => {
  it('状态按式子更新；不记时状态就是读数', () => {
    expect(runTape([60, 70], 0.7)).toEqual([60, 63]);
    expect(runTape(MEMORY.series, 0)).toEqual(MEMORY.series);
  });

  it('毛刺骗得了不记的，骗不了记住 0.7 的；持续升温时记住 0.7 的会报，记得太牢的更晚或者不报', () => {
    const none = firstAlarm(runTape(MEMORY.series, 0), MEMORY.threshold);
    const mid = firstAlarm(runTape(MEMORY.series, MEMORY.keep), MEMORY.threshold);
    const slow = firstAlarm(runTape(MEMORY.series, MEMORY.slow), MEMORY.threshold);
    const spike = MEMORY.series.indexOf(75) + 1;
    expect(none).toBe(spike);
    expect(mid).not.toBeNull();
    expect(mid!).toBeGreaterThan(spike + 2);
    expect(slow === null || slow > mid!).toBe(true);
  });
});

describe('谁在看谁', () => {
  it('权重加起来是 1，自己不算', () => {
    const sentence = ATTENTION.sentences[0];
    const at = sentence.indexOf(ATTENTION.query);
    const weights = attend(sentence, at);
    expect(weights.reduce((s, w) => s + w.weight, 0)).toBeCloseTo(1, 2);
    expect(weights[at].weight).toBe(0);
  });

  it('两句话用的词一样，“不”字关注的词不同，而且都是紧跟在它后面的那个', () => {
    const tops = ATTENTION.sentences.map((sentence) => {
      const at = sentence.indexOf(ATTENTION.query);
      const weights = attend(sentence, at);
      const top = weights.reduce((best, w, i) => (w.weight > weights[best].weight ? i : best), 0);
      expect(top).toBe(at + 1);
      expect(weights[top].weight).toBeGreaterThan(0.55);
      return sentence[top];
    });
    expect([...ATTENTION.sentences[0]].sort()).toEqual([...ATTENTION.sentences[1]].sort());
    expect(tops).toEqual(['平稳', '明显']);
  });

  it('近义词在词向量图上离得最近', () => {
    const e = makeEmbedding();
    const d = (a: string, b: string) => Math.hypot(e[a][0] - e[b][0], e[a][1] - e[b][1]);
    const { word, options } = ATTENTION.nearest;
    expect(d(word, '异响')).toBeLessThan(Math.min(...options.filter((o) => o !== '异响').map((o) => d(word, o))));
  });
});

describe('你来动手：记忆带', () => {
  const lab = buildDemos()
    .flatMap((d) => d.steps)
    .find((s) => s.lab?.kind === 'tape')!.lab as TapeLab;
  const views = tapeKeeps(lab).map((keep) => tapeView(lab, keep));

  it('旋钮的每一档只落在一种情形里：被毛刺骗、报晚了、合用', () => {
    expect(views.length).toBe(Math.round((lab.keep.max - lab.keep.min) / lab.keep.step) + 1);
    for (const v of views) expect([v.fooled, v.late, v.ok].filter(Boolean).length).toBe(1);
  });

  it('三种情形旋钮上都有；从小到大拧，先是被骗、再是合用、最后是报晚了，中间不来回', () => {
    const kinds = views.map((v) => (v.fooled ? 'fooled' : v.ok ? 'ok' : 'late'));
    expect(kinds.filter((k, i) => i === 0 || k !== kinds[i - 1])).toEqual(['fooled', 'ok', 'late']);
    // 合用的不止一档：不是只有唯一的一个数能过
    expect(kinds.filter((k) => k === 'ok').length).toBeGreaterThanOrEqual(2);
  });

  it('进来时旋钮在“不记”上：状态就是读数，毛刺那个小时就报了', () => {
    const start = tapeView(lab, lab.start);
    expect(start.states).toEqual(lab.series);
    expect(start.fooled).toBe(true);
    expect(start.alarms[lab.spikeAt]).toBe(true);
  });

  it('读数从 riseAt 那个小时起一直不低于报警线，前一个小时还低于；讲解里用的那一档正好卡在“最晚”上', () => {
    expect(lab.series.slice(lab.riseAt - 1).every((x) => x >= lab.threshold)).toBe(true);
    expect(lab.series[lab.riseAt - 2]).toBeLessThan(lab.threshold);
    const told = tapeView(lab, MEMORY.keep);
    expect(told.ok).toBe(true);
    expect(told.rise).toBe(lab.latest);
    expect(tapeView(lab, MEMORY.slow).late).toBe(true);
  });

  it('状态和报没报警与 runTape、报警线对得上；合用的一档毛刺那个小时不报', () => {
    for (const v of views) {
      expect(v.states).toEqual(runTape(lab.series, v.keep));
      expect(v.alarms).toEqual(v.states.map((h) => h >= lab.threshold));
      if (v.ok) {
        expect(v.alarms[lab.spikeAt]).toBe(false);
        expect(v.rise!).toBeGreaterThanOrEqual(lab.riseAt);
        expect(v.rise!).toBeLessThanOrEqual(lab.latest);
      }
    }
  });

  it('每个小时的算式和结论里没有算坏的数；算式里写的结果就是那个小时的状态', () => {
    for (const v of views) {
      expect(tapeVerdictText(lab, v)).not.toMatch(/NaN|undefined|null|Infinity/);
      for (const t of lab.series.keys()) {
        const text = tapeHourText(lab, v, t);
        expect(text).not.toMatch(/NaN|undefined|null|Infinity/);
        expect(text).toContain(String(v.states[t]));
        expect(text).toContain(v.alarms[t] ? '报警' : '不报');
      }
    }
  });
});

describe('你来动手：谁在看谁', () => {
  const lab = buildDemos()
    .flatMap((d) => d.steps)
    .find((s) => s.lab?.kind === 'attention')!.lab as AttentionLab;
  const slots = Array.from({ length: lab.words.length + 1 }, (_, i) => i);

  it('挪到哪，句子里都是那几个词，只是“不”字的位置不同；进来时是讲解里的第一句', () => {
    for (const slot of slots) {
      const sentence = attentionSentence(lab, slot);
      expect(sentence[slot]).toBe(lab.query);
      expect(sentence.filter((w) => w !== lab.query)).toEqual(lab.words);
    }
    expect(attentionSentence(lab, lab.start)).toEqual(ATTENTION.sentences[0]);
  });

  it('看位置时：权重和 attend 算的一样，最关注的总是挨着它的词；有一个位置最关注要找的那个词，进来时不是', () => {
    const tops = slots.map((slot) => {
      const view = attentionView(lab, slot, true);
      expect(view.weights.map((w) => w.weight)).toEqual(attend(view.sentence, slot).map((w) => w.weight));
      expect(view.weights[slot].weight).toBe(0);
      expect(Math.abs(view.sentence.indexOf(view.top) - slot)).toBe(1);
      return view.top;
    });
    expect(tops).toContain(lab.target);
    expect(tops[lab.start]).not.toBe(lab.target);
    // 讲解里的第二句就是其中一个答案
    expect(attentionView(lab, ATTENTION.sentences[1].indexOf(lab.query), true).top).toBe(lab.target);
  });

  it('不看位置时：挪到哪，每个词的权重都一样，最关注的也一样', () => {
    const byWord = slots.map((slot) => {
      const view = attentionView(lab, slot, false);
      return { top: view.top, weights: Object.fromEntries(view.weights.filter((_, j) => j !== slot).map((w) => [w.text, w.weight])) };
    });
    for (const one of byWord) expect(one).toEqual(byWord[0]);
    // 而看位置时，至少有两个位置最关注的词不同
    expect(new Set(slots.map((slot) => attentionView(lab, slot, true).top)).size).toBeGreaterThan(1);
    for (const slot of slots) for (const position of [true, false]) expect(attentionText(lab, attentionView(lab, slot, position))).not.toMatch(/NaN|undefined|null|Infinity/);
  });
});

describe('你来动手：要做到的几件事', () => {
  const labs = buildDemos().flatMap((d) => d.steps.flatMap((s) => (s.lab ? [s.lab] : [])));
  const tape = labs.find((l) => l.kind === 'tape') as TapeLab;
  const attention = labs.find((l) => l.kind === 'attention') as AttentionLab;
  const met = (lab: DemoLab, state: LabState) =>
    labTargets(lab, state)
      .filter((t) => t.met)
      .map((t) => t.id);
  type Tape = Extract<LabState, { kind: 'tape' }>;
  type Attention = Extract<LabState, { kind: 'attention' }>;
  const keepOf = (kind: 'fooled' | 'late' | 'ok') => tapeKeeps(tape).find((keep) => tapeView(tape, keep)[kind])!;
  const aimSlot = Array.from({ length: attention.words.length + 1 }, (_, i) => i).find((slot) => attentionView(attention, slot, true).top === attention.target)!;
  const moveTo = (state: Attention, slot: number): Attention => {
    let now = state;
    while (now.slot !== slot) now = attentionMove(attention, now, slot > now.slot ? 1 : -1);
    return now;
  };

  it('记忆带和谁在看谁各有一步；进来时一件也没做到', () => {
    expect(labs.map((l) => l.kind)).toEqual(['tape', 'attention']);
    for (const lab of labs) {
      const targets = labTargets(lab, initialLabState(lab));
      expect(targets.length).toBeGreaterThanOrEqual(2);
      expect(new Set(targets.map((t) => t.id)).size).toBe(targets.length);
      expect(targets.every((t) => !t.met)).toBe(true);
    }
  });

  it('记忆带：光拧旋钮不算，把旋钮从头拧到尾一件也做不到；记下来才算，三种各记一档就全做到', () => {
    let state = initialLabState(tape) as Tape;
    for (const keep of tapeKeeps(tape)) {
      state = tapeTurn(state, keep);
      expect(met(tape, state)).toEqual([]);
    }
    state = tapeRecord(tapeTurn(state, keepOf('late')));
    expect(met(tape, state)).toEqual(['late']);
    state = tapeRecord(tapeTurn(state, keepOf('fooled')));
    expect(met(tape, state)).toEqual(['fooled', 'late']);
    state = tapeRecord(tapeTurn(state, keepOf('ok')));
    expect(met(tape, state)).toEqual(['fooled', 'late', 'fit']);
    // 做到过的不收回：再拧到别处，三件还是做到的
    expect(met(tape, tapeTurn(state, keepOf('fooled')))).toEqual(['fooled', 'late', 'fit']);
  });

  it('记忆带：同一档只记一次；“试过的几档”按记的先后排，每行的结论和那一档的情形一致', () => {
    let state = initialLabState(tape) as Tape;
    state = tapeRecord(tapeRecord(tapeTurn(state, keepOf('ok'))));
    state = tapeRecord(tapeTurn(state, keepOf('fooled')));
    expect(state.tried).toEqual([keepOf('ok'), keepOf('fooled')]);
    const rows = tapeRows(tape, state);
    expect(rows.map((r) => r.kind)).toEqual(['ok', 'fooled']);
    expect(rows.map((r) => r.verdict)).toEqual(['合用', '记得太少']);
    for (const row of rows) {
      const view = tapeView(tape, row.keep);
      expect(row.spike).toBe(view.states[tape.spikeAt]);
      expect(row.rise).toBe(view.rise === null ? '一直没报' : `第 ${view.rise} 小时`);
    }
    expect(tapeRows(tape, tapeRecord(tapeTurn(state, keepOf('late'))))[2].verdict).toBe('记得太牢');
  });

  it('谁在看谁：开着“看位置”挪到对的地方才算；到头了挪不动；关掉之后再挪走，这一件也不收回', () => {
    const start = initialLabState(attention) as Attention;
    expect(start.slot).not.toBe(aimSlot);
    const there = moveTo(start, aimSlot);
    expect(met(attention, there)).toEqual(['aim']);
    const edge = moveTo(start, 0);
    expect(attentionMove(attention, edge, -1)).toBe(edge);
    const end = moveTo(start, attention.words.length);
    expect(attentionMove(attention, end, 1)).toBe(end);
    expect(met(attention, moveTo(attentionSwitch(attention, there, false), 0))).toEqual(['aim', 'blind']);
  });

  it('谁在看谁：光关掉“看位置”不算，关着的时候挪过才算；关着的时候路过对的地方不算“挪到了”，再打开才算', () => {
    const start = initialLabState(attention) as Attention;
    const off = attentionSwitch(attention, start, false);
    expect(attentionSwitch(attention, off, false)).toBe(off);
    expect(met(attention, off)).toEqual([]);
    const blind = moveTo(off, aimSlot);
    expect(met(attention, blind)).toEqual(['blind']);
    expect(met(attention, attentionSwitch(attention, blind, true))).toEqual(['aim', 'blind']);
    // 开着的时候挪，不算“关着挪过”
    expect(moveTo(start, 0).blindMoves).toBe(0);
  });
});

describe('三个演示的脚本', () => {
  const demos = buildDemos();

  it('编号按约定；每个演示有一到两次“先猜再看”，结尾说明省略了什么', () => {
    expect(demos.map((d) => d.id)).toEqual(['demo-backprop', 'demo-rnn', 'demo-attention']);
    for (const demo of demos) {
      const questions = demo.steps.filter((s) => s.question);
      expect(questions.length).toBeGreaterThanOrEqual(1);
      expect(questions.length).toBeLessThanOrEqual(2);
      expect(demo.omitted).toContain('省略');
      expect(demo.terms.length).toBeGreaterThan(0);
      // 最后一步不能是问题，也不能是要动手的：看到最后一步就算看过了
      expect(demo.steps[demo.steps.length - 1].question).toBeUndefined();
      expect(demo.steps[demo.steps.length - 1].lab).toBeUndefined();
      // 一步里不会又要猜、又要动手
      for (const step of demo.steps) expect(step.question && step.lab).toBeFalsy();
    }
  });

  it('每个问题的答案都在选项里，选项不重复；文字里没有算坏的数', () => {
    for (const demo of demos) {
      for (const step of demo.steps) {
        const text = [step.title, ...step.lines, step.question?.prompt ?? '', step.question?.explain ?? '', ...(step.table?.rows.flat().map(String) ?? [])].join(' ');
        expect(text).not.toMatch(/NaN|undefined|Infinity/);
        if (!step.question) continue;
        expect(step.question.answer).toBeGreaterThanOrEqual(0);
        expect(step.question.answer).toBeLessThan(step.question.options.length);
        expect(new Set(step.question.options).size).toBe(step.question.options.length);
      }
    }
  });

  it('每张图都有一句文字概括；演示的内容与快照一致', () => {
    for (const demo of demos) for (const step of demo.steps) if (step.figure) expect(step.figure.summary.length).toBeGreaterThan(5);
    expect(demos.map((d) => d.steps.map((s) => ({ title: s.title, lines: s.lines, question: s.question, table: s.table })))).toMatchSnapshot();
  });

  it('误差往回传：走一步之后那个零件的损失确实变小了（文字里是这么说的）', () => {
    const step = demos[0].steps.find((s) => s.title.startsWith('再算一遍'))!;
    const [, from, to] = /损失从 ([\d.]+) 变成 ([\d.]+)/.exec(step.lines[0])!;
    expect(Number(to)).toBeLessThan(Number(from));
  });
});
