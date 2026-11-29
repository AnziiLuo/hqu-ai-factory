import Dexie, { type Table } from 'dexie';
import type { FirstRun, Grade, LineNode, RatingDim } from '../../core';

/** 存档的格式版本。表结构变化时加一，并在下面补上迁移。 */
export const SAVE_FORMAT = 1;

export interface LevelProgress {
  id: string;
  status: 'started' | 'passed';
  /** 各项评级取得过的最好成绩 */
  best: Partial<Record<RatingDim, Grade>>;
  /** 当前使用第几个验收批 */
  poolIndex: number;
  /** 当前验收批已用的送检次数。写入存档，刷新页面不能重置。 */
  attemptsUsed: number;
  /** 交付延期的次数 */
  delays: number;
  /** 看到了第几层提示 */
  hints: number;
  passedAt?: number;
}

export interface SavedBlueprint {
  key?: number;
  levelId: string;
  levelVersion: number;
  engine: number;
  /** 学到的模型不保存，载入后重新训练 */
  root: LineNode | null;
  rating: Partial<Record<RatingDim, Grade>>;
  result: { missed: number; falseAlarm: number; reviewed: number; cost: number; size: number };
  /** 学生写的一句话交接说明 */
  note: string;
  createdAt: number;
}

/** 没有提交的草稿，以及回到这一关时需要的少量会话信息 */
export interface Draft {
  levelId: string;
  root: LineNode | null;
  /** -1 是主任务，否则是后续任务的下标 */
  followUp: number;
  firstRun: FirstRun | null;
}

export interface LogEvent {
  key?: number;
  at: number;
  levelId: string;
  type: string;
  data?: unknown;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class FactoryDB extends Dexie {
  meta!: Table<MetaRow, string>;
  levels!: Table<LevelProgress, string>;
  blueprints!: Table<SavedBlueprint, number>;
  drafts!: Table<Draft, string>;
  events!: Table<LogEvent, number>;

  constructor(name = 'reboot-factory') {
    super(name);
    this.version(1).stores({
      meta: 'key',
      levels: 'id',
      blueprints: '++key, levelId',
      drafts: 'levelId',
      events: '++key, levelId',
    });
  }
}

/** 操作日志最多保留多少条，超过时删除最早的 */
export const EVENT_LIMIT = 5000;

let instance: FactoryDB | null = null;

export function db(): FactoryDB {
  if (!instance) instance = new FactoryDB();
  return instance;
}

/** 测试用：换一个数据库 */
export function useDatabase(next: FactoryDB): void {
  instance = next;
}
