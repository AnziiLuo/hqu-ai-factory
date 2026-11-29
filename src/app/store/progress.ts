import { z } from 'zod';
import { create } from 'zustand';
import {
  ENGINE_VERSION,
  LineNodeSchema,
  RATING_DIMS,
  stripModels,
  type FirstRun,
  type Grade,
  type Level,
  type LineNode,
  type RatingDim,
  type RunResult,
} from '../../core';
import { db, EVENT_LIMIT, SAVE_FORMAT, type Draft, type LevelProgress, type LogEvent, type SavedBlueprint } from './db';

/**
 * 进度与设置。内存里有一份，改动时同步写入浏览器的 IndexedDB。
 * 教师模式下的操作只留在内存里，不写入存档，也不混进学生的进度。
 */

export interface Settings {
  /** 教师模式：可以进入任意关卡，操作不写入存档 */
  teacher: boolean;
  /** 投影模式：放大文字和零件 */
  projector: boolean;
  /** 播放动画 */
  motion: boolean;
  /** 教师模式下先隐藏运行结果，点“揭晓”后才显示 */
  hideResults: boolean;
  /** 播放音效 */
  sound: boolean;
}

export const DEFAULT_SETTINGS: Settings = { teacher: false, projector: false, motion: true, hideResults: false, sound: true };

export interface Course {
  name: string;
  /** 开放的关卡；null 表示全部开放 */
  open: string[] | null;
}

export const DEFAULT_COURSE: Course = { name: '', open: null };

const GRADE_RANK: Record<Grade, number> = { pass: 0, good: 1, excellent: 2 };

export function betterGrades(
  a: Partial<Record<RatingDim, Grade>>,
  b: Partial<Record<RatingDim, Grade>>,
): Partial<Record<RatingDim, Grade>> {
  const out: Partial<Record<RatingDim, Grade>> = { ...a };
  for (const dim of RATING_DIMS) {
    const next = b[dim];
    if (!next) continue;
    const current = out[dim];
    if (!current || GRADE_RANK[next] > GRADE_RANK[current]) out[dim] = next;
  }
  return out;
}

const GradeSchema = z.enum(['pass', 'good', 'excellent']);
const RatingSchema = z.object({
  quality: GradeSchema.optional(),
  cost: GradeSchema.optional(),
  simplicity: GradeSchema.optional(),
});

const LevelProgressSchema = z.object({
  id: z.string(),
  status: z.enum(['started', 'passed']),
  best: RatingSchema,
  poolIndex: z.number().int().min(0),
  attemptsUsed: z.number().int().min(0),
  delays: z.number().int().min(0),
  hints: z.number().int().min(0).max(3),
  passedAt: z.number().optional(),
});

const SavedBlueprintSchema = z.object({
  levelId: z.string(),
  levelVersion: z.number().int(),
  engine: z.number().int(),
  root: LineNodeSchema.nullable(),
  rating: RatingSchema,
  result: z.object({
    missed: z.number(),
    falseAlarm: z.number(),
    reviewed: z.number(),
    cost: z.number(),
    size: z.number(),
  }),
  note: z.string().max(500),
  createdAt: z.number(),
});

/** 导出文件的格式。导入时用它校验，校验不通过就整份拒绝。 */
export const SaveFileSchema = z.object({
  app: z.literal('reboot-factory'),
  format: z.literal(SAVE_FORMAT),
  exportedAt: z.number(),
  credibility: z.number().int().min(0),
  levels: z.array(LevelProgressSchema),
  blueprints: z.array(SavedBlueprintSchema),
});
export type SaveFile = z.infer<typeof SaveFileSchema>;

interface ProgressStore {
  ready: boolean;
  /** 浏览器的存储能不能用。不能用时进度只留在内存里。 */
  storageOk: boolean;
  settings: Settings;
  course: Course;
  /** 浏览器里有没有保存过课程配置（来自带课程码的链接） */
  courseSaved: boolean;
  /** 工程师信誉：下注估中的次数 */
  credibility: number;
  levels: Record<string, LevelProgress>;
  blueprints: SavedBlueprint[];

  load(): Promise<void>;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  setCourse(course: Course, save?: boolean): void;
  /** 去掉保存的课程配置，回到站点的默认设置 */
  clearCourse(): void;
  touchLevel(id: string, patch: Partial<LevelProgress>): void;
  /** 保存一张通关的蓝图，返回它的编号 */
  saveBlueprint(
    level: Level,
    root: LineNode | null,
    result: RunResult,
    rating: Partial<Record<RatingDim, Grade>>,
  ): number | null;
  /** 把一关标为已通关，并更新最好评级 */
  markPassed(levelId: string, rating: Partial<Record<RatingDim, Grade>>): void;
  setBlueprintNote(key: number, note: string): void;
  addCredibility(): void;
  latestBlueprint(levelId: string): SavedBlueprint | null;
  exportSave(): SaveFile;
  importSave(json: unknown): Promise<{ ok: true } | { ok: false; error: string }>;
  resetAll(): Promise<void>;
}

