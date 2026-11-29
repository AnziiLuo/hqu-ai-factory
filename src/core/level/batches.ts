import { resolveBatch, type Batch, type DatasetMap } from '../data/types';
import type { Level } from './schema';

/** 一个关卡用到的全部批次 */
export interface LevelBatches {
  /** 试产批 */
  train?: Batch;
  /** 抽检批 */
  val?: Batch;
  /** 关卡自己命名的其他批次，例如 Q05 的 arrival */
  extra: Record<string, Batch>;
  /** 验收批，可以有多个，送检次数用完后换下一个 */
  test: Batch[];
}

export function levelBatches(level: Level, datasets: DatasetMap): LevelBatches {
  const extra: Record<string, Batch> = {};
  for (const [key, ref] of Object.entries(level.data.extra ?? {})) {
    extra[key] = resolveBatch(datasets, ref, 'extra');
  }
  return {
    train: level.data.train ? resolveBatch(datasets, level.data.train, 'train') : undefined,
    val: level.data.val ? resolveBatch(datasets, level.data.val, 'val') : undefined,
    extra,
    test: level.data.test.map((ref) => resolveBatch(datasets, ref, 'test')),
  };
}

/** 按名称取批次：train、val、test（当前验收批）、test1/test2…（指定的验收批），或 extra 里的名称 */
export function batchByKey(batches: LevelBatches, key: string, pool = 0): Batch | undefined {
  if (key === 'train') return batches.train;
  if (key === 'val') return batches.val;
  if (key === 'test') return batches.test[pool];
  const numbered = /^test(\d+)$/.exec(key);
  if (numbered) return batches.test[Number(numbered[1]) - 1];
  return batches.extra[key];
}

/** 关卡引用了哪些数据集文件 */
export function datasetFilesOf(level: Level): string[] {
  const refs = [
    level.data.train,
    level.data.val,
    ...Object.values(level.data.extra ?? {}),
    ...level.data.test,
    level.manual?.batch,
  ].filter((r): r is string => !!r);
  return [...new Set(refs.map((r) => r.split('#')[0]))];
}
