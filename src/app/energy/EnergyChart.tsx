import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { sprite } from '../art/pixel';
import { Button } from '../ui/kit';

/**
 * 能源站的图：每个班次的实际功率和预订的电量，画在车间里的一块看板上。
 *
 * 两种画法，由“横轴是什么”决定：
 * - 横轴是班次（一个挨一个排开）：实际功率画成柱子，预订画成横在柱子上的一道线。只报一个数、或者用了好几个读数时用它。
 * - 横轴是一个读数（例如负载）：实际功率画成点，预估器画成一条线，点到预订的竖直距离就是偏差。
 * 订少了的班次换一种形状（三角）并加一个“跳闸”的图例，不只靠颜色。数值可以切到数据表里看。
 *
 * 图下面是一排开关，一个班次一只，按班次的先后排开：订少了的那只跳下来。
 * 鼠标移到图上或开关上、键盘聚焦到开关上，看到的是同一份说明；点一只开关，这个班次就一直标在图上。
 *
 * 回放时班次是一个一个亮出来的（reveal）：还没开工的班次图上不画，开关先灰着。
 * 预估器的线可以直接在图上拖（onLine、onLevel）：线的两头各有一个把手。把手只给鼠标和触摸用，键盘用控制台上的旋钮，两边是同一个数。
 *
 * 第 6 关要学生自己挑出异常班次（pick）：在图上的点或者开关上点一下，这个班次就放到一边，再点一下放回来；
 * 键盘聚焦到开关上按回车是同一回事。放到一边的班次套一个虚线框，旁边写着字。哪个班次异常，图上不说。
 * 第 3 关学生自己先交的那条线（ghost）留在图上，画成灰色的虚线，和校准出来的线并排。
 *
 * 图是平的，数字一个也不改。记号都只有横平竖直的边（圆点是切了角的方块，三角是一级一级的台阶），
 * 放大缩小都是利落的方块，和车间里别的像素图是一个样子。
 */

export interface ChartPoint {
  id: string;
  name: string;
  /** 横轴上的读数；按班次排开时不用 */
  x: number;
  actual: number;
  reserved: number;
  trip: boolean;
  /** 按铭牌功率订的 */
  rated: boolean;
  /** 放到一边了：校准时不算它 */
  aside: boolean;
  /** 属于第几个系列：0 是主要的那一批，1 是另一批（例如新设备试运行的班次） */
  series: 0 | 1;
}

const W = 760;
/** 坐标区的高：地方够的时候画这么高，屏幕矮的时候最少压到这么高 */
const PLOT_FULL = 200;
const PLOT_MIN = 110;
const M = { top: 22, right: 16, left: 46 };
/** 两个系列的颜色：在这张纸（#fffdf4）上用调色板的检查脚本验过，色觉障碍下分得开，和纸的对比度也够 */
const SERIES_COLOR = ['var(--color-series-1)', 'var(--color-series-2)'];
const INK = '#1a1c2c';
const TRIP = 'var(--color-critical)';

const fmt = (v: number) => String(Math.round(v * 10) / 10);

function niceStep(span: number): number {
  const raw = span / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const unit = raw / pow;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
}

function ticksOf(lo: number, hi: number): number[] {
  const step = niceStep(hi - lo);
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Math.round(t * 1000) / 1000);
  return out;
}

/**
 * 坐标区画多高。屏幕矮的时候（机房里常见的 1366×768，或者开了投影模式），整块看板一屏放不下，
 * 就把坐标区压矮一些，让开关、图例和最下面的式子不用滚动也看得见；字的大小不变。
 * 看板不在第一屏里（上面有讲解），或者屏幕窄到整页一起滚动的时候，不压。
 */
