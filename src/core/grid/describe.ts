import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import { STICKER_KEYS, type StickerKey, type Stickers } from './learn';
import type { GridIssueCode } from './level';
import type { NextCheck, PickCheck } from './manual';
import { spentOnly, type KnobScore, type KnobTake } from './compose';
import type { Chip, ChipType, HeuristicName } from './search';

/**
 * 给学生看的名称和句子。界面、导出文字的工具和校验工具共用，保证各处说法一致。
 * 学生先认识的是这些名字；算法的正式名称在通关后的讲解和术语手册里给出。
 */

export const CHIP_NAMES: Record<ChipType, string> = {
  bfs: '铺开找',
  dfs: '走到黑',
  greedy: '直奔目标',
  astar: '两头都算',
};

export const CHIP_NOTES: Record<ChipType, string> = {
  bfs: '一圈一圈向外探查，离起点近的先看。',
  dfs: '认准一个方向走到底，走不通再退回上一个路口。方向的顺序是上、右、下、左。',
  greedy: '估计每个格子离终点还有多远，先探查估计最近的。',
  astar: '已经花的时间加上估计还剩的时间，谁小先探查谁。',
};

export const HEURISTIC_LABELS: Record<HeuristicName, string> = {
  zero: '不估计',
  manhattan: '按平地估',
  manhattanOil: '按油污估',
};

export const HEURISTIC_NOTES: Record<HeuristicName, string> = {
  zero: '剩下的时间一律当作 0。',
  manhattan: '横竖还差几格就估几，每格按 1 算。',
  manhattanOil: '横竖还差几格，每格都按油污的耗时算。',
};

/** 例如“两头都算（按平地估）”。showHeuristic 为 false 时只给芯片的名字。 */
export function chipTitle(chip: Chip, showHeuristic = true): string {
  const name = CHIP_NAMES[chip.type];
  return showHeuristic && chip.type === 'astar' && chip.heuristic ? `${name}（${HEURISTIC_LABELS[chip.heuristic]}）` : name;
}

/** 一条通关要求，写成一句话 */
export function gridConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxSteps':
      return `走的步数不超过 ${c.value}`;
    case 'maxExtraSteps':
      return c.value === 0 ? '走的步数是最少的' : `最多比最少步数多走 ${c.value} 步`;
    case 'minExtraSteps':
      return `比最少步数多走至少 ${c.value} 步`;
    case 'maxExpanded':
      return `探查的格子不超过 ${c.value} 个`;
    case 'minExpanded':
      return `探查的格子不少于 ${c.value} 个`;
    case 'maxCost':
      return `耗时不超过 ${c.value}`;
    case 'maxExtraCost':
      return c.value === 0 ? '耗时是最少的' : `耗时最多比最省时的多 ${c.value}`;
    case 'minExtraCost':
      return `耗时比最省时的至少多 ${c.value}`;
    case 'maxMistakes':
      return `点错不超过 ${c.value} 次`;
    case 'maxBumps':
      return `碰撞不超过 ${c.value} 次`;
    case 'maxAvgSteps':
      return `平均每趟不超过 ${c.value} 步`;
    case 'maxAvgBumps':
      return `平均每趟碰撞不超过 ${c.value} 次`;
    case 'minSuccessRate':
      return `到达率不低于 ${c.value}%`;
    case 'maxTestZoneTrips':
      return c.value === 0 ? '试送时一趟也不闯进禁行区' : `试送时闯进禁行区不超过 ${c.value} 趟`;
    case 'maxTrainZoneTrips':
      return c.value === 0 ? '试跑时一趟也不闯进禁行区' : `试跑时闯进禁行区不超过 ${c.value} 趟`;
    default:
      return `${c.type} ${c.value}`;
  }
}

