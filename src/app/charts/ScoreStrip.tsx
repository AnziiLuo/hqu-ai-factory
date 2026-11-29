import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatPercent, phi, probit, type Item } from '../../core';
import { PartShape } from '../line-view/PartGlyph';

/**
 * 打分表：每个零件按“缺陷可能性”排在一条横轴上，两条阈值线把它们分成放行、复核、报废三段。
 *
 * 横轴按“离判定线几个测量误差”均匀排布，而不是按百分数均匀排布：
 * 大多数零件的可能性非常接近 0 或 1，按百分数排会全部挤在两端。
 * 刻度仍然标百分数，所以读法不变。
 */

const W = 620;
const M = { left: 14, right: 14 };
const AXIS_Y = 132;
const H = 172;
const Z_MIN = -3.9;
const Z_MAX = 3.9;
const R = 5;
const TICKS = [0.001, 0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99, 0.999];
const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.98, 0.99, 0.995, 0.998, 0.999];

const clampZ = (z: number) => Math.max(Z_MIN, Math.min(Z_MAX, z));
const xOfZ = (z: number) => M.left + ((clampZ(z) - Z_MIN) / (Z_MAX - Z_MIN)) * (W - M.left - M.right);
const xOf = (p: number) => xOfZ(probit(p));
const pOfX = (x: number) => phi(Z_MIN + ((x - M.left) / (W - M.left - M.right)) * (Z_MAX - Z_MIN));

function snap(p: number): number {
  let best = STEPS[0];
  for (const s of STEPS) if (Math.abs(probit(s) - probit(p)) < Math.abs(probit(best) - probit(p))) best = s;
  return best;
}

export interface ScoredItem {
  item: Item;
  score: number;
}

