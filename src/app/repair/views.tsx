import {
  gateText,
  nearestKnown,
  READER_NAMES,
  READER_NOTES,
  ruleGates,
  traceMachines,
  type Card as DeviceCard,
  type RepairResult,
  type RepairTask,
  type Rule,
} from '../../core';
import { Sprite } from '../art/pixel';
import type { Sfx } from '../fx/sound';
import { Deck, DeckChoice, DeckKnob, PaperChoice } from '../station/Stage';
import { snapTo } from '../station/Station';
import { Button, StatusIcon } from '../ui/kit';
import { CardStrip, FaultLegend, SeriesChart, WordMap } from './charts';
import { BOOST, ENSEMBLE } from './group';
import { focusLater, Meter, Sheet, type RepairView, type ViewProps } from './parts';

export type { RepairView, ViewProps } from './parts';

/**
 * 维修站各种玩法的画面。每种玩法三块：
 *   Deck    控制台上的操作（探头怎么选、用几台学习机……）
 *   Actions 控制台上排在“送检”前面的按钮（没有就不写）
 *   Main    摆在车间地上的东西：诊断线、图、工单，都写在纸上
 * 右边的订单和结果看板、送检之后体检卡流过的诊断车间是共用的，在 RepairPage 和 Floor 里。
 * 学习机组的两关（投票、接力）在 group.tsx 里。
 */

const faultsIn = (cards: readonly DeviceCard[]) => cards.filter((c) => c.fault === 1).length;
const countText = (cards: readonly DeviceCard[]) => `${cards.length} 台，其中故障 ${faultsIn(cards)} 台`;

// ---------- rule：亲手搭闸门 ----------

