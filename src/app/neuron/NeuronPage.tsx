import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BIAS_RANGE,
  initialNeuronPlan,
  judgeChip,
  judgeNeuron,
  NEURON,
  NEURON_ISSUE_TEXT,
  NEURON_METRIC_TEXT,
  neuronConstraintText,
  neuronMetric,
  neuronTasks,
  neuronViolationText,
  PLAIN_RANGE,
  runNeuron,
  softGateText,
  stationConstraintValue,
  TRAIN_TREND_TEXT,
  trainedGateText,
  trainTrend,
  WEIGHT_STEPS,
  type NeuronLevel,
  type NeuronPlan,
  type NeuronResult,
  type NeuronTask,
  type PartRow,
  type SoftGate,
} from '../../core';
import { Sprite } from '../art/pixel';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx, type Sfx } from '../fx/sound';
import { Deck, DeckChoice, DeckKnob, LedRequirements, LedStat, StationStage, type Speech } from '../station/Stage';
import { useStation, type StationTexts } from '../station/Station';
import { useProgress } from '../store/progress';
import { Button, StatusIcon } from '../ui/kit';
import { GateFlow, shown, type FlowEnd } from './GateFlow';
import { Plane, type PlaneLine, type PlanePoint } from './Plane';
import { lineAt, PART_TICKS, ReturnLine } from './ReturnLine';
import { TrainChart } from './TrainChart';

/**
 * 拆机关的关卡页。
 *
 * 画面是像素车间（外壳在 station/Stage.tsx）：拆开的元件摆在地上的工作台上，一个软闸门一台机器，
 * 面板上是它的两个权重和偏置；旁边一张纸，画着两个读数的散点图和切分线。
 * 用哪个元件、最后怎么判定这些选项在控制台上；订单和结果浮在右边。
 *
 * 第三版加的三样：
 * - 拆开看：在图上选一个零件，每台机器上显示它的两个读数怎样流进来、乘权重、加偏置、灯亮不亮（GateFlow）。
 * - 装回生产线：送检之后验收批一件一件过闸门、落箱（ReturnLine），放完才出验收结果。
 * - 第 3 关让芯片自己调：点“训练”，九个数自己动，图上的线跟着挪，损失曲线一点一点长（TrainChart）。
 */

const TEXTS: StationTexts<NeuronResult> = {
  metricText: NEURON_METRIC_TEXT,
  metricValue: neuronMetric,
  constraintText: neuronConstraintText,
  violationText: neuronViolationText,
  haltedText: (r) => r.issues.map((code) => NEURON_ISSUE_TEXT[code]).join(''),
  passText: (r) => (r.training ? `训练了 ${r.training.epochs} 轮。试产批 ${r.train.stats.n} 件判错 ${r.train.stats.errors} 件，验收批 ${r.test.stats.n} 件判错 ${r.test.stats.errors} 件。` : `验收批 ${r.test.stats.n} 件：判错 ${r.test.stats.errors} 件，送复核 ${r.test.stats.reviewed} 件。`),
};

const ZERO: SoftGate = [0, 0, 0];
const signedText = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');

/** 拆机关墙根的杂物：工具柜、电缆盘、灭火器 */
const DECOR = ['prop:toolchest', 'prop:reel', 'prop:ext'] as const;

/** 这些要求量的是试产批和训练本身：不用送检就知道够不够 */
const LIVE_METRICS = ['trainErrors', 'epochs'];

