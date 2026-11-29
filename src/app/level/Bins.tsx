import { useMemo } from 'react';
import { PRED, SCORE, type Batch, type Item, type RunResult } from '../../core';
import { PixelPart, Sprite } from '../art/pixel';

/** 一个箱子里的零件属于哪一类，决定这一格的标题和状态 */
export interface BinSpec {
  sink: string;
  title: string;
  /** 这个箱子里“放错了”的是哪一类零件；null 表示放进来的都不算错（复核工位） */
  wrongTruth: 0 | 1 | null;
  wrongLabel: string;
  rightLabel: string;
}

export const BIN_SPECS: BinSpec[] = [
  { sink: 'ship', title: '发货箱', wrongTruth: 1, wrongLabel: '漏放的坏件', rightLabel: '好件' },
  { sink: 'scrap', title: '报废箱', wrongTruth: 0, wrongLabel: '错杀的好件', rightLabel: '坏件' },
  { sink: 'review', title: '复核工位', wrongTruth: null, wrongLabel: '', rightLabel: '' },
];

/** 读数或判断里，学生关心的那个“错在哪”：这件是不是放错了箱子 */
export function isWrong(item: Item, sink: string): boolean {
  if (sink === 'ship') return item.label === 1;
  if (sink === 'scrap') return item.label === 0;
  return false;
}

/** 落进各个箱子的零件，按落箱的先后 */
export function itemsBySink(result: RunResult, batch: Batch, landed: Set<string> | null): Record<string, Item[]> {
  const out: Record<string, Item[]> = {};
  for (const item of batch.items) {
    const sink = result.sinks[item.id];
    if (!sink) continue;
    if (landed && !landed.has(item.id)) continue;
    (out[sink] ??= []).push(item);
  }
  return out;
}

/**
 * 箱子里的零件：地上一只只敞口的箱子，零件一件件落进去。每个零件是一个可以点开的按钮。
 * 放错箱子的零件排在前面，并用红框和角标标出来，不只靠颜色。
 */
export function BinContents({
  result,
  batch,
  landed,
  sinks,
  selectedItem,
  onSelect,
  sealed,
  highlight,
  cap,
}: {
  result: RunResult;
  batch: Batch;
  /** 回放过程中已经落箱的零件；null 表示全部显示 */
  landed: Set<string> | null;
  /** 这一关用到哪些箱子 */
  sinks: string[];
  selectedItem: string | null;
  onSelect(id: string): void;
  /** 封存：只显示件数，不能逐件查看 */
  sealed: boolean;
  /** 四格表里选中的一格 */
  highlight: { truth: 0 | 1; sink: string } | null;
  /** 复核名额 */
  cap: number | null;
}) {
  const grouped = useMemo(() => itemsBySink(result, batch, landed), [result, batch, landed]);

  return (
    <div className="crates" style={{ gridTemplateColumns: `repeat(${sinks.length}, minmax(0, 1fr))` }}>
      {BIN_SPECS.filter((spec) => sinks.includes(spec.sink)).map((spec) => {
        const items = grouped[spec.sink] ?? [];
        const wrong = items.filter((item) => isWrong(item, spec.sink));
        const right = items.filter((item) => !isWrong(item, spec.sink));
        const over = spec.sink === 'review' && cap !== null && items.length > cap;
        return (
          <section key={spec.sink} aria-label={spec.title} className={`crate crate-${spec.sink}`} data-bin={spec.sink}>
            <header className="crate-label">
              <Sprite name={`bin:${spec.sink}`} px={2} />
              <h4>
                {spec.title} <span className="tabular">{items.length} 件</span>
              </h4>
              {spec.wrongTruth !== null && (
                <span className={`crate-tag tabular ${wrong.length > 0 ? 'is-bad' : ''}`}>
                  {spec.wrongLabel} {wrong.length} 件
                </span>
              )}
              {spec.sink === 'review' && cap !== null && (
                <span className={`crate-tag tabular ${over ? 'is-bad' : ''}`}>
                  名额 {cap} 件{over ? `，超出 ${items.length - cap} 件` : ''}
                </span>
              )}
            </header>
            <div className="crate-well">
              {sealed ? (
                <p className="crate-note">
                  <Sprite name="ui:lock" px={2} className="mr-1.5 inline-block align-[-2px]" />
                  验收批是封存的：通关之前只告诉结果，不能逐件查看。
                </p>
              ) : items.length === 0 ? (
                <p className="crate-note">空</p>
              ) : (
                <ul className="crate-parts">
                  {[...wrong, ...right].map((item) => {
                    const bad = isWrong(item, spec.sink);
                    const selected = selectedItem === item.id;
                    const lit = highlight !== null && highlight.sink === spec.sink && highlight.truth === item.label;
                    const dim = highlight !== null && !lit;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => onSelect(item.id)}
                          aria-pressed={selected}
                          aria-label={`零件 ${item.id}，实际${item.label === 1 ? '缺陷' : '合格'}，在${spec.title}${bad ? '，放错了' : ''}`}
                          data-item={item.id}
                          data-wrong={bad}
                          className={`part ${selected ? 'is-selected' : ''} ${lit ? 'is-lit' : ''} ${dim ? 'is-dim' : ''}`}
                        >
                          <PixelPart truth={item.label ?? null} tray={(item.raw.tray as string | undefined) ?? null} px={2} />
                          {bad && (
                            <span aria-hidden className="part-x">
                              ×
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** 这条线上零件的判断用到了学习机的哪些结果 */
export function learnerOutputs(result: RunResult, itemId: string): { pred: 0 | 1 | null; score: number | null } {
  for (const step of result.steps) {
    if (step.itemId !== itemId || step.type !== 'learner') continue;
    const pred = step.readings?.[PRED];
    const score = step.readings?.[SCORE];
    return { pred: pred === 0 || pred === 1 ? pred : null, score: typeof score === 'number' ? score : null };
  }
  return { pred: null, score: null };
}
