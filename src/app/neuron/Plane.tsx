/**
 * 两个读数上的散点图，加上若干条切分线（a·x + b·y + c = 0）。拆机关三关用。
 * 合格和不合格同时用颜色和形状区分：合格是蓝色圆点，不合格是橙色三角；判错的外面套一个黑框，送复核的套一个虚线框。
 *
 * 可以选中一个零件（鼠标点它；键盘用图下面的下拉框，在页面里），选中的外面套一个黄色的粗框。
 *
 * 图画在纸上，是平的，数字一个也不改。记号都只有横平竖直的边（圆点是切了角的方块，三角是一级一级的台阶），
 * 和车间里别的像素图是一个样子；切分线是斜的，照直线画。
 */

const GOOD = 'var(--color-series-1)';
const BAD = 'var(--color-series-2)';
const INK = '#1a1c2c';
const PAPER = 'var(--paper, #fffdf4)';
const PICK = '#ffcd75';

/** 圆点：9 格见方，切掉四个角 */
const discPath = (x: number, y: number) => `M${x - 3} ${y - 4.5}h6v1.5h1.5v6h-1.5v1.5h-6v-1.5h-1.5v-6h1.5z`;
/** 三角：四级台阶，尖朝上 */
const triPath = (x: number, y: number) => `M${x - 1.5} ${y - 6}h3v3h1.5v3h1.5v3h1.5v3h-12v-3h1.5v-3h1.5v-3h1.5z`;

export interface PlanePoint {
  id: string;
  x: number;
  y: number;
  ok: boolean;
  wrong?: boolean;
  review?: boolean;
  edge?: boolean;
}

export interface PlaneLine {
  a: number;
  b: number;
  c: number;
  label: string;
}

interface Axis {
  label: string;
  min?: number;
  max?: number;
}

/** 坐标只有 0 和 1 时，落在同一个角上的点排成一个小方阵，免得叠在一起数不清。返回每个点偏开多少 */
function arrange(points: readonly PlanePoint[]): Map<string, [number, number]> {
  const groups = new Map<string, PlanePoint[]>();
  for (const p of points) groups.set(`${p.x},${p.y}`, [...(groups.get(`${p.x},${p.y}`) ?? []), p]);
  const out = new Map<string, [number, number]>();
  const step = 0.105;
  for (const group of groups.values()) {
    const cols = Math.ceil(Math.sqrt(group.length));
    const rows = Math.ceil(group.length / cols);
    group.forEach((p, k) => out.set(p.id, [((k % cols) - (cols - 1) / 2) * step, (Math.floor(k / cols) - (rows - 1) / 2) * step]));
  }
  return out;
}

/** 一条线和画图范围的两个交点；线不经过范围时返回 null */
function clip(line: PlaneLine, x0: number, x1: number, y0: number, y1: number): [number, number, number, number] | null {
  const { a, b, c } = line;
  const hits: [number, number][] = [];
  const add = (x: number, y: number) => {
    if (x >= x0 - 1e-9 && x <= x1 + 1e-9 && y >= y0 - 1e-9 && y <= y1 + 1e-9 && !hits.some((h) => Math.abs(h[0] - x) < 1e-6 && Math.abs(h[1] - y) < 1e-6)) hits.push([x, y]);
  };
  if (b !== 0) {
    add(x0, -(a * x0 + c) / b);
    add(x1, -(a * x1 + c) / b);
  }
  if (a !== 0) {
    add(-(b * y0 + c) / a, y0);
    add(-(b * y1 + c) / a, y1);
  }
  return hits.length >= 2 ? [hits[0][0], hits[0][1], hits[1][0], hits[1][1]] : null;
}

