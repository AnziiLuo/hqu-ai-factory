import type { ReactNode } from 'react';
import {
  cardOutcome,
  gateText,
  OUTCOME_NAMES,
  OUTCOME_TEXT,
  pathText,
  spotsOnPath,
  tallyText,
  type Card as DeviceCard,
  type CardOutcome,
  type RepairLevel,
  type RepairResult,
  type RepairTask,
  type Rule,
} from '../../core';
import { Sprite } from '../art/pixel';
import { floorKind, type FloorAt } from './timeline';

/**
 * 诊断车间：把“今天这一批判得怎么样”摆成看得见的东西。
 *
 * 左边是排着队的体检卡，中间是诊断线（学生搭的树、学习机长出来的树、并排投票的几台、串成一串接力的几台，或者文字探头），
 * 右边两个去处：“停机检修”和“放行”。卡一张一张流过去，设备一台一台落进去：
 * 漏掉的故障设备冒烟，白停的好设备挂上“误停”的黄牌。
 *
 * 这里不算任何数：每张卡走了哪个口、每台机器投了什么票，都是内核算好的（RepairResult），
 * 页面只告诉它回放到了第几小步。
 */

const UNIT_ART: Record<CardOutcome, string> = { caught: 'repair:unit-fix', falseStop: 'repair:unit-tag', cleared: 'repair:unit', missed: 'repair:unit-smoke' };

type Names = Record<string, { name: string; unit?: string } | undefined>;

// ---------- 诊断线：一棵树 ----------

interface LineContext {
  names: Names;
  /** 现在这张卡已经走到的位置 */
  lit: ReadonlySet<string>;
  /** 卡现在停在哪个位置；落箱之后为 null */
  here: string | null;
  card: { name: string; x: Record<string, number> } | null;
  /** 已经落箱的卡里，有多少张经过每个位置 */
  counts: ReadonlyMap<string, number>;
}

function CardChip({ name, note }: { name: string; note?: string }) {
  return (
    <span className="rp-card px-bump" data-floor-card>
      <Sprite name="repair:card" px={2} />
      <span className="tabular">
        {name}
        {note ? `：${note}` : ''}
      </span>
    </span>
  );
}

function LineSpot({ rule, path, ctx }: { rule: Rule; path: string; ctx: LineContext }) {
  const lit = ctx.lit.has(path);
  const here = ctx.here === path;
  const n = ctx.counts.get(path) ?? 0;
  if (typeof rule === 'string') {
    return (
      <div className={`rp-leaf ${lit ? 'is-lit' : ''}`} data-floor-spot={path} data-kind={rule} data-lit={lit} data-n={n}>
        <span className="rp-leaf-name">{rule === 'stop' ? '停机检修' : '放行'}</span>
        <span className="rp-count tabular">{n} 张</span>
        {here && ctx.card && <CardChip name={ctx.card.name} />}
      </div>
    );
  }
  const info = ctx.names[rule.reading];
  const taken = (side: 'y' | 'n') => ctx.lit.has(`${path}${side}`);
  return (
    <div className="rp-gate" data-floor-spot={path} data-kind="gate" data-lit={lit} data-n={n}>
      <p className={`rp-gate-name ${lit ? 'is-lit' : ''}`}>
        <Sprite name="gate" px={1} />
        <span>{gateText(info, rule.reading, rule.threshold)}？</span>
        <span className="rp-count tabular">{n} 张</span>
        {here && ctx.card && <CardChip name={ctx.card.name} note={`${info?.name ?? rule.reading} ${ctx.card.x[rule.reading] ?? 0}`} />}
      </p>
      <div className="rp-branches">
        <div className={`rp-branch ${taken('y') ? 'is-taken' : ''}`}>
          <span className="rp-branch-tag">是</span>
          <LineSpot rule={rule.yes} path={`${path}y`} ctx={ctx} />
        </div>
        <div className={`rp-branch ${taken('n') ? 'is-taken' : ''}`}>
          <span className="rp-branch-tag">否</span>
          <LineSpot rule={rule.no} path={`${path}n`} ctx={ctx} />
        </div>
      </div>
    </div>
  );
}

