import { useState, type PointerEvent } from 'react';
import type { Card } from '../../core';

/**
 * 维修站的几张小图，都画在纸上。故障和正常是两个类别，颜色和形状同时区分：故障是橙色三角，正常是蓝色圆点。
 * 图都配有同样内容的文字（每个位置流过几台、其中故障几台等），图本身对读屏软件只给一句概括。
 *
 * 图是平的，数字一个也不改。记号都只有横平竖直的边（圆点是切了角的方块，三角是一级一级的台阶），
 * 和车间里别的像素图是一个样子。
 */

const NORMAL = 'var(--color-series-1)';
const FAULT = 'var(--color-series-2)';
const INK = '#1a1c2c';
const PAPER = 'var(--paper, #fffdf4)';

/** 圆点：切掉四个角的方块，size 是半径 */
function discPath(x: number, y: number, size: number): string {
  const u = size / 3;
  return `M${x - 2 * u} ${y - 3 * u}h${4 * u}v${u}h${u}v${4 * u}h${-u}v${u}h${-4 * u}v${-u}h${-u}v${-4 * u}h${u}z`;
}

/** 三角：四级台阶，尖朝上，和同样 size 的圆点差不多大 */
function triPath(x: number, y: number, size: number): string {
  const u = size / 3;
  return `M${x - u} ${y - 4 * u}h${2 * u}v${2 * u}h${u}v${2 * u}h${u}v${2 * u}h${u}v${2 * u}h${-8 * u}v${-2 * u}h${u}v${-2 * u}h${u}v${-2 * u}h${u}z`;
}

function Mark({ x, y, fault, size = 4 }: { x: number; y: number; fault: boolean; size?: number }) {
  return <path d={fault ? triPath(x, y, size) : discPath(x, y, size)} fill={fault ? FAULT : NORMAL} stroke={PAPER} strokeWidth={1.5} paintOrder="stroke" />;
}