export function ScoreStrip({
  scored,
  low,
  high,
  editable,
  selectedItem,
  onChange,
  onSelect,
}: {
  scored: ScoredItem[];
  low: number;
  high: number;
  editable: boolean;
  selectedItem: string | null;
  onChange(patch: { low?: number; high?: number }): void;
  onSelect(id: string): void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<'low' | 'high' | null>(null);
  const lo = Math.min(low, high);
  const hi = Math.max(low, high);

  // 把零件摆成不重叠的一堆：按分数排好，逐个找最低的空位
  const dots = useMemo(() => {
    const sorted = scored.slice().sort((a, b) => a.score - b.score || a.item.id.localeCompare(b.item.id));
    const placed: { x: number; level: number; item: Item; score: number }[] = [];
    for (const s of sorted) {
      const x = xOf(s.score);
      let level = 0;
      while (placed.some((p) => p.level === level && Math.abs(p.x - x) < 2 * R + 1.5)) level++;
      placed.push({ x, level, item: s.item, score: s.score });
    }
    return placed;
  }, [scored]);

  const maxLevel = dots.reduce((m, d) => Math.max(m, d.level), 0);
  // 堆得太高时压缩行距，保证不超出图的上边
  const rowGap = Math.min(2 * R + 2, (AXIS_Y - 22 - R) / Math.max(1, maxLevel));

  const pointerToP = (e: PointerEvent): number => {
    const rect = svgRef.current!.getBoundingClientRect();
    return pOfX(((e.clientX - rect.left) / rect.width) * W);
  };

  const move = (which: 'low' | 'high', p: number) => {
    const value = snap(p);
    if (which === 'low') onChange({ low: Math.min(value, hi) });
    else onChange({ high: Math.max(value, lo) });
  };

  const handleKey = (which: 'low' | 'high') => (e: KeyboardEvent) => {
    const current = which === 'low' ? lo : hi;
    const index = STEPS.indexOf(snap(current));
    let next = index;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = index - 1;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = index + 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = STEPS.length - 1;
    else return;
    e.preventDefault();
    move(which, STEPS[Math.max(0, Math.min(STEPS.length - 1, next))]);
  };

  const zones = [
    { from: M.left, to: xOf(lo), name: '放行', fill: 'transparent' },
    { from: xOf(lo), to: xOf(hi), name: '送复核', fill: 'var(--color-warning-soft)' },
    { from: xOf(hi), to: W - M.right, name: '报废', fill: 'transparent' },
  ];
  const counts = [
    scored.filter((s) => s.score < lo).length,
    scored.filter((s) => s.score >= lo && s.score <= hi).length,
    scored.filter((s) => s.score > hi).length,
  ];

  return (
    <figure className="m-0">
      <figcaption className="mb-1 text-xs text-ink-2">
        每个圆是一件零件，越靠右，学习机认为它越可能是坏件。拖动两条线，或者用左右方向键移动。
      </figcaption>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label="打分表"
        className="block w-full touch-none select-none"
        onPointerMove={drag && editable ? (e) => move(drag, pointerToP(e)) : undefined}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {zones.map((z, i) => (
          <g key={z.name}>
            <rect x={z.from} y={18} width={Math.max(0, z.to - z.from)} height={AXIS_Y - 18} fill={z.fill} />
            {z.to - z.from > 44 && (
              <text x={(z.from + z.to) / 2} y={13} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
                {z.name} <tspan className="tabular">{counts[i]} 件</tspan>
              </text>
            )}
          </g>
        ))}

        <line x1={M.left} x2={W - M.right} y1={AXIS_Y} y2={AXIS_Y} stroke="var(--color-axis)" strokeWidth={1} />
        {TICKS.map((t) => (
          <g key={t}>
            <line x1={xOf(t)} x2={xOf(t)} y1={AXIS_Y} y2={AXIS_Y + 4} stroke="var(--color-axis)" strokeWidth={1} />
            <text x={xOf(t)} y={AXIS_Y + 15} textAnchor="middle" fontSize={9.5} fill="var(--color-ink-3)" className="tabular">
              {formatPercent(t)}
            </text>
          </g>
        ))}
        <text x={W / 2} y={H - 4} textAnchor="middle" fontSize={10} fill="var(--color-ink-2)">
          缺陷可能性
        </text>

        {dots.map((d) => {
          const selected = selectedItem === d.item.id;
          const cy = AXIS_Y - R - 3 - d.level * rowGap;
          return (
            <g
              key={d.item.id}
              transform={`translate(${d.x} ${cy})`}
              role="button"
              tabIndex={0}
              aria-label={`零件 ${d.item.id}，实际${d.item.label === 1 ? '缺陷' : '合格'}，缺陷可能性 ${formatPercent(d.score)}`}
              aria-pressed={selected}
              className="cursor-pointer"
              onClick={() => onSelect(d.item.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(d.item.id);
                }
              }}
            >
              <circle r={R + 3} fill="transparent" />
              {selected && <circle className="focus-ring" r={R + 3} fill="none" stroke="var(--color-accent)" strokeWidth={2} />}
              {!selected && <circle className="focus-ring" r={R + 3} fill="none" stroke="transparent" strokeWidth={2} />}
              <PartShape truth={d.item.label ?? null} r={R} />
            </g>
          );
        })}

        {(['low', 'high'] as const).map((which) => {
          const value = which === 'low' ? lo : hi;
          const x = xOf(value);
          const name = which === 'low' ? '低阈值：低于它的直接放行' : '高阈值：高于它的直接报废';
          return (
            <g
              key={which}
              transform={`translate(${x} 0)`}
              role="slider"
              tabIndex={editable ? 0 : -1}
              aria-label={name}
              aria-valuemin={0.1}
              aria-valuemax={99.9}
              aria-valuenow={Number((value * 100).toFixed(1))}
              aria-valuetext={formatPercent(value)}
              aria-disabled={!editable}
              data-threshold={which}
              className={editable ? 'cursor-ew-resize' : ''}
              onPointerDown={
                editable
                  ? (e) => {
                      (e.currentTarget as SVGGElement).setPointerCapture?.(e.pointerId);
                      setDrag(which);
                    }
                  : undefined
              }
              onKeyDown={editable ? handleKey(which) : undefined}
            >
              <rect x={-11} y={16} width={22} height={AXIS_Y - 10} fill="transparent" />
              <line className="focus-ring" y1={18} y2={AXIS_Y + 6} stroke="var(--color-ink)" strokeWidth={2} />
              <rect x={-17} y={AXIS_Y + 20} width={34} height={15} rx={3} fill="var(--color-ink)" />
              <text y={AXIS_Y + 31} textAnchor="middle" fontSize={10} fill="#fff" className="tabular">
                {formatPercent(value)}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-ink-2" aria-label="图例">
        <li className="flex items-center gap-1">
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden>
            <PartShape truth={0} r={5} />
          </svg>
          实际合格
        </li>
        <li className="flex items-center gap-1">
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden>
            <PartShape truth={1} r={5} />
          </svg>
          实际缺陷
        </li>
      </ul>
    </figure>
  );
}
