import type { Batch, DatasetMap } from '../data/types';
import { fitLine } from '../line/fit';
import { walk } from '../line/ops';
import { runLine, type RunResult } from '../line/run';
import type { LineNode, LineRules } from '../line/types';
import { createRng } from '../rng';
import { batchByKey, levelBatches, type LevelBatches } from './batches';
import { judge, metricValue } from './judge';
import type { ContractEntry, Level } from './schema';

export interface ContractOutcome {
  name: string;
  ok: boolean;
  /** 不成立时说明差在哪里 */
  detail: string;
}

export function levelRng(level: Level) {
  return createRng(level.seed ?? level.id);
}

/**
 * 去掉搭建限制的规则：预算、元件数、必装元件、数量上限和参数锁定都不检查。
 * 对照线和“诱饵”线用它运行。
 */
export function relaxedRules(level: Level): LineRules {
  return {
    palette: level.palette.map((e) => ({ type: e.type, params: e.params, cost: e.cost })),
    costs: level.costs,
  };
}

/** 取出一条预置生产线；需要时先用试产批训练 */
export function presetLine(
  level: Level,
  batches: LevelBatches,
  name: string,
  fit: boolean,
  rules: LineRules = level,
): { root: LineNode | null; error?: string } {
  const root = level.lines[name];
  if (!root) return { root: null, error: `没有名为 ${name} 的预置生产线` };
  return presetFromNode(level, batches, root, fit, rules);
}

/** 同上，但直接给出生产线 */
export function presetFromNode(
  level: Level,
  batches: LevelBatches,
  root: LineNode,
  fit: boolean,
  rules: LineRules = level,
): { root: LineNode | null; error?: string } {
  if (!fit) return { root };
  if (!batches.train) return { root: null, error: '关卡没有试产批，无法训练' };
  const fitted = fitLine(rules, root, batches.train, levelRng(level));
  if (fitted.issues.length > 0) {
    return { root: null, error: `训练失败：${fitted.issues.map((i) => i.code).join('、')}` };
  }
  return { root: fitted.root };
}

function batchesFor(batches: LevelBatches, on: string | undefined): Batch[] {
  const key = on ?? 'test';
  if (key === 'test') return batches.test;
  const b = batchByKey(batches, key);
  return b ? [b] : [];
}

function inRange(value: number, range: { min?: number; max?: number }): boolean {
  if (range.min !== undefined && !(value >= range.min)) return false;
  if (range.max !== undefined && !(value <= range.max)) return false;
  return true;
}

function describeResult(r: RunResult): string {
  if (r.status === 'halted') return `停线（${r.halt?.code ?? '未知原因'}）`;
  const s = r.summary;
  return `漏放 ${s.fn}、错杀 ${s.fp}、复核 ${s.reviewed}、成本 ${r.cost.total}`;
}

function rootReadingOf(root: LineNode | null): string | null {
  for (const { node } of walk(root)) {
    if (node.type !== 'learner') continue;
    const model = node.params.model as { leaf: boolean; reading?: string } | null;
    return model && !model.leaf ? (model.reading ?? null) : null;
  }
  return null;
}

function checkEntry(level: Level, batches: LevelBatches, entry: ContractEntry): ContractOutcome {
  const fail = (detail: string): ContractOutcome => ({ name: entry.name, ok: false, detail });
  const rules: LineRules = entry.relaxed ? relaxedRules(level) : level;

  if (entry.compare) {
    const c = entry.compare;
    const a = presetLine(level, batches, c.a, !!c.fit, rules);
    const b = presetLine(level, batches, c.b, !!c.fit, rules);
    if (a.error || b.error) return fail(a.error ?? b.error ?? '');
    const targets = batchesFor(batches, c.on);
    if (targets.length === 0) return fail(`找不到批次 ${c.on}`);
    for (const batch of targets) {
      const diff =
        metricValue(c.metric, runLine(rules, a.root, batch)) - metricValue(c.metric, runLine(rules, b.root, batch));
      if (!inRange(diff, c.aMinusB)) {
        return fail(`${batch.ref} 上 ${c.metric} 之差为 ${diff}，不在要求的范围内`);
      }
    }
    return { name: entry.name, ok: true, detail: '' };
  }

  if (!entry.line) return fail('契约没有指定生产线');
  const { root, error } = presetLine(level, batches, entry.line, !!entry.fit, rules);
  if (error) return fail(error);

  if (entry.expectModel?.rootReading !== undefined) {
    const actual = rootReadingOf(root);
    if (actual !== entry.expectModel.rootReading) {
      return fail(`学习机第一道闸门用的是 ${actual ?? '（没有闸门）'}，预期是 ${entry.expectModel.rootReading}`);
    }
  }

  const notes: string[] = [];
  if (entry.expect || entry.expectMetric) {
    const targets = batchesFor(batches, entry.on);
    if (targets.length === 0) return fail(`找不到批次 ${entry.on ?? 'test'}`);
    for (const batch of targets) {
      const result = runLine(rules, root, batch);
      const verdict = judge(level, result);
      const where = `${batch.ref}：${describeResult(result)}`;
      notes.push(where);
      const e = entry.expect;
      if (e?.halted !== undefined && (verdict.status === 'halted') !== e.halted) {
        return fail(`${where}；预期${e.halted ? '停线' : '不停线'}`);
      }
      if (e?.pass !== undefined && (verdict.status === 'pass') !== e.pass) {
        return fail(`${where}；预期${e.pass ? '通关' : '不通关'}`);
      }
      for (const type of e?.violates ?? []) {
        if (!verdict.violations.some((v) => v.type === type)) return fail(`${where}；预期违反 ${type}`);
      }
      for (const code of e?.issues ?? []) {
        if (!result.issues.some((i) => i.code === code)) {
          return fail(`${where}；预期的停线原因 ${code} 没有出现，实际是 ${result.issues.map((i) => i.code).join('、') || '无'}`);
        }
      }
      for (const [metric, range] of Object.entries(entry.expectMetric ?? {})) {
        const value = metricValue(metric, result);
        if (!inRange(value, range)) return fail(`${where}；${metric} 为 ${value}，不在要求的范围内`);
      }
    }
  }
  return { name: entry.name, ok: true, detail: notes.join('；') };
}

/** 逐条检查关卡契约 */
export function checkContract(level: Level, datasets: DatasetMap): ContractOutcome[] {
  let batches: LevelBatches;
  try {
    batches = levelBatches(level, datasets);
  } catch (err) {
    return [{ name: '数据引用', ok: false, detail: err instanceof Error ? err.message : String(err) }];
  }
  return level.contract.map((entry) => checkEntry(level, batches, entry));
}
