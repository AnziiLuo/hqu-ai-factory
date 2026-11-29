import { useEffect, useMemo, useRef, useState } from 'react';
import { gateText, runRepair, type BagMachine } from '../../core';
import { Sprite } from '../art/pixel';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { Deck, DeckChoice } from '../station/Stage';
import { useProgress } from '../store/progress';
import { Button } from '../ui/kit';
import { FaultLegend, WeightScatter } from './charts';
import { focusLater, Meter, Sheet, type RepairView, type ViewProps } from './parts';

/**
 * 学习机组的两关，画成两种样子（方案文档第 4.4 节）：
 *   投票（第 4 关）：几台学习机并排，各自抓一把体检卡去学；学生给每台“抓一把”，一台一台往上加。
 *   接力（第 5 关）：几台小学习机串成一串，前一台判错的卡变大，传给下一台；学生一台一台往后接，每接一台看一遍它是怎么学的。
 */

// ---------- ensemble：并排的几台，各抓一把 ----------

const grabsOf = ({ task, plan }: Pick<ViewProps, 'task' | 'plan'>): number[] => plan.grabs ?? Array.from({ length: plan.size ?? task.ensemble?.sizes[0] ?? 1 }, () => 0);

/** 一台学习机抓到的这一把：一张卡一个小格。空格是没抓到，实心是抓到一次，带点的是不止一次 */
function Handful({ machine }: { machine: BagMachine }) {
  const total = machine.counts.length;
  const multi = machine.counts.filter((c) => c > 1).length;
  const text = `第 ${machine.grab + 1} 把：${total} 张里抓到 ${total - machine.unseen} 张，其中 ${multi} 张不止一次；${machine.unseen} 张没抓到。`;
  return (
    <>
      <div className="rp-handful" role="img" aria-label={text}>
        {machine.counts.map((c, i) => (
          <span key={i} className="rp-cell" data-c={Math.min(c, 2)} />
        ))}
      </div>
      <p className="rp-learner-note tabular">{text}</p>
    </>
  );
}

