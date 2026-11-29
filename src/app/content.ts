import glossaryControlJson from '../content/text/glossary-control.json';
import glossaryDemoJson from '../content/text/glossary-demo.json';
import glossaryEnergyJson from '../content/text/glossary-energy.json';
import glossaryLogisticsJson from '../content/text/glossary-logistics.json';
import glossaryRepairJson from '../content/text/glossary-repair.json';
import glossaryTeardownJson from '../content/text/glossary-teardown.json';
import glossaryVisionJson from '../content/text/glossary-vision.json';
import glossaryJson from '../content/text/glossary.json';
import { buildDemos, parseControlLevel, parseEnergyLevel, parseGridLevel, parseLevel, parseNeuronLevel, parseRepairLevel, parseVisionLevel, type Dataset, type DatasetMap, type EnergyLevel, type GridLevel, type Level, type NeuronLevel, type RepairLevel, type VisionLevel, type ControlLevel, type Library } from '../core';

/**
 * 内容加载。关卡和数据集在构建时打包进来，运行时不再请求。
 * 关卡 JSON 在这里做一次格式校验，格式不对的关卡不会进入界面。
 */

const levelFiles = import.meta.glob<unknown>('../content/levels/*.json', { eager: true, import: 'default' });
const datasetFiles = import.meta.glob<Dataset>('../content/datasets/*.json', { eager: true, import: 'default' });

/** 关卡文件按 kind 分类：grid 是物流区，energy 是能源站，repair 是维修站，其余是生产线关卡 */
export const STATION_KINDS = ['grid', 'energy', 'repair', 'neuron', 'vision', 'control'];
const kindOf = (json: unknown): string => {
  const kind = (json as { kind?: unknown } | null)?.kind;
  return typeof kind === 'string' && STATION_KINDS.includes(kind) ? kind : 'line';
};
const filesOf = (kind: string): unknown[] =>
  Object.keys(levelFiles)
    .sort()
    .filter((path) => kindOf(levelFiles[path]) === kind)
    .map((path) => levelFiles[path]);

/** 生产线关卡（含手动分拣） */
export const LEVELS: Level[] = filesOf('line').map((json) => parseLevel(json));

/** 网格关卡（物流区） */
export const GRID_LEVELS: GridLevel[] = filesOf('grid').map((json) => parseGridLevel(json));

/** 能源站的关卡 */
export const ENERGY_LEVELS: EnergyLevel[] = filesOf('energy').map((json) => parseEnergyLevel(json));

/** 维修站的关卡 */
export const REPAIR_LEVELS: RepairLevel[] = filesOf('repair').map((json) => parseRepairLevel(json));

/** 拆机关的关卡 */
export const NEURON_LEVELS: NeuronLevel[] = filesOf('neuron').map((json) => parseNeuronLevel(json));

/** 视觉工位的关卡 */
export const VISION_LEVELS: VisionLevel[] = filesOf('vision').map((json) => parseVisionLevel(json));

/** 控制中心的关卡 */
export const CONTROL_LEVELS: ControlLevel[] = filesOf('control').map((json) => parseControlLevel(json));

export const LEVEL_BY_ID: Record<string, Level> = Object.fromEntries(LEVELS.map((l) => [l.id, l]));

export const DATASETS: DatasetMap = Object.fromEntries(
  Object.values(datasetFiles).map((dataset) => [dataset.id, dataset]),
);

export interface GlossaryEntry {
  term: string;
  text: string;
}

export const GLOSSARY: Record<string, GlossaryEntry> = { ...glossaryJson, ...glossaryLogisticsJson, ...glossaryEnergyJson, ...glossaryRepairJson, ...glossaryTeardownJson, ...glossaryVisionJson, ...glossaryDemoJson, ...glossaryControlJson };

/** 车间的显示信息。已经建成的是质检线、物流区、能源站和维修站；其余车间在地图上标为规划中。 */
export interface Workshop {
  id: string;
  name: string;
  topic: string;
  /** 这个车间还有哪些部分没有建成 */
  note?: string;
  planned?: boolean;
}

export const WORKSHOPS: Workshop[] = [
  { id: 'quality', name: '质检线', topic: '分类与评价' },
  { id: 'logistics', name: '物流区', topic: '搜索与强化学习' },
  { id: 'energy', name: '能源站', topic: '回归与优化' },
  { id: 'repair', name: '维修站', topic: '决策树、集成、序列与文本' },
  { id: 'vision', name: '视觉工位', topic: '卷积与图像' },
  { id: 'control', name: '控制中心', topic: '综合订单', note: '建议做完质检线、能源站和物流区再来：这里的每个选项，都是那几个车间里的一份方案。' },
  { id: 'teardown', name: '拆机关', topic: '神经元与多层网络', note: '建议做完质检线第 8 关再来。' },
];

/** 全部关卡的原始 JSON 和数据集：控制中心要到别的关卡里去运行方案 */
export const LIBRARY: Library = {
  levels: Object.fromEntries(Object.entries(levelFiles).map(([path, json]) => [path.replace(/^.*\/([^/]+)\.json$/, '$1'), json])),
  datasets: DATASETS,
};

/** 三个拆机演示。它们不是关卡：数字是打开页面时现算的 */
export const DEMOS = buildDemos();

export type StationKindLevel = GridLevel | EnergyLevel | RepairLevel | NeuronLevel | VisionLevel | ControlLevel;
export type AnyLevel = Level | StationKindLevel;

/** 全部关卡：按车间的顺序排，车间内按编号排。工厂地图、开放规则和课程设置都用这个顺序。 */
export const ALL_LEVELS: AnyLevel[] = (() => {
  const every: AnyLevel[] = [...LEVELS, ...GRID_LEVELS, ...ENERGY_LEVELS, ...REPAIR_LEVELS, ...NEURON_LEVELS, ...VISION_LEVELS, ...CONTROL_LEVELS];
  const known = WORKSHOPS.flatMap((w) => every.filter((l) => l.workshop === w.id));
  return [...known, ...every.filter((l) => !known.includes(l))];
})();

export const ANY_BY_ID: Record<string, AnyLevel> = Object.fromEntries(ALL_LEVELS.map((l) => [l.id, l]));

export function workshopOf(level: { workshop: string }): Workshop | null {
  return WORKSHOPS.find((w) => w.id === level.workshop) ?? null;
}

/** 同一个车间里的上一关、下一关 */
export function neighborsOf(id: string): { prev: AnyLevel | null; next: AnyLevel | null } {
  const mine = ALL_LEVELS.filter((l) => l.workshop === ANY_BY_ID[id]?.workshop);
  const index = mine.findIndex((l) => l.id === id);
  return { prev: mine[index - 1] ?? null, next: mine[index + 1] ?? null };
}

/** 关卡在车间里是第几关，例如 Q03 是第 3 关 */
export function levelNumber(id: string): number {
  return Number(id.slice(1));
}

/** 内容版本：页脚显示，课堂上比较蓝图前可以确认大家用的是同一版 */
export const CONTENT_VERSION = ALL_LEVELS.reduce((sum, l) => sum + l.version, 0);
