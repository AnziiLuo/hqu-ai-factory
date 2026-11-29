import type { PartRow, PartVerdict } from '../../core';
import { PixelPart, Sprite } from '../art/pixel';

/**
 * “装回生产线”：送检之后，验收批的零件一件一件从传送带上过来，过闸门，落进“放行”“拦下”（有复核时还有“送复核”）几只箱子。
 * 样子照着质检线画：一条传送带、一台闸门、几只箱子，都是 art/pixel.tsx 里现成的图；不共用质检线的代码。
 * 用按步走的回放（fx/playback.ts）：一件零件分三小步——上传送带、到闸门（灯亮或灯灭）、落箱。
 * 逐件的判定都是内核结果里的（NeuronResult.test.rows），这里不算。
 */

/** 一件零件分几小步 */
export const PART_TICKS = 3;

/** 回放放到第 pos 小步时：正在过第几件、它走到哪一小步、已经落箱的有几件 */
export function lineAt(pos: number, count: number): { index: number | null; phase: number; dropped: number } {
  if (pos >= count * PART_TICKS) return { index: null, phase: 0, dropped: count };
  const index = Math.floor(pos / PART_TICKS);
  const phase = pos % PART_TICKS;
  return { index, phase, dropped: index + (phase === PART_TICKS - 1 ? 1 : 0) };
}

const BINS: { verdict: PartVerdict; name: string; sprite: string }[] = [
  { verdict: 'pass', name: '放行', sprite: 'bin:ship' },
  { verdict: 'reject', name: '拦下', sprite: 'bin:scrap' },
  { verdict: 'review', name: '送复核', sprite: 'bin:review' },
];
const VERDICT_TEXT: Record<PartVerdict, string> = { pass: '放行了', reject: '拦下了', review: '送复核' };

/** 质检线的零件图里 1 是有缺陷的；拆机关的 ok 为 1 是合格 */
const truthOf = (row: PartRow): 0 | 1 => (row.ok === 1 ? 0 : 1);

export function ReturnLine({
  rows,
  pos,
  review,
  replaying,
}: {
  /** 验收批逐件的结果，按先后 */
  rows: readonly PartRow[];
  /** 放到第几小步；不在回放时给总步数 */
  pos: number;
  /** 这张订单有没有“送复核”的箱子 */
  review: boolean;
  replaying: boolean;
}) {
  const at = lineAt(pos, rows.length);
  const current = at.index !== null ? rows[at.index] : null;
  const dropped = rows.slice(0, at.dropped);
  const waiting = rows.length - (at.index ?? rows.length) - (current ? 1 : 0);
  const wrong = dropped.filter((r) => r.wrong);
  const bins = BINS.filter((b) => review || b.verdict !== 'review');
  // 闸门上的灯：零件到了闸门才亮出来
  const lamp = current && at.phase >= 1 ? (current.verdict === 'pass' ? 'on' : current.verdict === 'reject' ? 'off' : 'dim') : 'idle';
  const lampText = { on: '灯亮：放行', off: '灯灭：拦下', dim: '灯半亮：拿不准，送复核', idle: '等零件过来' }[lamp];

  return (
    <section className="nr-line px-panel" aria-label="生产线" data-return data-returned={at.dropped} data-total={rows.length} data-state={replaying ? 'running' : 'done'}>
      <h3 className="nr-line-title">
        生产线 <span className="tabular">{replaying ? `验收批第 ${Math.min(rows.length, (at.index ?? rows.length - 1) + 1)}/${rows.length} 件` : `上次送检：验收批 ${rows.length} 件都过完了`}</span>
      </h3>
      <div className="nr-line-row">
        {/* 传送带：还没过的排在左边，正在过的那一件走到闸门前、闸门上 */}
        <div className="nr-belt" aria-hidden>
          <span className="nr-belt-queue tabular">{waiting > 0 ? `还有 ${waiting} 件` : ''}</span>
          <span className="nr-belt-slot">{current && at.phase === 0 && <PixelPart truth={null} px={3} />}</span>
          <span className="nr-belt-gate">
            <Sprite name="gate" px={3} />
            <span className="nr-belt-on">{current && at.phase === 1 && <PixelPart truth={null} px={3} />}</span>
          </span>
          <span className={`nr-lamp is-${lamp === 'idle' ? 'off' : lamp}`} />
        </div>
        <p className="nr-line-now tabular" data-line-now>
          {current ? (
            <>
              <strong>{current.id}</strong>：孔径 {current.hole}，轴径 {current.shaft}。{at.phase >= 1 ? lampText : '正在过来'}
            </>
          ) : replaying ? (
            '准备开动……'
          ) : (
            '传送带上没有零件了。'
          )}
        </p>
      </div>
      <ul className="nr-bins">
        {bins.map((bin) => {
          const inside = dropped.filter((r) => r.verdict === bin.verdict);
          const bad = inside.filter((r) => r.wrong).length;
          return (
            <li key={bin.verdict} className="nr-bin" data-bin={bin.verdict} data-count={inside.length} data-wrong={bad}>
              <div className="nr-bin-head">
                <Sprite name={bin.sprite} px={3} />
                <p>
                  <strong>{bin.name}</strong>
                  <span className="tabular">
                    {inside.length} 件{bin.verdict !== 'review' && bad > 0 ? `，其中判错 ${bad} 件` : ''}
                  </span>
                </p>
              </div>
              {/* 箱子里的零件：落箱之后才看得出它本来合不合格；判错的套一个黑框，下面另有文字 */}
              <div className="nr-bin-parts" aria-hidden>
                {inside.map((r) => (
                  <span key={r.id} className={r.wrong ? 'nr-bin-part is-wrong' : 'nr-bin-part'}>
                    <PixelPart truth={truthOf(r)} px={2} />
                  </span>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="nr-line-note" data-line-wrong={wrong.length}>
        {wrong.length === 0
          ? replaying
            ? '到现在还没有判错的。'
            : '一件也没有判错。'
          : `判错的（箱子里套黑框的）：${wrong.map((r) => `${r.id}（${r.ok === 1 ? '合格' : '不合格'}，${VERDICT_TEXT[r.verdict]}）`).join('、')}`}
      </p>
    </section>
  );
}
