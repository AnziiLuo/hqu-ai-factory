import { describe, expect, it } from 'vitest';
import { ACTION_COST, chosenOption, runControl, type ControlOption, type ControlStage, type ControlTask } from './level';

const option = (label: string, status: 'pass' | 'fail' | 'halted'): ControlOption => ({ label, note: '', outcome: { status, summary: label, why: status === 'pass' ? [] : ['不达标'] } });

const stage = (id: string, changed: boolean, blueprint: 'pass' | 'fail', rebuild: ('pass' | 'fail' | 'halted')[]): ControlStage => ({
  id,
  name: id,
  brief: '',
  changed,
  type: id === 'a' ? 'classification' : 'regression',
  blueprint: option(`${id}-旧`, blueprint),
  rebuild: rebuild.map((s, i) => option(`${id}-新${i}`, s)),
});

function taskOf(stages: ControlStage[], askType = false): ControlTask {
  return { id: 'main', index: 0, last: true, order: [], intro: [], hints: [], pass: [], startPlan: null, mode: 'control', askType, stages };
}

const STAGES = [stage('a', true, 'fail', ['halted', 'pass']), stage('b', false, 'pass', ['pass'])];

describe('控制中心的判定', () => {
  it('沿用和重验交付的都是旧蓝图；重搭交付的是选中的那种搭法', () => {
    const task = taskOf(STAGES);
    const r = runControl(task, { choices: { a: { action: 'rebuild', pick: 1 }, b: { action: 'reuse' } } });
    expect(r.rows.map((row) => row.label)).toEqual(['a-新1', 'b-旧']);
    expect(r).toMatchObject({ status: 'done', failed: 0, unverified: 0, cost: ACTION_COST.rebuild, rebuilt: 1 });
    expect(runControl(task, { choices: { a: { action: 'revalidate' }, b: { action: 'reuse' } } }).rows[0].label).toBe('a-旧');
  });

  it('条件变了的环节直接沿用，算没有验证；重验之后不算，但不达标还是不达标', () => {
    const task = taskOf(STAGES);
    expect(runControl(task, { choices: { a: { action: 'reuse' }, b: { action: 'reuse' } } })).toMatchObject({ failed: 1, unverified: 1, cost: 0 });
    expect(runControl(task, { choices: { a: { action: 'revalidate' }, b: { action: 'reuse' } } })).toMatchObject({ failed: 1, unverified: 0, cost: 1 });
  });

  it('条件变了、旧蓝图碰巧还行：没有验证就沿用，照样算没有验证', () => {
    const task = taskOf([stage('a', true, 'pass', ['pass'])]);
    expect(runControl(task, { choices: { a: { action: 'reuse' } } })).toMatchObject({ failed: 0, unverified: 1 });
  });

  it('不能运行的搭法算不达标', () => {
    const r = runControl(taskOf(STAGES), { choices: { a: { action: 'rebuild', pick: 0 }, b: { action: 'reuse' } } });
    expect(r.failed).toBe(1);
  });

  it('没选完不能交付：缺环节、有几种搭法却没选、要判断类型却没判断', () => {
    const task = taskOf(STAGES);
    expect(runControl(task, { choices: { a: { action: 'reuse' } } }).issues).toEqual(['incomplete']);
    expect(runControl(task, { choices: { a: { action: 'rebuild' }, b: { action: 'reuse' } } }).issues).toEqual(['incomplete']);
    expect(runControl(task, { choices: { a: { action: 'rebuild', pick: 5 }, b: { action: 'reuse' } } }).issues).toEqual(['badPick']);
    expect(runControl(taskOf(STAGES, true), { choices: { a: { action: 'revalidate' }, b: { action: 'reuse' } } }).issues).toEqual(['incomplete']);
  });

  it('只有一种搭法时不用选', () => {
    expect(chosenOption(STAGES[1], { action: 'rebuild' })?.label).toBe('b-新0');
  });

  it('问题类型判断错了，按环节数', () => {
    const r = runControl(taskOf(STAGES, true), { choices: { a: { action: 'rebuild', pick: 1, type: 'search' }, b: { action: 'reuse', type: 'regression' } } });
    expect(r).toMatchObject({ mistyped: 1, failed: 0 });
  });
});