// ---------- 车间 ----------

export function DiagFloor({
  level,
  task,
  result,
  at,
  replaying,
  batchName,
}: {
  level: RepairLevel;
  task: RepairTask;
  /** 送检的那一次结果；还没有送检过时为 null，车间里只有排着队的体检卡 */
  result: RepairResult | null;
  /** 回放到了哪里；不在回放时为 null，画的是全部落箱之后的样子 */
  at: FloorAt | null;
  replaying: boolean;
  batchName: string;
}) {
  const cards = task.data.test;
  const rows = result?.test?.rows ?? [];
  if (!result || rows.length === 0) {
    return (
      <section className="rp-floor px-panel" aria-label="诊断车间" data-floor data-state="idle" data-revealed={0}>
        <div className="rp-idle">
          <span className="rp-queue" aria-hidden>
            <Sprite name="repair:card" px={3} />
            <Sprite name="repair:card" px={3} />
            <Sprite name="repair:card" px={3} />
          </span>
          <p>
            <strong className="tabular">
              {batchName}：{cards.length} 张{task.mode === 'text' ? '工单' : '体检卡'}等着诊断。
            </strong>
            送检之后，它们一张一张从诊断线上流过去，落进“停机检修”或者“放行”。漏掉的故障设备会冒烟，白停的好设备挂“误停”的牌子。
          </p>
        </div>
      </section>
    );
  }

  const kind = floorKind(result);
  const total = rows.length;
  const now: FloorAt = at ?? { index: null, stage: 0, landed: true, revealed: total, draws: result.bag?.perDraw.length ?? 0 };
  const byId = new Map(cards.map((c) => [c.id, c]));
  const row = now.index !== null ? rows[now.index] : null;
  const card: DeviceCard | undefined = row ? byId.get(row.id) : undefined;
  const seen = rows.slice(0, now.revealed);
  const outcomes = seen.map((r) => ({ row: r, outcome: cardOutcome(r), name: byId.get(r.id)?.name ?? r.id }));
  const stopped = outcomes.filter((o) => o.row.pred === 1);
  const released = outcomes.filter((o) => o.row.pred === 0);
  const falseStops = stopped.filter((o) => o.outcome === 'falseStop');
  const missed = released.filter((o) => o.outcome === 'missed');

  // 探头读出的数也当作一个读数，诊断线上的闸门、句子里都叫“探头读数”
  const names: Names = { ...level.readings, probe: { name: '探头读数' } };
  const xOf = (c: DeviceCard): Record<string, number> => (result.trend ? { ...c.x, probe: result.trend.values[c.id] ?? 0 } : c.x);

  // ---------- 中间的诊断线 ----------

  let middle: ReactNode = null;
  let sentence = '';
  if (kind === 'line' && result.line !== undefined) {
    const spots = row ? spotsOnPath(row.path) : [];
    const reached = row ? spots.slice(0, Math.min(now.stage, row.path.length) + 1) : [];
    const counts = new Map<string, number>();
    for (const r of seen) for (const spot of spotsOnPath(r.path)) counts.set(spot, (counts.get(spot) ?? 0) + 1);
    const ctx: LineContext = {
      names,
      lit: new Set(reached),
      here: row && !now.landed ? reached[reached.length - 1] : null,
      card: card ? { name: card.name, x: xOf(card) } : null,
      counts,
    };
    middle = (
      <div className="rp-line" data-floor-line>
        <LineSpot rule={result.line} path="r" ctx={ctx} />
      </div>
    );
    if (row && card) {
      const walked = pathText(result.line, row.path.slice(0, Math.min(now.stage, row.path.length)), xOf(card), names);
      sentence = `${card.name}：${walked ? `${walked}。` : ''}${now.landed ? OUTCOME_TEXT[cardOutcome(row)] : ''}`;
    }
  } else if (kind === 'vote') {
    const votes = result.bag ? result.bag.machines.map((m) => m.testVotes) : (result.boost?.rounds.map((r) => r.testVotes) ?? []);
    const voted = row !== null && now.stage >= 1;
    const mine = now.index !== null ? votes.map((v) => v[now.index!]) : [];
    const stops = mine.filter((v) => v === 1).length;
    middle = (
      <div className="rp-vote" data-floor-vote data-machines={votes.length}>
        {row && card && !now.landed && <CardChip name={card.name} note="同一张卡，每台各看一遍" />}
        <ol className="rp-machines">
          {votes.map((_, k) => (
            <li key={k} className="rp-machine" data-vote-machine={k} data-vote={voted ? (mine[k] === 1 ? 'stop' : 'run') : ''}>
              <Sprite name={result.bag ? 'learner' : 'repair:stump'} px={2} />
              <span>第 {k + 1} 台</span>
              <strong className={voted ? (mine[k] === 1 ? 'is-stop' : 'is-run') : ''}>{voted ? (mine[k] === 1 ? '停机' : '放行') : '…'}</strong>
            </li>
          ))}
        </ol>
        <p className="rp-tally tabular" data-tally={voted ? stops : ''}>
          {voted ? `汇总：${tallyText(stops, votes.length)}。` : '汇总：每台一票，少数服从多数。'}
        </p>
      </div>
    );
    if (row && card) sentence = `${card.name}：${voted ? `${tallyText(stops, votes.length)}。` : `${votes.length} 台学习机同时看这一张卡……`}${now.landed ? OUTCOME_TEXT[cardOutcome(row)] : ''}`;
  } else if (kind === 'relay' && result.boost) {
    const rounds = result.boost.rounds;
    const spoken = row ? Math.min(now.stage, rounds.length) : 0;
    let score = 0;
    const running = rounds.map((r, k) => {
      const say = now.index !== null ? (r.testVotes[now.index] === 1 ? r.alpha : -r.alpha) : 0;
      if (k < spoken) score += say;
      return { say, sum: score };
    });
    const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
    middle = (
      <div className="rp-relay" data-floor-relay data-machines={rounds.length} data-spoken={spoken}>
        <ol className="rp-chain">
          {rounds.map((r, k) => {
            const said = row !== null && k < spoken;
            return (
              <li key={k} className={`rp-link ${said ? 'is-said' : ''}`} data-relay-machine={k} data-say={said ? (running[k].say > 0 ? 'stop' : 'run') : ''}>
                <Sprite name="repair:stump" px={2} />
                <span>
                  第 {k + 1} 台<span className="rp-alpha tabular">分量 {r.alpha.toFixed(2)}</span>
                </span>
                <strong className={`tabular ${said ? (running[k].say > 0 ? 'is-stop' : 'is-run') : ''}`}>{said ? `${running[k].say > 0 ? '停机' : '放行'} ${signed(running[k].say)}` : '…'}</strong>
                {row && !now.landed && now.stage === k + 1 && card && <CardChip name={card.name} />}
              </li>
            );
          })}
        </ol>
        <p className="rp-tally tabular" data-score={row ? score.toFixed(2) : ''}>
          {row ? `一台一台加起来：${signed(score)}。${spoken >= rounds.length ? (score > 1e-9 ? '大于 0，停机检修。' : '不大于 0，放行。') : ''}` : '每台说“停机”就加上它的分量，说“放行”就减去；最后大于 0 的停机检修。'}
        </p>
      </div>
    );
    if (row && card) sentence = `${card.name}：${spoken} 台说过了，合计 ${signed(score)}。${now.landed ? OUTCOME_TEXT[cardOutcome(row)] : ''}`;
  } else {
    const reading = row ? result.text?.cards[row.id] : undefined;
    middle = (
      <div className="rp-plain" data-floor-plain>
        <Sprite name="sensor" px={2} />
        {row && card ? (
          <p>
            <span className="rp-words">
              {(card.tokens ?? [])
                .filter((t) => !(result.text?.scrub && t.pii))
                .map((t) => t.t)
                .join(' ')}
            </span>
            <span className="rp-count">{reading?.top ? `最起作用的特征：${reading.top}` : '没有认识的特征'}</span>
          </p>
        ) : (
          <p className="rp-count">文字探头一张一张读工单。</p>
        )}
      </div>
    );
    if (row && card) sentence = `${card.name}：${now.landed ? OUTCOME_TEXT[cardOutcome(row)] : '探头正在读……'}`;
  }

  if (!row) {
    sentence =
      now.revealed < total
        ? '准备开工……'
        : `${batchName}都过完了：停机检修 ${stopped.length} 台（其中误停 ${falseStops.length} 台），放行 ${released.length} 台（其中漏掉的故障 ${missed.length} 台）。`;
  }

  const bag = result.bag;
  const drawsDone = bag ? now.draws >= bag.perDraw.length : false;
  const top = bag ? Math.max(1, ...bag.perDraw) : 1;

  const bin = (name: 'stop' | 'run', list: typeof outcomes, bad: typeof outcomes) => (
    <section className="rp-bin" data-bin={name} data-count={list.length} data-bad={bad.length} aria-label={name === 'stop' ? '停机检修' : '放行'}>
      <h4 className="rp-bin-title tabular">
        {name === 'stop' ? '停机检修' : '放行'}
        <span>{list.length} 台</span>
      </h4>
      <ul className="rp-units" aria-hidden>
        {list.map((o) => (
          <li key={o.row.id} className="rp-unit" data-unit={o.row.id} data-outcome={o.outcome} title={`${o.name}：${OUTCOME_NAMES[o.outcome]}`}>
            {o.outcome === 'missed' && (
              <span className="rp-puff rf-smoke">
                <Sprite name="repair:puff" px={2} />
              </span>
            )}
            <Sprite name={UNIT_ART[o.outcome]} px={2} />
          </li>
        ))}
      </ul>
      <p className={`rp-bin-note tabular ${bad.length > 0 ? 'is-bad' : ''}`}>
        {name === 'stop' ? `其中误停 ${bad.length} 台` : `其中漏掉的故障 ${bad.length} 台`}
        {bad.length > 0 ? `：${bad.map((o) => o.name).join('、')}` : ''}
      </p>
    </section>
  );

  return (
    <section
      className="rp-floor px-panel"
      aria-label="诊断车间"
      data-floor
      data-kind={kind}
      data-state={replaying ? 'replaying' : 'done'}
      data-card={row?.id ?? ''}
      data-stage={now.stage}
      data-revealed={now.revealed}
      data-missed={missed.length}
      data-false-stops={falseStops.length}
    >
      <div className="rp-floor-row">
        <div className="rp-inlet" aria-hidden>
          <Sprite name="repair:card" px={3} />
          <span className="tabular">还有 {total - now.revealed - (row && !now.landed ? 1 : 0)} 张</span>
        </div>
        <div className="rp-middle">{middle}</div>
        <div className="rp-bins">
          {bin('stop', stopped, falseStops)}
          {bin('run', released, missed)}
        </div>
      </div>

      {/* 现在这一张卡的经过，写成一句话；回放时不逐句念给读屏软件，放完了念最后那一句 */}
      <p className="rp-line-text tabular" role={replaying ? undefined : 'status'} data-floor-text>
        {sentence}
      </p>

      {bag && (now.draws > 0 || !replaying) && (
        <div className="rp-draws" data-draws-shown={now.draws}>
          <h4 className="rp-bin-title">稳不稳：每台都换一把数据重新学，各判一遍{batchName}</h4>
          <ol className="draws tabular" data-draws>
            {bag.perDraw.slice(0, now.draws).map((errors, i) => (
              <li key={i} data-draw={i} data-errors={errors} data-worst={drawsDone && errors === bag.worst}>
                <span className="draw-no">第 {i + 1} 把</span>
                <span className="draw-bar" style={{ width: `${(errors / top) * 55}%` }} aria-hidden />
                <span className={drawsDone && errors === bag.worst ? 'font-bold' : ''}>
                  判错 {errors} 台{drawsDone ? (errors === bag.worst ? '（最差）' : errors === bag.best ? '（最好）' : '') : ''}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <ul className="rp-legend" aria-label="图例">
        {(['caught', 'falseStop', 'cleared', 'missed'] as const).map((o) => (
          <li key={o}>
            <Sprite name={UNIT_ART[o]} px={1.5} />
            {OUTCOME_NAMES[o]}
          </li>
        ))}
      </ul>
    </section>
  );
}
