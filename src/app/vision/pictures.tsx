import type { KeyboardEvent } from 'react';
import { MAP, SIZE, type Box, type WindowDetail } from '../../core';

/**
 * 视觉工位的几种小图：缩略图、带数字的像素图、带数字的特征图，和探头的九个数拼成的小图标。
 * 像素越亮，格子越白；特征图上数越大，格子的颜色越深。图本身对读屏软件只给一句概括，要紧的数字在旁边的文字里另有一份。
 *
 * 像素图上可以有一个 3×3 的框：探头现在盖着哪九个像素。鼠标点一个像素，框挪到以它为中心的位置；
 * 键盘聚焦到图上，用方向键一格一格挪。特征图上对应的那一格同时标出来。
 */

const gray = (value: number, max: number): string => {
  const level = Math.round(Math.min(1, Math.max(0, value / (max || 1))) * 235) + 10;
  return `rgb(${level} ${level} ${level})`;
};

/** 缩略图：只画明暗，不写数字 */
export function Thumb({ px, max }: { px: readonly number[]; max: number }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden shapeRendering="crispEdges" className="thumb">
      {px.map((v, i) => (
        <rect key={i} x={i % SIZE} y={Math.floor(i / SIZE)} width={1} height={1} fill={gray(v, max)} />
      ))}
    </svg>
  );
}

const CELL = 22;
const short = (v: number): string => (Number.isInteger(v) ? String(v) : Math.abs(v) >= 10 ? String(Math.round(v)) : v.toFixed(1));

/** 特征图上的第几格，写成“第几行第几列”（按探头中心所在的像素数，从 1 数） */
export function cellName(at: number): string {
  return `第 ${Math.floor(at / MAP) + 2} 行第 ${(at % MAP) + 2} 列`;
}

const clampCell = (v: number) => Math.min(MAP - 1, Math.max(0, v));

/**
 * 像素图：每个格子里写着亮度。boxes 是要画在上面的矩形（真实的区域画虚线，框出来的画实线）。
 * frame 是探头的框现在在特征图的第几格（框盖住的是这一格右下方的 3×3 个像素）；给了 onFrame 就可以挪。
 */
export function PixelGrid({
  px,
  max,
  boxes,
  summary,
  frame,
  onFrame,
}: {
  px: readonly number[];
  max: number;
  boxes?: { box: Box; kind: 'truth' | 'found' }[];
  summary: string;
  frame?: number | null;
  onFrame?(at: number): void;
}) {
  const side = SIZE * CELL;
  const fx = frame == null ? 0 : frame % MAP;
  const fy = frame == null ? 0 : Math.floor(frame / MAP);
  const art = (
    <svg viewBox={`0 0 ${side} ${side}`} role="img" aria-label={summary} className="grid-art" shapeRendering="crispEdges" data-pixels>
      {px.map((v, i) => {
        const x = (i % SIZE) * CELL;
        const y = Math.floor(i / SIZE) * CELL;
        const light = v / (max || 1) > 0.55;
        return (
          <g key={i} onClick={onFrame ? () => onFrame(clampCell(Math.floor(i / SIZE) - 1) * MAP + clampCell((i % SIZE) - 1)) : undefined} data-pixel={i}>
            <rect x={x} y={y} width={CELL} height={CELL} fill={gray(v, max)} stroke="rgb(90 90 90)" strokeWidth={0.5} />
            <text x={x + CELL / 2} y={y + CELL / 2 + 3.2} textAnchor="middle" fontSize={9} fill={light ? '#111' : '#f4f4f4'} className="tabular">
              {short(v)}
            </text>
          </g>
        );
      })}
      {boxes?.map(({ box, kind }) => (
        <rect
          key={kind}
          x={box[0] * CELL + 1.5}
          y={box[1] * CELL + 1.5}
          width={(box[2] - box[0] + 1) * CELL - 3}
          height={(box[3] - box[1] + 1) * CELL - 3}
          fill="none"
          stroke={kind === 'truth' ? '#ffcd75' : '#41a6f6'}
          strokeWidth={kind === 'truth' ? 2.5 : 3.5}
          strokeDasharray={kind === 'truth' ? '6 4' : undefined}
          data-box={kind}
          pointerEvents="none"
        />
      ))}
      {frame != null && (
        // 探头的框：外面一圈深色、里面一圈橙色，压在亮的暗的像素上都看得清
        <g pointerEvents="none" data-frame-box>
          <rect x={fx * CELL} y={fy * CELL} width={3 * CELL} height={3 * CELL} fill="none" stroke="#1a1c2c" strokeWidth={5} />
          <rect x={fx * CELL} y={fy * CELL} width={3 * CELL} height={3 * CELL} fill="none" stroke="#ef7d57" strokeWidth={2.5} />
        </g>
      )}
    </svg>
  );
  if (!onFrame || frame == null) return art;

  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    onFrame(clampCell(fy + step[1]) * MAP + clampCell(fx + step[0]));
  };
  return (
    <div className="frame-pad" tabIndex={0} role="group" aria-label={`探头的框，现在在${cellName(frame)}。用方向键挪动，或者点图上的一个像素。`} onKeyDown={onKey} data-frame={frame}>
      {art}
    </div>
  );
}

