import type { DemoFigure } from '../../core';

/**
 * 拆机演示用的几种图：曲线、几条随时间变化的线、词向量图、关注权重。
 * 固定讲解的步骤和“你来动手”的步骤用的是同一套画法。图都另有一句文字概括。
 */

const COLORS = ['var(--color-series-1)', 'var(--color-series-2)', 'var(--color-ink-2)'];
const DASHES = [undefined, '6 3', '2 3'];

const W = 460;
const H = 220;
const M = { left: 44, right: 14, top: 12, bottom: 34 };

function frame(xs: number[], ys: number[]) {
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const pad = (hi - lo) * 0.08 || 1;
  const y0 = lo - pad;
  const y1 = hi + pad;
  return {
    sx: (v: number) => M.left + ((v - x0) / (x1 - x0 || 1)) * (W - M.left - M.right),
    sy: (v: number) => H - M.bottom - ((v - y0) / (y1 - y0)) * (H - M.top - M.bottom),
    x0,
    x1,
    y0,
    y1,
  };
}

function Axes({ f, xLabel, yLabel, xTicks }: { f: ReturnType<typeof frame>; xLabel: string; yLabel: string; xTicks: number[] }) {
  const yTicks = [0, 1, 2, 3].map((i) => f.y0 + ((f.y1 - f.y0) * i) / 3);
  return (
    <>
      <rect x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} fill="none" stroke="var(--color-axis)" />
      {xTicks.map((t) => (
        <text key={`x${t}`} x={f.sx(t)} y={H - M.bottom + 13} textAnchor="middle" fontSize={10} fill="var(--color-ink-3)" className="tabular">
          {t}
        </text>
      ))}
      {yTicks.map((t) => (
        <text key={`y${t}`} x={M.left - 5} y={f.sy(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-ink-3)" className="tabular">
          {Math.abs(t) < 10 ? t.toFixed(2) : Math.round(t)}
        </text>
      ))}
      <text x={(M.left + W - M.right) / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
        {xLabel}
      </text>
      <text transform={`translate(11 ${(M.top + H - M.bottom) / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
        {yLabel}
      </text>
    </>
  );
}

export interface SeriesLine {
  name: string;
  values: number[];
  /** 只画前几个小时的（回放时用）；不写就全画 */
  shown?: number;
}

/**
 * 几条随时间变化的线，横轴是第几小时。坐标轴按全部的数定，所以回放时线一点一点长出来，图本身不跳。
 * cursor：正在看的是第几小时（从 1 数），画一道竖线。
 */
export function SeriesPlot({ summary, lines, threshold, cursor }: { summary: string; lines: SeriesLine[]; threshold?: { value: number; name: string }; cursor?: number }) {
  const n = lines[0].values.length;
  const all = lines.flatMap((l) => l.values);
  const f = frame([1, n], threshold ? [...all, threshold.value] : all);
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full max-w-[34rem]" shapeRendering="crispEdges" data-figure="series">
        <Axes f={f} xLabel="第几小时" yLabel="温度" xTicks={Array.from({ length: n }, (_, i) => i + 1).filter((t) => t % 2 === 1)} />
        {cursor !== undefined && cursor >= 1 && cursor <= n && <line x1={f.sx(cursor)} x2={f.sx(cursor)} y1={M.top} y2={H - M.bottom} stroke="var(--color-ink-3)" strokeWidth={1} strokeDasharray="2 3" data-cursor={cursor} />}
        {threshold && (
          <>
            <line x1={M.left} x2={W - M.right} y1={f.sy(threshold.value)} y2={f.sy(threshold.value)} stroke="var(--color-ink)" strokeWidth={1} strokeDasharray="4 3" />
            <text x={M.left + 4} y={f.sy(threshold.value) - 4} fontSize={10} fill="var(--color-ink)">
              {threshold.name} {threshold.value}
            </text>
          </>
        )}
        {lines.map((line, i) => {
          const count = Math.min(n, line.shown ?? n);
          const values = line.values.slice(0, count);
          const partial = count > 0 && count < n;
          return (
            <g key={line.name} data-line={i} data-shown={count}>
              <polyline points={values.map((v, t) => `${f.sx(t + 1)},${f.sy(v)}`).join(' ')} fill="none" stroke={COLORS[i % 3]} strokeWidth={2.5} strokeLinejoin="miter" strokeDasharray={DASHES[i % 3]} />
              {/* 线还没画完时，在线头上点一个方块：只有一个点的时候也看得见 */}
              {partial && <rect x={f.sx(count) - 3} y={f.sy(values[count - 1]) - 3} width={6} height={6} fill={COLORS[i % 3]} />}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ul className="plot-legend" aria-label="图例">
          {lines.map((line, i) => (
            <li key={line.name}>
              <svg width="22" height="8" aria-hidden>
                <line x1="0" x2="22" y1="4" y2="4" stroke={COLORS[i % 3]} strokeWidth={2} strokeDasharray={DASHES[i % 3]} />
              </svg>
              {line.name}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/** 一个词对句子里每个词的关注权重：一个词一道横条，旁边写着百分数 */
export function WeightBars({ summary, items }: { summary: string; items: { text: string; weight: number; self?: boolean }[] }) {
  const max = Math.max(...items.map((i) => i.weight), 0.01);
  return (
    <ul className="space-y-1" aria-label={summary} data-figure="weights">
      {items.map((item, i) => (
        <li key={i} className="flex items-center gap-2 text-sm" data-weight-of={item.text} data-weight={item.weight}>
          <span className={`w-12 shrink-0 ${item.self ? 'font-semibold' : ''}`}>{item.text}</span>
          {item.self ? (
            <span className="text-xs text-ink-2">正在看别的词的，就是它</span>
          ) : (
            <>
              <span className="draw-bar" style={{ width: `${(item.weight / max) * 60}%`, minWidth: item.weight > 0.005 ? 3 : 0 }} />
              <span className="tabular text-xs text-ink-2">{Math.round(item.weight * 100)}%</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Figure({ figure, answered }: { figure: DemoFigure; answered: boolean }) {
  if (figure.kind === 'curve') {
    const f = frame(
      figure.points.map((p) => p.x),
      figure.points.map((p) => p.y),
    );
    return (
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={figure.summary} className="block w-full max-w-[34rem]" shapeRendering="crispEdges" data-figure="curve">
        <Axes f={f} xLabel={figure.xLabel} yLabel={figure.yLabel} xTicks={[f.x0, Math.round((f.x0 + f.x1) / 2), f.x1]} />
        <polyline points={figure.points.map((p) => `${f.sx(p.x)},${f.sy(p.y)}`).join(' ')} fill="none" stroke={COLORS[0]} strokeWidth={2.5} strokeLinejoin="miter" />
      </svg>
    );
  }
  if (figure.kind === 'series') return <SeriesPlot summary={figure.summary} lines={figure.lines} threshold={figure.threshold} />;
  if (figure.kind === 'words') {
    const shown = figure.words.filter((w) => answered || !figure.reveal.includes(w.text));
    const f = frame(
      figure.words.map((w) => w.x),
      figure.words.map((w) => w.y),
    );
    return (
      <svg viewBox={`0 0 ${W} ${H + 40}`} role="img" aria-label={figure.summary} className="block w-full max-w-[34rem]" shapeRendering="crispEdges" data-figure="words">
        <rect x={M.left} y={M.top} width={W - M.left - M.right} height={H + 40 - M.top - 12} fill="none" stroke="var(--color-axis)" />
        {shown.map((w) => {
          const on = answered && figure.highlight.includes(w.text);
          const x = f.sx(w.x) * 0.9 + 24;
          const y = (f.sy(w.y) / H) * (H - 10) + 26;
          // 成对的近义词：后一个的字写在点的下面，免得两个词叠在一起
          const below = figure.words.some((o) => o !== w && Math.abs(o.x - w.x) < 1 && Math.abs(o.y - w.y) < 1 && o.y > w.y);
          return (
            <g key={w.text} data-word={w.text} data-on={on}>
              <rect x={x - (on ? 5 : 3.5)} y={y - (on ? 5 : 3.5)} width={on ? 10 : 7} height={on ? 10 : 7} fill={on ? COLORS[1] : COLORS[0]} />
              <text x={x + 7} y={below ? y + 13 : y - 3} fontSize={11} fontWeight={on ? 700 : 400} fill="var(--color-ink)">
                {w.text}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }
  return <WeightBars summary={figure.summary} items={figure.items} />;
}
