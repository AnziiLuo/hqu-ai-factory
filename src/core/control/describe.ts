import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import type { ControlAction, ControlIssueCode, ProblemType } from './level';

/** 控制中心给学生看的名称和句子。界面、导出文字的工具和校验工具共用。 */

export const CONTROL_MODE_NAMES: Record<string, string> = { control: '综合订单' };

export const ACTION_NAMES: Record<ControlAction, string> = { reuse: '直接沿用', revalidate: '用新数据重验', rebuild: '从元件库重搭' };

export const ACTION_NOTES: Record<ControlAction, string> = {
  reuse: '不花钱。它在新订单下行不行，要到交付时才知道。',
  revalidate: '成本 1。马上看到这张蓝图在新条件下的结果。',
  rebuild: '成本 3。按新条件重新做一份。',
};

export const PROBLEM_TYPE_NAMES: Record<ProblemType, string> = { classification: '分类：判断是哪一类', regression: '回归：预测一个数', search: '搜索：找一条路' };

export const CONTROL_METRIC_TEXT: Record<string, string> = {
  failed: '不达标的环节',
  unverified: '条件变了却没有验证的环节',
  mistyped: '问题类型判断错的环节',
  cost: '改造成本',
  rebuilt: '重搭的环节',
};

export function controlConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxFailed':
      return c.value === 0 ? '每个环节都要达到订单的要求' : `不达标的环节不超过 ${c.value} 个`;
    case 'maxUnverified':
      return c.value === 0 ? '条件变了的环节，不能不经验证就沿用旧蓝图' : `没有验证的环节不超过 ${c.value} 个`;
    case 'maxMistyped':
      return c.value === 0 ? '每个环节的问题类型都要判断对' : `问题类型判断错的不超过 ${c.value} 个`;
    default:
      return `${c.type} ${c.value}`;
  }
}

export function controlViolationText(v: Violation): string {
  switch (v.type) {
    case 'maxFailed':
      return `有 ${v.value} 个环节没有达到订单的要求`;
    case 'maxUnverified':
      return `有 ${v.value} 个环节的条件变了，旧蓝图却没有验证就沿用了`;
    case 'maxMistyped':
      return `有 ${v.value} 个环节的问题类型判断错了`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const CONTROL_ISSUE_TEXT: Record<ControlIssueCode, string> = {
  incomplete: '还有环节没有选完。',
  badPick: '选了这个环节没有的搭法。',
};
