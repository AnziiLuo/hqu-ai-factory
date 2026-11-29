import { describe, expect, it } from 'vitest';
import { decodeBlueprint, encodeBlueprint, stripModels } from '../blueprint/code';
import type { Batch, Item, ReadingSpec } from '../data/types';
import { lineBuilder, predGate } from '../line/builders';
import { fitLine } from '../line/fit';
import { runLine } from '../line/run';
import type { LineBlueprint } from '../line/types';
import { createRng } from '../rng';
import { judge } from './judge';
import { parseLevel, type Level, type LevelInput } from './schema';
import {
  attemptsLeft,
  betHit,
  evalCondition,
  initialSession,
  pickFollowUp,
  reduceSession,
  type SessionState,
} from './session';

const READINGS: Record<string, ReadingSpec> = {
  crack: { kind: 'number', name: '裂纹长度', noise: 0.05, digits: 2 },
};

function batch(items: Item[]): Batch {
  return { ref: 'x#test1', role: 'test', readings: READINGS, items };
}

const part = (id: string, crack: number, label: 0 | 1): Item => ({ id, raw: { crack }, label });

function makeLevel(patch: Partial<LevelInput> = {}): Level {
  return parseLevel({
    id: 'T01',
    version: 1,
    kind: 'line',
    workshop: 'quality',
    title: '测试关',
    order: ['一行订单'],
    scoring: { kind: 'classification', positive: '缺陷', negative: '合格' },
    palette: [
      { type: 'sensor', params: { reading: 'crack' }, cost: 5 },
      { type: 'gate' },
      { type: 'learner' },
      { type: 'bin', params: { sink: 'ship' } },
      { type: 'bin', params: { sink: 'scrap' } },
    ],
    data: { test: ['x#test1', 'x#test2', 'x#test3'], testAttempts: 3 },
    pass: [
      { type: 'maxMissed', value: 0 },
      { type: 'maxFalseAlarm', value: 1 },
    ],
    rating: {
      quality: { metric: 'errors', good: 1, excellent: 0 },
      cost: { metric: 'elementCost', good: 5, excellent: 0 },
      simplicity: { metric: 'elementCount', good: 3, excellent: 2 },
    },
    bet: { metric: 'missed', ranges: [[0, 0], [1, 2], [3, null]] },
    followUps: [{ id: 'f1', when: { firstRun: 'pass' }, order: ['后续任务'] }],
    ...patch,
  });
}

function gateLine(threshold: number) {
  const b = lineBuilder();
  return b.sensor('crack', b.gate('crack', '>', threshold, b.bin('scrap'), b.bin('ship')));
}

describe('parseLevel', () => {
  it('补上默认值', () => {
    const level = makeLevel();
    expect(level.hints).toEqual([]);
    expect(level.lines).toEqual({});
    expect(level.extensions).toEqual([]);
  });

  it('拒绝未知字段和格式不对的编号', () => {
    expect(() => makeLevel({ id: 'bad' })).toThrow();
    expect(() => parseLevel({ ...makeLevel(), surprise: 1 })).toThrow();
  });

  it('订单卡不能超过三行', () => {
    expect(() => makeLevel({ order: ['1', '2', '3', '4'] })).toThrow();
  });
});

describe('judge', () => {
  const level = makeLevel();
  const items = [part('a', 0.9, 1), part('b', 0.85, 0), part('c', 0.4, 0), part('d', 0.75, 1)];

  it('违反约束时不通关，并列出违反了哪一条', () => {
    const verdict = judge(level, runLine(level, gateLine(0.8), batch(items)));
    expect(verdict.status).toBe('fail');
    expect(verdict.violations).toEqual([{ type: 'maxMissed', value: 1, limit: 0 }]);
    expect(verdict.rating).toBeUndefined();
  });

  it('通关后给出三项评级', () => {
    const verdict = judge(level, runLine(level, gateLine(0.7), batch(items)));
    expect(verdict.status).toBe('pass');
    // 错 1 件（良好），元件费 5（良好），元件数 2（优秀）
    expect(verdict.rating).toEqual({ quality: 'good', cost: 'good', simplicity: 'excellent' });
  });

  it('停线', () => {
    const b = lineBuilder();
    const verdict = judge(level, runLine(level, b.sensor('crack', null), batch(items)));
    expect(verdict.status).toBe('halted');
  });
});