export function FaultLegend({ extra }: { extra?: string[] }) {
  return (
    <ul className="plot-legend" aria-label="图例">
      <li>
        <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
          <path d={triPath(6, 6, 4.5)} fill={FAULT} />
        </svg>
        故障设备
      </li>
      <li>
        <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
          <path d={discPath(6, 6, 4.5)} fill={NORMAL} />
        </svg>
        正常设备
      </li>
      {extra?.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
}

/** 同一个编号总是落在同一个高度上：点不重叠，重新画也不乱跳 */
function jitter(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997;
  return h / 997;
}

/**
 * 一排设备沿着一个读数排开，竖线是阈值。用来回答“在这个读数上，故障和正常分得开吗”。
 */
export function CardStrip({
  cards,
  valueOf,
  min,
  max,
  threshold,
  label,
  summary,
}: {
  cards: readonly Card[];
  valueOf(card: Card): number;
  min: number;
  max: number;
  /** 阈值；null 时不画线 */
  threshold: number | null;
  /** 横轴的名称，带单位 */
  label: string;
  summary: string;
}) {
  const W = 420;
  const H = 96;
  const M = { left: 12, right: 12, top: 12, bottom: 30 };
  const sx = (v: number) => M.left + ((Math.min(max, Math.max(min, v)) - min) / (max - min || 1)) * (W - M.left - M.right);
  const ticks = [min, (min + max) / 2, max];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" style={{ maxWidth: '36rem' }} shapeRendering="crispEdges" data-strip>
      <line x1={M.left} x2={W - M.right} y1={H - M.bottom} y2={H - M.bottom} stroke="var(--color-axis)" strokeWidth={1} />
      {ticks.map((t) => (
        <text key={t} x={sx(t)} y={H - M.bottom + 13} textAnchor="middle" fontSize={11} fill="var(--color-ink-3)" className="tabular">
          {Math.round(t * 10) / 10}
        </text>
      ))}
      <text x={W / 2} y={H - 3} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
        {label}
      </text>
      {/* 正常的先画，故障的画在上面，免得被盖住 */}
      {[0, 1].flatMap((fault) =>
        cards
          .filter((c) => c.fault === fault)
          .map((c) => <Mark key={c.id} x={sx(valueOf(c))} y={M.top + 8 + jitter(c.id) * (H - M.top - M.bottom - 16)} fault={fault === 1} size={3.3} />),
      )}
      {threshold !== null && (
        <>
          <line x1={sx(threshold)} x2={sx(threshold)} y1={M.top - 2} y2={H - M.bottom} stroke={INK} strokeWidth={2.5} />
          <text
            x={sx(threshold) + (sx(threshold) > W * 0.8 ? -5 : 5)}
            y={M.top + 2}
            textAnchor={sx(threshold) > W * 0.8 ? 'end' : 'start'}
            fontSize={11}
            fontWeight={700}
            fill={INK}
            stroke={PAPER}
            strokeWidth={3}
            paintOrder="stroke"
          >
            阈值 {threshold}
          </text>
        </>
      )}
    </svg>
  );
}

/**
 * 振动和温度两个读数上的全部设备。接力时，前面判错的设备画得更大；每台小学习机切的那一刀画成一条线，标着它是第几台。
 */
export function WeightScatter({
  cards,
  weights,
  cuts,
  ringed,
  x,
  y,
  summary,
}: {
  cards: readonly Card[];
  /** 每张卡的分量，平均是 1 */
  weights: readonly number[];
  cuts: { reading: string | null; threshold: number | null }[];
  /** 套上方框的卡（第几张）：这一台自己判错的 */
  ringed?: ReadonlySet<number>;
  x: { key: string; label: string; min: number; max: number };
  y: { key: string; label: string; min: number; max: number };
  summary: string;
}) {
  const W = 520;
  const H = 300;
  const M = { left: 44, right: 16, top: 22, bottom: 38 };
  const sx = (v: number) => M.left + ((v - x.min) / (x.max - x.min)) * (W - M.left - M.right);
  const sy = (v: number) => H - M.bottom - ((v - y.min) / (y.max - y.min)) * (H - M.top - M.bottom);
  const xTicks = [x.min, (x.min + x.max) / 2, x.max];
  const yTicks = [y.min, (y.min + y.max) / 2, y.max];
  const sizeOf = (i: number) => Math.min(11, Math.max(2.4, 3.6 * Math.sqrt(weights[i] ?? 1)));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" style={{ maxWidth: '40rem' }} shapeRendering="crispEdges" data-scatter>
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} stroke="var(--grid, var(--color-hairline))" strokeWidth={1} />
          <text x={M.left - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-ink-3)" className="tabular">
            {Math.round(t * 10) / 10}
          </text>
        </g>
      ))}
      <line x1={M.left} x2={W - M.right} y1={H - M.bottom} y2={H - M.bottom} stroke="var(--color-axis)" strokeWidth={1} />
      {xTicks.map((t) => (
        <text key={t} x={sx(t)} y={H - M.bottom + 15} textAnchor="middle" fontSize={11} fill="var(--color-ink-3)" className="tabular">
          {Math.round(t * 10) / 10}
        </text>
      ))}
      <text x={(M.left + W - M.right) / 2} y={H - 5} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
        {x.label}
      </text>
      <text x={4} y={M.top - 9} fontSize={11} fill="var(--color-ink-2)">
        {y.label}
      </text>
      {[0, 1].flatMap((fault) =>
        cards.map((c, i) =>
          c.fault === fault ? <Mark key={c.id} x={sx(c.x[x.key] ?? 0)} y={sy(c.x[y.key] ?? 0)} fault={fault === 1} size={sizeOf(i)} /> : null,
        ),
      )}
      {/* 这一台自己判错的：套一个方框，不只靠大小看 */}
      {cards.map((c, i) => {
        if (!ringed?.has(i)) return null;
        const r = sizeOf(i) + 3.5;
        return <rect key={c.id} x={sx(c.x[x.key] ?? 0) - r} y={sy(c.x[y.key] ?? 0) - r} width={2 * r} height={2 * r} fill="none" stroke={INK} strokeWidth={1.5} data-wrong={c.id} />;
      })}
      {cuts.map((cut, i) => {
        if (cut.reading === null || cut.threshold === null) return null;
        const vertical = cut.reading === x.key;
        const at = vertical ? sx(cut.threshold) : sy(cut.threshold);
        // 几台切在同一个地方时，编号错开写
        const same = cuts.slice(0, i).filter((c) => c.reading === cut.reading && c.threshold === cut.threshold).length;
        // 编号写在一块小牌子上，压在线和点的上面也看得清
        const tx = vertical ? at + 9 : W - M.right - 10 - same * 16;
        const ty = vertical ? M.top + 8 + same * 16 : at - 9;
        return (
          <g key={i} data-cut={i + 1}>
            {vertical ? <line x1={at} x2={at} y1={M.top} y2={H - M.bottom} stroke={INK} strokeWidth={2} /> : <line x1={M.left} x2={W - M.right} y1={at} y2={at} stroke={INK} strokeWidth={2} />}
            <rect x={tx - 7} y={ty - 7} width={14} height={14} fill="#ffcd75" stroke={INK} strokeWidth={1.5} />
            <text x={tx} y={ty + 4} textAnchor="middle" fontSize={11} fontWeight={800} fill={INK}>
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * 几台设备的温度随时间的变化。横轴是“离现在几个小时”，0 是现在；现在之后的读数（历史记录里才有）画成虚线。
 * 探头看的那一段时间加了底色。每条线在末端直接标名字。
 */
export function SeriesChart({
  lines,
  window,
  onWindow,
  summary,
}: {
  lines: { id: string; label: string; fault: boolean; series: number[]; future?: number[] | null }[];
  /** 探头看的时间段：从几小时前到几小时后 */
  window: { from: number; to: number } | null;
  /** 给了它，窗口的左边沿上就有一个把手：拖到几小时前（负的整数），就报给页面 */
  onWindow?(hour: number): void;
  summary: string;
}) {
  const [dragging, setDragging] = useState(false);
  const W = 560;
  const H = 230;
  const M = { left: 40, right: 124, top: 22, bottom: 36 };
  const hours = Math.max(1, ...lines.map((l) => l.series.length - 1));
  const ahead = Math.max(0, ...lines.map((l) => l.future?.length ?? 0));
  const all = lines.flatMap((l) => [...l.series, ...(l.future ?? [])]);
  const lo = Math.floor((Math.min(...all) - 2) / 5) * 5;
  const hi = Math.ceil((Math.max(...all) + 2) / 5) * 5;
  const sx = (hour: number) => M.left + ((hour + hours) / (hours + ahead || 1)) * (W - M.left - M.right);
  const sy = (v: number) => H - M.bottom - ((v - lo) / (hi - lo || 1)) * (H - M.top - M.bottom);
  const yTicks = [lo, (lo + hi) / 2, hi];
  const xTicks = [-hours, -Math.round(hours / 2), 0, ...(ahead > 0 ? [ahead] : [])];
  /** 鼠标的位置是几小时前：对齐到整点，最远到记录的开头，最近到 1 小时前 */
  const onDrag = (e: PointerEvent<SVGGElement>) => {
    if (!dragging || !onWindow) return;
    const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const x = ((e.clientX - box.left) / box.width) * W;
    const hour = Math.round(((x - M.left) / (W - M.left - M.right)) * (hours + ahead) - hours);
    onWindow(Math.min(-1, Math.max(-hours, hour)));
  };
  // 名字标在线的末端。末端挨得近的几条线，名字按高低排开，不叠在一起
  const ends = lines.map((l) => {
    const last = l.series[l.series.length - 1];
    return l.future && l.future.length > 0 ? { hour: l.future.length, value: l.future[l.future.length - 1] } : { hour: 0, value: last };
  });
  const labelY = new Map<string, number>();
  [...lines.keys()]
    .sort((a, b) => sy(ends[a].value) - sy(ends[b].value))
    .reduce((floor, i) => {
      const at = Math.max(floor, sy(ends[i].value) + 4);
      labelY.set(lines[i].id, at);
      return at + 14;
    }, M.top + 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" style={{ maxWidth: '44rem' }} shapeRendering="crispEdges" data-series>
      {window && <rect x={sx(window.from)} y={M.top} width={Math.max(3, sx(window.to) - sx(window.from))} height={H - M.top - M.bottom} fill="#cfe3fb" data-window data-from={window.from} data-to={window.to} />}
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} stroke="var(--grid, var(--color-hairline))" strokeWidth={1} />
          <text x={M.left - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-ink-3)" className="tabular">
            {t}
          </text>
        </g>
      ))}
      <line x1={M.left} x2={W - M.right} y1={H - M.bottom} y2={H - M.bottom} stroke="var(--color-axis)" strokeWidth={1} />
      {xTicks.map((t) => (
        <text key={t} x={sx(t)} y={H - M.bottom + 15} textAnchor="middle" fontSize={11} fill="var(--color-ink-3)" className="tabular">
          {t === 0 ? '现在' : t < 0 ? `${-t} 小时前` : `${t} 小时后`}
        </text>
      ))}
      <text x={4} y={M.top - 9} fontSize={11} fill="var(--color-ink-2)">
        温度（℃）
      </text>
      <line x1={sx(0)} x2={sx(0)} y1={M.top} y2={H - M.bottom} stroke="var(--color-axis)" strokeWidth={1} strokeDasharray="3 3" />
      {lines.map((l, index) => {
        const color = l.fault ? FAULT : NORMAL;
        const past = l.series.map((v, i) => `${sx(i - (l.series.length - 1))},${sy(v)}`).join(' ');
        const last = l.series[l.series.length - 1];
        return (
          <g key={l.id} data-line={l.id}>
            <polyline points={past} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="miter" />
            {l.future && l.future.length > 0 && (
              <polyline points={[`${sx(0)},${sy(last)}`, ...l.future.map((v, i) => `${sx(i + 1)},${sy(v)}`)].join(' ')} fill="none" stroke={color} strokeWidth={2.5} strokeDasharray="5 4" strokeLinejoin="miter" />
            )}
            <Mark x={sx(0)} y={sy(last)} fault={l.fault} size={4.5} />
            <text x={sx(ends[index].hour) + 9} y={labelY.get(l.id)} fontSize={11.5} fill={INK}>
              {l.label}
            </text>
          </g>
        );
      })}
      {/* 窗口左边沿的把手：只给鼠标和触屏用，键盘用控制台上“窗口多长”的旋钮，是同一个数 */}
      {window && onWindow && (
        <g
          aria-hidden
          className={`plot-handle rp-window-handle ${dragging ? 'is-dragging' : ''}`}
          data-window-handle
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerMove={onDrag}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
        >
          <rect x={sx(window.from) - 14} y={M.top} width={28} height={H - M.top - M.bottom} fill="transparent" stroke="none" />
          <line x1={sx(window.from)} x2={sx(window.from)} y1={M.top} y2={H - M.bottom} stroke={INK} strokeWidth={2.5} />
          <rect x={sx(window.from) - 7} y={(M.top + H - M.bottom) / 2 - 12} width={14} height={24} fill={PAPER} stroke={INK} strokeWidth={2.5} />
          <line x1={sx(window.from) - 2} x2={sx(window.from) - 2} y1={(M.top + H - M.bottom) / 2 - 6} y2={(M.top + H - M.bottom) / 2 + 6} stroke={INK} strokeWidth={1.5} />
          <line x1={sx(window.from) + 2} x2={sx(window.from) + 2} y1={(M.top + H - M.bottom) / 2 - 6} y2={(M.top + H - M.bottom) / 2 + 6} stroke={INK} strokeWidth={1.5} />
        </g>
      )}
    </svg>
  );
}