/** 一个拆开的软闸门：一台机器，面板上两个权重各五档，偏置一个旋钮；铭牌上写着它现在算的是什么。children 是选中零件时的“流进来”那一块 */
function GateEditor({ id, title, names, gate, onChange, disabled, children }: { id: string; title: string; names: [string, string]; gate: SoftGate; onChange(next: SoftGate, sound?: Sfx): void; disabled: boolean; children?: ReactNode }) {
  return (
    <div className="gate" data-gate={id}>
      <div className="gate-head">
        <Sprite name="gate" px={2} />
        <p className="gate-title">
          {title}
          <span className="gate-count tabular" data-gate-text={id}>
            {softGateText(gate, names[0], names[1])}
          </span>
        </p>
      </div>
      <div className="gate-panel mt-1.5">
        <div className="deck-row">
          {[0, 1].map((i) => (
            <DeckChoice
              key={i}
              legend={`${names[i]}的权重`}
              name={`w${i + 1}-${id}`}
              options={WEIGHT_STEPS.map((w) => ({ value: w, label: signedText(w) }))}
              value={gate[i]}
              onChange={(w) => onChange(i === 0 ? [w, gate[1], gate[2]] : [gate[0], w, gate[2]], 'tap')}
              disabled={disabled}
            />
          ))}
        </div>
        <DeckKnob name={`bias-${id}`} label="偏置" slider={{ ...BIAS_RANGE }} value={gate[2]} onChange={(b) => onChange([gate[0], gate[1], b])} disabled={disabled} />
        {children}
      </div>
    </div>
  );
}

/** 自己调的闸门：没有旋钮可拧，面板上是它现在的三个数 */
function TrainedGate({ id, title, names, knobs, children }: { id: string; title: string; names: [string, string]; knobs: readonly number[]; children?: ReactNode }) {
  const labels = [`${names[0]}的权重`, `${names[1]}的权重`, '偏置'];
  return (
    <div className="gate" data-gate={id}>
      <div className="gate-head">
        <Sprite name="gate" px={2} />
        <p className="gate-title">
          {title}
          <span className="gate-count tabular" data-gate-text={id}>
            {trainedGateText(knobs, names[0], names[1])}，再过平滑输出
          </span>
        </p>
      </div>
      <div className="gate-panel mt-1.5">
        <dl className="nr-knobs tabular">
          {labels.map((label, i) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd data-knob-now={`${id}-${i}`} data-value={knobs[i]}>
                {shown(knobs[i])}
              </dd>
            </div>
          ))}
        </dl>
        {children}
      </div>
    </div>
  );
}

