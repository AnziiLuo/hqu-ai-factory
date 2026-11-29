import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMBEDDED_COURSE_ID } from '../../../single-file';
import { parseLevel, type Level } from '../../core';
import type { LevelProgress } from '../store/db';
import {
  courseCodeFrom,
  decodeCourse,
  encodeCourse,
  expandLevelIds,
  isSingleFile,
  levelAccess,
  loadSiteCourse,
  parseCourse,
  suggestedLevel,
} from './access';

function level(id: string, workshop = 'quality'): Level {
  return parseLevel({
    id,
    version: 1,
    kind: 'manual',
    workshop,
    title: id,
    order: ['订单'],
    scoring: { kind: 'classification', positive: '缺陷', negative: '合格' },
    data: {},
  });
}

const LEVELS = [level('Q01'), level('Q02'), level('Q03'), level('L01', 'logistics')];

const passed = (...ids: string[]): Record<string, LevelProgress> =>
  Object.fromEntries(
    ids.map((id) => [id, { id, status: 'passed', best: {}, poolIndex: 0, attemptsUsed: 0, delays: 0, hints: 0 } as LevelProgress]),
  );

const ALL_OPEN = { name: '', open: null };

describe('关卡开放规则', () => {
  it('按顺序解锁：前一关通关后才能进下一关', () => {
    expect(levelAccess(LEVELS[0], LEVELS, {}, ALL_OPEN, false)).toBe('open');
    expect(levelAccess(LEVELS[1], LEVELS, {}, ALL_OPEN, false)).toBe('locked');
    expect(levelAccess(LEVELS[1], LEVELS, passed('Q01'), ALL_OPEN, false)).toBe('open');
    expect(levelAccess(LEVELS[2], LEVELS, passed('Q01'), ALL_OPEN, false)).toBe('locked');
  });

  it('不同车间互不影响', () => {
    expect(levelAccess(LEVELS[3], LEVELS, {}, ALL_OPEN, false)).toBe('open');
  });

  it('教师模式下全部可以进', () => {
    expect(levelAccess(LEVELS[2], LEVELS, {}, { name: '', open: [] }, true)).toBe('open');
  });

  it('课程没有开放的关卡不能进；没开放的前置关卡不挡路', () => {
    const course = { name: '', open: ['Q02', 'Q03'] };
    expect(levelAccess(LEVELS[0], LEVELS, {}, course, false)).toBe('closed');
    // Q01 没开放，所以 Q02 不需要等它
    expect(levelAccess(LEVELS[1], LEVELS, {}, course, false)).toBe('open');
    expect(levelAccess(LEVELS[2], LEVELS, {}, course, false)).toBe('locked');
    expect(levelAccess(LEVELS[2], LEVELS, passed('Q02'), course, false)).toBe('open');
  });

  it('建议接着做的那一关', () => {
    expect(suggestedLevel(LEVELS, {}, ALL_OPEN, false)?.id).toBe('Q01');
    expect(suggestedLevel(LEVELS, passed('Q01'), ALL_OPEN, false)?.id).toBe('Q02');
    expect(suggestedLevel(LEVELS, passed('Q01', 'Q02', 'Q03', 'L01'), ALL_OPEN, false)).toBeNull();
  });
});

describe('课程配置', () => {
  it('展开范围', () => {
    expect(expandLevelIds(['Q01-Q03', 'L02', 'Q02'])).toEqual(['Q01', 'Q02', 'Q03', 'L02']);
    expect(expandLevelIds(['Q03-L05', '乱写', 'q01'])).toEqual([]);
  });

  it('解析 course.json', () => {
    expect(parseCourse({ version: 1, name: '人工智能技术基础', open: ['Q01-Q02'] })).toEqual({
      name: '人工智能技术基础',
      open: ['Q01', 'Q02'],
    });
    expect(parseCourse({})).toEqual({ name: '', open: null });
    expect(parseCourse({ open: 'Q01' })).toBeNull();
    expect(parseCourse('不是对象')).toBeNull();
  });

  it('课程码往返', () => {
    const course = { name: '第三周', open: ['Q01', 'Q02', 'Q03'] };
    expect(decodeCourse(encodeCourse(course))).toEqual(course);
    expect(decodeCourse('不是课程码')).toBeNull();
  });
});

describe('粘贴进来的课程链接或课程码', () => {
  const course = { name: '第三周', open: ['Q01', 'Q02', 'Q03'] };
  const code = encodeCourse(course);

  it('整条链接、只有课程码、前后带着别的字，都能取出课程码', () => {
    expect(courseCodeFrom(code)).toBe(code);
    expect(courseCodeFrom(`  ${code}\n`)).toBe(code);
    expect(courseCodeFrom(`http://192.168.1.20:4173/#/?course=${code}`)).toBe(code);
    expect(courseCodeFrom(`今天的链接：http://192.168.1.20:4173/#/?course=${code} 记得打开`)).toBe(code);
    expect(courseCodeFrom(`课程码：${code}。`)).toBe(code);
    expect(decodeCourse(courseCodeFrom(`课程码：${code}。`))).toEqual(course);
  });

  it('取不出来时得到的东西解不开，课程设置不会被改', () => {
    expect(courseCodeFrom('')).toBe('');
    expect(courseCodeFrom('这不是课程码')).toBe('');
    expect(decodeCourse(courseCodeFrom('这不是课程码'))).toBeNull();
    expect(decodeCourse(courseCodeFrom('http://192.168.1.20:4173/#/glossary'))).toBeNull();
  });
});

describe('单文件版并在页面里的课程配置', () => {
  /** 假装页面里有（或没有）那个放课程配置的元素 */
  function stubPage(embedded: string | null): void {
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === EMBEDDED_COURSE_ID && embedded !== null ? { textContent: embedded } : null),
    });
  }

  afterEach(() => vi.unstubAllGlobals());

  it('页面里有这个元素才算单文件版', () => {
    expect(isSingleFile()).toBe(false);
    stubPage(null);
    expect(isSingleFile()).toBe(false);
    stubPage('{}');
    expect(isSingleFile()).toBe(true);
  });

  it('单文件版读并在页面里的那一份，不去请求 course.json', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    stubPage(JSON.stringify({ version: 1, name: '离线机房', open: ['Q01-Q02'] }));
    expect(await loadSiteCourse()).toEqual({ name: '离线机房', open: ['Q01', 'Q02'] });
    stubPage('写坏了');
    expect(await loadSiteCourse()).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('普通版本请求站点的 course.json；没有这个文件时全部开放', async () => {
    stubPage(null);
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ name: '站点课程', open: ['Q01'] }) }));
    expect(await loadSiteCourse()).toEqual({ name: '站点课程', open: ['Q01'] });
    vi.stubGlobal('fetch', async () => ({ ok: false }));
    expect(await loadSiteCourse()).toBeNull();
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('断网')));
    expect(await loadSiteCourse()).toBeNull();
  });
});
