import { useId, useMemo } from 'react';
import {
  ELEMENT_NAMES,
  formatThreshold,
  itemsReaching,
  matchPalette,
  nodeTitle,
  PRED,
  readingName,
  SCORE,
  specOf,
  treeSize,
  upstreamReadings,
  type Batch,
  type Item,
  type Level,
  type LineNode,
  type ReadingSpec,
  type TreeNode,
} from '../../core';
import { ModelView } from '../line-view/ModelView';
import { modelPathIds } from '../line-view/trees';
import { Button } from '../ui/kit';
import { gateParamsFor } from './gate';

/** 阈值滑块上方的一排小点：流到这道闸门的零件，按读数排开 */
function ReadingDots({
  values,
  min,
  max,
  threshold,
}: {
  values: { value: number; label: 0 | 1 | undefined }[];
  min: number;
  max: number;
  threshold: number;
}) {
  const W = 300;
  const H = 46;
  const x = (v: number) => 6 + ((Math.max(min, Math.min(max, v)) - min) / (max - min || 1)) * (W - 12);
  const placed = useMemo(() => {
    const out: { x: number; level: number; label: 0 | 1 | undefined }[] = [];
    for (const v of values.slice().sort((a, b) => a.value - b.value)) {
      const px = x(v.value);
      let level = 0;
      while (out.some((p) => p.level === level && Math.abs(p.x - px) < 5)) level++;
      out.push({ x: px, level, label: v.label });
    }
    return out;
    // x 只依赖 min 和 max
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, min, max]);
  const maxLevel = placed.reduce((m, p) => Math.max(m, p.level), 0);
  const gap = Math.min(5, (H - 10) / Math.max(1, maxLevel));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" aria-hidden>
      <line x1={6} x2={W - 6} y1={H - 2} y2={H - 2} stroke="var(--color-axis)" strokeWidth={1} />
      {placed.map((p, i) =>
        p.label === 1 ? (
          // 坏件画成实心方块，好件画成空心圆：不只靠颜色区分
          <rect key={i} x={p.x - 2} y={H - 7 - p.level * gap} width={4} height={4} fill="var(--color-critical)" />
        ) : (
          <circle key={i} cx={p.x} cy={H - 5 - p.level * gap} r={2} fill="var(--color-surface)" stroke="var(--color-ink-2)" strokeWidth={1} />
        ),
      )}
      <line x1={x(threshold)} x2={x(threshold)} y1={0} y2={H} stroke="var(--color-ink)" strokeWidth={1.5} />
    </svg>
  );
}

