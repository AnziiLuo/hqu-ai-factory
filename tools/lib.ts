import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseControlLevel,
  parseEnergyLevel,
  parseGridLevel,
  parseLevel,
  parseNeuronLevel,
  parseRepairLevel,
  parseVisionLevel,
  type ControlLevel,
  type Dataset,
  type Library,
  type DatasetMap,
  type EnergyLevel,
  type RepairLevel,
  type NeuronLevel,
  type VisionLevel,
  type GridLevel,
  type Level,
  type LineNode,
  type RatingDim,
} from '../src/core';

export type { RatingDim };

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '..');
export const LEVEL_DIR = join(ROOT, 'src/content/levels');
export const DATA_DIR = join(ROOT, 'src/content/datasets');

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function saveJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

/** 关卡文件按 kind 分类：grid 是物流区，energy 是能源站，repair 是维修站，其余是生产线关卡（含手动分拣） */
const STATION_FILE_KINDS = ['grid', 'energy', 'repair', 'neuron', 'vision', 'control'] as const;
type LevelFileKind = 'line' | (typeof STATION_FILE_KINDS)[number];

function readLevelFiles(): { file: string; json: unknown; kind: LevelFileKind; grid: boolean }[] {
  return readdirSync(LEVEL_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const json = readJson(join(LEVEL_DIR, file));
      const raw = (json as { kind?: unknown } | null)?.kind;
      const kind: LevelFileKind = (STATION_FILE_KINDS as readonly unknown[]).includes(raw) ? (raw as LevelFileKind) : 'line';
      return { file, json, kind, grid: kind === 'grid' };
    });
}

function parseFile<T>(file: string, parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    throw new Error(`关卡文件 ${file} 格式不对：${err instanceof Error ? err.message : String(err)}`);
  }
}

/** 读取全部生产线关卡。格式不对时抛出异常，并指出是哪个文件。 */
export function loadLevels(): Level[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'line')
    .map((f) => parseFile(f.file, () => parseLevel(f.json)));
}

/** 读取全部能源站关卡 */
export function loadEnergyLevels(): EnergyLevel[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'energy')
    .map((f) => parseFile(f.file, () => parseEnergyLevel(f.json)));
}

/** 读取全部维修站关卡 */
export function loadRepairLevels(): RepairLevel[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'repair')
    .map((f) => parseFile(f.file, () => parseRepairLevel(f.json)));
}

/** 读取全部拆机关 */
export function loadNeuronLevels(): NeuronLevel[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'neuron')
    .map((f) => parseFile(f.file, () => parseNeuronLevel(f.json)));
}

/** 读取全部视觉工位的关卡 */
export function loadVisionLevels(): VisionLevel[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'vision')
    .map((f) => parseFile(f.file, () => parseVisionLevel(f.json)));
}

/** 读取全部控制中心的关卡 */
export function loadControlLevels(): ControlLevel[] {
  return readLevelFiles()
    .filter((f) => f.kind === 'control')
    .map((f) => parseFile(f.file, () => parseControlLevel(f.json)));
}

/** 全部关卡的原始 JSON 和数据集：控制中心要到别的关卡里去运行方案 */
export function loadLibrary(): Library {
  return { levels: Object.fromEntries(readLevelFiles().map((f) => [f.file.replace(/\.json$/, ''), f.json])), datasets: loadDatasets() };
}

/** 读取全部网格关卡（物流区） */
export function loadGridLevels(): GridLevel[] {
  return readLevelFiles()
    .filter((f) => f.grid)
    .map((f) => parseFile(f.file, () => parseGridLevel(f.json)));
}

export type Glossary = Record<string, { term: string; text: string }>;

/** 术语表：每个车间一份，由各自的出题脚本写出（author-levels、author-grid、author-energy、author-repair） */
export const GLOSSARY_PATHS = ['glossary', 'glossary-logistics', 'glossary-energy', 'glossary-repair', 'glossary-teardown', 'glossary-vision', 'glossary-demo', 'glossary-control'].map((name) => join(ROOT, `src/content/text/${name}.json`));

/** 检查一份新的术语表和别的车间的术语编号有没有重复；own 是它自己的文件名（不带扩展名） */
export function glossaryClashes(glossary: Glossary, own: string): string[] {
  const others: Glossary = {};
  for (const path of GLOSSARY_PATHS) {
    if (path.endsWith(`${own}.json`)) continue;
    try {
      Object.assign(others, readJson(path) as Glossary);
    } catch {
      // 这一份还没有生成
    }
  }
  return Object.keys(glossary).filter((id) => id in others);
}

export function loadGlossary(): Glossary {
  const out: Glossary = {};
  for (const path of GLOSSARY_PATHS) {
    try {
      Object.assign(out, readJson(path) as Glossary);
    } catch {
      // 这一份还没有生成
    }
  }
  return out;
}

export function loadDatasets(): DatasetMap {
  const map: DatasetMap = {};
  let files: string[] = [];
  try {
    files = readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return map;
  }
  for (const file of files) {
    const dataset = readJson(join(DATA_DIR, file)) as Dataset;
    map[dataset.id] = dataset;
  }
  return map;
}

export function saveDatasets(map: DatasetMap): void {
  for (const dataset of Object.values(map)) saveJson(join(DATA_DIR, `${dataset.id}.json`), dataset);
}

/** 解析形如 --name value 的命令行参数 */
export function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

// ---------- 评级参考线 ----------

export const BENCHMARK_PATH = join(ROOT, 'src/content/benchmarks.json');

export interface BenchmarkEntry {
  /** 写进关卡 JSON 的评级参考线。某一项可选的取值不足三种时不设。 */
  rating: Partial<Record<RatingDim, { metric: string; good: number; excellent: number }>>;
  /** 每个设了参考线的维度各有一条能达到“优秀”的生产线，校验工具会重新运行它们 */
  witnesses: Partial<Record<RatingDim, { line: LineNode; fit: boolean }>>;
  /** 搜索了多少条生产线，其中多少条通关 */
  searched: number;
  passing: number;
}

export type BenchmarkFile = Record<string, BenchmarkEntry>;

export function loadBenchmarks(): BenchmarkFile | null {
  try {
    return readJson(BENCHMARK_PATH) as BenchmarkFile;
  } catch {
    return null;
  }
}