describe('会话流转', () => {
  const level = makeLevel();
  const fail = { status: 'fail' as const, violations: [{ type: 'maxMissed', value: 1, limit: 0 }] };
  const pass = { status: 'pass' as const, violations: [] };
  const halted = { status: 'halted' as const, violations: [] };

  const toBet = (s: SessionState) => reduceSession(level, reduceSession(level, s, { type: 'requestSubmit' }), { type: 'placeBet', choice: 0 });
  const submit = (s: SessionState, verdict: typeof fail | typeof pass | typeof halted) =>
    reduceSession(level, toBet(s), { type: 'submitted', verdict, betWon: null });
  const back = (s: SessionState) => reduceSession(level, s, { type: 'continue', followUp: -1 });

  it('开始后进入搭建阶段', () => {
    const s = reduceSession(level, initialSession(), { type: 'begin' });
    expect(s.phase).toBe('build');
  });

  it('不通过扣一次送检，三次用完后换验收批并记一次延期', () => {
    let s = reduceSession(level, initialSession(), { type: 'begin' });
    s = back(submit(s, fail));
    expect(s).toMatchObject({ phase: 'build', attemptsUsed: 1, poolIndex: 0, delays: 0 });
    expect(attemptsLeft(level, s)).toBe(2);
    s = back(submit(s, fail));
    s = submit(s, fail);
    expect(s).toMatchObject({ phase: 'verdict', attemptsUsed: 0, poolIndex: 1, delays: 1, rotated: true });
  });

  it('验收批用完后循环', () => {
    let s = reduceSession(level, initialSession({ poolIndex: 2, attemptsUsed: 2 }), { type: 'begin' });
    s = submit(s, fail);
    expect(s.poolIndex).toBe(0);
  });

  it('停线的送检不扣次数，并记下停线的原因', () => {
    let s = reduceSession(level, initialSession(), { type: 'begin' });
    s = reduceSession(level, toBet(s), { type: 'submitted', verdict: halted, betWon: null, haltCode: 'missingReading' });
    expect(s).toMatchObject({ attemptsUsed: 0, haltCodes: ['missingReading'] });
    expect(back(s).phase).toBe('build');
  });

  it('不限次的关卡不换验收批', () => {
    const unlimited = makeLevel({ data: { test: ['x#test1'], testAttempts: null } });
    let s = reduceSession(unlimited, initialSession(), { type: 'begin' });
    for (let i = 0; i < 5; i++) {
      s = reduceSession(unlimited, s, { type: 'requestSubmit' });
      s = reduceSession(unlimited, s, { type: 'submitted', verdict: fail, betWon: null });
      s = reduceSession(unlimited, s, { type: 'continue', followUp: -1 });
    }
    expect(s).toMatchObject({ poolIndex: 0, delays: 0, attemptsUsed: 5 });
    expect(attemptsLeft(unlimited, s)).toBeNull();
  });

  it('通关后进入评级；有后续任务时先做后续任务', () => {
    const begun = reduceSession(level, initialSession(), { type: 'begin' });
    const passed = submit(begun, pass);
    expect(reduceSession(level, passed, { type: 'continue', followUp: -1 }).phase).toBe('rate');

    const follow = reduceSession(level, passed, { type: 'continue', followUp: 0 });
    expect(follow).toMatchObject({ phase: 'intro', followUp: 0, verdict: null });
    // 后续任务通关后不再有后续任务
    const again = submit(reduceSession(level, follow, { type: 'begin' }), pass);
    expect(reduceSession(level, again, { type: 'continue', followUp: 0 }).phase).toBe('rate');
  });

  it('取消下注回到搭建阶段', () => {
    let s = reduceSession(level, initialSession(), { type: 'begin' });
    s = reduceSession(level, s, { type: 'requestSubmit' });
    expect(s.phase).toBe('bet');
    expect(reduceSession(level, s, { type: 'cancelBet' }).phase).toBe('build');
  });

  it('只记录第一次运行的结果', () => {
    let s = reduceSession(level, initialSession(), { type: 'firstRun', outcome: 'fail' });
    s = reduceSession(level, s, { type: 'firstRun', outcome: 'pass' });
    expect(s.firstRun).toBe('fail');
  });
});