const blankLevel = (id: string): LevelProgress => ({
  id,
  status: 'started',
  best: {},
  poolIndex: 0,
  attemptsUsed: 0,
  delays: 0,
  hints: 0,
});

/** 还没写完的存档有几笔。写在页面根元素的 data-saving 上：自动测试刷新页面之前等它变成 false，免得抢在写完之前 */
let pendingWrites = 0;
function markSaving(delta: number): void {
  pendingWrites += delta;
  if (typeof document !== 'undefined') document.documentElement.dataset.saving = String(pendingWrites > 0);
}

/** 写存档。教师模式下不写；写失败时不打断操作，只记下存储不可用。 */
function persist(run: () => Promise<unknown>): void {
  const state = useProgress.getState();
  if (state.settings.teacher || !state.storageOk) return;
  markSaving(1);
  run()
    .catch(() => useProgress.setState({ storageOk: false }))
    .finally(() => markSaving(-1));
}

export const useProgress = create<ProgressStore>((set, get) => ({
  ready: false,
  storageOk: true,
  settings: DEFAULT_SETTINGS,
  course: DEFAULT_COURSE,
  courseSaved: false,
  credibility: 0,
  levels: {},
  blueprints: [],

  async load() {
    try {
      const d = db();
      const [meta, levels, blueprints] = await Promise.all([
        d.meta.toArray(),
        d.levels.toArray(),
        d.blueprints.toArray(),
      ]);
      const metaMap = Object.fromEntries(meta.map((m) => [m.key, m.value]));
      set({
        ready: true,
        storageOk: true,
        settings: { ...DEFAULT_SETTINGS, ...((metaMap.settings as Partial<Settings>) ?? {}) },
        course: (metaMap.course as Course) ?? get().course,
        courseSaved: metaMap.course !== undefined,
        credibility: Number(metaMap.credibility ?? 0),
        levels: Object.fromEntries(levels.map((l) => [l.id, l])),
        blueprints,
      });
    } catch {
      // 例如浏览器禁用了存储：照常运行，进度只留在内存里
      set({ ready: true, storageOk: false });
    }
  },

  setSetting(key, value) {
    const settings = { ...get().settings, [key]: value };
    set({ settings });
    // 设置本身总是保存，包括“教师模式”这个开关
    if (get().storageOk) {
      db()
        .meta.put({ key: 'settings', value: settings })
        .catch(() => set({ storageOk: false }));
    }
  },

  setCourse(course, save = true) {
    set(save ? { course, courseSaved: true } : { course });
    if (save && get().storageOk) {
      db()
        .meta.put({ key: 'course', value: course })
        .catch(() => set({ storageOk: false }));
    }
  },

  clearCourse() {
    set({ course: DEFAULT_COURSE, courseSaved: false });
    if (get().storageOk) {
      db()
        .meta.delete('course')
        .catch(() => set({ storageOk: false }));
    }
  },

  touchLevel(id, patch) {
    if (get().settings.teacher) return;
    const next = { ...(get().levels[id] ?? blankLevel(id)), ...patch };
    set({ levels: { ...get().levels, [id]: next } });
    persist(() => db().levels.put(next));
  },

  saveBlueprint(level, root, result, rating) {
    if (get().settings.teacher) return null;
    // 内存里先用一个临时编号；写入数据库后换成数据库给的编号
    const tempKey = -Date.now();
    const blueprint: SavedBlueprint = {
      key: tempKey,
      levelId: level.id,
      levelVersion: level.version,
      engine: ENGINE_VERSION,
      root: stripModels(root),
      rating,
      result: {
        missed: result.summary.fn,
        falseAlarm: result.summary.fp,
        reviewed: result.summary.reviewed,
        cost: result.cost.total,
        size: result.size,
      },
      note: '',
      createdAt: Date.now(),
    };
    set({ blueprints: [...get().blueprints, blueprint] });
    persist(async () => {
      const row: SavedBlueprint = { ...blueprint };
      delete row.key;
      const realKey = await db().blueprints.add(row);
      set({ blueprints: get().blueprints.map((b) => (b.key === tempKey ? { ...b, key: realKey } : b)) });
    });
    return tempKey;
  },

  markPassed(levelId, rating) {
    if (get().settings.teacher) return;
    const previous = get().levels[levelId] ?? blankLevel(levelId);
    const next: LevelProgress = {
      ...previous,
      status: 'passed',
      best: betterGrades(previous.best, rating),
      attemptsUsed: 0,
      passedAt: previous.passedAt ?? Date.now(),
    };
    set({ levels: { ...get().levels, [levelId]: next } });
    persist(() => db().levels.put(next));
  },

  setBlueprintNote(key, note) {
    const trimmed = note.slice(0, 500);
    set({ blueprints: get().blueprints.map((b) => (b.key === key ? { ...b, note: trimmed } : b)) });
    // 临时编号（负数）说明还没写进数据库，等下一次修改再存
    if (key > 0) persist(() => db().blueprints.update(key, { note: trimmed }));
  },

  addCredibility() {
    if (get().settings.teacher) return;
    const credibility = get().credibility + 1;
    set({ credibility });
    persist(() => db().meta.put({ key: 'credibility', value: credibility }));
  },

  latestBlueprint(levelId) {
    const mine = get().blueprints.filter((b) => b.levelId === levelId);
    return mine.length > 0 ? mine[mine.length - 1] : null;
  },

  exportSave() {
    return {
      app: 'reboot-factory' as const,
      format: SAVE_FORMAT,
      exportedAt: Date.now(),
      credibility: get().credibility,
      levels: Object.values(get().levels),
      blueprints: get().blueprints.map((b) => ({
        levelId: b.levelId,
        levelVersion: b.levelVersion,
        engine: b.engine,
        root: b.root,
        rating: b.rating,
        result: b.result,
        note: b.note,
        createdAt: b.createdAt,
      })),
    };
  },

  async importSave(json) {
    const parsed = SaveFileSchema.safeParse(json);
    if (!parsed.success) return { ok: false, error: '这不是一份有效的存档文件，没有导入任何内容。' };
    const file = parsed.data;
    try {
      const d = db();
      await d.transaction('rw', d.meta, d.levels, d.blueprints, d.drafts, async () => {
        await Promise.all([d.levels.clear(), d.blueprints.clear(), d.drafts.clear()]);
        await d.levels.bulkPut(file.levels as LevelProgress[]);
        await d.blueprints.bulkAdd(file.blueprints as SavedBlueprint[]);
        await d.meta.put({ key: 'credibility', value: file.credibility });
      });
      await get().load();
      return { ok: true };
    } catch {
      return { ok: false, error: '写入浏览器存储失败，没有导入任何内容。' };
    }
  },

  async resetAll() {
    try {
      const d = db();
      await Promise.all([d.levels.clear(), d.blueprints.clear(), d.drafts.clear(), d.events.clear()]);
      await d.meta.delete('credibility');
    } catch {
      set({ storageOk: false });
    }
    recent.length = 0;
    set({ levels: {}, blueprints: [], credibility: 0 });
  },
}));

