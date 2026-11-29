import { DEFECT_CLASSES, DEFECT_NAMES, type ClassMatrix, type Learned } from '../../core';

/**
 * 视觉工位墙上的三张纸：学习机的损失曲线、阈值—误检漏检图、混淆矩阵。
 * 图都只有一根纵轴；两个系列除了颜色还各有各的形状和图例；每张图的数字另有一张表读得到。
 * 颜色用的是全站验过的两种系列色（--color-series-1、--color-series-2），不另配。
 */

const INK = '#1a1c2c';
const W = 320;
const H = 170;
const M = { top: 12, right: 12, bottom: 30, left: 34 };
const plotW = W - M.left - M.right;
const plotH = H - M.top - M.bottom;

function ticksOf(top: number, count = 4): number[] {
  const raw = top / count;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const unit = raw / pow;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
  const out: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += step) out.push(Math.round(t * 1000) / 1000);
  return out;
}

// ---------- 学习机：损失一轮一轮降下去 ----------

/** shown：已经放到第几个记录点（从 1 数）。曲线只画到这里 */
export function LossCurve({ learned, shown }: { learned: Learned; shown: number }) {
  const curve = learned.curve;
  const count = Math.max(1, Math.min(curve.length, shown));
  const seen = curve.slice(0, count);
  const now = seen[seen.length - 1];
  const done = count === curve.length;
  const lastEpoch = curve[curve.length - 1].epoch;
  const top = Math.max(...curve.map((p) => p.loss)) * 1.08 || 1;
  const x = (epoch: number) => M.left + (epoch / lastEpoch) * plotW;
  const y = (loss: number) => M.top + plotH - (loss / top) * plotH;
  const nowText = done ? `学完了：损失 ${now.loss}，试产批判错 ${now.errors} 张。` : `第 ${now.epoch} 轮：损失 ${now.loss}，试产批判错 ${now.errors} 张。`;
  return (
    <figure className="sheet vision-chart" data-loss-curve data-shown={count} data-total={curve.length}>
      <figcaption className="sheet-note mb-1">学习机的损失：每学一轮，九个数挪一小步，损失往下降</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`损失曲线，已经画到第 ${count} 个记录点，共 ${curve.length} 个。${nowText}`} className="vision-plot">
        {ticksOf(top).map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} stroke="var(--color-hairline)" strokeWidth={1} />
            <text x={M.left - 4} y={y(t) + 3} textAnchor="end" fontSize={9} fill="var(--color-ink-2)" className="tabular">
              {t}
            </text>
          </g>
        ))}
        <line x1={M.left} x2={W - M.right} y1={M.top + plotH} y2={M.top + plotH} stroke={INK} strokeWidth={1} />
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={x(lastEpoch * f)} y={H - 16} textAnchor="middle" fontSize={9} fill="var(--color-ink-2)" className="tabular">
            {Math.round((lastEpoch - 1) * f)}
          </text>
        ))}
        <text x={M.left + plotW / 2} y={H - 3} textAnchor="middle" fontSize={9} fill="var(--color-ink-2)">
          学了几轮
        </text>
        <polyline points={seen.map((p) => `${x(p.epoch)},${y(p.loss)}`).join(' ')} fill="none" stroke="var(--color-series-1)" strokeWidth={2} />
        {seen.map((p, i) => (
          <rect key={p.epoch} x={x(p.epoch) - (i === seen.length - 1 ? 4 : 2)} y={y(p.loss) - (i === seen.length - 1 ? 4 : 2)} width={i === seen.length - 1 ? 8 : 4} height={i === seen.length - 1 ? 8 : 4} fill="var(--color-series-1)" stroke="#fffdf4" strokeWidth={1} data-curve-point={p.epoch}>
            <title>{`第 ${p.epoch} 轮：损失 ${p.loss}，判错 ${p.errors} 张`}</title>
          </rect>
        ))}
        <text x={Math.min(x(now.epoch) + 8, W - M.right - 34)} y={Math.max(y(now.loss) - 6, M.top + 8)} fontSize={10} fontWeight={700} fill={INK} className="tabular">
          {now.loss}
        </text>
      </svg>
      <p className="sheet-note tabular mt-1" data-loss-now>
        {nowText}
      </p>
      <table className="sr-only">
        <caption>损失曲线上已经画出来的点</caption>
        <thead>
          <tr>
            <th>第几轮</th>
            <th>损失</th>
            <th>试产批判错（张）</th>
          </tr>
        </thead>
        <tbody>
          {seen.map((p) => (
            <tr key={p.epoch}>
              <td>{p.epoch}</td>
              <td>{p.loss}</td>
              <td>{p.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

// ---------- 第 4 关：阈值—误检、漏检 ----------

export interface TriedPoint {
  threshold: number;
  missed: number;
  falseAlarm: number;
}

/**
 * 学生试过的每个阈值一对点：误检几张（方块）、漏检几张（三角）。试得多了连成两条线。
 * 下面的表是同一份数，多一列“按这张订单的价钱，代价是多少”。
 */
export function TradeoffChart({
  points,
  range,
  current,
  prices,
  count,
}: {
  points: readonly TriedPoint[];
  range: { min: number; max: number };
  /** 旋钮现在拧在哪个阈值上 */
  current: number;
  prices: { missed: number; falseAlarm: number };
  /** 试产批一共几张：纵轴最少画到这么高的三分之一 */
  count: number;
}) {
  const sorted = [...points].sort((a, b) => a.threshold - b.threshold);
  const top = Math.max(Math.ceil(count / 3), ...sorted.map((p) => Math.max(p.missed, p.falseAlarm))) + 1;
  const x = (t: number) => M.left + ((t - range.min) / (range.max - range.min || 1)) * plotW;
  const y = (v: number) => M.top + plotH - (v / top) * plotH;
  const cost = (p: TriedPoint) => p.missed * prices.missed + p.falseAlarm * prices.falseAlarm;
  const least = sorted.length > 0 ? Math.min(...sorted.map(cost)) : null;
  const series = [
    { key: 'falseAlarm' as const, name: '误检', color: 'var(--color-series-1)' },
    { key: 'missed' as const, name: '漏检', color: 'var(--color-series-2)' },
  ];
  const mark = (key: 'falseAlarm' | 'missed', cx: number, cy: number, color: string) =>
    key === 'falseAlarm' ? <rect x={cx - 4} y={cy - 4} width={8} height={8} fill={color} stroke="#fffdf4" strokeWidth={1.5} /> : <path d={`M${cx} ${cy - 5.5}L${cx + 5.5} ${cy + 4.5}H${cx - 5.5}Z`} fill={color} stroke="#fffdf4" strokeWidth={1.5} />;
  const lastPoint = sorted[sorted.length - 1];
  return (
    <figure className="sheet vision-chart" data-tradeoff data-points={sorted.length}>
      <figcaption className="sheet-note mb-1">墙上的图：每试产运行一个阈值，多一对点</figcaption>
      <p className="vision-legend" aria-hidden>
        {series.map((s) => (
          <span key={s.key}>
            <svg viewBox="0 0 12 12" width={12} height={12}>
              {mark(s.key, 6, 6, s.color)}
            </svg>
            {s.name}（张）
          </span>
        ))}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={sorted.length === 0 ? '阈值—误检、漏检图，还没有点。' : `阈值—误检、漏检图，已经试了 ${sorted.length} 个阈值。每个阈值的数字在下面的表里。`} className="vision-plot">
        {ticksOf(top).map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} stroke="var(--color-hairline)" strokeWidth={1} />
            <text x={M.left - 4} y={y(t) + 3} textAnchor="end" fontSize={9} fill="var(--color-ink-2)" className="tabular">
              {t}
            </text>
          </g>
        ))}
        <line x1={M.left} x2={W - M.right} y1={M.top + plotH} y2={M.top + plotH} stroke={INK} strokeWidth={1} />
        {Array.from({ length: Math.floor((range.max - range.min) / 4) + 1 }, (_, i) => range.min + i * 4).map((t) => (
          <text key={t} x={x(t)} y={H - 16} textAnchor="middle" fontSize={9} fill="var(--color-ink-2)" className="tabular">
            {t}
          </text>
        ))}
        <text x={M.left + plotW / 2} y={H - 3} textAnchor="middle" fontSize={9} fill="var(--color-ink-2)">
          阈值
        </text>
        {/* 旋钮现在的位置：一根虚线 */}
        <line x1={x(current)} x2={x(current)} y1={M.top} y2={M.top + plotH} stroke={INK} strokeWidth={1} strokeDasharray="3 3" />
        {series.map((s) => (
          <g key={s.key} data-series={s.key}>
            {sorted.length > 1 && <polyline points={sorted.map((p) => `${x(p.threshold)},${y(p[s.key])}`).join(' ')} fill="none" stroke={s.color} strokeWidth={2} />}
            {sorted.map((p) => (
              <g key={p.threshold} data-point={p.threshold} data-value={p[s.key]}>
                {mark(s.key, x(p.threshold), y(p[s.key]), s.color)}
                <title>{`阈值 ${p.threshold}：${s.name} ${p[s.key]} 张`}</title>
              </g>
            ))}
            {lastPoint && sorted.length > 1 && (
              <text x={Math.min(x(lastPoint.threshold) + 8, W - M.right - 22)} y={y(lastPoint[s.key]) + (s.key === 'missed' ? -7 : 12)} fontSize={10} fontWeight={700} fill={INK}>
                {s.name}
              </text>
            )}
          </g>
        ))}
      </svg>
      {sorted.length === 0 ? (
        <p className="sheet-note mt-1">还没有点。调一个阈值，点“试产运行”。</p>
      ) : (
        <table className="sheet-table tabular mt-1 w-full text-xs" data-tried>
          <thead>
            <tr>
              <th scope="col">阈值</th>
              <th scope="col">误检</th>
              <th scope="col">漏检</th>
              <th scope="col">这张订单上的代价</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.threshold} className={p.threshold === current ? 'is-chosen' : ''} data-tried-threshold={p.threshold} data-missed={p.missed} data-false-alarm={p.falseAlarm} data-cost={cost(p)}>
                <th scope="row">
                  {p.threshold}
                  {p.threshold === current ? '（现在）' : ''}
                </th>
                <td>{p.falseAlarm} 张</td>
                <td>{p.missed} 张</td>
                <td>
                  {cost(p)} 元{cost(p) === least && sorted.length > 1 ? '（试过的里面最少）' : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}

// ---------- 第 5 关：混淆矩阵 ----------

/** 每一行是实际的类别，每一列是判成的类别。对角线上是判对的 */
export function ConfusionTable({ matrix, batchName }: { matrix: ClassMatrix; batchName: string }) {
  return (
    <figure className="sheet vision-chart" data-confusion>
      <figcaption className="sheet-note mb-1">混淆矩阵（{batchName}）：每一行是实际的类别，每一列是判成的类别</figcaption>
      <table className="confusion tabular">
        <thead>
          <tr>
            <th scope="col">实际 ＼ 判成</th>
            {DEFECT_CLASSES.map((c) => (
              <th key={c} scope="col">
                {DEFECT_NAMES[c]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DEFECT_CLASSES.map((truth, r) => (
            <tr key={truth}>
              <th scope="row">{DEFECT_NAMES[truth]}</th>
              {DEFECT_CLASSES.map((pred, c) => {
                const value = matrix[r]?.[c] ?? 0;
                const right = r === c;
                return (
                  <td key={pred} className={right ? 'is-right' : value > 0 ? 'is-wrong' : ''} data-cell={`${truth}-${pred}`} data-value={value}>
                    {value}
                    {!right && value > 0 && <span className="confusion-flag"> 错</span>}
                    <span className="sr-only">
                      张：实际是{DEFECT_NAMES[truth]}，判成{DEFECT_NAMES[pred]}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="sheet-note mt-1">斜着的一排（粗框）是判对的。别的格子里有数，就是“把这一行的错当成了这一列的”。</p>
    </figure>
  );
}
