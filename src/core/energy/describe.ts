import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import { tripBandOf, tripBandRange, type EnergyIssueCode, type EnergyMode, type EnergySource, type TripBand } from './level';
import type { DescentBowl, DescentStep } from './model';

/** 能源站给学生看的名称和句子。界面、导出文字的工具和校验工具共用。 */

export const ENERGY_MODE_NAMES: Record<EnergyMode, string> = {
  constant: '所有班次订同一个数',
  line: '拉一条线',
  descent: '一步一步校准',
  meters: '选装仪表',
  clean: '挑出异常班次',
  transfer: '新设备',
};

export const ENERGY_SOURCE_NAMES: Record<EnergySource, string> = {
  old: '只用老设备的班次',
  new: '只用新设备试运行的班次',
  both: '两批合在一起',
};

export const ENERGY_SOURCE_NOTES: Record<EnergySource, string> = {
  old: '沿用原来的预估器，不重新校准。',
  new: '丢开老数据，按新设备自己的班次重新校准。',
  both: '把新老班次放在一起，校准出一条线。',
};

export const ENERGY_METRIC_TEXT: Record<string, string> = {
  mae: '平均偏差（千瓦）',
  rmse: '均方根偏差（千瓦）',
  r2: 'R²',
  trips: '跳闸的班次',
  avgWaste: '平均每班多订（千瓦）',
  trainMae: '历史班次上的平均偏差（千瓦）',
  meterCost: '仪表花费',
  meterCount: '装了几块仪表',
  steps: '校准走了几步',
  margin: '安全余量（千瓦）',
};

/** 一条通关要求，写成一句话 */
export function energyConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxMae':
      return `平均偏差不超过 ${c.value} 千瓦`;
    case 'maxRmse':
      return `均方根偏差不超过 ${c.value} 千瓦`;
    case 'minR2':
      return `R² 不低于 ${c.value}`;
    case 'maxTrips':
      return c.value === 0 ? '一个班次也不跳闸' : `跳闸不超过 ${c.value} 个班次`;
    case 'maxAvgWaste':
      return `平均每班多订不超过 ${c.value} 千瓦`;
    case 'maxTrainMae':
      return `历史班次上的平均偏差不超过 ${c.value} 千瓦`;
    default:
      return `${c.type} ${c.value}`;
  }
}