export function NeuronPage({ level }: { level: NeuronLevel }) {
  const tasks = useMemo(() => neuronTasks(level), [level]);
  const s = useStation<NeuronTask, NeuronPlan, NeuronResult>(level, tasks, (task) => initialNeuronPlan(level, task));
  const { task, plan, editable } = s;
  const motion = useProgress((p) => p.settings.motion);
  /** 装回生产线的回放 */
  const linePlay = usePlayback();
  /** 训练的回放 */
  const trainPlay = usePlayback();
  const [space, setSpace] = useState<'input' | 'hidden'>('input');
  /** 图上选中的零件 */
  const [picked, setPicked] = useState<string | null>(null);
  /** 生产线的回放已经装好的那一次送检 */
  const [armed, setArmed] = useState<NeuronResult | null>(null);
  /** 正在放的那一段训练是从第几帧开始的 */
  const [runFrom, setRunFrom] = useState<number | null>(null);

  // 训练的各帧在内核里有缓存：再训练几轮、重新渲染都不会重算
  const live = useMemo(() => runNeuron(task, plan), [task, plan]);
  const chip = task.mode === 'chip';
  const training = task.mode === 'train';
  const layered = chip || training;
  const unit = plan.unit ?? task.units[0];
  const view = layered ? space : 'input';

  // ---------- 送检：先装回生产线，一件一件过 ----------

  /** 送检了、生产线正在过件的那一次；教师模式下还没揭晓时先不放 */
  const replaying = s.pending && !s.pending.concealed ? s.pending.result : null;
  useEffect(() => {
    if (!replaying) return;
    linePlay.load(replaying.test.rows.length * PART_TICKS, motionAllowed(motion));
    setArmed(replaying);
    sfx('start');
    // 只在一次新的送检开始回放时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying]);
  // 放完了：出验收结果
  const replayDone = !!replaying && armed === replaying && !linePlay.active;
  useEffect(() => {
    if (replayDone) s.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayDone]);
  // 每落箱一件，响一声：判对了是一种，判错了是另一种
  const dropped = replaying && armed === replaying ? lineAt(linePlay.pos, replaying.test.rows.length).dropped : 0;
  useEffect(() => {
    if (!replaying || dropped === 0 || !motionAllowed(motion)) return;
    sfx(replaying.test.rows[dropped - 1]?.wrong ? 'dropBad' : 'drop');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped]);
  /** 生产线上摆的是哪一次送检：正在过的，或者上一次的 */
  const lineResult = replaying ?? (s.submitted?.status === 'done' ? s.submitted : null);

  // ---------- 训练 ----------

  const setup = training ? task.train : null;
  const epochs = plan.epochs ?? 0;
  const frames = live.training?.frames ?? [];
  const animating = training && runFrom !== null && trainPlay.active;
  const frameIndex = animating ? Math.min(frames.length - 1, runFrom + trainPlay.pos) : frames.length - 1;
  const frame = frames[frameIndex] ?? null;
  /** 图上、机器上现在显示的九个数 */
  const knobs = frame?.knobs ?? null;
  /** 试产批上现在显示的逐件结果：训练放到半路时，按那一帧的九个数判 */
  const batch = useMemo(() => (animating && knobs ? judgeChip(knobs, task.data.train) : live.train), [animating, knobs, live, task]);
  const trap = task.pass.some((c) => c.type === 'minTrainErrors');

  /** 改方案。sound 是这一下操作的声音；拖旋钮不出声 */
  const set = (patch: Partial<NeuronPlan>, type: string, sound?: Sfx) => {
    if (sound) sfx(sound);
    s.setPlan({ ...plan, ...patch }, { type, data: patch });
  };
  /** 再训练一批：在前面训练到的地方接着走 */
  const trainMore = () => {
    if (!editable || !setup || animating || epochs >= setup.maxEpochs) return;
    const next = Math.min(setup.maxEpochs, epochs + setup.batch);
    sfx('start');
    s.setPlan({ ...plan, epochs: next }, { type: 'train', data: { rate: plan.rate, start: plan.start, epochs: next } });
    setRunFrom(epochs / setup.every);
    trainPlay.load((next - epochs) / setup.every, motionAllowed(motion));
  };
  const submit = () => {
    if (animating) trainPlay.finish();
    const result = runNeuron(task, plan);
    const verdict = judgeNeuron(level, task, result);
    // 先装回生产线，验收批一件一件过完，再出验收结果
    if (result.status === 'done') s.stage(result, verdict);
    else s.submit(result, verdict);
  };

  // ---------- 图 ----------

  const byId = useMemo(() => new Map(batch.rows.map((r) => [r.id, r])), [batch]);
  const points: PlanePoint[] = task.data.train.map((p) => {
    const row = byId.get(p.id);
    const at = view === 'hidden' && row?.hidden ? { x: row.hidden[0], y: row.hidden[1] } : { x: p.hole, y: p.shaft };
    return { id: p.id, ...at, ok: p.ok === 1, wrong: !!row?.wrong, review: row?.verdict === 'review', edge: !!p.tags?.includes('edge') };
  });
  const lineOf = (g: readonly number[] | undefined, label: string): PlaneLine[] => (g && (g[0] !== 0 || g[1] !== 0) ? [{ a: g[0], b: g[1], c: g[2], label }] : []);
  const gates = training && knobs ? { h1: knobs.slice(0, 3), h2: knobs.slice(3, 6), out: knobs.slice(6, 9) } : { h1: plan.h1, h2: plan.h2, out: plan.out };
  const lines: PlaneLine[] = layered
    ? view === 'hidden'
      ? lineOf(gates.out, '第三个闸门')
      : [...lineOf(gates.h1, '中间闸门一'), ...lineOf(gates.h2, '中间闸门二')]
    : unit === 'plain'
      ? [plan.reading === 'shaft' ? { a: 0, b: -1, c: plan.threshold ?? 0, label: '普通闸门' } : { a: 1, b: 0, c: -(plan.threshold ?? 0), label: '普通闸门' }]
      : lineOf(plan.gate, '软闸门');
  const stats = batch.stats;
  const summary =
    live.status === 'done'
      ? `试产批 ${stats.n} 件：判错 ${stats.errors} 件，其中放行了不合格的 ${stats.missed} 件、拦下了合格的 ${stats.falseReject} 件，送复核 ${stats.reviewed} 件。`
      : '方案还不能运行。';
  /** 中间闸门的输出只有 0 和 1 时，四个角上各有几件 */
  const discrete = chip && view === 'hidden' && !plan.linear;
  const corners = discrete ? ['00', '10', '01', '11'].map((key) => ({ key, ok: points.filter((p) => `${p.x}${p.y}` === key && p.ok).length, bad: points.filter((p) => `${p.x}${p.y}` === key && !p.ok).length })) : [];

  // ---------- 拆开看：选中的零件怎样流过每台机器 ----------

  const hasMachines = layered || unit === 'soft';
  const pick: PartRow | null = hasMachines && live.status === 'done' ? (batch.rows.find((r) => r.id === picked) ?? null) : null;
  const READINGS: [string, string] = ['孔径', '轴径'];
  const HIDDEN_NAMES: [string, string] = training ? ['闸门一的输出', '闸门二的输出'] : ['闸门一的结果', '闸门二的结果'];
  const hardEnd = (z: number, on: string, off: string): FlowEnd => (z >= 0 ? { lamp: 'on', text: `加起来不小于 0，${on}` } : { lamp: 'off', text: `加起来小于 0，${off}` });
  /** 最后那个闸门（或者唯一的那个）：灯亮就放行 */
  const finalEnd = (row: PartRow): FlowEnd => {
    if (training) return row.verdict === 'pass' ? { lamp: 'on', text: `过平滑输出，分数 ${row.score}，不低于 0.5，放行` } : { lamp: 'off', text: `过平滑输出，分数 ${row.score}，低于 0.5，拦下` };
    if (!chip && plan.smooth) {
      if (row.verdict === 'review') return { lamp: 'dim', text: `过平滑输出，分数 ${row.score}，离 0.5 不到 ${plan.band}：拿不准，送复核` };
      return row.verdict === 'pass' ? { lamp: 'on', text: `过平滑输出，分数 ${row.score}，放行` } : { lamp: 'off', text: `过平滑输出，分数 ${row.score}，拦下` };
    }
    return hardEnd(row.z, '放行', '拦下');
  };
  /** 中间闸门：结果交给第三个闸门 */
  const hiddenEnd = (row: PartRow, i: 0 | 1): FlowEnd => {
    const out = row.hidden?.[i] ?? 0;
    if (training) return { lamp: out >= 0.5 ? 'on' : 'off', text: `过平滑输出，得 ${out}（越接近 1 越亮），交给第三个闸门` };
    if (plan.linear) return { lamp: 'dim', text: `判定去掉了，原样把 ${shown(out)} 交给第三个闸门` };
    return hardEnd(row.zs?.[i] ?? 0, '记 1，交给第三个闸门', '记 0，交给第三个闸门');
  };
  const flow = (id: string, gate: readonly number[] | undefined, hidden: 0 | 1 | null, last: boolean) => {
    if (!pick || !gate) return null;
    const inputs: [number, number] = last && layered ? (pick.hidden ?? [0, 0]) : [pick.hole, pick.shaft];
    return <GateFlow id={id} part={pick.id} names={last && layered ? HIDDEN_NAMES : READINGS} inputs={inputs} gate={gate} end={hidden !== null ? hiddenEnd(pick, hidden) : finalEnd(pick)} />;
  };

  // ---------- 师傅的话 ----------

  const issueText = live.issues.map((code) => NEURON_ISSUE_TEXT[code]).join('');
  const speech = ((): Speech => {
    if (live.status !== 'done') return { tone: 'warn', text: issueText || '方案还不能运行。' };
    if (replaying) return { tone: 'info', text: '装回生产线了：验收批一件一件过闸门，落进箱子。全部过完，验收结果才出来。' };
    if (training && setup) {
      if (animating) return { tone: 'info', text: '芯片正在自己调：看机器上的九个数、图上的两条线，还有损失曲线。' };
      if (epochs === 0) return { tone: 'info', text: `选好步长和起点，点“训练 ${setup.batch} 轮”。这一关的闸门都是平滑输出，芯片才知道该往哪边挪。` };
      const trend = trainTrend(frames);
      const full = epochs >= setup.maxEpochs;
      const tail = trap
        ? trend === 'learned'
          ? '这个起点学得会，不是要找的，换一个起点。'
          : full
            ? '训练满了还有判错的：看看够不够订单要的件数。'
            : '接着训练，训练满了才知道它是不是真的卡住了。'
        : trend === 'learned'
          ? '可以装回生产线送检了。'
          : full
            ? '已经到轮数的上限了：换步长或者换起点，从头再来。'
            : '';
      return { tone: trend === 'learned' && !trap ? 'good' : trend === 'bouncing' || trend === 'flat' ? 'warn' : 'info', text: `训练了 ${epochs} 轮。${TRAIN_TREND_TEXT[trend]}${tail}` };
    }
    if (view === 'hidden') return { tone: 'info', text: '这张图上，每个零件按两个中间闸门的结果重新摆了位置。第三个闸门就在这张图上切一刀。' };
    return { tone: 'info', text: '图上是试产批。把线调到分得开合格和不合格，再送检；送检时看的是另一批没见过的零件。' };
  })();

  // ---------- 控制台上的操作 ----------

  const deck =
    training && setup ? (
      <Deck title="训练台" note={<p className="hotbar-note">芯片每一轮把试产批算一遍，九个数各朝“错得少一点”的方向挪一小步。你只定步长和起点。</p>}>
        <div className="deck-row">
          {setup.rates.length > 1 ? (
            <DeckChoice
              legend="步长：每一步挪多大"
              note="换了步长，从起点重新训练。"
              name="rate"
              options={setup.rates.map((rate) => ({ value: rate, label: String(rate) }))}
              value={plan.rate}
              onChange={(rate) => set({ rate, epochs: 0 }, 'rate', 'tap')}
              disabled={!editable || animating}
            />
          ) : (
            <div className="hotbar-limits deck-meter">
              <p className="meter-label">步长（这张订单上定死了）</p>
              <p className="meter-value tabular" data-rate={setup.rates[0]}>
                {setup.rates[0]}
              </p>
            </div>
          )}
          <DeckChoice
            legend="从哪个起点出发"
            note="每个起点是随手拧的九个数。换了起点，从头训练。"
            name="start"
            options={setup.starts.map((st) => ({ value: st.id, label: `${st.id} 号` }))}
            value={plan.start}
            onChange={(start) => set({ start, epochs: 0 }, 'start', 'tap')}
            disabled={!editable || animating}
          />
          <div className="hotbar-limits deck-meter">
            <p className="meter-label">训练了</p>
            <p className="meter-value tabular" data-epochs={epochs}>
              {frame?.epoch ?? 0} 轮
            </p>
            <p className="meter-label">最多 {setup.maxEpochs} 轮</p>
          </div>
        </div>
      </Deck>
    ) : chip ? (
      <Deck title="拆开的双层芯片" note={<p className="hotbar-note">前两个闸门各看孔径和轴径，第三个闸门看前两个的结果。三台机器都摆在地上。</p>}>
        <div className="deck-row">
          <DeckChoice
            legend="先猜再看：中间闸门的判定"
            note="去掉判定，中间闸门只把加权和原样交给第三个闸门。还夹得住吗？"
            name="linear"
            options={[
              { value: false, label: '保留' },
              { value: true, label: '去掉' },
            ]}
            value={plan.linear === true}
            onChange={(linear) => set({ linear }, 'linear', 'tap')}
            disabled={!editable}
          />
        </div>
      </Deck>
    ) : (
      <Deck title="元件" note={<p className="hotbar-note">{unit === 'plain' ? '普通闸门只看一个读数，切出来的线是横平竖直的。' : '软闸门拆开了，摆在地上：两个读数各乘一个权重，加上偏置，不小于 0 就放行。'}</p>}>
        <div className="deck-row">
          {task.units.length > 1 && (
            <DeckChoice
              legend="用哪个元件"
              name="unit"
              options={[
                { value: 'plain' as const, label: '普通闸门' },
                { value: 'soft' as const, label: '软闸门（可以拆开）' },
              ]}
              value={unit}
              onChange={(u) => set(u === 'plain' ? { unit: 'plain', reading: plan.reading ?? 'hole', threshold: plan.threshold ?? 5, gate: undefined } : { unit: 'soft', gate: plan.gate ?? ZERO }, 'unit', 'tap')}
              disabled={!editable}
              wrap
            />
          )}

          {unit === 'plain' && (
            <>
              <DeckChoice
                legend="看哪个读数"
                name="reading"
                options={[
                  { value: 'hole' as const, label: '孔径', note: '不小于阈值放行' },
                  { value: 'shaft' as const, label: '轴径', note: '不大于阈值放行' },
                ]}
                value={plan.reading ?? 'hole'}
                onChange={(reading) => set({ reading }, 'reading', 'tap')}
                disabled={!editable}
              />
              <DeckKnob name="threshold" label="阈值" slider={{ ...PLAIN_RANGE }} value={plan.threshold ?? 5} onChange={(threshold) => set({ threshold }, 'knob')} disabled={!editable} />
            </>
          )}

          {unit === 'soft' && task.bands.length > 0 && (
            <>
              <DeckChoice
                legend="最后那道判定"
                name="smooth"
                options={[
                  { value: false, label: '硬判定', note: '加权和不小于 0 就放行。' },
                  { value: true, label: '平滑输出，接打分表', note: '输出 0 到 1 的分数，靠近 0.5 的送复核。' },
                ]}
                value={plan.smooth === true}
                onChange={(smooth) => set(smooth ? { smooth: true, band: plan.band ?? task.bands[0] } : { smooth: false, band: undefined }, 'smooth', 'tap')}
                disabled={!editable}
              />
              {plan.smooth && (
                <DeckChoice
                  legend="复核带宽"
                  note="分数离 0.5 不到这么多的，送复核。"
                  name="band"
                  options={task.bands.map((b) => ({ value: b, label: String(b) }))}
                  value={plan.band}
                  onChange={(band) => set({ band }, 'band', 'tap')}
                  disabled={!editable}
                />
              )}
            </>
          )}
        </div>
      </Deck>
    );

  // 双层芯片有两张图：孔径和轴径，中间闸门的输出。训练的按钮也在这一排
  const actions = (
    <>
      {layered && (
        <div className="hud-batches" role="group" aria-label="看哪张图">
          <span className="hud-caption" aria-hidden>
            看图
          </span>
          {(['input', 'hidden'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setSpace(v)} aria-pressed={view === v} data-space={v} className="hud-tab">
              {v === 'input' ? '孔径和轴径' : '中间闸门的输出'}
            </button>
          ))}
        </div>
      )}
      {training && setup && (
        <>
          <Button className="btn-big" onClick={() => set({ epochs: 0 }, 'train-reset', 'remove')} disabled={!editable || animating || epochs === 0} data-action="reset-train">
            回到起点
          </Button>
          <Button className="btn-big btn-go" onClick={trainMore} disabled={!editable || animating || epochs >= setup.maxEpochs} data-action="train">
            <Sprite name="ui:play" px={2} />
            {epochs === 0 ? `开始训练 ${setup.batch} 轮` : `再训练 ${setup.batch} 轮`}
          </Button>
        </>
      )}
    </>
  );

  const side = (
    <>
    <section className="led text-sm" aria-label="试产批上的结果">
      <h2 className="led-title">试产批上的结果</h2>
      {live.status === 'done' ? (
        <div data-summary data-batch="train">
          <dl className="led-stats tabular">
            <LedStat name="errors" label="判错" value={stats.errors} note={`件，共 ${stats.n} 件`} />
            <LedStat name="missed" label="放行了不合格的" value={stats.missed} note="件" />
            <LedStat name="falseReject" label="拦下了合格的" value={stats.falseReject} note="件" />
            {task.bands.length > 0 && <LedStat name="reviewed" label="送复核" value={stats.reviewed} note="件" />}
            {training && frame && <LedStat name="loss" label="损失" value={frame.loss} />}
          </dl>
          <LedRequirements
            rows={task.pass.map((c) => {
              const info = NEURON.constraints[c.type];
              // 量试产批和训练轮数的要求现在就能判；量验收批的，送检之后才知道
              const direct = LIVE_METRICS.includes(info?.metric ?? '') && !animating;
              const judged = direct ? live : s.submitted;
              const value = judged ? stationConstraintValue(NEURON, c.type, judged) : Number.NaN;
              return {
                type: c.type,
                text: neuronConstraintText(c),
                ok: judged && Number.isFinite(value) ? (info?.bound === 'min' ? value >= c.value : value <= c.value) : null,
                note: judged && Number.isFinite(value) ? `${direct ? '现在是' : '上次送检是'} ${value}` : LIVE_METRICS.includes(info?.metric ?? '') ? '训练停下来就知道' : '送检之后才知道',
              };
            })}
          />
        </div>
      ) : (
        <p className="led-note">方案能运行之后，这里显示结果。</p>
      )}
    </section>
    {/* 损失曲线：贴在右边，往下滚去看机器的时候也一直看得见 */}
    {training && setup && live.status === 'done' && (
      <section className="sheet nr-loss" aria-label="损失曲线" data-training={animating ? 'running' : 'idle'}>
        <h2 className="sheet-title">损失曲线：试产批上平均错了多少</h2>
        <TrainChart frames={frames} upto={frameIndex} maxEpochs={setup.maxEpochs} />
      </section>
    )}
    </>
  );

  const machines =
    training && knobs ? (
      <>
        <TrainedGate id="h1" title="中间闸门一" names={READINGS} knobs={knobs.slice(0, 3)}>
          {flow('h1', knobs.slice(0, 3), 0, false)}
        </TrainedGate>
        <TrainedGate id="h2" title="中间闸门二" names={READINGS} knobs={knobs.slice(3, 6)}>
          {flow('h2', knobs.slice(3, 6), 1, false)}
        </TrainedGate>
        <TrainedGate id="out" title="第三个闸门（看前两个的输出）" names={['闸门一的输出', '闸门二的输出']} knobs={knobs.slice(6, 9)}>
          {flow('out', knobs.slice(6, 9), null, true)}
        </TrainedGate>
      </>
    ) : chip ? (
      <>
        <GateEditor id="h1" title="中间闸门一" names={['孔径', '轴径']} gate={plan.h1 ?? ZERO} onChange={(h1, sound) => set({ h1 }, 'gate', sound)} disabled={!editable}>
          {flow('h1', plan.h1 ?? ZERO, 0, false)}
        </GateEditor>
        <GateEditor id="h2" title="中间闸门二" names={['孔径', '轴径']} gate={plan.h2 ?? ZERO} onChange={(h2, sound) => set({ h2 }, 'gate', sound)} disabled={!editable}>
          {flow('h2', plan.h2 ?? ZERO, 1, false)}
        </GateEditor>
        <GateEditor id="out" title="第三个闸门（看前两个的结果）" names={['闸门一的结果', '闸门二的结果']} gate={plan.out ?? ZERO} onChange={(out, sound) => set({ out }, 'gate', sound)} disabled={!editable}>
          {flow('out', plan.out ?? ZERO, null, true)}
        </GateEditor>
      </>
    ) : unit === 'soft' ? (
      <GateEditor id="gate" title="拆开的软闸门" names={['孔径', '轴径']} gate={plan.gate ?? ZERO} onChange={(gate, sound) => set({ gate }, 'gate', sound)} disabled={!editable}>
        {flow('gate', plan.gate ?? ZERO, null, true)}
      </GateEditor>
    ) : null;

  const line = lineResult && (
    <div className="nr-return">
      <ReturnLine rows={lineResult.test.rows} pos={replaying ? (armed === replaying ? linePlay.pos : 0) : lineResult.test.rows.length * PART_TICKS} review={task.bands.length > 0} replaying={!!replaying} />
      {replaying && linePlay.total > 0 && <ReplayBar playback={linePlay} />}
    </div>
  );

  const hiddenAxis = (n: string) => (training ? { label: `中间闸门${n}的输出（0 到 1）`, min: 0, max: 1 } : { label: plan.linear ? `中间闸门${n}的加权和` : n === '一' ? '中间闸门一的结果（放行 1，拦下 0）' : '中间闸门二的结果' });

  return (
    <StationStage s={s} mode={task.mode} texts={TEXTS} speech={speech} actions={actions} onSubmit={submit} submitLabel="装回生产线，送检" deck={deck} side={side} decor={DECOR}>
      <section className="zone">
        <h2 className="zone-tag">{replaying ? '装回生产线：验收批正在过' : view === 'hidden' ? '中间闸门的输出' : '试产批：孔径和轴径'}</h2>
        {/* 生产线正在过件时摆在最上面；过完了挪到工作台下面，留着上一次送检的样子 */}
        {replaying && line}
        {/* 训练的回放条：紧挨着它管的那几台机器和那张图 */}
        {animating && (
          <div className="nr-return" data-train-replay>
            <ReplayBar playback={trainPlay} />
          </div>
        )}
        <div className="nr-bench">
          {machines && <div className="nr-bench-units">{machines}</div>}
          <div className="sheet nr-bench-plot">
            {live.status === 'done' ? (
              <Plane
                points={points}
                lines={lines}
                view={view}
                x={view === 'hidden' ? hiddenAxis('一') : { label: '孔径', min: 0, max: 10 }}
                y={view === 'hidden' ? hiddenAxis('二') : { label: '轴径', min: 0, max: 10 }}
                discrete={discrete}
                summary={summary}
                selected={pick?.id ?? null}
                onSelect={hasMachines ? setPicked : undefined}
              />
            ) : (
              <p className="flex items-start gap-1.5 font-semibold" role="status" data-halted>
                <StatusIcon status="warn" />
                {issueText}
              </p>
            )}
            {hasMachines && live.status === 'done' && (
              <p className="nr-pick">
                <label htmlFor="nr-part">拆开看：选一个零件，看它怎样流过闸门</label>
                <select id="nr-part" value={pick?.id ?? ''} onChange={(e) => setPicked(e.target.value || null)} data-part-select>
                  <option value="">不看</option>
                  {batch.rows.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id}：孔径 {r.hole}，轴径 {r.shaft}，{r.ok === 1 ? '合格' : '不合格'}
                    </option>
                  ))}
                </select>
                <span className="sheet-note">也可以直接点图上的零件。算式显示在{layered ? '左边三台机器上' : '软闸门那台机器上'}。</span>
              </p>
            )}
            {corners.length > 0 && (
              <table className="sheet-table tabular mt-2" data-corners>
                <thead>
                  <tr>
                    <th>闸门一的结果</th>
                    <th>闸门二的结果</th>
                    <th>合格件</th>
                    <th>不合格件</th>
                  </tr>
                </thead>
                <tbody>
                  {corners.map((c) => (
                    <tr key={c.key} data-corner={c.key} data-ok={c.ok} data-bad={c.bad}>
                      <td>{c.key[0] === '1' ? '放行' : '拦下'}</td>
                      <td>{c.key[1] === '1' ? '放行' : '拦下'}</td>
                      <td>{c.ok}</td>
                      <td>{c.bad}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="sheet-note mt-2">
              {view === 'hidden'
                ? training
                  ? '每个零件按两个中间闸门的输出重新摆了位置，都是 0 到 1 之间的分数。第三个闸门在这张图上切一刀。训练的时候，零件在这张图上会跟着挪。'
                  : '每个零件按两个中间闸门的结果重新摆了位置：同一个角上的零件排成一小堆，它们的位置其实是同一个点。第三个闸门在这张图上切一刀；线正好穿过一个角时，加权和等于 0，那个角上的零件算放行。'
                : `合格的条件：间隙（孔径 − 轴径）${level.spec.max === undefined ? `不小于 ${level.spec.min}` : `在 ${level.spec.min} 到 ${level.spec.max} 之间`}。${training ? '两条线是两个中间闸门各自的分界（输出正好 0.5 的地方）。' : '线的哪一侧放行，由权重的正负决定。'}`}
            </p>
          </div>
        </div>
        {!replaying && line}
      </section>
    </StationStage>
  );
}
