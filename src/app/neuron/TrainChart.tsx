import type { TrainFrame } from '../../core';

/**
 * 训练过程的损失曲线：横轴是训练了几轮，纵轴是试产批上的平均损失。画在纸上，和散点图是一个样子。
 * 只画到现在放到的那一帧；整条线随着回放一点一点长出来。数字都是内核算好的各帧（NeuronResult.training.frames）。
 */

const INK = '#1a1c2c';
const LINE = 'var(--color-series-1)';

export function TrainChart({ frames, upto, maxEpochs }: { frames: readonly TrainFrame[]; /** 画到第几帧 */ upto: number; maxEpochs: number }) {
  // 这张图贴在右边那一栏里，地方窄：画布小一些，字才不会缩得看不清
  const W = 300;
  const H = 170;
  const M = { left: 40, right: 14, top: 10, bottom: 34 };
  const seen = frames.slice(0, upto + 1);
  const last = seen[seen.length - 1];
  // 纵轴的范围按已经训练出来的整段定，回放时不跟着变
  const top = Math.max(0.05, ...frames.map((f) => f.loss)) * 1.1;
  const sx = (epoch: number) => M.left + (epoch / maxEpochs) * (W - M.left - M.right);
  const sy = (loss: number) => H - M.bottom - (loss / top) * (H - M.top - M.bottom);
  const ticksX = [0, 1, 2].map((i) => (maxEpochs * i) / 2);
  const ticksY = [0, 1, 2].map((i) => (top * i) / 2);
  const summary = last ? `训练了 ${last.epoch} 轮（最多 ${maxEpochs} 轮）：损失 ${last.loss}，试产批上判错 ${last.errors} 件。` : '还没有训练。';

  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`损失曲线。${summary}`} className="block w-full" shapeRendering="crispEdges" data-loss-chart data-epoch={last?.epoch ?? 0} data-loss={last?.loss ?? ''} data-errors={last?.errors ?? ''} data-frames={seen.length}>
        <rect x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} fill="none" stroke="var(--color-axis)" strokeWidth={1} />
        {ticksY.map((t) => (
          <g key={`y${t}`}>
            <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} stroke="var(--grid, var(--color-hairline))" strokeWidth={1} />
            <text x={M.left - 5} y={sy(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-ink-3)" className="tabular">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        {ticksX.map((t) => (
          <text key={`x${t}`} x={sx(t)} y={H - M.bottom + 13} textAnchor="middle" fontSize={10} fill="var(--color-ink-3)" className="tabular">
            {t}
          </text>
        ))}
        <text x={(M.left + W - M.right) / 2} y={H - 5} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
          训练了几轮
        </text>
        <text transform={`translate(11 ${(M.top + H - M.bottom) / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--color-ink-2)">
          损失
        </text>
        {seen.length > 1 && <polyline points={seen.map((f) => `${sx(f.epoch)},${sy(f.loss)}`).join(' ')} fill="none" stroke={LINE} strokeWidth={2.5} shapeRendering="geometricPrecision" />}
        {last && <rect x={sx(last.epoch) - 4} y={sy(last.loss) - 4} width={8} height={8} fill={LINE} stroke={INK} strokeWidth={1.5} />}
      </svg>
      <figcaption className="sheet-note mt-1 tabular" data-train-summary>
        {summary}
      </figcaption>
    </figure>
  );
}
