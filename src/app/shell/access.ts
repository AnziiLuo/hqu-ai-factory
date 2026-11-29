import { z } from 'zod';
import { EMBEDDED_COURSE_ID } from '../../../single-file';
import { packText, unpackText } from '../../core';
import type { Course } from '../store/progress';
import type { LevelProgress } from '../store/db';

/**
 * 课程配置与关卡开放规则。
 *
 * 没有服务器，教师通过两种方式告诉学生的浏览器“现在开放哪些关卡”：
 * - 站点根目录的 course.json（单文件版里，它在构建时并进了页面）；
 * - 课程码：放在链接里（#/?course=...），或者由学生粘贴到设置里。
 */

const CourseFileSchema = z.object({
  version: z.number().optional(),
  name: z.string().max(60).optional(),
  /** 开放的关卡。可以写单个编号，也可以写范围，例如 "Q01-Q05"。null 或不写表示全部开放。 */
  open: z.array(z.string()).nullable().optional(),
});

/** 把 "Q01-Q05" 这样的范围展开成编号 */
export function expandLevelIds(entries: string[]): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    const range = /^([A-Z])(\d{2})-([A-Z])(\d{2})$/.exec(entry.trim());
    if (range && range[1] === range[3]) {
      const from = Number(range[2]);
      const to = Number(range[4]);
      for (let n = from; n <= to; n++) out.push(`${range[1]}${String(n).padStart(2, '0')}`);
    } else if (/^[A-Z]\d{2}$/.test(entry.trim())) {
      out.push(entry.trim());
    }
  }
  return [...new Set(out)];
}

export function parseCourse(json: unknown): Course | null {
  const parsed = CourseFileSchema.safeParse(json);
  if (!parsed.success) return null;
  const open = parsed.data.open;
  return { name: parsed.data.name ?? '', open: open ? expandLevelIds(open) : null };
}

/**
 * 单文件版把课程配置并在页面里（构建时取自 public/course.json），它相当于站点的 course.json。
 * 普通版本的页面里没有这个元素。
 */
function embeddedCourse(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(EMBEDDED_COURSE_ID);
}

/** 现在打开的是不是单文件版（一个拷来拷去的 HTML 文件，没有站点） */
export function isSingleFile(): boolean {
  return embeddedCourse() !== null;
}

/**
 * 站点的课程配置：单文件版读并在页面里的那一份，普通版本读站点根目录的 course.json。
 * 没有、读不懂时返回 null，也就是全部开放。
 */
export async function loadSiteCourse(): Promise<Course | null> {
  const embedded = embeddedCourse();
  if (embedded) {
    try {
      return parseCourse(JSON.parse(embedded.textContent ?? ''));
    } catch {
      return null;
    }
  }
  try {
    const response = await fetch('./course.json', { cache: 'no-cache' });
    if (!response.ok) return null;
    return parseCourse(await response.json());
  } catch {
    return null;
  }
}

/**
 * 从粘贴进来的文字里取出课程码。
 * 可以是整条链接（…#/?course=课程码），也可以只是课程码，前后多带了几个字也不要紧。
 */
export function courseCodeFrom(text: string): string {
  const fromLink = /[?&]course=([^&#\s]+)/.exec(text);
  const candidate = fromLink ? fromLink[1] : text;
  // 课程码只由这些字符组成（lz-string 的网址安全字符集）
  return /[A-Za-z0-9+$-]+/.exec(candidate)?.[0] ?? '';
}

/** 课程码：课程配置压缩后的文本，放在链接里 */
export function encodeCourse(course: Course): string {
  return packText(JSON.stringify({ version: 1, name: course.name, open: course.open }));
}

export function decodeCourse(code: string): Course | null {
  const text = unpackText(code);
  if (!text) return null;
  try {
    return parseCourse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 开放规则只看关卡的编号和它在哪个车间，生产线关卡和网格关卡都适用 */
export interface LevelRef {
  id: string;
  workshop: string;
}

export type Access =
  /** 可以进入 */
  | 'open'
  /** 教师还没有开放 */
  | 'closed'
  /** 要先完成前面的关卡 */
  | 'locked';

/**
 * 一关能不能进。
 * - 教师模式下全部可以进。
 * - 课程配置没有开放的关卡不能进。
 * - 其余按顺序解锁：同一车间里排在它前面、且已经开放的关卡都要先通关。
 */
export function levelAccess(
  level: LevelRef,
  all: readonly LevelRef[],
  progress: Record<string, LevelProgress>,
  course: Course,
  teacher: boolean,
): Access {
  if (teacher) return 'open';
  const isOpen = (id: string) => course.open === null || course.open.includes(id);
  if (!isOpen(level.id)) return 'closed';
  for (const other of all) {
    if (other.id === level.id) break;
    if (other.workshop !== level.workshop || !isOpen(other.id)) continue;
    if (progress[other.id]?.status !== 'passed') return 'locked';
  }
  return 'open';
}

/** 建议接着做的那一关：第一个可以进、还没通关的 */
export function suggestedLevel<T extends LevelRef>(
  all: readonly T[],
  progress: Record<string, LevelProgress>,
  course: Course,
  teacher: boolean,
): T | null {
  return (
    all.find(
      (level) => levelAccess(level, all, progress, course, teacher) === 'open' && progress[level.id]?.status !== 'passed',
    ) ?? null
  );
}