function EnsembleMain(props: ViewProps) {
  const { level, task, result, editable, set } = props;
  const config = task.ensemble;
  const grabs = grabsOf(props);
  const key = grabs.join(',');
  // 有机器还空着时方案不能运行：已经抓过的那几台照样画出来
  const machines = useMemo(
    () => result.bag?.machines ?? runRepair(task, { grabs: grabs.map((g) => Math.max(0, g)) }).bag?.machines ?? [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result, task, key],
  );
  /** 每台机器抓过的几把：换一把，上一把的结果还留在纸上，好对比 */
  const [log, setLog] = useState<Record<number, Record<number, { gate: string; unseen: number; errors: number }>>>({});
  const gateOf = (m: BagMachine) => (m.reading !== null && m.threshold !== null ? gateText(level.readings[m.reading], m.reading, m.threshold) : '没有闸门');
  useEffect(() => {
    setLog((old) => {
      const next = { ...old };
      grabs.forEach((g, k) => {
        const m = machines[k];
        if (g < 0 || !m || next[k]?.[g]) return;
        next[k] = { ...next[k], [g]: { gate: gateOf(m), unseen: m.unseen, errors: m.unseenErrors } };
      });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, machines]);

  if (!config) return null;
  const max = Math.max(...config.sizes);
  // 先让一台多抓一把，看到它会变，再往上加
  const untried = grabs.length === 1 && grabs[0] <= 0;
  const grab = (k: number) => set({ grabs: grabs.map((g, i) => (i === k ? g + 1 : g)) }, 'grab', 'place');
  return (
    <div className="sheets">
      <ol className="rp-learners" data-machines={grabs.length}>
        {grabs.map((g, k) => {
          const m = g >= 0 ? machines[k] : undefined;
          const tried = Object.entries(log[k] ?? {}).map(([no, v]) => ({ no: Number(no), ...v }));
          return (
            <li key={k} className={`rp-learner ${m ? '' : 'is-empty'}`} data-machine={k} data-grab={g} data-unseen={m?.unseen ?? ''} data-unseen-errors={m?.unseenErrors ?? ''} data-gate={m ? gateOf(m) : ''}>
              <div className="rp-learner-head">
                <Sprite name="learner" px={2} />
                <strong>第 {k + 1} 台</strong>
                <Button small onClick={() => grab(k)} disabled={!editable} data-action={`grab-${k}`}>
                  {g < 0 ? '抓一把' : '换一把'}
                </Button>
              </div>
              {m ? (
                <>
                  <Handful machine={m} />
                  <p className="rp-learner-note">
                    它长出的树：第一道闸门是 <strong>{gateOf(m)}</strong>，一共 {m.gates} 道。
                  </p>
                  <p className="rp-learner-note tabular">
                    它没学过的 {m.unseen} 张里判错 <strong>{m.unseenErrors}</strong> 张。
                  </p>
                  {tried.length > 1 && (
                    <table className="sheet-table tabular" data-tried={tried.length}>
                      <thead>
                        <tr>
                          <th>抓过的</th>
                          <th>第一道闸门</th>
                          <th>没学过的卡上判错</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tried.map((t) => (
                          <tr key={t.no} className={t.no === g ? 'is-chosen' : ''}>
                            <th scope="row">
                              第 {t.no + 1} 把{t.no === g ? '（现在）' : ''}
                            </th>
                            <td>{t.gate}</td>
                            <td>
                              {t.errors}/{t.unseen} 张
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              ) : (
                <p className="rp-learner-note">还空着。先给它抓一把数据，它才学得出东西。</p>
              )}
            </li>
          );
        })}
        <li className="rp-learner is-slot">
          <Button
            onClick={() => {
              set({ grabs: [...grabs, -1] }, 'addMachine', 'place');
              focusLater(`[data-action="grab-${grabs.length}"]`);
            }}
            disabled={!editable || grabs.length >= max || untried}
            data-action="add-machine"
          >
            加一台
          </Button>
          <Button
            small
            onClick={() => {
              set({ grabs: grabs.slice(0, -1) }, 'removeMachine', 'remove');
              focusLater('[data-action="add-machine"]');
            }}
            disabled={!editable || grabs.length <= 1}
            data-action="remove-machine"
          >
            撤掉最后一台
          </Button>
          <p className="rp-learner-note">{untried ? '先给第 1 台再抓一把，看看它会不会变，再往上加。' : grabs.length >= max ? `最多 ${max} 台。` : '新加的一台是空的，要给它抓一把。'}</p>
        </li>
      </ol>
      <div className="sheet is-note">
        <p className="sheet-note">
          每个小格是{level.batchNames.train}里的一张：空格是这一把没抓到的，实心是抓到一次，带点的是抓到不止一次。抓出来的总数和原来一样多。
        </p>
      </div>
    </div>
  );
}

export const ENSEMBLE: RepairView = {
  zone: ({ level }) => `学习机组：并排的几台，各自从${level.batchNames.train}里抓一把`,
  Deck(props) {
    const { level, task } = props;
    const config = task.ensemble;
    if (!config) return null;
    const count = grabsOf(props).length;
    const max = Math.max(...config.sizes);
    return (
      <Deck
        title="学习机组"
        note={<p className="hotbar-note">每台学习机从{level.batchNames.train}里有放回地抓一把（抓出来的和原来一样多），各学一棵树。诊断时同一张卡每台各看一遍，一台一票，少数服从多数。</p>}
      >
        <div className="deck-row">
          <Meter label="学习机" value={`${count} / ${max} 台`} note="在地上加、撤" data-machine-count={count} />
          <p className="deck-tip">两台、四台投票会打平，打平按放行算。送检时，每台还要各换 {config.draws} 把数据重新学，看最差的一次。</p>
        </div>
      </Deck>
    );
  },
  Main: EnsembleMain,
};

// ---------- boost：串成一串的几台，判错的卡变大传下去 ----------

/** 新接上的一台是怎么学的，分四段放：它眼里的卡、它切的一刀、它判错的、判错的变大传给下一台 */
const PHASE_TICKS = 6;
const PHASES = 4;

function BoostMain({ level, task, plan, result, editable, set }: ViewProps) {
  const motion = useProgress((p) => p.settings.motion);
  const playback = usePlayback();
  const boost = result.boost;
  const config = task.boost;
  const count = plan.rounds ?? 1;
  const method = plan.method ?? 'relay';
  /** 图上画的是第几台眼里的卡 */
  const [focus, setFocus] = useState(count - 1);
  const before = useRef({ count, method });

  // 新接了一台：放一遍它是怎么学的。撤了一台、换了接法：直接看最后一台
  useEffect(() => {
    const old = before.current;
    before.current = { count, method };
    if (old.count === count && old.method === method) return;
    setFocus(count - 1);
    const grew = method === 'relay' && old.method === method && count > old.count;
    playback.load(grew ? PHASES * PHASE_TICKS : 0, motionAllowed(motion));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, method]);
  // 送检了：这段回放让路
  useEffect(() => {
    if (!editable) playback.finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);

  const learner = task.learner;
  if (!boost || !learner || !config) {
    // 台数超出上限之类：给一个撤回去的办法
    return (
      <div className="sheet is-note">
        <p className="sheet-note">方案能运行之后，这里显示学习机组。</p>
      </div>
    );
  }
  const relay = boost.method === 'relay';
  const rounds = boost.rounds;
  const at = Math.min(focus, rounds.length - 1);
  const phase = playback.active ? Math.min(PHASES - 1, Math.floor(playback.pos / PHASE_TICKS)) : PHASES - 1;
  const round = rounds[at];
  const [xKey, yKey] = learner.readings;
  const axis = (key: string) => {
    const r = level.readings[key];
    return { key, label: `${r?.name ?? key}${r?.unit ? `（${r.unit}）` : ''}`, min: r?.min ?? 0, max: r?.max ?? 1 };
  };
  const cutText = (r: (typeof rounds)[number]) =>
    r.reading !== null && r.threshold !== null
      ? `${gateText(level.readings[r.reading], r.reading, r.threshold)}？是：${r.yes === 1 ? '停机' : '放行'}；否：${r.no === 1 ? '停机' : '放行'}`
      : `切不出有用的一刀，一律${r.yes === 1 ? '停机' : '放行'}`;
  // 接力：看的是第 at 台。前三段画它眼里的卡，最后一段画判错的变大之后、下一台眼里的卡
  const after = rounds[at + 1]?.seen ?? boost.weights;
  const weights = relay ? (phase < PHASES - 1 ? round.seen : after) : round.seen;
  const cuts = relay ? rounds.slice(0, phase >= 1 ? at + 1 : at) : rounds;
  const ringed = relay && phase >= 2 ? new Set(round.wrong) : undefined;
  const story = !relay
    ? `投票：${rounds.length} 台各抓一把、各切一刀，每台眼里的卡都一样大。`
    : [
        `第 ${at + 1} 台眼里的卡：${at === 0 ? '每张一样大。' : '画得大的，是前面判错的。'}`,
        `第 ${at + 1} 台切了一刀：${cutText(round)}。`,
        `这一刀它自己判错了 ${round.wrong.length} 张（套着方框的）。`,
        `判错的 ${round.wrong.length} 张变大了，${at + 1 < rounds.length ? `传给第 ${at + 2} 台。` : '再接一台，它会盯着这些卡学。'}`,
      ][phase];
  const top = Math.max(1, ...rounds.map((r) => r.trainErrors));
  const full = count >= config.maxRounds;

  return (
    <div className="sheets">
      <Sheet title={relay ? '一台接一台：前一台判错的卡变大，传给下一台' : '并排的几台：各抓一把，各切一刀'}>
        <ol className={relay ? 'rp-chain is-build' : 'rp-row'} data-rounds={boost.method}>
          {rounds.map((r, i) => (
            <li key={i} className="rp-stage" data-round={i + 1} data-train-errors={r.trainErrors}>
              {relay && i > 0 && (
                <span className="rp-pass" aria-hidden>
                  → 判错的变大 →
                </span>
              )}
              <button type="button" className="rp-stump" aria-pressed={relay ? i === at : undefined} disabled={!relay} onClick={() => setFocus(i)} data-focus={i + 1}>
                <Sprite name="repair:stump" px={2} />
                <span className="rp-stump-name">
                  第 {i + 1} 台{relay && <span className="tabular">（分量 {r.alpha.toFixed(2)}）</span>}
                </span>
                <span className="rp-stump-cut">{cutText(r)}</span>
                <span className="rp-stump-score tabular">
                  <span className="draw-bar" style={{ width: `${(r.trainErrors / top) * 3}rem` }} aria-hidden />
                  到这一台为止：{level.batchNames.train}判错 {r.trainErrors} 台
                </span>
              </button>
            </li>
          ))}
          <li className="rp-stage is-slot">
            <Button onClick={() => set({ rounds: count + 1 }, 'rounds', 'place')} disabled={!editable || full} data-action="add-round">
              {relay ? '再接一台' : '再加一台'}
            </Button>
            <Button
              small
              onClick={() => {
                set({ rounds: count - 1 }, 'rounds', 'remove');
                focusLater('[data-action="add-round"]');
              }}
              disabled={!editable || count <= 1}
              data-action="remove-round"
            >
              撤掉最后一台
            </Button>
            {full && <span className="rp-learner-note">最多 {config.maxRounds} 台。</span>}
          </li>
        </ol>
      </Sheet>
      <Sheet className="is-now" data-build data-build-focus={at + 1} data-build-phase={phase}>
        <p className="rp-story" role={playback.active ? undefined : 'status'} data-build-text>
          {story}
          {relay && !playback.active && <span className="sheet-note"> 点上面的哪一台，就看哪一台眼里的卡。</span>}
        </p>
        <WeightScatter
          cards={task.data.train}
          weights={weights}
          cuts={cuts}
          ringed={ringed}
          x={axis(xKey)}
          y={axis(yKey ?? xKey)}
          summary={`${task.data.train.length} 台设备按${axis(xKey).label}和${axis(yKey ?? xKey).label}画出来。${rounds.length} 台小学习机各切了一刀，合起来在这些设备上判错 ${result.train?.stats.errors ?? 0} 台。`}
        />
        {playback.active && (
          <div data-build-replay>
            <ReplayBar playback={playback} />
          </div>
        )}
        <FaultLegend extra={['带编号的线：第几台切的那一刀', ...(relay ? ['画得大的：这一台重点要学的（前面判错的）', '套着方框的：这一台自己判错的'] : [])]} />
      </Sheet>
    </div>
  );
}

export const BOOST: RepairView = {
  zone: ({ level, plan }) => `${level.batchNames.train}：${(plan.method ?? 'relay') === 'relay' ? '串成一串的小学习机' : '并排的小学习机'}`,
  Deck({ task, plan, result, editable, set }) {
    const config = task.boost;
    if (!config) return null;
    const count = plan.rounds ?? 1;
    return (
      <Deck title="学习机组" note={<p className="hotbar-note">每台小学习机只会切一刀。在地上一台一台地接；每接一台，看一遍它是怎么学的。</p>}>
        <div className="deck-row">
          <DeckChoice
            legend="怎样接"
            name="method"
            options={[
              { value: 'vote' as const, label: '投票', note: '各抓一把数据、各切一刀，一台一票。' },
              { value: 'relay' as const, label: '接力', note: '一台接一台，前一台判错的卡变大，传给下一台。' },
            ]}
            value={result.boost?.method ?? plan.method ?? 'relay'}
            onChange={(method) => set({ method }, 'method', 'tap')}
            disabled={!editable}
          />
          <Meter label="小学习机" value={`${count} / ${config.maxRounds} 台`} note="在地上接、撤" data-round-count={count} />
        </div>
      </Deck>
    );
  },
  Main: BoostMain,
};
