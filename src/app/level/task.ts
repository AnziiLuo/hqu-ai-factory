import {
  ELEMENT_NAMES,
  readingName,
  sensorName,
  specOf,
  validateLine,
  type BuildIssue,
  type FollowUp,
  type Halt,
  type Level,
  type LineNode,
  type ReadingSpec,
  type Start,
} from '../../core';
import { PRED, SCORE } from '../../core';

/** 学生当前在做的任务：主任务，或者某个后续任务 */
export interface Task {
  intro: string[];
  order: string[];
  hints: string[];
  start?: Start;
}

export function taskOf(level: Level, followUp: number): Task {
  const f: FollowUp | undefined = followUp >= 0 ? level.followUps[followUp] : undefined;
  if (f) return { intro: f.intro ?? [], order: f.order, hints: f.hints ?? level.hints, start: f.start };
  return { intro: level.intro ?? [], order: level.order, hints: level.hints, start: level.start };
}

/** 批次在界面上叫什么 */
export function batchName(level: Level, key: string): string {
  const custom = level.data.names?.[key];
  if (custom) return custom;
  if (key === 'train') return '试产批';
  if (key === 'val') return '抽检批';
  if (key === 'test') return '验收批';
  return key;
}

/**
 * 起始生产线：
 * - preset：直接用一条预置生产线。
 * - carryFrom：沿用某一关保存的蓝图；没有可用的蓝图时用 fallback。
 */
export function startLine(
  level: Level,
  start: Start | undefined,
  latestBlueprint: (levelId: string) => { root: LineNode | null } | null,
): LineNode | null {
  if (!start) return null;
  if (start.preset) return level.lines[start.preset] ?? null;
  if (start.carryFrom) {
    const carried = latestBlueprint(start.carryFrom)?.root;
    // 沿用的蓝图要符合这一关的元件栏和限制
    if (carried && validateLine(level, carried, { allowUntrained: true }).length === 0) return carried;
  }
  return start.fallback ? (level.lines[start.fallback] ?? null) : null;
}

/** 把一条搭建问题写成给学生看的话 */
export function issueText(issue: BuildIssue | Halt, level: Level, specs: Record<string, ReadingSpec>): string {
  switch (issue.code) {
    case 'emptyLine':
      return '生产线上还没有元件。在下面的元件栏里点一个，它会放进高亮的槽位。';
    case 'emptySlot':
      return '还有空槽位。每条支线的末尾都要接一个箱子。';
    case 'missingUpstream': {
      const reading = issue.detail ?? '';
      if (reading === PRED || reading === SCORE) return '这个元件要用学习机的结果，但它前面没有学习机。';
      if (!reading) return '这道闸门还没有选读数。它前面要先装一台传感器。';
      return `“${readingName(reading, specs)}”还没有传感器来读。请在它前面装上${sensorName(reading, specs)}。`;
    }
    case 'missingReading': {
      const reading = issue.detail ?? '';
      const note = specOf(reading, specs).missingNote;
      return `${sensorName(reading, specs)}在这批零件上读不到数，生产线停下了。${note ?? ''}`;
    }
    case 'untrained':
      return '学习机还没有训练。点“训练学习机”，它会用试产批自己长出闸门。';
    case 'missingRequired':
      return `这一关要用到${ELEMENT_NAMES[issue.detail ?? ''] ?? '指定的元件'}。`;
    case 'overElements':
      return `元件太多了：这一关最多用 ${level.limits?.maxElements} 个（箱子不算）。`;
    case 'overCost':
      return `传感器的花费超出了预算 ${level.limits?.maxElementCost}。请拆掉一些传感器。`;
    case 'tooMany':
      return `${ELEMENT_NAMES[issue.detail ?? ''] ?? '这种元件'}放得太多了。`;
    case 'lockedParam':
      return '这个设置在本关是固定的，不能改。';
    case 'notInPalette':
      return '生产线上有这一关不能用的元件，请把它拆掉。';
    default:
      return '生产线上有元件的设置不完整。';
  }
}

/** 运行前要先解决的问题里，最该先说的那一条 */
export function firstIssue(issues: BuildIssue[]): BuildIssue | null {
  const order = ['emptyLine', 'missingRequired', 'missingUpstream', 'emptySlot', 'overCost', 'overElements'];
  for (const code of order) {
    const hit = issues.find((i) => i.code === code);
    if (hit) return hit;
  }
  return issues[0] ?? null;
}