function usePlotHeight(board: RefObject<HTMLDivElement | null>): number {
  const [height, setHeight] = useState(PLOT_FULL);
  useLayoutEffect(() => {
    const el = board.current;
    const scroll = el?.closest<HTMLElement>('.stage-scroll');
    if (!el || !scroll || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // 正在看数据表的时候没有图：保持原来的高
      const svg = el.querySelector<SVGSVGElement>('svg[data-plot-height]');
      const scale = svg ? svg.getBoundingClientRect().width / W : 0;
      if (!svg || !(scale > 0)) return;
      const box = el.getBoundingClientRect();
      const view = scroll.getBoundingClientRect();
      const top = box.top - view.top + scroll.scrollTop;
      // 看板四周不随坐标区变的部分，加上它所在的黄线框的下沿
      const frame = box.height - Number(svg.dataset.plotHeight) * scale;
      const below = (el.closest('.zone')?.getBoundingClientRect().bottom ?? box.bottom) - box.bottom + 8;
      const room = (scroll.clientHeight - top - frame - below) / scale;
      setHeight(top > scroll.clientHeight / 2 ? PLOT_FULL : Math.min(PLOT_FULL, Math.max(PLOT_MIN, Math.floor(room / 10) * 10)));
    };
    // 一开始观察就会量一次；之后场景的大小变了（窗口、投影模式、控制台变高）再量
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [board]);
  return height;
}

// ---------- 记号：都只有横平竖直的边 ----------

/** 圆点：9 格见方，切掉四个角 */
function discPath(x: number, y: number): string {
  return `M${x - 3} ${y - 4.5}h6v1.5h1.5v6h-1.5v1.5h-6v-1.5h-1.5v-6h1.5z`;
}

/** 方块 */
function squarePath(x: number, y: number): string {
  return `M${x - 4} ${y - 4}h8v8h-8z`;
}

/** 三角：四级台阶，尖朝上 */
function triPath(x: number, y: number): string {
  return `M${x - 1.5} ${y - 6}h3v3h1.5v3h1.5v3h1.5v3h-12v-3h1.5v-3h1.5v-3h1.5z`;
}

/** 柱子：顶上两个角各切掉一小块，底边是平的 */
function columnPath(x: number, w: number, top: number, base: number): string {
  const n = Math.min(2, w / 4, (base - top) / 2);
  if (n < 0.5) return `M${x} ${top}h${w}V${base}h${-w}z`;
  return `M${x} ${top + n}h${n}v${-n}h${w - 2 * n}v${n}h${n}V${base}h${-w}z`;
}

/** 图例里的一个小记号 */
function Key({ w = 12, h = 12, children }: { w?: number; h?: number; children: ReactNode }) {
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: `${w / 16}rem`, height: `${h / 16}rem` }} className="plot-key" aria-hidden shapeRendering="crispEdges">
      {children}
    </svg>
  );
}

/** 一只开关：合着，或者跳下来了 */
function BreakerArt({ tripped }: { tripped: boolean }) {
  const { w, h, paths } = sprite(tripped ? 'breaker:off' : 'breaker:on');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="breaker-art" aria-hidden shapeRendering="crispEdges">
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}