function GateEditor({
  node,
  upstream,
  specs,
  reaching,
  editable,
  onChange,
  onSwap,
}: {
  node: LineNode;
  upstream: string[];
  specs: Record<string, ReadingSpec>;
  reaching: { item: Item; value: number | string | null }[] | null;
  editable: boolean;
  onChange(patch: Record<string, unknown>): void;
  onSwap(): void;
}) {
  const id = useId();
  const reading = String(node.params.reading ?? '');
  const op = String(node.params.op ?? '>');
  const threshold = node.params.threshold as number | string;
  const spec = specOf(reading, specs);
  const choices = upstream.filter((r) => r !== SCORE);

  const pick = (next: string) => onChange(gateParamsFor(next, specs, reaching ? reaching.map((r) => r.item) : null));

  const numeric = spec.kind === 'number' && reading !== PRED && reading !== '';
  const values = numeric
    ? (reaching ?? [])
        .map((r) => ({ value: r.value, label: r.item.label }))
        .filter((v): v is { value: number; label: 0 | 1 | undefined } => typeof v.value === 'number')
    : [];
  const digits = spec.digits ?? 2;
  const step = 1 / 10 ** digits;
  const lo = values.length > 0 ? Math.min(...values.map((v) => v.value)) : 0;
  const hi = values.length > 0 ? Math.max(...values.map((v) => v.value)) : 1;
  const min = Number((lo - step).toFixed(digits));
  const max = Number((hi + step).toFixed(digits));

  return (
    <div className="space-y-2">
      <div>
        <label htmlFor={`${id}-reading`} className="block text-xs font-medium text-ink-2">
          按哪个读数判断
        </label>
        <select
          id={`${id}-reading`}
          value={reading}
          disabled={!editable}
          onChange={(e) => pick(e.target.value)}
          className="mt-0.5 w-full rounded border border-axis bg-surface px-2 py-1 text-sm"
        >
          {reading === '' && <option value="">（前面还没有传感器）</option>}
          {choices.map((r) => (
            <option key={r} value={r}>
              {readingName(r, specs)}
            </option>
          ))}
        </select>
      </div>

      {numeric && (
        <div>
          <label htmlFor={`${id}-threshold`} className="block text-xs font-medium text-ink-2">
            阈值：{readingName(reading, specs)}大于它，走“是”
          </label>
          {values.length > 0 && <ReadingDots values={values} min={min} max={max} threshold={Number(threshold)} />}
          <div className="mt-0.5 flex items-center gap-2">
            <input
              id={`${id}-threshold`}
              type="range"
              min={min}
              max={max}
              step={step}
              value={Number(threshold)}
              disabled={!editable}
              onChange={(e) => onChange({ threshold: Number(e.target.value) })}
              aria-valuetext={`${formatThreshold(reading, Number(threshold), specs)}${spec.unit ? ` ${spec.unit}` : ''}`}
              className="min-w-0 flex-1 accent-[var(--color-accent)]"
            />
            <input
              type="number"
              aria-label="阈值"
              min={min}
              max={max}
              step={step}
              value={Number(threshold)}
              disabled={!editable}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onChange({ threshold: v });
              }}
              className="tabular w-20 rounded border border-axis bg-surface px-1.5 py-0.5 text-sm"
            />
            {spec.unit && <span className="text-xs text-ink-2">{spec.unit}</span>}
          </div>
          {values.length > 0 && (
            <p className="mt-0.5 text-xs text-ink-2">
              小点是试产批里流到这道闸门的 {values.length} 件零件：空心圆是好件，实心方块是坏件。
            </p>
          )}
        </div>
      )}

      {spec.kind === 'category' && reading !== PRED && reading !== '' && (
        <div>
          <label htmlFor={`${id}-value`} className="block text-xs font-medium text-ink-2">
            {readingName(reading, specs)}是哪一种，走“是”
          </label>
          <select
            id={`${id}-value`}
            value={String(threshold)}
            disabled={!editable}
            onChange={(e) => onChange({ op: '=', threshold: e.target.value })}
            className="mt-0.5 w-full rounded border border-axis bg-surface px-2 py-1 text-sm"
          >
            {(spec.values ?? []).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
      )}

      {reading === PRED && <p className="text-xs text-ink-2">学习机判为缺陷的零件走“是”，其余走“否”。</p>}
      {op === '<=' && <p className="text-xs text-ink-2">这道闸门的条件是“不大于”。</p>}

      {editable && (
        <Button small onClick={onSwap}>
          对调“是”和“否”两边
        </Button>
      )}
    </div>
  );
}

