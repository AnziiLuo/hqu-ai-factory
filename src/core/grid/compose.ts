import type { Chip } from './search';

/**
 * 自己拼芯片（第 5 关）：两个旋钮拼出一种芯片。
 *
 * 几种芯片本来就是同一个搜索函数加一条取法（search.ts 的 pick），所以拼出来的仍然是一个 Chip，
 * 方案里存的也是它：判定、契约、蓝图码都不用知道旋钮。
 *
 * | 名单里先取谁 | 分数怎么算       | 拼出来的芯片                 |
 * | ------------ | ---------------- | ---------------------------- |
 * | 最早进来的   | （不看分数）     | bfs                          |
 * | 最晚进来的   | （不看分数）     | dfs                          |
 * | 分数最小的   | 已花的时间       | astar，不估计（只看已花）    |
 * | 分数最小的   | 估计还剩的时间   | greedy                       |
 * | 分数最小的   | 两个相加         | astar，按平地估              |
 */

export type KnobTake = 'first' | 'last' | 'min';
export type KnobScore = 'g' | 'h' | 'sum';

export const KNOB_TAKES: readonly KnobTake[] = ['first', 'last', 'min'];
export const KNOB_SCORES: readonly KnobScore[] = ['g', 'h', 'sum'];

/** 两个旋钮拼出哪种芯片。先取“分数最小的”却还没定分数怎么算时，拼不出来，返回 null */
export function composeChip(take: KnobTake, score: KnobScore | null): Chip | null {
  if (take === 'first') return { type: 'bfs' };
  if (take === 'last') return { type: 'dfs' };
  if (score === 'g') return { type: 'astar', heuristic: 'zero' };
  if (score === 'h') return { type: 'greedy', heuristic: 'manhattan' };
  if (score === 'sum') return { type: 'astar', heuristic: 'manhattan' };
  return null;
}

/** 一种芯片对应两个旋钮的哪一档；按先后取的芯片不看分数，score 是 null。拼不出来的芯片返回 null */
export function knobsOf(chip: Chip): { take: KnobTake; score: KnobScore | null } | null {
  if (chip.type === 'bfs') return { take: 'first', score: null };
  if (chip.type === 'dfs') return { take: 'last', score: null };
  const heuristic = chip.heuristic ?? 'manhattan';
  if (chip.type === 'greedy') return heuristic === 'manhattan' ? { take: 'min', score: 'h' } : null;
  if (heuristic === 'zero') return { take: 'min', score: 'g' };
  return heuristic === 'manhattan' ? { take: 'min', score: 'sum' } : null;
}

/** 这种芯片是不是“只看已花时间”的：按合计取，但估计一律是 0 */
export function spentOnly(chip: Chip): boolean {
  return chip.type === 'astar' && chip.heuristic === 'zero';
}
