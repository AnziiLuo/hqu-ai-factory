/** 读数：数值、类别，或 null（这个读数在当前批次里不存在） */
export type Reading = number | string | null;

/** 流过生产线的一个对象。质检线上是零件。 */
export interface Item {
  id: string;
  /** 数据集里的原始字段，装了对应传感器才能读到 */
  raw: Record<string, Reading>;
  /** 分类标签，1 为正类（缺陷） */
  label?: 0 | 1;
  /** 真实尺寸，标签按它确定，复核时显示的也是它 */
  truth?: Record<string, number>;
  /** 例如 'boundary' */
  tags?: string[];
}

export interface ReadingSpec {
  kind: 'number' | 'category';
  /** 显示名称 */
  name: string;
  /** 读取它的传感器叫什么，例如“裂纹仪” */
  sensor?: string;
  unit?: string;
  /** 测量误差的标准差 */
  noise?: number;
  /** 显示的小数位数 */
  digits?: number;
  values?: string[];
  /** 事后信息：验收批里必须为空 */
  postHoc?: boolean;
  /** 读不到这个读数时，向学生说明原因 */
  missingNote?: string;
}

export interface Dataset {
  id: string;
  generator: { name: string; seed: number | string; params: Record<string, unknown> };
  readings: Record<string, ReadingSpec>;
  batches: Record<string, Item[]>;
}

export type DatasetMap = Record<string, Dataset>;

export type BatchRole = 'train' | 'val' | 'test' | 'extra';

export interface Batch {
  /** 例如 'quality-old#train' */
  ref: string;
  role: BatchRole;
  readings: Record<string, ReadingSpec>;
  items: Item[];
}

/** 按 “文件名#批次名” 取出一个批次 */
export function resolveBatch(datasets: DatasetMap, ref: string, role: BatchRole): Batch {
  const [file, name] = ref.split('#');
  const dataset = datasets[file];
  if (!dataset) throw new Error(`找不到数据集 ${file}`);
  const items = dataset.batches[name];
  if (!items) throw new Error(`数据集 ${file} 里没有批次 ${name}`);
  return { ref, role, readings: dataset.readings, items };
}

export function noiseOf(batch: Batch): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, spec] of Object.entries(batch.readings)) {
    if (spec.noise) out[key] = spec.noise;
  }
  return out;
}

export function kindsOf(batch: Batch): Record<string, 'number' | 'category'> {
  const out: Record<string, 'number' | 'category'> = {};
  for (const [key, spec] of Object.entries(batch.readings)) out[key] = spec.kind;
  return out;
}

export function roundTo(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