function replaceAt(rule: Rule, steps: string, next: Rule): Rule {
  if (steps === '') return next;
  if (typeof rule === 'string') return rule;
  return steps[0] === 'y' ? { ...rule, yes: replaceAt(rule.yes, steps.slice(1), next) } : { ...rule, no: replaceAt(rule.no, steps.slice(1), next) };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * 诊断线上的一个位置。
 * 末端是一张单子：流到这里的设备放行还是停机检修。
 * 闸门是一台机器：深色的面板上选读数、调阈值，旁边一张图；下面分出“是”“否”两条道。
 */
function RuleEditor({ rule, path, cards, where, props, root }: { rule: Rule; path: string; cards: DeviceCard[]; where: string; props: ViewProps; root: Rule }) {
  const { level, task, editable, set } = props;
  const gates = task.gates!;
  const change = (next: Rule, type: string, sound?: Sfx) => set({ tree: replaceAt(root, path.slice(1), next) }, type, sound);

  if (typeof rule === 'string') {
    const full = ruleGates(root) >= gates.max;
    const first = gates.readings[0];
    const range = level.readings[first];
    return (
      <div className="leaf" data-spot={path} data-kind={rule} data-n={cards.length} data-faults={faultsIn(cards)}>
        <p className="leaf-count tabular">
          {where}流到这里的有 {countText(cards)}。
        </p>
        <div className="leaf-row">
          <PaperChoice
            legend="这些设备"
            name={`leaf-${path}`}
            options={[
              { value: 'run' as const, label: '放行' },
              { value: 'stop' as const, label: '停机检修' },
            ]}
            value={rule}
            onChange={(next) => change(next, 'leaf', 'tap')}
            disabled={!editable}
          />
          {gates.max > 0 && (
            <Button
              small
              onClick={() => {
                change({ reading: first, threshold: range ? snapTo(median(cards.map((c) => c.x[first] ?? 0)), range) : 0, yes: 'stop', no: 'run' }, 'addGate', 'place');
                focusLater(`[data-choice="reading-${path}"][aria-pressed="true"]`);
              }}
              disabled={!editable || full}
              data-action={`add-gate-${path}`}
              title={full ? `这张订单最多装 ${gates.max} 道闸门` : undefined}
            >
              在这里加一道闸门
            </Button>
          )}
        </div>
      </div>
    );
  }

  const info = level.readings[rule.reading];
  const yes = cards.filter((c) => (c.x[rule.reading] ?? 0) > rule.threshold);
  const no = cards.filter((c) => !((c.x[rule.reading] ?? 0) > rule.threshold));
  const title = gateText(info, rule.reading, rule.threshold);
  return (
    <div className="gate-node" data-spot={path} data-kind="gate" data-n={cards.length} data-faults={faultsIn(cards)}>
      <div className="gate">
        <div className="gate-head">
          <Sprite name="gate" px={2} />
          <p className="gate-title">
            闸门：{title}？
            <span className="gate-count tabular">
              {where}流到这里的有 {countText(cards)}。
            </span>
          </p>
          <Button
            small
            onClick={() => {
              change('run', 'removeGate', 'remove');
              focusLater(`[data-action="add-gate-${path}"]`);
            }}
            disabled={!editable}
            data-action={`remove-gate-${path}`}
          >
            拆掉这道闸门
          </Button>
        </div>
        <div className="gate-body">
          <div className="gate-panel">
            <DeckChoice
              legend="看哪个读数"
              name={`reading-${path}`}
              options={gates.readings.map((key) => ({ value: key, label: level.readings[key]?.name ?? key }))}
              value={rule.reading}
              onChange={(reading) => {
                const range = level.readings[reading];
                change({ ...rule, reading, threshold: range ? snapTo(median(cards.map((c) => c.x[reading] ?? 0)), range) : 0 }, 'gateReading', 'tap');
              }}
              disabled={!editable}
            />
            {info && <DeckKnob name={`threshold-${path}`} label="阈值：超过它走“是”的一边" unit={info.unit} slider={info} value={rule.threshold} onChange={(threshold) => change({ ...rule, threshold }, 'gateThreshold')} disabled={!editable} />}
          </div>
          {info && (
            <div className="gate-strip">
              <CardStrip
                cards={cards}
                valueOf={(c) => c.x[rule.reading] ?? 0}
                min={info.min}
                max={info.max}
                threshold={rule.threshold}
                label={`${info.name}${info.unit ? `（${info.unit}）` : ''}`}
                summary={`流到这道闸门的 ${cards.length} 台设备按${info.name}排开：超过 ${rule.threshold} 的 ${countText(yes)}；没超过的 ${countText(no)}。`}
              />
            </div>
          )}
        </div>
      </div>
      <div className="gate-branches">
        <div className="branch">
          <p className="branch-tag tabular">是（超过 {rule.threshold}）</p>
          <RuleEditor rule={rule.yes} path={`${path}y`} cards={yes} where="" props={props} root={root} />
        </div>
        <div className="branch">
          <p className="branch-tag">否（没超过）</p>
          <RuleEditor rule={rule.no} path={`${path}n`} cards={no} where="" props={props} root={root} />
        </div>
      </div>
    </div>
  );
}

const RULE: RepairView = {
  zone: ({ level }) => `诊断线（${level.batchNames.train}流过它的情况）`,
  Deck({ level, task, plan }) {
    const count = ruleGates(plan.tree ?? 'run');
    const max = task.gates!.max;
    return (
      <Deck title="诊断线" note={<p className="hotbar-note">体检卡从上往下流。每道闸门看一个读数：超过阈值的走“是”，没超过的走“否”。末端决定这些设备停机检修还是放行。</p>}>
        <div className="deck-row">
          <Meter label="闸门" value={`${count} / ${max}`} note={`这张订单最多装 ${max} 道`} data-gates={count} />
          <p className="deck-tip">地上每个位置都写着流到那里的有几台、其中故障几台，数的是{level.batchNames.train}。</p>
        </div>
      </Deck>
    );
  },
  Main(props) {
    const rule = props.plan.tree ?? 'run';
    return (
      <div className="sheets">
        <RuleEditor rule={rule} path="r" cards={props.task.data.train} where="全部设备：" props={props} root={rule} />
        <div className="sheet is-note">
          <FaultLegend extra={['竖线：阈值']} />
        </div>
      </div>
    );
  },
};

// ---------- guess：猜学习机选哪个读数 ----------

const pathText = (path: string): string =>
  path === 'r'
    ? '最上面，全部设备'
    : `最上面${path
        .slice(1)
        .split('')
        .map((s) => (s === 'y' ? ' → 是' : ' → 否'))
        .join('')}`;

const GUESS: RepairView = {
  zone: ({ level }) => `学习机在${level.batchNames.train}上长闸门`,
  Deck({ result }) {
    const info = result.guess;
    if (!info) return null;
    return (
      <Deck title="学习机" note={<p className="hotbar-note">学习机一道一道地长闸门。每长一道，它在几个读数里各找出最好的一刀，再从里面挑一个。</p>}>
        <div className="deck-row">
          <Meter label="猜对" value={`${info.solved} / ${info.nodes.length} 道`} note={`猜错 ${info.mistakes} 次`} data-solved={info.solved} data-mistakes={info.mistakes} />
          <p className="deck-tip">“不纯度降了多少”猜对之后才显示。它是学习机挑选的依据：故障和正常混在一起的程度，切完之后比切之前少了多少。</p>
        </div>
      </Deck>
    );
  },
  Actions({ plan, editable, set }) {
    return (
      <Button className="btn-big" onClick={() => set({ picks: [] }, 'resetGuess', 'remove')} disabled={!editable || (plan.picks ?? []).length === 0} data-action="reset-guess">
        从头再猜
      </Button>
    );
  },
  Main({ level, task, plan, result, editable, set }) {
    const info = result.guess;
    if (!info) return null;
    const name = (key: string) => level.readings[key]?.name ?? key;
    const current = info.nodes[info.solved];
    const wrong = current && info.lastWrong ? current.candidates.find((c) => c.reading === info.lastWrong) : undefined;
    return (
      <div className="sheets">
        {info.nodes.slice(0, info.solved).map((node, i) => {
          const chosen = node.candidates.find((c) => c.reading === node.chosen);
          return (
            <Sheet
              key={node.path}
              title={
                <>
                  第 {i + 1} 道（{pathText(node.path)}）：学习机选了 {chosen ? gateText(level.readings[node.chosen], node.chosen, chosen.threshold) : name(node.chosen)}
                </>
              }
              data-guess-node={i}
              data-solved="true"
            >
              <table className="sheet-table tabular">
                <thead>
                  <tr>
                    <th>候选</th>
                    <th>超过的</th>
                    <th>没超过的</th>
                    <th>不纯度降了</th>
                  </tr>
                </thead>
                <tbody>
                  {node.candidates.map((c) => (
                    <tr key={c.reading} className={c.reading === node.chosen ? 'is-chosen' : ''}>
                      <th scope="row">
                        {gateText(level.readings[c.reading], c.reading, c.threshold)}
                        {c.reading === node.chosen ? '（选中）' : ''}
                      </th>
                      <td>
                        {c.yes.n} 台，故障 {c.yes.pos}
                      </td>
                      <td>
                        {c.no.n} 台，故障 {c.no.pos}
                      </td>
                      <td>{c.gain.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Sheet>
          );
        })}

        {current ? (
          <Sheet
            className="is-now"
            title={
              <>
                第 {info.solved + 1} 道（{pathText(current.path)}）：流到这里的有 {current.n} 台，其中故障 {current.faults} 台
              </>
            }
            data-guess-node={info.solved}
            data-solved="false"
          >
            <p className="sheet-note">下面是每个读数上最好的一刀。学习机会选哪一个？</p>
            <div className="deck-row mt-1.5" role="group" aria-label="候选的闸门">
              {current.candidates.map((c) => (
                <button key={c.reading} type="button" onClick={() => set({ picks: [...(plan.picks ?? []), c.reading] }, 'guess', 'tap')} disabled={!editable} data-pick={c.reading} className="opt">
                  <span className="opt-name">{gateText(level.readings[c.reading], c.reading, c.threshold)}</span>
                  <span className="opt-note tabular">
                    超过的 {c.yes.n} 台（故障 {c.yes.pos}），没超过的 {c.no.n} 台（故障 {c.no.pos}）
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-1.5 min-h-5 text-sm" role="status" data-guess-wrong={wrong ? wrong.reading : ''}>
              {wrong && (
                <span className="flex items-start gap-1.5">
                  <StatusIcon status="warn" />
                  <span>
                    学习机选的不是{name(wrong.reading)}。这一刀只让不纯度降了 {wrong.gain.toFixed(3)}，候选里有降得更多的。
                  </span>
                </span>
              )}
            </p>
          </Sheet>
        ) : (
          <Sheet className="is-now">
            <p className="flex items-start gap-1.5 font-semibold" data-guess-done>
              <StatusIcon status="good" />
              {info.nodes.length} 道闸门都猜出来了。学习机长出的这棵树有 {result.gates} 道闸门，可以送检了。
            </p>
          </Sheet>
        )}
        {task.learner && (
          <div className="sheet is-note">
            <p className="sheet-note">这台学习机最多长 {task.learner.depth} 层闸门。</p>
          </div>
        )}
      </div>
    );
  },
};

// ---------- trend：趋势探头 ----------

const TREND: RepairView = {
  zone: ({ level }) => `${level.batchNames.train}：两台现在温度差不多的设备`,
  Deck({ task, plan, editable, set }) {
    const config = task.trend;
    if (!config) return null;
    const probe = plan.probe ?? 'now';
    return (
      <Deck title="趋势探头" note={<p className="hotbar-note">学习机会按探头读出的数自己切一刀：超过的停机检修。</p>}>
        <div className="deck-row">
          <DeckChoice
            legend="探头读什么"
            name="probe"
            options={[
              { value: 'now' as const, label: '现在的温度', note: '只读体检卡上这一刻的读数。' },
              { value: 'trend' as const, label: '一段时间的趋势', note: '读这一段时间里温度每小时变多少。' },
            ]}
            value={probe}
            onChange={(next) => set({ probe: next, window: plan.window ?? config.windows[0], align: plan.align ?? 'past' }, 'probe', 'tap')}
            disabled={!editable}
          />
          {probe === 'trend' && (
            <>
              <DeckKnob
                name="window"
                label="窗口多长：探头看几个小时的读数（也可以在图上拖窗口的左边沿）"
                unit="小时"
                slider={{ min: Math.min(...config.windows), max: Math.max(...config.windows), step: 1 }}
                value={plan.window ?? config.windows[0]}
                onChange={(w) => set({ window: w }, 'window')}
                disabled={!editable}
              />
              {config.centered && (
                <DeckChoice
                  legend="窗口放在哪"
                  name="align"
                  options={[
                    { value: 'past' as const, label: '全在过去', note: '从几个小时前到现在。' },
                    { value: 'centered' as const, label: '以现在为中心', note: '往前、往后各取一半。' },
                  ]}
                  value={plan.align ?? 'past'}
                  onChange={(next) => set({ align: next }, 'align', 'tap')}
                  disabled={!editable}
                />
              )}
            </>
          )}
        </div>
      </Deck>
    );
  },
  Main({ level, task, plan, result, editable, set }) {
    const config = task.trend;
    const info = result.trend;
    if (!config) return null;
    const probe = plan.probe ?? 'now';
    const window = plan.window ?? config.windows[0];
    const align = plan.align ?? 'past';
    const half = Math.floor(window / 2);
    /** 在图上拖窗口的左边沿：拖到几小时前，窗口就从那里开始。和拧“窗口多长”的旋钮是同一回事 */
    const onWindow =
      editable && probe === 'trend'
        ? (hour: number) => {
            const wanted = align === 'past' ? 1 - hour : -2 * hour;
            const next = Math.min(Math.max(...config.windows), Math.max(Math.min(...config.windows), wanted));
            if (next !== window) set({ window: next }, 'dragWindow');
          }
        : undefined;
    const unit = probe === 'now' ? '℃' : '℃/小时';
    const shaded = probe === 'now' ? { from: -0.15, to: 0.15 } : align === 'past' ? { from: -(window - 1), to: 0 } : { from: -half, to: half };
    const spot = config.spotlight.flatMap((id) => task.data.train.filter((c) => c.id === id));
    const values = info ? task.data.train.map((c) => info.values[c.id] ?? 0) : [];
    const lo = Math.min(0, ...values);
    const hi = Math.max(1, ...values);
    const label = probe === 'now' ? '现在的温度（℃）' : '探头读出的数：这一段时间里每小时升几度';
    return (
      <div className="sheets is-pair">
        <Sheet>
          {spot.length > 0 && (
            <SeriesChart
              lines={spot.map((c) => ({ id: c.id, label: `${c.name}（${c.fault ? '后来坏了' : '正常'}）`, fault: c.fault === 1, series: c.series ?? [], future: c.future }))}
              window={shaded}
              onWindow={onWindow}
              summary={`两台设备过去 ${(spot[0].series?.length ?? 1) - 1} 小时的温度。现在都在 ${spot.map((c) => c.series?.[c.series.length - 1]).join(' 和 ')} 度左右；${spot.find((c) => c.fault)?.name ?? ''} 最近几个小时一直在升温，后来坏了。`}
            />
          )}
          {info && spot.length > 0 && (
            <dl className="rp-readout tabular" data-probe-readout>
              {spot.map((c) => (
                <div key={c.id} data-probe-reading={c.id} data-value={info.values[c.id] ?? ''}>
                  <dt>
                    探头在 {c.name} 上读出
                  </dt>
                  <dd>
                    {info.values[c.id] ?? '—'} {unit}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="sheet-note">
            蓝底的一段是探头看的时间{onWindow ? '：拖它左边的把手，改变看多长的一段' : ''}。虚线是“现在之后”的温度：这是历史记录，所以有；今天的设备还没有。
          </p>
        </Sheet>
        {info && (
          <Sheet title={`探头给${level.batchNames.train}里每台设备读出的数`} data-probe-values>
            <CardStrip
              cards={task.data.train}
              valueOf={(c) => info.values[c.id] ?? 0}
              min={Math.floor(lo)}
              max={Math.ceil(hi)}
              threshold={info.threshold}
              label={label}
              summary={`${task.data.train.length} 台设备按探头读出的数排开。学习机${info.threshold === null ? '切不出有用的一刀' : `切在 ${info.threshold}`}，判错 ${result.train?.stats.errors ?? 0} 台。`}
            />
            <FaultLegend extra={['竖线：学习机切的那一刀']} />
          </Sheet>
        )}
      </div>
    );
  },
};

// ---------- text：读工单 ----------

/** 一张工单：一张小纸条，上面是一个一个的词，下面是学习机的判断 */
function Ticket({ card, result, task, showTruth }: { card: DeviceCard; result: RepairResult; task: RepairTask; showTruth: boolean }) {
  const info = result.text!;
  const known = new Set(info.known);
  const reading = info.cards[card.id];
  const row = [...(result.train?.rows ?? []), ...(result.test?.rows ?? [])].find((r) => r.id === card.id);
  const wrong = showTruth && row ? row.pred !== row.fault : false;
  return (
    <li className={`slip ${wrong ? 'is-wrong' : ''}`} data-ticket={card.id} data-wrong={wrong} data-unknown={reading?.unknown ?? 0}>
      <p className="slip-words">
        {(card.tokens ?? []).map((token, i) => {
          if (token.pii) {
            return info.scrub ? (
              <span key={i} className="word is-masked" data-pii="masked">
                〔已脱敏〕
              </span>
            ) : (
              // 没脱敏的时候和别的词一个样：哪些是隐私，要学生自己先说
              <span key={i} className="word" data-pii="shown">
                {token.t}
              </span>
            );
          }
          const mapped = info.reader === 'vector' && task.text ? nearestKnown(token.t, known, task.text) : token.t;
          const unknown = !known.has(mapped);
          return (
            <span key={i} className={`word ${unknown ? 'is-unknown' : ''}`} data-word={token.t} data-word-unknown={unknown}>
              {token.t}
              {mapped !== token.t ? `→${mapped}` : ''}
              {unknown ? '（不认识）' : ''}
            </span>
          );
        })}
      </p>
      <p className="slip-verdict tabular">
        学习机判为：<strong>{row?.pred === 1 ? '要检修' : '没事'}</strong>
        {showTruth && row ? `；实际：${row.fault === 1 ? '要检修' : '没事'}${wrong ? '（判错了）' : ''}` : ''}
        {reading?.top ? `；最起作用的特征：${reading.top}` : '；没有认识的特征'}
      </p>
    </li>
  );
}

const COMPARE_TEXT = { hit: '抹掉了，你也点了', missed: '抹掉了，你没点', extra: '没抹：它不是个人信息', none: '' };

/** 先表态（一）：在样张上点出哪些词是隐私。装上脱敏器之后，对照它抹掉的和自己点的 */
function MarkSheet({ plan, result, editable, set }: ViewProps) {
  const info = result.text;
  if (!info || info.stated.marks.length === 0) return null;
  const { marks } = info.stated;
  const scrub = info.scrub;
  const chosen = plan.marks ?? [];
  const ids = [...new Set(marks.map((m) => m.card))];
  const compare = (m: (typeof marks)[number]) => (m.pii ? (m.marked ? 'hit' : 'missed') : m.marked ? 'extra' : 'none');
  const count = (kind: string) => marks.filter((m) => compare(m) === kind).length;
  return (
    <Sheet className="is-now" title={`先表态：这 ${ids.length} 张样张上，哪些词不该交给学习机？`} data-marks={chosen.length} data-scrub={scrub}>
      <p className="sheet-note">{scrub ? '脱敏器装上了：下面是它抹掉的词，和你点的对照。想改，先把脱敏器拆下来。' : '点一下选中，再点一下取消。点好了，到控制台上装脱敏器，看它抹掉的和你点的一样不一样。'}</p>
      <ul className="rp-samples">
        {ids.map((id) => (
          <li key={id} className="slip" data-mark-card={id}>
            <p className="slip-words">
              {marks
                .filter((m) => m.card === id)
                .map((m) => {
                  const kind = scrub ? compare(m) : 'none';
                  return (
                    <button
                      key={m.key}
                      type="button"
                      className={`word rp-mark ${kind !== 'none' ? `is-${kind}` : ''}`}
                      aria-pressed={m.marked}
                      disabled={!editable || scrub}
                      onClick={() => set({ marks: m.marked ? chosen.filter((k) => k !== m.key) : [...chosen, m.key] }, 'mark', 'tap')}
                      data-mark={m.key}
                      data-compare={scrub ? kind : ''}
                    >
                      {m.word}
                      {kind !== 'none' && <span className="rp-compare">{COMPARE_TEXT[kind]}</span>}
                    </button>
                  );
                })}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 min-h-5 text-sm" role="status" data-mark-summary data-errors={scrub ? info.stated.errors : ''}>
        {scrub
          ? `脱敏器抹掉了 ${count('hit') + count('missed')} 个词，都是姓名和工号。你点中 ${count('hit')} 个，漏了 ${count('missed')} 个，多点了 ${count('extra')} 个。`
          : chosen.length > 0
            ? `你点了 ${chosen.length} 个词。`
            : '还没有点。'}
      </p>
    </Sheet>
  );
}

/** 先表态（二）：给没见过的新词各配一个意思最近的老词。换上词向量探头之后，对照它是怎么换的 */
function TwinSheet({ task, plan, result, editable, set }: ViewProps) {
  const info = result.text;
  const ask = task.text?.ask ?? [];
  if (!info || ask.length === 0) return null;
  const vector = info.reader === 'vector';
  const twins = plan.twins ?? {};
  return (
    <Sheet className="is-now" title={`先表态：夜班的这 ${ask.length} 个新词，各自和上个月的哪个词是一回事？`} data-twins={Object.keys(twins).length} data-vector={vector}>
      <p className="sheet-note">{vector ? '词向量探头换上了：下面是它给每个新词找的老词，和你配的对照。想改，先换回别的探头。' : '每个新词选一个。都配好了，控制台上才能换词向量探头，看它是怎么换的。'}</p>
      <div className="rp-twins">
        {info.stated.twins.map((t) => (
          <div key={t.word} data-twin={t.word} data-guess={t.guess ?? ''}>
            <PaperChoice
              legend={`“${t.word}”最像`}
              name={`twin-${t.word}`}
              options={(ask.find((a) => a.word === t.word)?.options ?? []).map((o) => ({ value: o, label: o }))}
              value={t.guess ?? undefined}
              onChange={(guess) => set({ twins: { ...twins, [t.word]: guess } }, 'twin', 'tap')}
              disabled={!editable || vector}
            />
            {vector && (
              <p className="rp-twin-result" data-twin-ok={t.ok}>
                <StatusIcon status={t.ok ? 'good' : 'warn'} />
                词向量探头把“{t.word}”换成了“{t.actual}”：{t.ok ? '和你配的一样。' : `你配的是“${t.guess ?? '（没配）'}”。`}
              </p>
            )}
          </div>
        ))}
      </div>
    </Sheet>
  );
}

const TEXT: RepairView = {
  zone: () => '工单',
  Deck({ task, plan, result, editable, set }) {
    const config = task.text;
    if (!config) return null;
    const stated = result.text?.stated;
    // 先表态：样张上还没点，不能装脱敏器；新词还没配完，不能用词向量探头
    const unmarked = !!stated && stated.marks.length > 0 && !stated.marks.some((m) => m.marked);
    const unpaired = !!stated && stated.twins.some((t) => t.guess === null);
    const readers = config.readers.filter((reader) => !(reader === 'vector' && unpaired && plan.reader !== 'vector'));
    return (
      <Deck title="文字探头">
        <div className="deck-row">
          <DeckChoice
            legend="脱敏器"
            note={unmarked && plan.scrub !== true ? '先在地上的样张上点出你认为是隐私的词，才能装。' : '个人信息不能交给学习机。'}
            name="scrub"
            options={[
              { value: false, label: '不装' },
              { value: true, label: '装上脱敏器' },
            ]}
            value={plan.scrub === true}
            onChange={(scrub) => set({ scrub }, 'scrub', scrub ? 'place' : 'remove')}
            disabled={!editable || (unmarked && plan.scrub !== true)}
            wrap
          />
          <DeckChoice
            legend="用哪种探头读"
            note={readers.length < config.readers.length ? '词向量探头：先给地上的几个新词配好近义词，才能用。' : undefined}
            name="reader"
            options={readers.map((reader) => ({ value: reader, label: READER_NAMES[reader], note: READER_NOTES[reader] }))}
            value={plan.reader ?? config.readers[0]}
            onChange={(reader) => set({ reader }, 'reader', 'tap')}
            disabled={!editable}
          />
        </div>
      </Deck>
    );
  },
  Main(props) {
    const { level, task, result } = props;
    const config = task.text;
    const info = result.text;
    if (!config) return null;
    if (!info) {
      return (
        <div className="sheet is-note">
          <p className="sheet-note">方案能运行之后，这里显示工单。</p>
        </div>
      );
    }
    const wrongFirst = (cards: readonly DeviceCard[]) => {
      const wrong = new Set((result.train?.rows ?? []).filter((r) => r.pred !== r.fault).map((r) => r.id));
      return [...cards].sort((a, b) => Number(wrong.has(b.id)) - Number(wrong.has(a.id)));
    };
    const unknownFirst = (cards: readonly DeviceCard[]) => [...cards].sort((a, b) => (info.cards[b.id]?.unknown ?? 0) - (info.cards[a.id]?.unknown ?? 0));
    return (
      <div className="sheets">
        <MarkSheet {...props} />
        <TwinSheet {...props} />
        <div className="sheets is-pair">
          <section className="slips">
            <h3 className="slips-title">
              {level.batchNames.train}（共 {task.data.train.length} 张，判错的排在前面，这里列 6 张）
            </h3>
            <ul data-tickets="train">
              {wrongFirst(task.data.train)
                .slice(0, 6)
                .map((card) => (
                  <Ticket key={card.id} card={card} result={result} task={task} showTruth />
                ))}
            </ul>
          </section>
          <section className="slips">
            <h3 className="slips-title">
              {level.batchNames.test}（共 {task.data.test.length} 张，还没有结论，这里列 6 张）
            </h3>
            <ul data-tickets="test">
              {unknownFirst(task.data.test)
                .slice(0, 6)
                .map((card) => (
                  <Ticket key={card.id} card={card} result={result} task={task} showTruth={false} />
                ))}
            </ul>
          </section>
        </div>
        <Sheet title="学习机最看重的特征">
          <ul className="chips tabular" data-features>
            {info.top.map(({ feature, weight }) => (
              <li key={feature} className="chip" data-feature={feature}>
                {feature}：{weight > 0 ? '偏向要检修' : '偏向没事'}（{weight > 0 ? '+' : '−'}
                {Math.abs(weight).toFixed(2)}）
              </li>
            ))}
          </ul>
          <p className="sheet-note mt-1">带“+”号的是词组：两个挨着的词。</p>
        </Sheet>
        {config.readers.includes('vector') && (
          <Sheet title="词向量：意思相近的词挨在一起">
            <WordMap embedding={config.embedding} known={new Set(info.known)} summary="每个词是平面上的一个点。训练时见过的词是实心点，没见过的是空心点；“杂音”挨着“异响”，“稳定”挨着“平稳”，“显著”挨着“明显”。" />
            <p className="sheet-note mt-1">实心点是{level.batchNames.train}里出现过的词，空心点是没见过的。位置是手工摆的示意。</p>
          </Sheet>
        )}
      </div>
    );
  },
};

// ---------- trace：追查源头 ----------

const TRACE: RepairView = {
  zone: ({ level, result }) => (result.trace ? `${level.batchNames.train}：${result.trace.original.n} 件里有 ${result.trace.original.defects} 件缺陷` : level.batchNames.train),
  Deck({ task, plan, editable, set }) {
    const config = task.trace;
    if (!config) return null;
    const machines = traceMachines(config);
    const repairs = plan.repairs ?? [];
    const full = repairs.length >= config.budget;
    return (
      <Deck title="追查" note={<p className="hotbar-note">线索只能告诉你先查谁。要证实，得检修一台、重新生产一批，看缺陷件有没有少下来。</p>}>
        <div className="deck-row">
          <fieldset className="dial is-repairs">
            <legend>检修一台，重新生产一批</legend>
            <p className="dial-note tabular" data-repairs={repairs.length}>
              已经检修 {repairs.length} 台，最多 {config.budget} 台。
            </p>
            <div className="repair-stages">
              {config.stages.map((stage) => (
                <div key={stage.name} className="repair-stage">
                  <span>{stage.name}</span>
                  {stage.machines.map((m) => (
                    <Button key={m.id} small onClick={() => set({ repairs: [...repairs, m.id] }, 'repair', 'place')} disabled={!editable || full || repairs.includes(m.id)} data-repair={m.id}>
                      检修{m.name}
                    </Button>
                  ))}
                </div>
              ))}
            </div>
          </fieldset>
          <DeckChoice
            legend="点名：源头是哪一台"
            name="cause"
            options={machines.map((m) => ({ value: m.id, label: m.name }))}
            value={plan.cause}
            onChange={(cause) => set({ cause }, 'cause', 'tap')}
            disabled={!editable}
            wrap
          />
        </div>
      </Deck>
    );
  },
  Actions({ plan, editable, set }) {
    return (
      <Button className="btn-big" onClick={() => set({ repairs: [], cause: undefined }, 'resetRepairs', 'remove')} disabled={!editable || (plan.repairs ?? []).length === 0} data-action="reset-repairs">
        从头再查（撤销全部检修）
      </Button>
    );
  },
  Main({ task, result }) {
    const config = task.trace;
    const info = result.trace;
    if (!config || !info) return null;
    const machines = traceMachines(config);
    const name = (id: string) => machines.find((m) => m.id === id)?.name ?? id;
    const tally = new Map(info.original.machines.map((m) => [m.id, m]));
    const habits = Object.entries(config.follow).map(([from, to]) => {
      const [best, p] = Object.entries(to).sort((a, b) => b[1] - a[1])[0];
      return `${name(from)}出来的零件，${Math.round(p * 100)}% 送去${name(best)}`;
    });
    const curves = Object.entries(config.curves);
    return (
      <div className="sheets">
        <div className="sheets is-pair">
          <Sheet title="线索一：经过每台设备的零件">
            <table className="sheet-table tabular" data-tally>
              <thead>
                <tr>
                  <th>工序</th>
                  <th>设备</th>
                  <th>经过它的零件</th>
                  <th>其中缺陷件</th>
                  <th>占比</th>
                </tr>
              </thead>
              <tbody>
                {config.stages.flatMap((stage) =>
                  stage.machines.map((m) => {
                    const t = tally.get(m.id);
                    return (
                      <tr key={m.id} data-machine={m.id} data-rate={t?.rate ?? 0}>
                        <td className="text-ink-2">{stage.name}</td>
                        <th scope="row">{m.name}</th>
                        <td>{t?.passed ?? 0} 件</td>
                        <td>{t?.defects ?? 0} 件</td>
                        <td>{t?.rate ?? 0}%</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
            <p className="sheet-note mt-1">路线的习惯：{habits.join('；')}。</p>
          </Sheet>
          <Sheet title="线索二：工单和巡检记录">
            <ul className="list-disc space-y-0.5 pl-5 text-[0.8125rem]" data-clues>
              {config.clues.map((clue, i) => (
                <li key={i}>{clue.text}</li>
              ))}
            </ul>
          </Sheet>
        </div>
        {curves.length > 0 && (
          <Sheet title="线索三：当班的温度曲线">
            <SeriesChart
              lines={curves.map(([id, series]) => ({ id, label: name(id), fault: id === curves.reduce((a, b) => (b[1][b[1].length - 1] > a[1][a[1].length - 1] ? b : a))[0], series }))}
              window={null}
              summary={`几台设备当班 ${curves[0][1].length - 1} 个小时的温度：${curves.map(([id, s]) => `${name(id)}从 ${s[0]} 度到 ${s[s.length - 1]} 度`).join('；')}。`}
            />
            <p className="sheet-note">橙色的是当班升温最多的一台。</p>
          </Sheet>
        )}
        <Sheet title="检修之后重新生产的结果" className="is-now">
          {info.runs.length === 0 ? (
            <p className="sheet-note">还没有检修过。在下面的控制台上检修一台设备，这里会多出一行。</p>
          ) : (
            <ol className="space-y-1" data-runs>
              {info.runs.map((run, i) => {
                const before = i === 0 ? info.original.defects : info.runs[i - 1].batch.defects;
                return (
                  <li key={i} className="flex items-start gap-1.5 text-[0.8125rem]" data-run={run.repaired} data-dropped={run.dropped} data-defects={run.batch.defects}>
                    <StatusIcon status={run.dropped ? 'good' : 'info'} />
                    <span className="tabular">
                      检修{name(run.repaired)}，重新生产 {run.batch.n} 件：缺陷 {run.batch.defects} 件（上一批 {before} 件）。
                      <span className="font-bold">{run.dropped ? '缺陷降下来了。' : '没有明显变化。'}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </Sheet>
      </div>
    );
  },
};

export const VIEWS: Record<RepairTask['mode'], RepairView> = {
  rule: RULE,
  guess: GUESS,
  ensemble: ENSEMBLE,
  boost: BOOST,
  trend: TREND,
  text: TEXT,
  trace: TRACE,
};