export function Inspector({
  level,
  node,
  root,
  specs,
  trainBatch,
  editable,
  highlightPath,
  growing,
  growToken,
  onGrown,
  onChange,
  onSwap,
  onRemove,
  onClose,
}: {
  level: Level;
  node: LineNode;
  root: LineNode | null;
  specs: Record<string, ReadingSpec>;
  trainBatch: Batch | null;
  editable: boolean;
  /** 被追查的零件在学习机里走过的路径 */
  highlightPath: ('yes' | 'no')[] | null;
  growing: boolean;
  growToken: number;
  onGrown(): void;
  onChange(patch: Record<string, unknown>): void;
  onSwap(): void;
  onRemove(): void;
  onClose(): void;
}) {
  const id = useId();
  const upstream = useMemo(() => upstreamReadings(root, node.id), [root, node.id]);
  const entry = level.palette[matchPalette(level, node)];
  const locked = entry?.locked ?? [];

  // 试产批里流到这个元件的零件，以及它们在这个元件所用读数上的取值
  const reaching = useMemo(() => {
    if (!trainBatch || !root || node.type !== 'gate') return null;
    const states = itemsReaching(level, root, node.id, trainBatch);
    if (!states) return null;
    const reading = String(node.params.reading ?? '');
    return states.map((s) => ({ item: s.item, value: s.readings[reading] ?? null }));
  }, [level, root, node.id, node.type, node.params.reading, trainBatch]);

  const p = node.params as Record<string, unknown>;
  const model = (p.model ?? null) as TreeNode | null;
  const removable = editable;

  return (
    <div className="text-sm" data-inspector={node.type}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <div className="text-xs text-ink-2">{ELEMENT_NAMES[node.type] ?? node.type}</div>
          <div className="font-semibold">{nodeTitle(node, specs)}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="关闭设置面板" className="rounded px-1.5 text-lg leading-none text-ink-3 hover:bg-sunken">
          ×
        </button>
      </div>

      {node.type === 'sensor' && (
        <p className="text-xs text-ink-2">
          它读取每件零件的“{readingName(String(p.reading), specs)}”。{entry?.cost ? `安装成本 ${entry.cost}。` : ''}
          {specOf(String(p.reading), specs).noise ? '读数带有测量误差，和真实尺寸会差一点。' : ''}
        </p>
      )}

      {node.type === 'gate' && (
        <GateEditor node={node} upstream={upstream} specs={specs} reaching={reaching} editable={editable} onChange={onChange} onSwap={onSwap} />
      )}

      {node.type === 'bin' && (
        <p className="text-xs text-ink-2">
          {p.sink === 'review'
            ? '送到这里的零件由人工用精密量具复核，按真实结果处理。名额有限，每件都要花钱。'
            : p.sink === 'scrap'
              ? '放进这里的零件被报废。好件被放进来，叫错杀。'
              : '放进这里的零件发给客户。坏件被放进来，叫漏放。'}
        </p>
      )}

      {node.type === 'band' && (
        <p className="text-xs text-ink-2">
          按“缺陷可能性”分成三段：低于低阈值的走“低分”，高于高阈值的走“高分”，中间的走“中间”。两条阈值线在下面的打分表里拖动。
        </p>
      )}

      {node.type === 'learner' && (
        <div className="space-y-2">
          <div>
            <label htmlFor={`${id}-depth`} className="block text-xs font-medium text-ink-2">
              精细度：最多长出几层闸门
            </label>
            <div className="mt-0.5 flex items-center gap-2">
              <input
                id={`${id}-depth`}
                type="range"
                min={1}
                max={8}
                step={1}
                value={Number(p.maxDepth)}
                disabled={!editable || locked.includes('maxDepth')}
                onChange={(e) => onChange({ maxDepth: Number(e.target.value) })}
                aria-valuetext={`${p.maxDepth} 层`}
                className="min-w-0 flex-1 accent-[var(--color-accent)]"
              />
              <span className="tabular w-10 text-right font-semibold">{String(p.maxDepth)} 层</span>
            </div>
            {locked.includes('maxDepth') && <p className="mt-0.5 text-xs text-ink-2">这一关的精细度是固定的。</p>}
          </div>
          <p className="text-xs text-ink-2">
            它能用的读数：
            {upstream.filter((r) => r !== PRED && r !== SCORE).length > 0
              ? upstream
                  .filter((r) => r !== PRED && r !== SCORE)
                  .map((r) => readingName(r, specs))
                  .join('、')
              : '还没有。请在它前面装传感器。'}
          </p>
          {model ? (
            treeSize(model) > 0 ? (
              <ModelView
                model={model}
                specs={specs}
                highlight={highlightPath ? modelPathIds(highlightPath) : null}
                growing={growing}
                token={growToken}
                onGrown={onGrown}
              />
            ) : (
              <p className="rounded bg-sunken px-2 py-1.5 text-xs">学习机没有长出闸门：它把所有零件都判为{model.leaf && model.pred === 1 ? '缺陷' : '合格'}。</p>
            )
          ) : (
            <p className="rounded bg-sunken px-2 py-1.5 text-xs">还没有训练。点下面的“训练学习机”，它会用试产批自己长出闸门。</p>
          )}
        </div>
      )}

      {removable && (
        <div className="mt-3 border-t border-hairline pt-2">
          <Button small variant="danger" onClick={onRemove}>
            {node.type === 'gate' || node.type === 'band' ? '拆掉（连同它后面的元件）' : '拆掉'}
          </Button>
        </div>
      )}
    </div>
  );
}