describe('后续任务的条件与下注', () => {
  const level = makeLevel();
  const ctx = { firstRun: 'pass' as const, usedReadings: ['crack'], haltCodes: ['overCost'] };

  it('条件', () => {
    expect(evalCondition({ firstRun: 'pass' }, ctx)).toBe(true);
    expect(evalCondition({ usesReading: 'tray' }, ctx)).toBe(false);
    expect(evalCondition({ haltedBy: 'overCost' }, ctx)).toBe(true);
    expect(evalCondition({ not: { haltedBy: 'missingReading' } }, ctx)).toBe(true);
    expect(evalCondition({ all: [{ firstRun: 'pass' }, { not: { usesReading: 'tray' } }] }, ctx)).toBe(true);
    expect(evalCondition({ any: [{ firstRun: 'fail' }, { usesReading: 'tray' }] }, ctx)).toBe(false);
  });

  it('挑选后续任务：只在对应的时机触发', () => {
    expect(pickFollowUp(level, ctx)).toBe(0);
    expect(pickFollowUp(level, { ...ctx, firstRun: 'fail' })).toBe(-1);
    expect(pickFollowUp(level, ctx, 'start')).toBe(-1);

    const atStart = makeLevel({ followUps: [{ id: 'f1', when: { firstRun: 'pass' }, at: 'start', order: ['后续任务'] }] });
    expect(pickFollowUp(atStart, ctx, 'start')).toBe(0);
    expect(pickFollowUp(atStart, ctx, 'afterPass')).toBe(-1);
  });

  it('跳过主任务，直接进入后续任务', () => {
    const begun = reduceSession(level, initialSession(), { type: 'begin' });
    const skipped = reduceSession(level, begun, { type: 'skipToFollowUp', followUp: 0 });
    expect(skipped).toMatchObject({ phase: 'intro', followUp: 0 });
    // 已经在后续任务里时不能再跳
    const inside = reduceSession(level, skipped, { type: 'begin' });
    expect(reduceSession(level, inside, { type: 'skipToFollowUp', followUp: 0 })).toBe(inside);
  });

  it('下注命中', () => {
    expect(betHit(level, 0, 0)).toBe(true);
    expect(betHit(level, 0, 1)).toBe(false);
    expect(betHit(level, 1, 2)).toBe(true);
    expect(betHit(level, 2, 7)).toBe(true);
    expect(betHit(level, 2, 2)).toBe(false);
  });
});

describe('蓝图码', () => {
  const blueprint = (): LineBlueprint => ({
    kind: 'line',
    format: 1,
    engine: 1,
    levelId: 'T01',
    levelVersion: 1,
    root: gateLine(0.8),
  });

  it('编码后再解码，与原蓝图相同', () => {
    const bp = blueprint();
    const code = encodeBlueprint(bp);
    expect(code.startsWith('RF1.')).toBe(true);
    const decoded = decodeBlueprint(code);
    expect(decoded).toEqual({ ok: true, blueprint: bp });
  });

  it('前后有空白也能解码', () => {
    expect(decodeBlueprint(`  ${encodeBlueprint(blueprint())}\n`).ok).toBe(true);
  });

  it('粘贴不完整时报校验错误', () => {
    const code = encodeBlueprint(blueprint());
    const [prefix, body, check] = code.split('.');
    expect(decodeBlueprint(`${prefix}.${body.slice(0, -3)}.${check}`)).toEqual({ ok: false, error: 'checksum' });
    expect(decodeBlueprint('随便一段文字')).toEqual({ ok: false, error: 'format' });
    expect(decodeBlueprint('RF9.abc.def')).toEqual({ ok: false, error: 'format' });
  });

  it('学到的模型不写进蓝图码，导入后重新训练得到同样的结果', () => {
    const level = makeLevel();
    const b = lineBuilder();
    const root = b.sensor('crack', b.learner(2, predGate(b)));
    const train: Batch = {
      ref: 'x#train',
      role: 'train',
      readings: READINGS,
      items: [part('t1', 1.0, 1), part('t2', 0.9, 1), part('t3', 0.4, 0), part('t4', 0.5, 0)],
    };
    const outcome = fitLine(level, root, train, createRng('s'));
    expect(outcome.issues).toEqual([]);
    const fitted = outcome.root;
    // 确认真的训练出了模型，否则后面的比较没有意义
    expect(fitted?.out.next?.params.model).not.toBeNull();
    expect(stripModels(fitted)?.out.next?.params.model).toBeNull();
    const code = encodeBlueprint({ ...blueprint(), root: fitted });
    const decoded = decodeBlueprint(code);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.blueprint.root).toEqual(stripModels(fitted));
    const refitted = fitLine(level, decoded.blueprint.root, train, createRng('s')).root;
    expect(refitted).toEqual(fitted);
  });
});