export function Plane({
  points,
  lines,
  x,
  y,
  view,
  discrete,
  summary,
  selected,
  onSelect,
}: {
  points: readonly PlanePoint[];
  lines: readonly PlaneLine[];
  x: Axis;
  y: Axis;
  /** 写在图的 data-view 上，供自动测试区分 */
  view: string;
  /** 两个坐标都只有 0 和 1：点在四个角上摊开 */
  discrete?: boolean;
  summary: string;
  /** 正在看的零件的编号 */
  selected?: string | null;
  /** 给了它，点一个零件就选中它；再点一下取消 */
  onSelect?(id: string | null): void;
}) {
  const W = 420;
  const H = 340;
  const M = { left: 40, right: 12, top: 12, bottom: 38 };
  const span = (values: number[], axis: Axis): [number, number] => {
    if (discrete) return [-0.5, 1.5];
    if (axis.min !== undefined && axis.max !== undefined) return [axis.min, axis.max];
    const lo = Math.min(...values, 0);
    const hi = Math.max(...values, 1);
    const pad = (hi - lo) * 0.08 || 1;
    return [lo - pad, hi + pad];
  };
  const [x0, x1] = span(points.map((p) => p.x), x);
  const [y0, y1] = span(points.map((p) => p.y), y);
  const sx = (v: number) => M.left + ((v - x0) / (x1 - x0)) * (W - M.left - M.right);
  const sy = (v: number) => H - M.bottom - ((v - y0) / (y1 - y0)) * (H - M.top - M.bottom);
  const ticks = (lo: number, hi: number) => (discrete ? [0, 1] : [0, 1, 2, 3, 4].map((i) => lo + ((hi - lo) * i) / 4));
  const fmt = (v: number) => String(Math.round(v * 10) / 10);
  const offsets = discrete ? arrange(points) : null;
  const place = (p: PlanePoint): [number, number] => {
    const [dx, dy] = offsets?.get(p.id) ?? [0, 0];
    return [sx(p.x + dx), sy(p.y + dy)];
  };

  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block w-full" shapeRendering="crispEdges" data-scatter data-view={view}>
        <rect x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} fill="none" stroke="var(--color-axis)" strokeWidth={1} />
        {ticks(y0, y1).map((t) => (
          <line key={`g${t}`} x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} stroke="var(--grid, var(--color-hairline))" strokeWidth={1} />
        ))}
        {ticks(x0, x1).map((t) => (
          <text key={`x${t}`} x={sx(t)} y={H - M.bottom + 13} textAnchor="middle" fontSize={10} fill="var(--color-ink-3)" className="tabular">
            {fmt(t)}
          </text>
        ))}
        {ticks(y0, y1).map((t) => (
          <text key={`y${t}`} x={M.left - 5} y={sy(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-ink-3)" className="tabular">
            {fmt(t)}
          </text>
        ))}
        <text x={(M.left + W - M.right) / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
          {x.label}
        </text>
        <text transform={`translate(12 ${(M.top + H - M.bottom) / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
          {y.label}
        </text>
        {/* 合格的先画，不合格的画在上面 */}
        {[true, false].flatMap((ok) =>
          points
            .filter((p) => p.ok === ok)
            .map((p) => {
              const [cx, cy] = place(p);
              return (
                <g
                  key={p.id}
                  data-point={p.id}
                  data-ok={p.ok}
                  data-wrong={!!p.wrong}
                  data-review={!!p.review}
                  data-selected={p.id === selected}
                  onClick={onSelect ? () => onSelect(p.id === selected ? null : p.id) : undefined}
                  style={onSelect ? { cursor: 'pointer' } : undefined}
                >
                  {/* 好点中：零件周围一圈看不见的地方也算 */}
                  {onSelect && <rect x={cx - 9} y={cy - 9} width={18} height={18} fill="transparent" />}
                  {p.id === selected && (
                    <>
                      <rect x={cx - 11} y={cy - 11} width={22} height={22} fill="none" stroke={INK} strokeWidth={5} />
                      <rect x={cx - 11} y={cy - 11} width={22} height={22} fill="none" stroke={PICK} strokeWidth={2.5} />
                    </>
                  )}
                  <path d={p.ok ? discPath(cx, cy) : triPath(cx, cy)} fill={p.ok ? GOOD : BAD} stroke={PAPER} strokeWidth={2} paintOrder="stroke" />
                  {p.wrong && <rect x={cx - 8.5} y={cy - 8.5} width={17} height={17} fill="none" stroke={INK} strokeWidth={2} />}
                  {p.review && <rect x={cx - 8.5} y={cy - 8.5} width={17} height={17} fill="none" stroke={INK} strokeWidth={1.5} strokeDasharray="3 3" />}
                </g>
              );
            }),
        )}
        {lines.map((line, i) => {
          const seg = clip(line, x0, x1, y0, y1);
          if (!seg) return null;
          return (
            <g key={i} data-line={i}>
              <line x1={sx(seg[0])} y1={sy(seg[1])} x2={sx(seg[2])} y2={sy(seg[3])} stroke={INK} strokeWidth={2.5} strokeDasharray={i === 1 ? '8 5' : undefined} shapeRendering="geometricPrecision" />
              <text
                x={Math.min(W - M.right - 5, Math.max(M.left + 5, sx(seg[2])))}
                y={Math.min(H - M.bottom - 5, Math.max(M.top + 13, sy(seg[3]) - 5))}
                textAnchor="end"
                fontSize={11}
                fontWeight={700}
                fill={INK}
                stroke={PAPER}
                strokeWidth={3}
                paintOrder="stroke"
              >
                {line.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ul className="plot-legend" aria-label="图例">
          <li>
            <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
              <path d={discPath(6, 6)} fill={GOOD} />
            </svg>
            合格件
          </li>
          <li>
            <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
              <path d={triPath(6, 6)} fill={BAD} />
            </svg>
            不合格件
          </li>
          <li>
            <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
              <rect x={1} y={1} width={10} height={10} fill="none" stroke={INK} strokeWidth={2} />
            </svg>
            套黑框：判错了
          </li>
          <li>
            <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
              <rect x={1} y={1} width={10} height={10} fill="none" stroke={INK} strokeWidth={1.5} strokeDasharray="3 3" />
            </svg>
            套虚线框：送复核
          </li>
          {onSelect && (
            <li>
              <svg viewBox="0 0 12 12" className="plot-key" style={{ width: '0.75rem', height: '0.75rem' }} aria-hidden shapeRendering="crispEdges">
                <rect x={1.5} y={1.5} width={9} height={9} fill={PICK} stroke={INK} strokeWidth={1.5} />
              </svg>
              黄色粗框：正在看的零件
            </li>
          )}
        </ul>
        <p className="sheet-note mt-1" data-plane-summary>
          {summary}
        </p>
      </figcaption>
    </figure>
  );
}