export function EnergyChart({
  points,
  axis,
  seriesNames,
  line,
  range,
  nameplate,
  caption,
  summary,
  footer,
  reveal,
  spot,
  onLit,
  onLine,
  onLevel,
  ghost,
  pick,
}: {
  points: ChartPoint[];
  /** 横轴的读数；null 表示按班次排开 */
  axis: { label: string; unit?: string } | null;
  seriesNames: string[];
  /** 预估器的线（只用一个读数时才画得出来）；margin 是安全余量 */
  line: { slope: number; intercept: number; margin: number } | null;
  /** 校准数据覆盖的范围；范围之外打上底纹 */
  range: [number, number] | null;
  nameplate: number | null;
  caption: string;
  /** 给读屏软件的一句话 */
  summary: string;
  /** 写在看板最下面的一行，看图和看数据表时都在：预估器现在是哪个式子 */
  footer?: ReactNode;
  /** 只亮出前几个班次；不写就是全部 */
  reveal?: number;
  /** 由外面指定标出哪个班次（回放时是正在过的那一个）；不写时由鼠标和键盘决定 */
  spot?: string | null;
  /** 鼠标或键盘指着的班次变了 */
  onLit?: (id: string | null) => void;
  /** 拖了线上的把手：新的斜率和截距（还没有对齐到旋钮的格子上） */
  onLine?: (next: { slope: number; intercept: number }) => void;
  /** 所有班次订同一个数时，拖了那条水平线：新的数 */
  onLevel?: (value: number) => void;
  /** 另一条留作对照的线（学生自己先交的那条）：画成灰色的虚线，图例里写 label */
  ghost?: { slope: number; intercept: number; label: string } | null;
  /** 可以把班次放到一边：点图上的点或者开关。写了它，点开关就不再是“一直标在图上” */
  pick?: { onToggle(id: string): void } | null;
}) {
  /** 鼠标或键盘现在指着哪个班次 */
  const [hover, setHover] = useState<string | null>(null);
  /** 点过开关、一直标在图上的那个班次 */
  const [pinned, setPinned] = useState<string | null>(null);
  /** 键盘在开关之间移动时停在哪一只 */
  const [stop, setStop] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  /** 正在拖哪个把手 */
  const [dragging, setDragging] = useState<'left' | 'right' | 'level' | null>(null);
  const board = useRef<HTMLDivElement>(null);
  /** 已经亮出来的班次：图上只画它们 */
  const seen = reveal === undefined ? points : points.slice(0, reveal);
  const pending = new Set(points.slice(seen.length).map((p) => p.id));
  const PLOT_H = usePlotHeight(board);

  const bars = axis === null;
  // 按班次排开时，图下面紧接着就是那排开关，它们就是横轴上的刻度
  const H = M.top + PLOT_H + (bars ? 8 : 40);
  const actuals = points.map((p) => p.actual);
  const top = Math.max(...actuals, nameplate ?? 0, 1);
  const bottom = bars ? 0 : Math.min(...actuals);
  const pad = (top - bottom) * 0.12 || 10;
  const yLo = bars ? 0 : Math.max(0, bottom - pad);
  const yHi = top + pad;
  const xs = points.map((p) => p.x);
  const xSpan = Math.max(...xs) - Math.min(...xs) || 1;
  const xLo = bars ? 0 : Math.min(...xs) - xSpan * 0.06;
  const xHi = bars ? points.length : Math.max(...xs) + xSpan * 0.06;

  const plotW = W - M.left - M.right;
  const base = M.top + PLOT_H;
  const sx = (v: number) => M.left + ((v - xLo) / (xHi - xLo)) * plotW;
  const sy = (v: number) => base - ((Math.min(Math.max(v, yLo), yHi) - yLo) / (yHi - yLo)) * PLOT_H;
  const cx = (p: ChartPoint, i: number) => (bars ? sx(i + 0.5) : sx(p.x));
  const band = plotW / Math.max(1, points.length);
  const barW = Math.min(19, band * 0.62);
  /** 所有班次订的是同一个数：预订画成一整条线 */
  const uniform = points.every((p) => p.reserved === points[0].reserved);
  const lineY = (x: number, extra: number) => (line ? base - ((line.intercept + extra + line.slope * x - yLo) / (yHi - yLo)) * PLOT_H : 0);

  /** 预订的线整条跑到图的上面或者下面去了：图上看不到它，要说一声 */
  const lineAt = (x: number) => (line ? line.intercept + line.margin + line.slope * x : 0);
  const lineOff = bars || !line ? null : Math.max(lineAt(xLo), lineAt(xHi)) < yLo ? 'below' : Math.min(lineAt(xLo), lineAt(xHi)) > yHi ? 'above' : null;

  const anyTrip = seen.some((p) => p.trip);
  const anyRated = seen.some((p) => p.rated);
  const anyAside = seen.some((p) => p.aside);
  const usedSeries = seriesNames.map((name, i) => ({ name, i })).filter(({ i }) => points.some((p) => p.series === i));
  /** 开关按系列分组，排成一排，每一组里按班次的先后 */
  const rows = usedSeries.map(({ name, i }) => ({ name, series: i, items: points.filter((p) => p.series === i) }));
  const order = rows.flatMap((row) => row.items.map((p) => p.id));
  /**
   * 这一排和图用同一把尺子：左右留的空和图的坐标区一样宽。
   * 按班次排开的图只有一组，开关正好在各自的柱子下面；有两组时中间隔开一格，格子里是这一组的记号。
   */
  const columns = `${(M.left / W) * 100}% ${rows.map((row) => `repeat(${row.items.length}, minmax(0, 1fr))`).join(" minmax(0, 1.25fr) ")} ${(M.right / W) * 100}%`;

  const mine = hover ?? (pinned !== null && order.includes(pinned) ? pinned : null);
  const lit = spot !== undefined ? spot : mine !== null && !pending.has(mine) ? mine : null;
  const shown = points.find((p) => p.id === lit);
  // 指着的班次变了，告诉外面：配电房的功率表跟着显示这个班次
  useEffect(() => {
    onLit?.(mine !== null && !pending.has(mine) ? mine : null);
    // 只在指着的班次变了的时候说一声
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, reveal]);
  const shownIndex = shown ? points.indexOf(shown) : -1;
  const stopAt = stop !== null && order.includes(stop) ? stop : order[0];

  const outcome = (p: ChartPoint) => (p.trip ? `订少了 ${fmt(p.actual - p.reserved)}，跳闸` : `多订 ${fmt(p.reserved - p.actual)}`);
  /** 一个班次写成一句话：开关的名称 */
  const sentence = (p: ChartPoint, no: number) =>
    `第 ${no} 个班次，${p.name}${usedSeries.length > 1 ? `（${seriesNames[p.series]}）` : ''}：${axis ? `${axis.label} ${fmt(p.x)}${axis.unit ?? ''}，` : ''}实际 ${fmt(p.actual)} 千瓦，预订 ${fmt(p.reserved)} 千瓦${
      p.rated ? '（按铭牌）' : ''
    }，${outcome(p)}${p.aside ? '。已经放到一边，校准时不算它' : ''}`;

  /** 鼠标在图上：指着离它最近的那个班次，不用正好压在记号上 */
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const x = ((e.clientX - box.left) / box.width) * W;
    const y = ((e.clientY - box.top) / box.height) * H;
    let best: string | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    seen.forEach((p, i) => {
      const dx = cx(p, i) - x;
      const dy = bars ? 0 : sy(p.actual) - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    });
    setHover(best);
  };

  // ---------- 拖线 ----------

  /** 把手所在的两处：数据最左和最右的读数 */
  const xLeft = Math.min(...xs);
  const xRight = Math.max(...xs);
  const canDragLine = !bars && !!line && !!onLine && xRight > xLeft;
  const canDragLevel = bars && uniform && !!onLevel && points.length > 0;
  /** 鼠标的位置对应功率是多少 */
  const valueAt = (e: PointerEvent<SVGGElement>): number | null => {
    const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.height === 0) return null;
    const y = ((e.clientY - box.top) / box.height) * H;
    return yLo + ((base - y) / PLOT_H) * (yHi - yLo);
  };
  const onDrag = (e: PointerEvent<SVGGElement>) => {
    if (!dragging) return;
    const value = valueAt(e);
    if (value === null) return;
    if (dragging === 'level') {
      onLevel?.(value);
      return;
    }
    if (!line) return;
    // 拖的这一头到鼠标的位置，另一头不动：两点定一条线
    const [xD, xO] = dragging === 'left' ? [xLeft, xRight] : [xRight, xLeft];
    const yO = line.intercept + line.slope * xO;
    const yD = value - line.margin;
    const slope = (yO - yD) / (xO - xD);
    onLine?.({ slope, intercept: yD - slope * xD });
  };
  const handle = (which: 'left' | 'right' | 'level', x: number, y: number) => (
    <g
      key={which}
      className={`plot-handle ${dragging === which ? 'is-dragging' : ''}`}
      data-handle={which}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(which);
      }}
      onPointerMove={onDrag}
      onPointerUp={() => setDragging(null)}
      onPointerCancel={() => setDragging(null)}
    >
      {/* 看得见的是一个小方块；接鼠标的范围比它大一圈，好抓 */}
      <rect x={x - 14} y={y - 14} width={28} height={28} fill="transparent" stroke="none" />
      <rect x={x - 7} y={y - 7} width={14} height={14} fill="var(--paper)" stroke={INK} strokeWidth={2.5} />
      <line x1={x - 3} x2={x + 3} y1={y - 2} y2={y - 2} stroke={INK} strokeWidth={1.5} />
      <line x1={x - 3} x2={x + 3} y1={y + 2} y2={y + 2} stroke={INK} strokeWidth={1.5} />
    </g>
  );

  /** 开关很多，所以只有一个停靠点：左右方向键在开关之间移动 */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = order.indexOf(stopAt);
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? order.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = order[Math.max(0, Math.min(order.length - 1, to))];
    setStop(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-breaker="${next}"]`)?.focus();
  };

  return (
    <div className="plot-board" ref={board}>
      <figure className="plot-paper" data-chart={bars ? 'bars' : 'scatter'}>
        <figcaption className="plot-head">
          <span>{caption}</span>
          <Button small onClick={() => setTable((v) => !v)} aria-expanded={table} data-action="toggle-table">
            {table ? '看图' : '看数据表'}
          </Button>
        </figcaption>

        {table ? (
          // 班次多了会超出这个框：让键盘也能聚焦到这里，用方向键滚动
          <div className="plot-table" tabIndex={0} role="group" aria-label="各班次的数据表，可以滚动查看">
            <table className="tabular w-full text-xs" data-shift-table>
              <thead>
                <tr className="text-left text-ink-2">
                  <th className="py-0.5 font-normal">班次</th>
                  {axis && (
                    <th className="py-0.5 font-normal">
                      {axis.label}
                      {axis.unit ? `（${axis.unit}）` : ''}
                    </th>
                  )}
                  <th className="py-0.5 font-normal">实际功率</th>
                  <th className="py-0.5 font-normal">预订</th>
                  <th className="py-0.5 font-normal">结果</th>
                </tr>
              </thead>
              <tbody>
                {seen.map((p) => (
                  <tr key={p.id} className="border-t border-hairline" data-shift={p.id} data-trip={p.trip}>
                    <th scope="row" className="py-0.5 text-left font-normal">
                      {p.name}
                      {usedSeries.length > 1 ? `（${seriesNames[p.series]}）` : ''}
                    </th>
                    {axis && <td className="py-0.5">{fmt(p.x)}</td>}
                    <td className="py-0.5">{fmt(p.actual)}</td>
                    <td className="py-0.5">
                      {fmt(p.reserved)}
                      {p.rated ? '（铭牌）' : ''}
                    </td>
                    <td className={`py-0.5 ${p.trip ? 'font-semibold' : ''}`}>{outcome(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="relative">
              <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" shapeRendering="crispEdges" data-plot-height={PLOT_H}>
                <defs>
                  <clipPath id="energy-plot">
                    <rect x={M.left} y={M.top} width={plotW} height={PLOT_H} />
                  </clipPath>
                  {/* 斜纹：一格一格往右上走的小方块 */}
                  <pattern id="energy-out" width="8" height="8" patternUnits="userSpaceOnUse">
                    {[0, 2, 4, 6].map((i) => (
                      <rect key={i} x={i} y={6 - i} width={2} height={2} fill="var(--color-axis)" />
                    ))}
                  </pattern>
                </defs>

                {/* 网格和坐标轴：细线，退到后面 */}
                {ticksOf(yLo, yHi).map((t) => (
                  <g key={t}>
                    <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} stroke="var(--grid)" strokeWidth={1} />
                    <text x={M.left - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-ink-3)" className="tabular">
                      {t}
                    </text>
                  </g>
                ))}
                <line x1={M.left} x2={W - M.right} y1={base} y2={base} stroke="var(--color-axis)" strokeWidth={1} />
                <text x={4} y={M.top - 9} fontSize={11} fill="var(--color-ink-2)">
                  功率（千瓦）
                </text>
                {!bars &&
                  ticksOf(xLo, xHi).map((t) => (
                    <text key={t} x={sx(t)} y={base + 15} textAnchor="middle" fontSize={11} fill="var(--color-ink-3)" className="tabular">
                      {t}
                    </text>
                  ))}
                {axis && (
                  <text x={M.left + plotW / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
                    {axis.label}
                    {axis.unit ? `（${axis.unit}）` : ''}
                  </text>
                )}

                {/* 校准数据没有覆盖到的范围 */}
                {!bars && range && (
                  <g data-out-of-range>
                    {sx(range[0]) > M.left + 1 && <rect x={M.left} y={M.top} width={sx(range[0]) - M.left} height={PLOT_H} fill="url(#energy-out)" opacity={0.5} />}
                    {sx(range[1]) < W - M.right - 1 && <rect x={sx(range[1])} y={M.top} width={W - M.right - sx(range[1])} height={PLOT_H} fill="url(#energy-out)" opacity={0.5} />}
                  </g>
                )}

                {/* 留作对照的线：学生自己先交的那条 */}
                {!bars && ghost && (
                  <g clipPath="url(#energy-plot)" data-ghost-line>
                    <line x1={sx(xLo)} x2={sx(xHi)} y1={base - ((ghost.intercept + ghost.slope * xLo - yLo) / (yHi - yLo)) * PLOT_H} y2={base - ((ghost.intercept + ghost.slope * xHi - yLo) / (yHi - yLo)) * PLOT_H} stroke="var(--color-ink-3)" strokeWidth={2.5} strokeDasharray="10 6" />
                  </g>
                )}

                {/* 预估器的线；有安全余量时，上面那条实线才是真正预订的 */}
                {!bars && line && (
                  <g clipPath="url(#energy-plot)" data-model-line>
                    {line.margin !== 0 && <line x1={sx(xLo)} x2={sx(xHi)} y1={lineY(xLo, 0)} y2={lineY(xHi, 0)} stroke="var(--color-ink-3)" strokeWidth={1.5} strokeDasharray="6 4" />}
                    <line x1={sx(xLo)} x2={sx(xHi)} y1={lineY(xLo, line.margin)} y2={lineY(xHi, line.margin)} stroke={INK} strokeWidth={2.5} />
                  </g>
                )}

                {seen.map((p, i) => {
                  const x = cx(p, i);
                  const y = sy(p.actual);
                  const color = SERIES_COLOR[p.series];
                  return (
                    <g key={p.id} data-point={p.id} data-trip={p.trip} data-rated={p.rated} data-aside={p.aside || undefined}>
                      {bars ? (
                        <>
                          <path d={columnPath(x - barW / 2, barW, y, base)} fill={color} />
                          {/* 预订：横在柱子上的一道线 */}
                          <line x1={x - band * (uniform ? 0.5 : 0.46)} x2={x + band * (uniform ? 0.5 : 0.46)} y1={sy(p.reserved)} y2={sy(p.reserved)} stroke={INK} strokeWidth={2.5} />
                          {p.trip && <path d={triPath(x, y - 10)} fill={TRIP} stroke="var(--paper)" strokeWidth={2} paintOrder="stroke" />}
                        </>
                      ) : (
                        <>
                          {/* 偏差：从实际功率到预订的一段竖线 */}
                          <line x1={x} x2={x} y1={y} y2={sy(p.reserved)} stroke="var(--color-ink-3)" strokeWidth={1} />
                          {(p.rated || !line) && <line x1={x - 7} x2={x + 7} y1={sy(p.reserved)} y2={sy(p.reserved)} stroke={INK} strokeWidth={2.5} />}
                          <path d={p.trip ? triPath(x, y) : p.series === 1 ? squarePath(x, y) : discPath(x, y)} fill={p.trip ? TRIP : color} stroke="var(--paper)" strokeWidth={3} paintOrder="stroke" />
                        </>
                      )}
                      {p.aside && (
                        <>
                          <rect x={x - 12} y={y - 12} width={24} height={24} fill="none" stroke={INK} strokeWidth={1.5} strokeDasharray="4 3" />
                          <text x={x - 16} y={y + 4} textAnchor="end" fontSize={11} fill="var(--color-ink)" stroke="var(--paper)" strokeWidth={4} paintOrder="stroke">
                            放到一边
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}

                {/* 画在点的后面：字外面一圈纸的颜色，把压着的竖线隔开 */}
                {lineOff && (
                  <text x={W - M.right - 6} y={lineOff === 'below' ? base - 7 : M.top + 14} textAnchor="end" fontSize={12} fontWeight={700} fill={INK} stroke="var(--paper)" strokeWidth={5} paintOrder="stroke" data-line-off={lineOff}>
                    {lineOff === 'below' ? '↓ 预订的线在这张图的下面，画不进来' : '↑ 预订的线在这张图的上面，画不进来'}
                  </text>
                )}

                {/* 指着的那个班次：外面套一个框 */}
                {shown &&
                  (bars ? (
                    <rect
                      x={cx(shown, shownIndex) - barW / 2 - 3}
                      y={sy(shown.actual) - 3}
                      width={barW + 6}
                      height={base - sy(shown.actual) + 3}
                      fill="none"
                      stroke={INK}
                      strokeWidth={2}
                      data-lit={shown.id}
                    />
                  ) : (
                    <rect x={cx(shown, shownIndex) - 9} y={sy(shown.actual) - 9} width={18} height={18} fill="none" stroke={INK} strokeWidth={2} data-lit={shown.id} />
                  ))}

                {/* 整个坐标区都接鼠标 */}
                <rect
                  x={M.left}
                  y={M.top}
                  width={plotW}
                  height={PLOT_H}
                  fill="transparent"
                  onPointerMove={onMove}
                  onPointerLeave={() => setHover(null)}
                  // 可以挑班次时：点一下，离鼠标最近的那个班次放到一边（或者放回来）。键盘用下面的开关
                  onClick={pick && hover !== null && !pending.has(hover) ? () => pick.onToggle(hover) : undefined}
                  style={pick ? { cursor: 'pointer' } : undefined}
                  data-pick-area={pick ? '' : undefined}
                />

                {/* 线上的把手：画在最上面，才抓得住 */}
                {canDragLine && line && (
                  <g aria-hidden data-handles="line">
                    {handle('left', sx(xLeft), sy(line.intercept + line.margin + line.slope * xLeft))}
                    {handle('right', sx(xRight), sy(line.intercept + line.margin + line.slope * xRight))}
                  </g>
                )}
                {canDragLevel && (
                  <g aria-hidden data-handles="level">
                    {handle('level', M.left + plotW / 2, sy(points[0].reserved))}
                  </g>
                )}
              </svg>

              {/* 说明和开关的名称是同一份内容，读屏软件读开关就够了 */}
              {shown && (
                <div className="plot-tip" style={{ left: `${Math.min(62, (cx(shown, shownIndex) / W) * 100 + 2)}%` }} aria-hidden data-tip={shown.id}>
                  <div className="text-ink-2">
                    {shown.name}
                    {axis ? ` · ${axis.label} ${fmt(shown.x)}${axis.unit ?? ''}` : ''}
                  </div>
                  <div className="tabular">
                    实际 <strong>{fmt(shown.actual)}</strong> · 预订 <strong>{fmt(shown.reserved)}</strong>
                    {shown.rated ? '（铭牌）' : ''}
                  </div>
                  <div className={shown.trip ? 'font-semibold' : 'text-ink-2'}>{outcome(shown)}</div>
                </div>
              )}
            </div>

            {/* 配电柜：一个班次一只开关 */}
            <div
              className="breakers"
              role="group"
              aria-label={`各班次的开关，按班次的先后排开。用左右方向键移动，${pick ? '按回车把这个班次放到一边，再按一次放回来。' : '按回车把这个班次标在图上。'}`}
              onKeyDown={onKeyDown}
              data-breakers={order.length}
            >
              <div className="breakers-row" style={{ gridTemplateColumns: columns }}>
                {rows.map((row) => (
                  <Fragment key={row.series}>
                    {/* 这一组前面的一格：第一组的是图左边留的空，后面的是两组之间隔开的那一格 */}
                    <span className="breakers-key" aria-hidden>
                      {rows.length > 1 && (
                        <Key>
                          <path d={row.series === 1 ? squarePath(6, 6) : discPath(6, 6)} fill={SERIES_COLOR[row.series]} />
                        </Key>
                      )}
                    </span>
                    {row.items.map((p, i) => (
                      <button
                        key={p.id}
                        type="button"
                        tabIndex={p.id === stopAt ? 0 : -1}
                        onFocus={() => {
                          setStop(p.id);
                          setHover(p.id);
                        }}
                        onBlur={() => setHover((h) => (h === p.id ? null : h))}
                        onPointerEnter={() => setHover(p.id)}
                        onPointerLeave={() => setHover((h) => (h === p.id ? null : h))}
                        onClick={() => (pick ? !pending.has(p.id) && pick.onToggle(p.id) : setPinned(pinned === p.id ? null : p.id))}
                        aria-pressed={pick ? p.aside : pinned === p.id}
                        aria-label={pending.has(p.id) ? `第 ${i + 1} 个班次，${p.name}：还没有开工` : sentence(p, i + 1)}
                        data-breaker={p.id}
                        data-state={pending.has(p.id) ? 'pending' : p.trip ? 'tripped' : 'on'}
                        data-aside={(p.aside && !pending.has(p.id)) || undefined}
                        className={`breaker ${lit === p.id ? 'is-lit' : ''}`}
                      >
                        <BreakerArt tripped={p.trip && !pending.has(p.id)} />
                        <span className="breaker-no tabular" aria-hidden>
                          {i + 1}
                        </span>
                      </button>
                    ))}
                  </Fragment>
                ))}
              </div>
              <p className="breakers-note">
                <span>{bars ? '班次（按先后排开），一个班次一只开关' : '各班次的开关（按先后排开）'}</span>
                <span>
                  <BreakerArt tripped={false} />
                  合着：订够了
                </span>
                <span>
                  <BreakerArt tripped />
                  跳下来：订少了，跳闸
                </span>
                {pick && <span data-pick-note>点图上的一个点，或者点它的开关：把这个班次放到一边，再点一下放回来</span>}
              </p>
            </div>

            <ul className="plot-legend" aria-label="图例">
              {usedSeries.map(({ name, i }) => (
                <li key={name}>
                  <Key>{bars ? <path d={columnPath(3, 6, 1, 12)} fill={SERIES_COLOR[i]} /> : <path d={i === 1 ? squarePath(6, 6) : discPath(6, 6)} fill={SERIES_COLOR[i]} />}</Key>
                  {name}的实际功率
                </li>
              ))}
              <li>
                <Key w={16}>
                  <rect x={0} y={5} width={16} height={3} fill={INK} />
                </Key>
                预订的电量
              </li>
              {!bars && line && line.margin !== 0 && (
                <li>
                  <Key w={16}>
                    <path d="M0 5h5v2h-5zM8 5h5v2h-5z" fill="var(--color-ink-3)" />
                  </Key>
                  预估（还没加余量）
                </li>
              )}
              {anyTrip && (
                <li>
                  <Key>
                    <path d={triPath(6, 6)} fill={TRIP} />
                  </Key>
                  订少了，跳闸
                </li>
              )}
              {anyRated && (
                <li>
                  <Key>
                    <rect x={0} y={5} width={12} height={3} fill={INK} />
                    <rect x={5.5} y={5} width={1} height={7} fill="var(--color-ink-3)" />
                  </Key>
                  短横线：按铭牌功率订的
                </li>
              )}
              {!bars && ghost && (
                <li data-ghost-key>
                  <Key w={22}>
                    <path d="M0 5h9v3h-9zM13 5h9v3h-9z" fill="var(--color-ink-3)" />
                  </Key>
                  {ghost.label}
                </li>
              )}
              {anyAside && (
                <li>
                  <Key>
                    <rect x={1} y={1} width={10} height={10} fill="none" stroke={INK} strokeWidth={1.5} strokeDasharray="3 2" />
                  </Key>
                  虚线框：放到一边的班次，校准时不算它
                </li>
              )}
              {!bars && range && (
                <li>
                  <Key w={16}>
                    <rect width={16} height={12} fill="url(#energy-out)" opacity={0.5} />
                    <rect x={0.5} y={0.5} width={15} height={11} fill="none" stroke="var(--color-axis)" strokeWidth={1} />
                  </Key>
                  斜纹：校准数据没有覆盖到的范围
                </li>
              )}
            </ul>
          </>
        )}
        {footer && <div className="plot-foot">{footer}</div>}
      </figure>
    </div>
  );
}
