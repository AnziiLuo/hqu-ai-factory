/**
 * 记忆带“从头走一遍”的时间表：一个小时分三小步——新读数来了、状态算出来、和报警线比一下亮灯。
 * 页面和端到端测试用同一个函数，所以“放到第几步该看到什么”只有这一种说法。这里不算任何结果。
 */

export const TAPE_TICKS = 3;

/** 回放放到第 pos 小步时：读数、状态、灯各亮出了几个小时的 */
export function tapeAt(pos: number, hours: number): { readings: number; states: number; lamps: number } {
  const upTo = (shift: number) => Math.min(hours, Math.floor((pos + shift) / TAPE_TICKS));
  return { readings: upTo(2), states: upTo(1), lamps: upTo(0) };
}