/**
 * 特征图：探头在每个位置上算出来的数。lit 是要圈出来的格子（最亮的一格，或者够亮的那些）。
 * 它比像素图小一圈：探头的中心到不了最外面一圈像素。为了和像素图对得上位置，四周留出一格的空。
 * upto：只亮到第几格（“扫一遍”时用），后面的格子还空着。frame：探头的框现在算的是哪一格。
 */
export function FeatureGrid({
  map,
  lit,
  summary,
  upto = map.length,
  frame,
  onFrame,
}: {
  map: readonly number[];
  lit: ReadonlySet<number>;
  summary: string;
  upto?: number;
  frame?: number | null;
  onFrame?(at: number): void;
}) {
  const side = SIZE * CELL;
  const top = Math.max(1, ...map);
  const spot = (i: number) => ({ x: ((i % MAP) + 1) * CELL, y: (Math.floor(i / MAP) + 1) * CELL });
  return (
    <svg viewBox={`0 0 ${side} ${side}`} role="img" aria-label={summary} className="grid-art" shapeRendering="crispEdges" data-feature-map data-upto={upto}>
      <rect x={0} y={0} width={side} height={side} fill="var(--color-sunken)" />
      {map.map((v, i) => {
        const { x, y } = spot(i);
        const shown = i < upto;
        const strength = Math.max(0, v) / top;
        return (
          <g key={i} data-cell={i} data-lit={shown && lit.has(i)} data-shown={shown} onClick={onFrame ? () => onFrame(i) : undefined}>
            <rect x={x} y={y} width={CELL} height={CELL} fill="#fffdf4" />
            {shown ? (
              <>
                <rect x={x} y={y} width={CELL} height={CELL} fill="var(--color-accent)" fillOpacity={strength * 0.9} stroke="var(--color-hairline)" strokeWidth={0.5} />
                <text x={x + CELL / 2} y={y + CELL / 2 + 3.2} textAnchor="middle" fontSize={8.5} fill={strength > 0.45 ? '#fff' : 'var(--color-ink-2)'} className="tabular">
                  {short(v)}
                </text>
              </>
            ) : (
              <rect x={x} y={y} width={CELL} height={CELL} fill="none" stroke="var(--color-hairline)" strokeWidth={0.5} />
            )}
          </g>
        );
      })}
      {/* 圈出来的格子最后画：粗框压在旁边格子的上面，不被盖住 */}
      {[...lit]
        .filter((i) => i < upto)
        .map((i) => (
          <rect key={i} x={spot(i).x + 1} y={spot(i).y + 1} width={CELL - 2} height={CELL - 2} fill="none" stroke="#1a1c2c" strokeWidth={2.5} pointerEvents="none" />
        ))}
      {frame != null && <rect x={spot(frame).x - 1} y={spot(frame).y - 1} width={CELL + 2} height={CELL + 2} fill="none" stroke="#ef7d57" strokeWidth={2.5} strokeDasharray="5 3" pointerEvents="none" data-frame-cell={frame} />}
    </svg>
  );
}

const num = (v: number): string => (v < 0 ? `−${-v}` : String(v));

/**
 * 探头在一处的明细：九个像素各乘上探头里对应的数，九个乘积加起来，就是特征图上这一格的数。
 * 写成一张 3×3 的表，和探头、和框里的像素一格对一格。
 */
export function WindowSum({ detail, at, note }: { detail: WindowDetail; at: number; note?: string }) {
  return (
    <div className="window-sum" data-window={at} data-window-sum={detail.sum}>
      <p className="sheet-note mb-1">框在{cellName(at)}：九个像素 × 探头里的九个数</p>
      <table className="window-table tabular">
        <caption className="sr-only">每一格是：像素 × 探头里的数 = 乘积</caption>
        <tbody>
          {[0, 1, 2].map((r) => (
            <tr key={r}>
              {[0, 1, 2].map((c) => {
                const i = r * 3 + c;
                return (
                  <td key={c} data-product={detail.products[i]} className={detail.products[i] > 0 ? 'is-plus' : detail.products[i] < 0 ? 'is-minus' : ''}>
                    <span className="window-terms">
                      {num(detail.pixels[i])}×{num(detail.weights[i])}
                    </span>
                    <strong>{num(detail.products[i])}</strong>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="window-total tabular">
        九个乘积加起来：<strong data-sum>{num(detail.sum)}</strong>
        {note ? `，${note}` : ''}
      </p>
    </div>
  );
}

/** 现成的探头：九个数拼成的小图标。数越大格子越亮，数字也写在上面 */
export function KernelIcon({ kernel }: { kernel: readonly number[] }) {
  const top = Math.max(1, ...kernel.map((v) => Math.abs(v)));
  return (
    <svg viewBox="0 0 48 48" className="kernel-icon" aria-hidden shapeRendering="crispEdges">
      <rect width={48} height={48} fill="#1a1c2c" />
      {kernel.map((v, i) => {
        const x = 2 + (i % 3) * 15;
        const y = 2 + Math.floor(i / 3) * 15;
        return (
          <g key={i}>
            <rect x={x} y={y} width={14} height={14} fill={v > 0 ? '#ffcd75' : '#566c86'} fillOpacity={v > 0 ? 0.45 + (0.55 * v) / top : 1} />
            <text x={x + 7} y={y + 10.5} textAnchor="middle" fontSize={9} fontWeight={700} fill={v > 0 ? '#0b0b0b' : '#f4f4f4'}>
              {v < 0 ? `−${-v}` : v}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