/** 词向量的示意图：每个词是平面上的一个点，意思相近的词挨在一起。没见过的词用空心点。 */
export function WordMap({ embedding, known, summary }: { embedding: Record<string, [number, number]>; known: ReadonlySet<string>; summary: string }) {
  const W = 420;
  const H = 240;
  const P = 26;
  const points = Object.entries(embedding);
  const xs = points.map(([, p]) => p[0]);
  const ys = points.map(([, p]) => p[1]);
  const sx = (v: number) => P + ((v - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs) || 1)) * (W - 2 * P - 30);
  const sy = (v: number) => H - P - ((v - Math.min(...ys)) / (Math.max(...ys) - Math.min(...ys) || 1)) * (H - 2 * P);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" style={{ maxWidth: '32rem' }} shapeRendering="crispEdges" data-word-map>
      <rect x={1} y={1} width={W - 2} height={H - 2} fill="none" stroke="var(--grid, var(--color-hairline))" strokeWidth={2} />
      {points.map(([word, p]) => {
        const seen = known.has(word);
        return (
          <g key={word} data-word={word} data-known={seen}>
            <rect x={sx(p[0]) - 3.5} y={sy(p[1]) - 3.5} width={7} height={7} fill={seen ? INK : PAPER} stroke={INK} strokeWidth={1.5} />
            <text x={sx(p[0]) + 7} y={sy(p[1]) + (seen ? -3 : 12)} fontSize={11.5} fill={INK}>
              {word}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
