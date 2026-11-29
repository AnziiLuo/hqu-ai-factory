import { useMemo, useState } from 'react';
import type { Trial } from '../level/store';

/**
 * 精细度曲线：学生每训练、运行一次，图上就多一个点。
 * 横轴是精细度，纵轴是判错的件数。两条线：试产批和抽检批。
 *
 * 形式上是“两个系列随一个有序量变化”，用折线。
 * 两个系列分别直接标注在线的末端，并配图例；数值可以在下面的表里看到。
 */

const W = 360;
const H = 190;
const M = { top: 14, right: 64, bottom: 34, left: 34 };
const DEPTHS = [1, 2, 3, 4, 5, 6, 7, 8];

const SERIES = [
  { key: 'train' as const, name: '试产批', color: 'var(--color-series-1)' },
  { key: 'val' as const, name: '抽检批', color: 'var(--color-series-2)' },
];

function niceMax(v: number): number {
  if (v <= 5) return 5;
  if (v <= 10) return 10;
  return Math.ceil(v / 10) * 10;
}

export function DepthCurve({
  trials,
  sensors,
  depth,
  names,
}: {
  trials: Trial[];
  /** 当前学习机前面的传感器组合；只画这一组的点 */
  sensors: string;
  /** 当前的精细度 */
  depth: number | null;
  names: { train: string; val: string };
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const mine = useMemo(() => trials.filter((t) => t.sensors === sensors), [trials, sensors]);
  const byDepth = useMemo(() => {
    const map = new Map<number, { train?: Trial; val?: Trial }>();
    for (const t of mine) map.set(t.depth, { ...map.get(t.depth), [t.batch]: t });
    return map;
  }, [mine]);

  const maxErrors = niceMax(Math.max(1, ...mine.map((t) => t.errors)));
  const x = (d: number) => M.left + ((d - 1) / (DEPTHS.length - 1)) * (W - M.left - M.right);
  const y = (e: number) => H - M.bottom - (e / maxErrors) * (H - M.top - M.bottom);
  const ticks = [0, maxErrors / 2, maxErrors];

  const points = (key: 'train' | 'val') =>
    DEPTHS.filter((d) => byDepth.get(d)?.[key]).map((d) => ({ d, e: byDepth.get(d)![key]!.errors }));

  const label = (key: 'train' | 'val') => (key === 'train' ? names.train : names.val);
  const tried = [...byDepth.keys()].sort((a, b) => a - b);
  const hovered = hover !== null ? byDepth.get(hover) : undefined;

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs text-ink-2">判错的件数随精细度的变化。每试一档，图上多一个点。</span>
        <button type="button" onClick={() => setTable((v) => !v)} className="shrink-0 text-xs text-accent-strong underline" aria-expanded={table}>
          {table ? '看图' : '看数据表'}
        </button>
      </figcaption>

      {table ? (
        <table className="tabular w-full text-xs">
          <thead>
            <tr className="text-left text-ink-2">
              <th className="py-0.5 font-normal">精细度</th>
              <th className="py-0.5 font-normal">{names.train}判错</th>
              <th className="py-0.5 font-normal">{names.val}判错</th>
            </tr>
          </thead>
          <tbody>
            {tried.length === 0 && (
              <tr>
                <td colSpan={3} className="py-1 text-ink-3">
                  还没有数据。训练学习机，再在抽检批上运行。
                </td>
              </tr>
            )}
            {tried.map((d) => (
              <tr key={d} className={`border-t border-hairline ${d === depth ? 'font-semibold' : ''}`}>
                <td className="py-0.5">{d}</td>
                <td className="py-0.5">{byDepth.get(d)?.train ? `${byDepth.get(d)!.train!.errors} 件` : '—'}</td>
                <td className="py-0.5">{byDepth.get(d)?.val ? `${byDepth.get(d)!.val!.errors} 件` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          {/* 图里有可以聚焦的竖带，所以整张图是一个组，每条竖带各自是一张带说明的小图 */}
          <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="精细度曲线：判错的件数随精细度的变化" className="block w-full" style={{ maxWidth: '30rem' }}>
            {/* 网格和坐标轴：细实线，退到后面 */}
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} stroke="var(--color-hairline)" strokeWidth={1} />
                <text x={M.left - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-ink-3)" className="tabular">
                  {t}
                </text>
              </g>
            ))}
            <line x1={M.left} x2={W - M.right} y1={y(0)} y2={y(0)} stroke="var(--color-axis)" strokeWidth={1} />
            {DEPTHS.map((d) => (
              <text
                key={d}
                x={x(d)}
                y={H - M.bottom + 14}
                textAnchor="middle"
                fontSize={10}
                fontWeight={d === depth ? 700 : 400}
                fill={d === depth ? 'var(--color-ink)' : 'var(--color-ink-3)'}
                className="tabular"
              >
                {d}
              </text>
            ))}
            <text x={(M.left + W - M.right) / 2} y={H - 4} textAnchor="middle" fontSize={10} fill="var(--color-ink-2)">
              精细度（最多几层闸门）
            </text>
            <text x={M.left - 24} y={M.top - 4} fontSize={10} fill="var(--color-ink-2)">
              判错（件）
            </text>

            {/* 当前精细度的位置 */}
            {depth !== null && <line x1={x(depth)} x2={x(depth)} y1={M.top} y2={y(0)} stroke="var(--color-axis)" strokeWidth={1} />}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={y(0)} stroke="var(--color-ink-3)" strokeWidth={1} />}

            {SERIES.map((s) => {
              const pts = points(s.key);
              if (pts.length === 0) return null;
              const last = pts[pts.length - 1];
              return (
                <g key={s.key}>
                  {pts.length > 1 && (
                    <polyline
                      points={pts.map((p) => `${x(p.d)},${y(p.e)}`).join(' ')}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}
                  {pts.map((p) => (
                    <circle key={p.d} cx={x(p.d)} cy={y(p.e)} r={4} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />
                  ))}
                  {/* 直接标注在线的末端：文字用正文颜色，旁边的线段表明是哪一条 */}
                  <line x1={x(last.d) + 8} x2={x(last.d) + 16} y1={y(last.e)} y2={y(last.e)} stroke={s.color} strokeWidth={2} />
                  <text x={x(last.d) + 19} y={y(last.e) + 3.5} fontSize={10.5} fill="var(--color-ink)">
                    {label(s.key)}
                  </text>
                </g>
              );
            })}

            {/* 悬停区域：每一档一条竖带，比点大得多 */}
            {DEPTHS.map((d) => (
              <rect
                key={d}
                x={x(d) - 16}
                y={M.top}
                width={32}
                height={H - M.top - M.bottom}
                fill="transparent"
                tabIndex={byDepth.has(d) ? 0 : -1}
                role={byDepth.has(d) ? 'img' : undefined}
                aria-hidden={byDepth.has(d) ? undefined : true}
                aria-label={
                  byDepth.has(d)
                    ? `精细度 ${d}：${names.train}判错 ${byDepth.get(d)?.train?.errors ?? '—'} 件，${names.val}判错 ${byDepth.get(d)?.val?.errors ?? '—'} 件`
                    : undefined
                }
                onPointerEnter={() => setHover(d)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(d)}
                onBlur={() => setHover(null)}
              />
            ))}
          </svg>

          {hover !== null && hovered && (
            <div
              role="status"
              className="pointer-events-none absolute top-1 rounded border border-hairline bg-surface px-2 py-1 text-xs shadow"
              style={{ left: `${Math.min(62, (x(hover) / W) * 100 + 3)}%` }}
            >
              <div className="text-ink-2">精细度 {hover}</div>
              {SERIES.map((s) => (
                <div key={s.key} className="flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-3" style={{ background: s.color }} />
                  <span className="tabular font-semibold">{hovered[s.key] ? `${hovered[s.key]!.errors} 件` : '—'}</span>
                  <span className="text-ink-2">{label(s.key)}</span>
                </div>
              ))}
            </div>
          )}

          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-ink-2" aria-label="图例">
            {SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4" style={{ background: s.color }} />
                {label(s.key)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </figure>
  );
}