/** 一条没有满足的要求：实际是多少，差在哪里 */
export function gridViolationText(v: Violation): string {
  switch (v.type) {
    case 'arrive':
      return v.limit > 1 ? `试送 ${v.limit} 趟，只送到 ${v.value} 趟` : 'AGV 没有到达装配线';
    case 'maxAvgSteps':
      return `平均每趟走了 ${v.value} 步，上限是 ${v.limit} 步`;
    case 'maxAvgBumps':
      return `平均每趟碰撞 ${v.value} 次，上限是 ${v.limit} 次`;
    case 'minSuccessRate':
      return `到达率只有 ${v.value}%，要求不低于 ${v.limit}%`;
    case 'maxTestZoneTrips':
      return v.limit === 0 ? `试送时有 ${v.value} 趟闯进了禁行区，要求一趟也没有` : `试送时有 ${v.value} 趟闯进了禁行区，上限是 ${v.limit} 趟`;
    case 'maxTrainZoneTrips':
      return v.limit === 0 ? `试跑时有 ${v.value} 趟闯进了禁行区，要求一趟也没有` : `试跑时有 ${v.value} 趟闯进了禁行区，上限是 ${v.limit} 趟`;
    case 'maxSteps':
      return `走了 ${v.value} 步，上限是 ${v.limit} 步`;
    case 'maxExtraSteps':
      return v.limit === 0 ? `比最少步数多走了 ${v.value} 步` : `比最少步数多走了 ${v.value} 步，最多允许 ${v.limit} 步`;
    case 'minExtraSteps':
      return `只比最少步数多走了 ${v.value} 步，要求至少 ${v.limit} 步`;
    case 'maxExpanded':
      return `探查了 ${v.value} 个格子，上限是 ${v.limit} 个`;
    case 'minExpanded':
      return `只探查了 ${v.value} 个格子，要求至少 ${v.limit} 个`;
    case 'maxCost':
      return `耗时 ${v.value}，上限是 ${v.limit}`;
    case 'maxExtraCost':
      return v.limit === 0 ? `比最省时的多花了 ${v.value}` : `比最省时的多花了 ${v.value}，最多允许 ${v.limit}`;
    case 'minExtraCost':
      return `只比最省时的多花了 ${v.value}，要求至少多 ${v.limit}`;
    case 'maxMistakes':
      return `点错了 ${v.value} 次，上限是 ${v.limit} 次`;
    case 'maxBumps':
      return `碰撞了 ${v.value} 次，上限是 ${v.limit} 次`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const GRID_ISSUE_TEXT: Record<GridIssueCode, string> = {
  noChip: '还没有选导航芯片。',
  chipNotAllowed: '这个任务不提供这种芯片。',
  tooManyWalls: '障碍摆得太多了。',
  badWall: '有障碍摆在了不能摆的地方：起点、终点和货架上不能摆。',
  tooManyOils: '油污倒得太多了。',
  badOil: '有油污倒在了不能倒的地方：起点、终点、货架和已经有油污的格子上不能倒。',
  noLearnConfig: '这一关没有写学徒的设定。',
  badStickers: '有贴纸的分值不在可选的范围里。',
  badEpisodes: '试跑的趟数不对：超过了上限，或者不是整批。',
  fenceNotAllowed: '这张订单上不能装护栏。',
};

/** 奖励贴纸：什么时候得分。前三张按事件给分，后两张贴在地面上 */
export const STICKER_NAMES: Record<StickerKey, string> = { goal: '终点', step: '每一步', bump: '碰撞', charge: '充电桩', zone: '禁行区' };

export const STICKER_NOTES: Record<StickerKey, string> = {
  goal: '开进装配线的那一下得分。',
  step: '每走一步得分，撞上也算一步。',
  bump: '每撞一次货架或墙，另外得分。',
  charge: '每开进充电桩一次，另外得分。',
  zone: '每开进禁行区的一格，另外得分。',
};

/** 分值写成带正负号的样子；0 是不贴 */
export function stickerValueText(value: number): string {
  return value === 0 ? '不贴' : value > 0 ? `+${value}` : `−${-value}`;
}

/** 例如 终点 +10、碰撞 −10；一张都没贴时是 没贴贴纸 */
export function stickersTitle(stickers: Stickers): string {
  const parts = STICKER_KEYS.filter((k) => (stickers[k] ?? 0) !== 0).map((k) => `${STICKER_NAMES[k]} ${stickerValueText(stickers[k] ?? 0)}`);
  return parts.length > 0 ? parts.join('、') : '没贴贴纸';
}

/** 当一回算法时点错了，说明原因 */
export function pickErrorText(check: PickCheck): string {
  if (check.ok) return '';
  switch (check.error) {
    case 'wall':
      return '这里是货架，AGV 过不去。';
    case 'already':
      return '这一格已经探查过了。';
    case 'undiscovered':
      return '这一格还没有被发现：它不挨着任何探查过的格子。只能从发亮的格子里挑。';
    case 'tooFar':
      return `这一格离起点 ${check.depth} 步，还有离起点 ${check.nearest} 步的格子没探查。近的先来。`;
  }
}

/** 待探查名单在这种芯片上是什么样子、先取谁：画名单时写在上面 */
export const OPEN_LIST_NOTES: Record<ChipType, { shape: string; rule: string }> = {
  bfs: { shape: '排成一队', rule: '先取队头：最早放进来的。' },
  dfs: { shape: '叠成一摞', rule: '先取最上面：最晚放进来的。' },
  greedy: { shape: '按估计排开', rule: '先取估计离终点最近的。' },
  astar: { shape: '按合计排开', rule: '先取“已花＋估计”最小的。' },
};

/** 自己拼芯片：两个旋钮各档的名字和一句说明 */
export const KNOB_TAKE_LABELS: Record<KnobTake, string> = { first: '最早进来的', last: '最晚进来的', min: '分数最小的' };
export const KNOB_TAKE_NOTES: Record<KnobTake, string> = {
  first: '名单排成一队，取队头。',
  last: '名单叠成一摞，取最上面。',
  min: '给名单里每一格算一个分数，取分数最小的。',
};
export const KNOB_SCORE_LABELS: Record<KnobScore, string> = { g: '已花的时间', h: '估计还剩的时间', sum: '两个相加' };
export const KNOB_SCORE_NOTES: Record<KnobScore, string> = {
  g: '从起点走到这一格花了多久。',
  h: '横竖还差几格就估几，不管中间有没有货架。',
  sum: '已花的时间，加上估计还剩的时间。',
};
/** 按先后取的时候分数旋钮不起作用，旋钮旁边写这一句 */
export const KNOB_SCORE_IDLE = '现在按进来的先后取，不看分数，这个旋钮不起作用。先取“分数最小的”时才用得上。';

/** “分数最小的 + 已花的时间”拼出来的芯片没有学过的名字，这里叫它“只看已花” */
export const SPENT_ONLY_NAME = '只看已花';
export const SPENT_ONLY_LIST = { shape: '按已花排开', rule: '先取已花时间最小的。' };

/** 拼出来的芯片叫什么 */
export function composedTitle(chip: Chip): string {
  return spentOnly(chip) ? SPENT_ONLY_NAME : CHIP_NAMES[chip.type];
}

/** 拼好之后告诉学生拼出来的是什么 */
export function composedNote(chip: Chip): string {
  if (spentOnly(chip)) return '前面没有用过这种拼法，名字是这里现起的。';
  if (chip.type === 'astar') return '这是一块新芯片，叫“两头都算”。';
  return `这就是前面用过的“${CHIP_NAMES[chip.type]}”。`;
}

/** 接手时点错了，说明原因。spent：这种芯片是“只看已花”的，不提估计 */
export function nextErrorText(check: NextCheck, spent = false): string {
  if (check.ok) return '';
  switch (check.error) {
    case 'wall':
      return '这里是货架，AGV 过不去。';
    case 'already':
      return '这一格已经探查过了。';
    case 'notListed':
      return '这一格不在待探查名单里：只有挨着探查过的格子、自己还没探查的格子才在名单上。';
    case 'notFirst': {
      const { picked, first } = check;
      if (!picked || !first) return '按这种芯片的规矩，还轮不到这一格。';
      if (check.type === 'bfs') return `这一格离起点 ${picked.d} 步，名单里还有离起点 ${first.d} 步的。“铺开找”近的先来。`;
      if (check.type === 'dfs') return '“走到黑”先取最晚放进名单的那一格，也就是那一摞最上面的。这一格压在下面。';
      if (check.type === 'greedy') return `这一格估计还剩 ${picked.h}，名单里有估计只剩 ${first.h} 的。“直奔目标”先取估计最近的。`;
      if (spent) return `这一格已花 ${picked.g}，名单里有已花只有 ${first.g} 的。分数最小的先取。`;
      return `这一格已花 ${picked.g}、估计还剩 ${picked.h}，合计 ${picked.g + picked.h}；名单里有合计 ${first.g + first.h} 的。“两头都算”先取合计最小的。`;
    }
  }
}
