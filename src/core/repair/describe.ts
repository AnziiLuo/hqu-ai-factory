import type { Violation } from '../level/judge';
import type { Constraint } from '../level/schema';
import type { RepairIssueCode, RepairMode, Rule } from './level';
import type { Reader } from './text';

/** 维修站给学生看的名称和句子。界面、导出文字的工具和校验工具共用。 */

export const REPAIR_MODE_NAMES: Record<RepairMode, string> = {
  rule: '亲手搭闸门',
  guess: '猜学习机选哪个读数',
  ensemble: '学习机组：投票',
  boost: '学习机组：投票还是接力',
  trend: '趋势探头',
  text: '读工单',
  trace: '追查源头',
};

export const READER_NAMES: Record<Reader, string> = { word: '关键词探头', pair: '双词探头', vector: '词向量探头' };

export const READER_NOTES: Record<Reader, string> = {
  word: '只看工单里出现了哪些词，不看先后。',
  pair: '除了词，还看每两个挨着的词组成的词组。',
  vector: '先把没见过的词换成意思最近的、见过的词，再按双词探头的办法读。',
};

export const REPAIR_METRIC_TEXT: Record<string, string> = {
  missed: '漏掉的故障（台）',
  falseAlarm: '误报（台）',
  errors: '判错（台）',
  accuracy: '准确率（%）',
  gates: '闸门数',
  mistakes: '猜错的次数',
  machines: '用了几台学习机',
  worstErrors: '最差的一次判错（台）',
  repairs: '检修了几台',
  statedErrors: '表态和实际对不上的（处）',
};

export function repairConstraintText(c: Constraint): string {
  switch (c.type) {
    case 'maxMissed':
      return c.value === 0 ? '一台故障也不漏' : `漏掉的故障不超过 ${c.value} 台`;
    case 'maxFalseAlarm':
      return c.value === 0 ? '一台也不误报' : `误报不超过 ${c.value} 台`;
    case 'maxErrors':
      return `判错不超过 ${c.value} 台`;
    case 'minAccuracy':
      return `准确率不低于 ${c.value}%`;
    case 'maxUnguessed':
      return '把学习机选的读数都猜出来';
    case 'maxWorstErrors':
      return `每台都换一把数据重新学，最差的一次判错也不超过 ${c.value} 台`;
    case 'maxPiiLeaks':
      return '人名和工号不能交给学习机';
    case 'maxUnstated':
      return '先表态：动手之前先说出你自己的判断';
    case 'maxUnverified':
      return '点名的设备要经过检修验证';
    case 'maxRepairs':
      return `检修不超过 ${c.value} 台`;
    default:
      return `${c.type} ${c.value}`;
  }
}

export function repairViolationText(v: Violation): string {
  switch (v.type) {
    case 'maxMissed':
      return `漏掉了 ${v.value} 台故障设备，上限是 ${v.limit} 台`;
    case 'maxFalseAlarm':
      return `误报了 ${v.value} 台，上限是 ${v.limit} 台`;
    case 'maxErrors':
      return `判错了 ${v.value} 台，上限是 ${v.limit} 台`;
    case 'minAccuracy':
      return `准确率只有 ${v.value}%，要求不低于 ${v.limit}%`;
    case 'maxUnguessed':
      return `还有 ${v.value} 道闸门没有猜出来`;
    case 'maxWorstErrors':
      return `最差的一次判错了 ${v.value} 台，上限是 ${v.limit} 台`;
    case 'maxPiiLeaks':
      return `合规不通过：有 ${v.value} 处人名或工号没有脱敏就交给了学习机`;
    case 'maxUnstated':
      return `还有 ${v.value} 处没有表态：先在纸上点出（选出）你自己的判断，再让机器来做`;
    case 'maxUnverified':
      return '点名的设备还没有被证实：要检修它、重新生产一批，缺陷件确实少下来才算';
    case 'maxRepairs':
      return `检修了 ${v.value} 台，最多只能检修 ${v.limit} 台`;
    default:
      return `${v.type}：${v.value}（要求 ${v.limit}）`;
  }
}

export const REPAIR_ISSUE_TEXT: Record<RepairIssueCode, string> = {
  badConfig: '这一关缺少这种玩法需要的设定。',
  tooManyGates: '闸门装得太多了。',
  badReading: '用了这张订单不提供的读数。',
  badSize: '学习机的台数不在可选的几档里。',
  emptyMachine: '有学习机还空着：新加的学习机要先抓一把数据，才学得出东西。',
  badRounds: '学习机的台数超过了上限。',
  badWindow: '窗口的长度不在可选的几档里。',
  alignNotAllowed: '这张订单上窗口不能伸到现在之后。',
  futureReading: '趋势探头要读“现在之后”几个小时的温度。历史记录里有这些读数；今天待诊断的设备，之后的温度还没有发生，探头读不到数，诊断线停下了。',
  badReader: '这张订单上不能用这种探头。',
  badMachine: '点了不在这条路线上的设备，或者同一台检修了两次。',
};

/** 一道闸门写成一句话，例如 振动 > 6 毫米/秒 */
export function gateText(reading: { name: string; unit?: string } | undefined, key: string, threshold: number): string {
  return `${reading?.name ?? key} > ${threshold}${reading?.unit ? ` ${reading.unit}` : ''}`;
}

// ---------- 诊断车间的回放：一张卡落箱之后的说法 ----------

/** 一张体检卡落箱之后的四种情况 */
export type CardOutcome = 'caught' | 'falseStop' | 'cleared' | 'missed';

export function cardOutcome(row: { fault: 0 | 1; pred: 0 | 1 }): CardOutcome {
  if (row.pred === 1) return row.fault === 1 ? 'caught' : 'falseStop';
  return row.fault === 1 ? 'missed' : 'cleared';
}

export const OUTCOME_NAMES: Record<CardOutcome, string> = {
  caught: '停机检修，抓住了故障',
  falseStop: '误停：设备没毛病，白停一个班',
  cleared: '放行，照常运转',
  missed: '漏掉的故障：带病运转，冒烟了',
};

export const OUTCOME_TEXT: Record<CardOutcome, string> = {
  caught: '判为停机检修。它确实有故障：抓住了。',
  falseStop: '判为停机检修。可它没毛病：白停一个班，挂上“误停”的牌子。',
  cleared: '判为放行。它确实正常。',
  missed: '判为放行。可它有故障：漏掉了，带病运转，冒烟了。',
};

/** 一张卡在诊断线上走过的每道闸门，写成一句：振动 7.2 > 6，走“是”；…… */
export function pathText(line: Rule, path: string, x: Record<string, number>, readings: Record<string, { name: string; unit?: string } | undefined>): string {
  const parts: string[] = [];
  let at = line;
  for (const step of path) {
    if (typeof at === 'string') break;
    const name = readings[at.reading]?.name ?? at.reading;
    parts.push(`${name} ${x[at.reading] ?? 0}${step === 'y' ? ' 超过了' : ' 没超过'} ${at.threshold}，走“${step === 'y' ? '是' : '否'}”`);
    at = step === 'y' ? at.yes : at.no;
  }
  return parts.join('；');
}

/** 投票的结果写成一句：停机 3 票、放行 2 票 */
export function tallyText(stops: number, total: number): string {
  const runs = total - stops;
  return `停机 ${stops} 票、放行 ${runs} 票${stops === runs ? '，打平按放行算' : ''}`;
}