/** 一条没有满足的要求：实际是多少，差在哪里 */
export function energyViolationText(v: Violation): string {
  switch (v.type) {
    case 'maxMae':
      return `平均偏差 ${v.value} 千瓦，上限是 ${v.limit} 千瓦`;
    case 'maxRmse':
      return `均方根偏差 ${v.value} 千瓦，上限是 ${v.limit} 千瓦`;
    case 'minR2':
      return `R² 只有 ${v.value}，要求不低于 ${v.limit}`;
    case 'maxTrips':
      return v.limit === 0 ? `有 ${v.value} 个班次跳闸了，要求一个也没有` : `有 ${v.value} 个班次跳闸了，上限是 ${v.limit} 个`;
    case 'maxAvgWaste':
      return `平均每班多订了 ${v.value} 千瓦，上限是 ${v.limit} 千瓦`;
    case 'maxTrainMae':
      return `历史班次上的平均偏差还有 ${v.value} 千瓦，上限是 ${v.limit} 千瓦`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const ENERGY_ISSUE_TEXT: Record<EnergyIssueCode, string> = {
  incomplete: '方案还没有填完。',
  outOfRange: '有一个数超出了旋钮的范围。',
  autoNotAllowed: '这张订单上不能一键校准。',
  badRate: '步长不在可选的几档里。',
  badSteps: '校准的步数超过了上限。',
  badMeter: '装了这张订单不提供的仪表。',
  overBudget: '仪表的花费超过了预算。',
  marginNotAllowed: '这张订单上不能加安全余量。',
  sourceNotAllowed: '这张订单上不能用这批数据来校准。',
  badExclude: '放到一边的班次不在这一批历史班次里。',
  tooManyExcluded: '放到一边的班次太多了。',
  badConfig: '这一关缺少这种玩法需要的设定。',
};

/** 预估器写成一个式子，例如 预估功率 = 150 + 2.4 × 负载 */
export function predictorText(intercept: number, weights: Record<string, number>, names: Record<string, string>): string {
  const num = (v: number) => String(Math.round(v * 100) / 100);
  const terms = Object.entries(weights)
    .filter(([, w]) => w !== 0)
    .map(([key, w]) => `${w < 0 ? '−' : '+'} ${num(Math.abs(w))} × ${names[key] ?? key}`);
  return `预估功率 = ${num(intercept)} ${terms.join(' ')}`.trim();
}

// ---------- 第 4 关：U 形槽里的小车 ----------

const tidy = (v: number) => String(Math.round(v * 10) / 10);

/** 槽的高度是什么：写在槽旁边。考核用的平均偏差是另一个数，在看板上 */
export const BOWL_NOTE =
  '槽有多高，画的是“偏差平方的平均数”：把每个班次的偏差平方，再求平均。预估器每一步就是顺着它往低处挪。订单考核的“平均偏差”是另一个数，在右边的看板上；小车越靠近槽底，两个数都越小。';

/** 小车现在在哪儿，写成一句话：图上画的东西，读屏软件读这一句 */
export function cartText(step: DescentStep, bowl: DescentBowl): string {
  const height = Math.max(0, Math.round((step.mse - bowl.mse) * 10) / 10);
  const where = step.step === 0 ? '出厂设置' : `走了 ${step.step} 步`;
  if (Math.abs(step.offset) < 0.05) return `${where}：小车到槽底了，偏差平方的平均数是 ${tidy(step.mse)}，再走也降不下去。`;
  const side = step.offset > 0 ? '在出发的这一侧' : '冲到了槽底的对面';
  return `${where}：小车${side}，离槽底 ${tidy(Math.abs(step.offset))}，比槽底高 ${tidy(height)}（偏差平方的平均数 ${tidy(step.mse)}，槽底是 ${tidy(bowl.mse)}）。`;
}

/** 这一步和上一步比：小车怎么动的 */
export function cartMoveText(before: DescentStep, now: DescentStep): string {
  const a = Math.abs(before.offset);
  const b = Math.abs(now.offset);
  const crossed = before.offset * now.offset < 0;
  if (b < 0.05) return '这一步正好落在槽底。';
  if (b > a) return crossed ? '这一步冲过了槽底，落在另一边更高的地方：步长太大，越冲越高。' : '这一步离槽底更远了。';
  if (b === a) return crossed ? '这一步冲过了槽底，落在另一边一样高的地方。' : '这一步没有动。';
  if (crossed) return '这一步冲过了槽底，落在另一边低一些的地方：来回晃着往下走。';
  return b > a * 0.9 ? '这一步往槽底挪了一点点：步长太小，爬得慢。' : '这一步朝槽底下去了一截。';
}

// ---------- 第 7 关：先猜会跳闸几个 ----------

/** 一档猜测写成几个字，例如“1—3 个”“一个也不跳” */
export function tripBandText(band: TripBand, n: number): string {
  const [lo, hi] = tripBandRange(band, n);
  if (band === 'none') return '一个也不跳';
  const span = lo === hi ? `${lo} 个` : `${lo}—${hi} 个`;
  return band === 'few' ? `少数几个（${span}）` : band === 'half' ? `一半左右（${span}）` : `几乎全部（${span}）`;
}

/** 回放之后说猜对没有 */
export function tripGuessText(guess: TripBand, trips: number, n: number): string {
  const hit = tripBandOf(trips, n) === guess;
  return `你猜的是“${tripBandText(guess, n)}”。照样预估，${n} 个班次实际跳闸 ${trips} 个：${hit ? '猜中了。' : '没猜中。'}`;
}
