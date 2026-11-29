import { BOWL_NOTE, cartAt, cartMoveText, cartText, type DescentBowl, type DescentStep } from '../../core';
import { sprite } from '../art/pixel';

/**
 * 能源站第 4 关的 U 形槽：一步一步校准的预估器，画成槽里的一辆小车。
 *
 * 这不是比喻：这一关的算法每走一步，离最好的位置（槽底）的距离正好乘以 (1 − 2×步长)，
 * “偏差平方的平均数”高出槽底的部分正好是这个距离的平方。所以横着画距离、竖着画高度，槽就是一条抛物线，
 * 小车每一步落在槽壁的哪里，都是内核算出来的（DescentStep 的 offset 和 mse、descentBowl 的槽底）。
 * 这里一个数也不算，只管把它们画到纸上。
 *
 * 出发的一侧画在左边，冲过槽底就到了右边。步长太大时小车越冲越高，会冲出这张图：这时图上说一声，数字照样写出来。
 * 图另有一句话的文字版（小车在哪一侧、离槽底多远、比槽底高多少），读屏软件读它。
 */

const W = 760;
const H = 150;
const M = { top: 26, right: 18, bottom: 26, left: 18 };
const INK = '#1a1c2c';
const CART_PX = 2.5;

const fmt = (v: number) => String(Math.round(v * 10) / 10);

export function Bowl({ path, bowl }: { path: readonly DescentStep[]; bowl: DescentBowl }) {
  const now = path[path.length - 1];
  const before = path.length > 1 ? path[path.length - 2] : null;
  if (!now) return null;

  // 画面横着能放下的距离：出发时离槽底多远，再宽出一半。出发时就在槽底的话随便取一个数
  const reach = Math.abs(path[0].offset) * 1.5 || 1;
  const top = reach * reach;
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const mid = M.left + plotW / 2;
  const base = M.top + plotH;
  /** 出发的一侧（正的）画在左边 */
  const sx = (offset: number) => mid - (offset / reach) * (plotW / 2);
  const sy = (height: number) => base - (Math.min(height, top) / top) * plotH;

  // 槽壁：一格一格的台阶，和车间里别的像素图一个样子
  const STEP = 8;
  let wall = `M${M.left} ${M.top}`;
  for (let x = M.left; x < W - M.right; x += STEP) {
    const centre = x + STEP / 2;
    const offset = ((mid - centre) / (plotW / 2)) * reach;
    wall += `V${Math.round(sy(offset * offset))}h${STEP}`;
  }
  wall += `V${M.top}`;
  const body = `${wall}V${H - 6}H${M.left}Z`;

  const cart = cartAt(now, bowl);
  const off = Math.abs(cart.offset) > reach ? (cart.offset > 0 ? 'left' : 'right') : null;
  const side = Math.abs(cart.offset) < 0.05 ? 'bottom' : cart.offset > 0 ? 'start' : 'far';
  const art = sprite('power:cart');
  const cartW = art.w * CART_PX;
  const cartH = art.h * CART_PX;
  const text = cartText(now, bowl);
  const move = before ? cartMoveText(before, now) : '';
  /** 走过的位置：留一个小方块。冲出画面的不画 */
  const trail = path.slice(0, -1).filter((p) => Math.abs(p.offset) <= reach);

  return (
    <figure className="bowl plot-paper" data-bowl data-cart-step={now.step} data-cart-offset={cart.offset} data-cart-height={cart.height} data-cart-side={side} data-cart-off={off ?? undefined}>
      <figcaption className="bowl-head">
        <strong>U 形槽：小车就是预估器现在的位置</strong>
        <span>槽底是偏差最小的位置。小车离槽底越远，站得越高。</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`U 形槽。${text}`} className="block w-full" shapeRendering="crispEdges">
        <path d={body} fill="#c7d2dc" />
        <path d={wall} fill="none" stroke={INK} strokeWidth={2.5} />
        {/* 槽底的记号 */}
        <line x1={mid} x2={mid} y1={base + 2} y2={base + 9} stroke={INK} strokeWidth={2} />
        <text x={mid} y={H - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0b0b0b">
          槽底：偏差最小
        </text>
        <text x={M.left + 4} y={H - 6} fontSize={11} fill="#0b0b0b">
          ← 出发的这一侧
        </text>
        <text x={W - M.right - 4} y={H - 6} textAnchor="end" fontSize={11} fill="#0b0b0b">
          槽底的对面 →
        </text>
        <text x={mid} y={14} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
          越往上，偏差平方的平均数越大
        </text>

        {trail.map((p) => (
          <rect key={p.step} x={sx(p.offset) - 3} y={sy(cartAt(p, bowl).height) - 8} width={6} height={6} fill="var(--paper)" stroke={INK} strokeWidth={1.5} data-trail={p.step} />
        ))}

        {off ? (
          <text x={off === 'left' ? M.left + 34 : W - M.right - 34} y={M.top + 30} textAnchor={off === 'left' ? 'start' : 'end'} fontSize={12} fontWeight={700} fill={INK} stroke="var(--paper)" strokeWidth={5} paintOrder="stroke" data-cart-out={off}>
            {off === 'left' ? '↖' : '↗'} 小车冲出这张图了：离槽底 {fmt(Math.abs(cart.offset))}，比槽底高 {fmt(cart.height)}
          </text>
        ) : (
          <g className="bowl-cart" style={{ transform: `translate(${sx(cart.offset) - cartW / 2}px, ${sy(cart.height) - cartH - 1}px)` }} data-cart>
            <g transform={`scale(${CART_PX})`}>
              {art.paths.map((p) => (
                <path key={p.fill} d={p.d} fill={p.fill} />
              ))}
            </g>
          </g>
        )}
      </svg>
      <p className="bowl-line tabular" data-bowl-line>
        {text}
        {move ? ` ${move}` : ''}
      </p>
      <p className="bowl-note">{BOWL_NOTE}</p>
    </figure>
  );
}
