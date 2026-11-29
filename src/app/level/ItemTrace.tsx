import { useMemo } from 'react';
import {
  findNode,
  formatBecause,
  formatPercent,
  formatValue,
  judgeByReadings,
  nodeTitle,
  PORT_NAMES,
  PRED,
  readingName,
  SCORE,
  SINK_NAMES,
  specOf,
  stepsOf,
  type Batch,
  type Item,
  type LineNode,
  type ReadingSpec,
  type RunResult,
  type Step,
} from '../../core';
import { PixelPart } from '../art/pixel';
import { StatusIcon } from '../ui/kit';

/** 机器人的一句陈述：它对这件零件做了什么。只陈述，不评价。 */
function robotSays(step: Step, node: LineNode | null, specs: Record<string, ReadingSpec>): string {
  if (step.type === 'sensor') {
    const [reading, value] = Object.entries(step.readings ?? {})[0] ?? ['', null];
    return value === null
      ? `我想读“${readingName(reading, specs)}”，但这件零件上读不到。`
      : `我读到${readingName(reading, specs)}是 ${formatValue(reading, value, specs)}。`;
  }
  if (step.type === 'learner') {
    const pred = step.readings?.[PRED];
    const score = step.readings?.[SCORE];
    const scoreText = typeof score === 'number' ? `，缺陷可能性 ${formatPercent(score)}` : '';
    return `我用学到的闸门判断，结论是${pred === 1 ? '缺陷' : '合格'}${scoreText}。`;
  }
  if (step.type === 'gate' || step.type === 'band') {
    const port = PORT_NAMES[step.port ?? ''] ?? '';
    const reason = step.because ? formatBecause(step.because, specs) : '';
    return `${reason}，所以我把它送到“${port}”一边。`;
  }
  if (step.type === 'bin') {
    return `我把它放进了${SINK_NAMES[step.sink ?? ''] ?? step.sink}。`;
  }
  return node ? nodeTitle(node, specs) : step.type;
}

/**
 * 追查面板：一件零件走过的每一步。
 * 读数、判断和真实尺寸并排列出，学生可以自己看出“错在哪一步”。
 */
export function ItemTrace({
  item,
  result,
  batch,
  root,
  showTruth,
  labelNote,
}: {
  item: Item;
  result: RunResult;
  batch: Batch;
  root: LineNode | null;
  /** 是否显示真实尺寸（夜班记录的批次在通关前不显示） */
  showTruth: boolean;
  /** 这批标签的来源说明 */
  labelNote: string | null;
}) {
  const specs = batch.readings;
  const steps = useMemo(() => stepsOf(result, item.id), [result, item.id]);
  const sink = result.sinks[item.id];
  const wrong = (sink === 'ship' && item.label === 1) || (sink === 'scrap' && item.label === 0);
  const truthEntries = Object.entries(item.truth ?? {});
  // 读数与真实尺寸得出的结论不一样：这是一件边界件
  const boundaryFlip = showTruth && item.label !== undefined && judgeByReadings(item) !== item.label;

  return (
    <div className="text-sm" data-trace={item.id}>
      <div className="flex items-center gap-2">
        <PixelPart truth={item.label ?? null} tray={(item.raw.tray as string | undefined) ?? null} px={3} />
        <div>
          <div className="font-semibold">零件 {item.id}</div>
          <div className="text-xs text-ink-2">
            {labelNote ?? '标准'}：{item.label === 1 ? '缺陷' : '合格'}
            {sink && (
              <>
                {' · '}去向：{SINK_NAMES[sink] ?? sink}
              </>
            )}
          </div>
        </div>
      </div>

      {sink && (
        <p className={`mt-2 flex items-start gap-1.5 rounded px-2 py-1.5 text-xs ${wrong ? 'bg-critical-soft' : 'bg-sunken'}`}>
          <StatusIcon status={wrong ? 'bad' : sink === 'review' ? 'info' : 'good'} />
          <span>
            {sink === 'review'
              ? '送去人工复核，按真实结果处理。'
              : wrong
                ? sink === 'ship'
                  ? '这是一件坏件，却被发了货（漏放）。'
                  : '这是一件好件，却被报废了（错杀）。'
                : '这件分对了。'}
          </span>
        </p>
      )}

      <h4 className="mt-3 text-xs font-semibold text-ink-2">它经过的每一步</h4>
      <ol className="mt-1 space-y-1.5">
        {steps.map((step, i) => {
          const node = findNode(root, step.nodeId);
          return (
            <li key={i} className="rounded border border-hairline bg-plane px-2 py-1.5">
              <div className="text-xs font-medium text-ink-2">
                {i + 1}. {node ? nodeTitle(node, specs) : step.type}
              </div>
              <div>{robotSays(step, node, specs)}</div>
              {step.inner && step.inner.length > 0 && (
                <ul className="mt-1 space-y-0.5 border-l-2 border-accent-soft pl-2 text-xs text-ink-2">
                  {step.inner.map((inner, k) => (
                    <li key={k}>
                      学到的闸门 {k + 1}：{formatBecause(inner.because, specs)}，走“{inner.taken === 'yes' ? '是' : '否'}”
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>

      {showTruth && truthEntries.length > 0 && (
        <>
          <h4 className="mt-3 text-xs font-semibold text-ink-2">读数与真实尺寸</h4>
          <table className="tabular mt-1 w-full text-xs">
            <thead>
              <tr className="text-left text-ink-2">
                <th className="py-0.5 font-normal">属性</th>
                <th className="py-0.5 font-normal">传感器读数</th>
                <th className="py-0.5 font-normal">真实尺寸</th>
              </tr>
            </thead>
            <tbody>
              {truthEntries.map(([key, value]) => {
                const digits = (specOf(key, specs).digits ?? 2) + 1;
                return (
                  <tr key={key} className="border-t border-hairline">
                    <td className="py-0.5">{readingName(key, specs)}</td>
                    <td className="py-0.5">{formatValue(key, item.raw[key] ?? null, specs)}</td>
                    <td className="py-0.5">{value.toFixed(digits)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {boundaryFlip && (
            <p className="mt-1.5 text-xs text-ink-2">
              按读数判断和按真实尺寸判断，结论不一样：读数落在判定线附近，测量误差把它带到了另一边。这是一件边界件。
            </p>
          )}
        </>
      )}
    </div>
  );
}