// ---------- 草稿 ----------

export function saveDraft(draft: { levelId: string; root: LineNode | null; followUp: number; firstRun: FirstRun | null }): void {
  persist(() => db().drafts.put({ ...draft, root: stripModels(draft.root) }));
}

export async function loadDraft(levelId: string): Promise<Draft | null> {
  const state = useProgress.getState();
  if (state.settings.teacher || !state.storageOk) return null;
  try {
    const row = await db().drafts.get(levelId);
    if (!row) return null;
    const parsed = LineNodeSchema.nullable().safeParse(row.root);
    if (!parsed.success) return null;
    return { levelId, root: parsed.data, followUp: Number(row.followUp ?? -1), firstRun: row.firstRun ?? null };
  } catch {
    return null;
  }
}

export function clearDraft(levelId: string): void {
  persist(() => db().drafts.delete(levelId));
}

// ---------- 操作日志 ----------

const recent: LogEvent[] = [];

/** 记一条操作日志。只存在本机，用于试玩和试教时分析卡点。 */
export function logEvent(levelId: string, type: string, data?: unknown): void {
  const event: LogEvent = { at: Date.now(), levelId, type, data };
  recent.push(event);
  if (recent.length > EVENT_LIMIT) recent.shift();
  persist(async () => {
    const d = db();
    await d.events.add({ ...event });
    const count = await d.events.count();
    if (count > EVENT_LIMIT) {
      const oldest = await d.events.orderBy(':id').limit(count - EVENT_LIMIT).primaryKeys();
      await d.events.bulkDelete(oldest);
    }
  });
}

export async function exportEvents(): Promise<LogEvent[]> {
  const state = useProgress.getState();
  if (state.settings.teacher || !state.storageOk) return recent.slice();
  try {
    return await db().events.toArray();
  } catch {
    return recent.slice();
  }
}
