import type { CSSProperties } from 'react';
import {
  ELEMENT_NAMES,
  elementCost,
  elementCount,
  readingName,
  sensorName,
  SINK_NAMES,
  type Level,
  type LineNode,
  type PaletteEntry,
  type ReadingSpec,
} from '../../core';
import { Sprite, spriteOf } from '../art/pixel';
import { entryState, type Target } from './store';

/** 元件栏里的一项叫什么、做什么 */
export function entryLabel(
  entry: PaletteEntry,
  specs: Record<string, ReadingSpec>,
): { name: string; hint: string } {
  const p = entry.params ?? {};
  switch (entry.type) {
    case 'sensor': {
      const reading = String(p.reading ?? '');
      return { name: sensorName(reading, specs), hint: `读${readingName(reading, specs)}` };
    }
    case 'gate':
      return { name: '闸门', hint: '按一个条件分成两边' };
    case 'learner':
      return { name: '学习机', hint: '用试产批自己长出闸门' };
    case 'band':
      return { name: '三段闸门', hint: '按分数分成三段' };
    case 'bin':
      return {
        name: SINK_NAMES[String(p.sink)] ?? '箱子',
        hint: p.sink === 'review' ? '送人工复核' : '零件的去向',
      };
    default:
      return { name: ELEMENT_NAMES[entry.type] ?? entry.type, hint: '' };
  }
}

/** 目标位置的说明：点了元件之后会放到哪里 */
function targetText(target: Target | null): string {
  if (!target) return '生产线已经搭满。要加装，点传送带上的加号；要更换，先点一个元件把它拆掉。';
  return target.kind === 'slot' ? '点一个元件，把它放进高亮的槽位。' : '点一个元件，把它加装在选中的位置。';
}

/**
 * 元件栏：控制台上的一排格子，一格一种元件，末尾是这一关的限额。
 * 点一格，元件就落到生产线上当前高亮的位置。
 */
export function Palette({
  level,
  root,
  target,
  specs,
  disabled,
  onPlace,
}: {
  level: Level;
  root: LineNode | null;
  target: Target | null;
  specs: Record<string, ReadingSpec>;
  disabled: boolean;
  onPlace(entryIndex: number): void;
}) {
  const budget = level.limits?.maxElementCost;
  const maxElements = level.limits?.maxElements;
  const spent = elementCost(level, root);
  const used = elementCount(root);
  const overBudget = budget !== undefined && spent > budget;
  const overCount = maxElements !== undefined && used > maxElements;
  const hasCosts = level.palette.some((e) => (e.cost ?? 0) > 0);

  return (
    <div
      className="hotbar"
      style={
        {
          '--slots': level.palette.length,
          // 有限额时，末尾多一块记限额的小表
          '--limits': budget !== undefined || maxElements !== undefined ? '8.5rem' : '0rem',
        } as CSSProperties
      }
    >
      <div className="hotbar-info">
        <h2 className="hotbar-title">元件栏</h2>
        <p className="hotbar-note">{disabled ? '现在不能改动生产线。' : targetText(target)}</p>
      </div>
      <div className="hotbar-row">
        <ul className="hotbar-slots" aria-label="元件栏">
          {level.palette.map((entry, index) => {
            const state = entryState(level, root, target, index);
            const { name, hint } = entryLabel(entry, specs);
            const off = disabled || state.disabled;
            const cost = entry.cost ?? 0;
            return (
              <li key={index}>
                <button
                  type="button"
                  disabled={off}
                  onClick={() => onPlace(index)}
                  title={off && !disabled ? state.reason : undefined}
                  data-entry={`${entry.type}${entry.params?.reading ? `:${entry.params.reading}` : ''}${entry.params?.sink ? `:${entry.params.sink}` : ''}`}
                  className="slot"
                >
                  <span className="slot-icon">
                    <Sprite name={spriteOf(entry.type, entry.params)} px={3} />
                  </span>
                  <span className="slot-name">{name}</span>
                  <span className="slot-hint">{hint}</span>
                  {(cost > 0 || (hasCosts && entry.type === 'sensor')) && (
                    <span className="slot-cost tabular">{cost > 0 ? `成本 ${cost}` : '免费'}</span>
                  )}
                  {entry.max !== undefined && (
                    <span className="slot-used tabular">
                      已用 {state.used}/{entry.max}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {(budget !== undefined || maxElements !== undefined) && (
          <dl className="hotbar-limits tabular">
            {budget !== undefined && (
              <div className={overBudget ? 'is-over' : ''} data-budget>
                <dt>传感器花费{overBudget ? '（超出预算）' : ''}</dt>
                <dd>
                  {spent} / {budget}
                </dd>
              </div>
            )}
            {maxElements !== undefined && (
              <div className={overCount ? 'is-over' : ''}>
                <dt>元件数（不算箱子）{overCount ? '（太多了）' : ''}</dt>
                <dd>
                  {used} / {maxElements}
                </dd>
              </div>
            )}
          </dl>
        )}
      </div>
    </div>
  );
}
