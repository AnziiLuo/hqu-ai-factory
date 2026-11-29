/**
 * 零件的图形。
 * - 合格：一个钢圈（轴承）。缺陷：钢圈上多一道裂纹，底色也不同。好坏不只靠颜色区分。
 * - 托盘：灰托盘画成实心条，蓝托盘画成空心条。两种托盘不只靠颜色区分。
 * - truth 为 null 时表示还不知道好坏（零件还在传送带上）。
 */
export function PartShape({
  x = 0,
  y = 0,
  truth,
  tray,
  r = 7,
}: {
  x?: number;
  y?: number;
  truth: 0 | 1 | null;
  tray?: string | null;
  r?: number;
}) {
  const bad = truth === 1;
  // 轴承：一个有厚度的钢圈。厚度画在下面，大一点的时候再画出滚珠
  const t = r * 0.2;
  const edge = bad ? 'var(--color-critical)' : 'var(--color-steel-dark)';
  return (
    <g transform={`translate(${x} ${y})`}>
      {tray === '灰' && <rect x={-r - 1} y={r + t + 1.5} width={2 * r + 2} height={4} rx={1} fill="var(--color-tray-gray)" />}
      {tray === '蓝' && (
        <rect
          x={-r - 0.25}
          y={r + t + 2.25}
          width={2 * r + 0.5}
          height={2.5}
          rx={1}
          fill="var(--color-surface)"
          stroke="var(--color-accent)"
          strokeWidth={1.5}
        />
      )}
      <circle cy={t} r={r} fill={edge} />
      <circle r={r} fill={bad ? 'var(--color-critical-soft)' : 'var(--color-steel-light)'} stroke={edge} strokeWidth={Math.max(1.2, r * 0.14)} />
      {r >= 9 &&
        [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <circle key={i} cx={r * 0.66 * Math.cos((i * Math.PI) / 4)} cy={r * 0.66 * Math.sin((i * Math.PI) / 4)} r={r * 0.11} fill={bad ? 'var(--color-critical)' : 'var(--color-steel)'} />
        ))}
      <circle r={r * 0.38} fill="var(--color-surface)" stroke={edge} strokeWidth={Math.max(1, r * 0.12)} />
      {bad && (
        <path
          d={`M${-r * 0.75} ${-r * 0.7} L${-r * 0.1} ${-r * 0.15} L${-r * 0.35} ${r * 0.2} L${r * 0.7} ${r * 0.75}`}
          fill="none"
          stroke="var(--color-critical)"
          strokeWidth={Math.max(1.7, r * 0.16)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </g>
  );
}

/** 单独使用的零件图标 */
export function PartGlyph({ truth, tray, size = 22 }: { truth: 0 | 1 | null; tray?: string | null; size?: number }) {
  return (
    <svg width={size} height={size * 1.2} viewBox="-11 -10 22 26.4" aria-hidden className="shrink-0">
      <PartShape truth={truth} tray={tray} />
    </svg>
  );
}
