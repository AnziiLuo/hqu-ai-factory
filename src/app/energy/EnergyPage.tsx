import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  ENERGY,
  ENERGY_ISSUE_TEXT,
  ENERGY_METRIC_TEXT,
  ENERGY_SOURCE_NAMES,
  ENERGY_SOURCE_NOTES,
  TRIP_BANDS,
  cartMoveText,
  descentBowl,
  energyConstraintText,
  energyMetric,
  energyTasks,
  energyViolationText,
  initialEnergyPlan,
  judgeEnergy,
  predictorText,
  runEnergy,
  stationConstraintValue,
  tripBandOf,
  tripBandText,
  tripGuessText,
  tripsIfExtended,
  type BatchResult,
  type EnergyLevel,
  type EnergyPlan,
  type EnergyResult,
  type EnergyStats,
  type EnergyTask,
  type Shift,
  type TripBand,
} from '../../core';
import { Sprite, spriteUrl } from '../art/pixel';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx, type Sfx } from '../fx/sound';
import { Deck, DeckChoice, DeckKnob, LedRequirements, LedStat, StationStage, type Speech } from '../station/Stage';
import { snapTo, useStation, type StationTexts } from '../station/Station';
import { logEvent, useProgress } from '../store/progress';
import { Button, Card, StatusIcon } from '../ui/kit';
import { Bowl } from './Bowl';
import { EnergyChart, type ChartPoint } from './EnergyChart';
import { PowerRoom, replayAt, SHIFT_TICKS } from './PowerRoom';

/**
 * 能源站的关卡页。学生调方案时，历史班次上的结果随手就算出来；送检时按没见过的那一批班次判定。
 *
 * 画面是像素车间（外壳在 station/Stage.tsx）：预估器的旋钮、选项和仪表在控制台上，
 * 配电房和预订看板立在地上，订单和结果浮在右边。
 *
 * 订单考核的是没见过的那一批班次时，送检之后先“开工”：那一批班次一个一个地过，
 * 配电房里功率表涨上去、和预订线比，订少了总开关跳下来；图上的点跟着一个一个落下。放完才出验收结果。
 *
 * 几关各自的玩法：
 * - 第 3 关“先表态”（订单的 stake 是 line）：先交一条自己拉的线，“一键校准”才能按；校准之后自己的线留在图上。
 * - 第 4 关：预估器画成 U 形槽里的小车（Bowl.tsx）。
 * - 第 6 关：没有人说哪个班次异常，学生在图上的点或开关上点选要放到一边的班次；下一张订单沿用这个选择。
 * - 第 7 关“先表态”（stake 是 trips）：先猜照样预估会跳闸几个，才能送检；开过工之后说猜中没有。
 * 先表态只是界面上的次序，不进方案、不改判定。
 */

type View = 'train' | 'test';

const TEXTS: StationTexts<EnergyResult> = {
  metricText: ENERGY_METRIC_TEXT,
  metricValue: energyMetric,
  constraintText: energyConstraintText,
  violationText: energyViolationText,
  haltedText: (r) => r.issues.map((code) => ENERGY_ISSUE_TEXT[code]).join(''),
  passText: (r) => `送检的 ${r.test.stats.n} 个班次：平均偏差 ${r.test.stats.mae} 千瓦，跳闸 ${r.test.stats.trips} 个班次。`,
};

/** 送检时量的指标，在历史班次上对应的是哪一个 */
const ON_HISTORY: Record<string, string> = { mae: 'trainMae', rmse: 'trainRmse', r2: 'trainR2', trips: 'trainTrips', avgWaste: 'trainAvgWaste' };

/** 能源站墙根的杂物：配电柜、电缆盘、灭火器 */
const DECOR = ['prop:cabinet', 'prop:reel', 'prop:ext'] as const;

const snap = snapTo;

function pointsOf(shifts: readonly Shift[], batch: BatchResult, feature: string, series: 0 | 1, aside: readonly string[] = []): ChartPoint[] {
  const byId = new Map(batch.rows.map((r) => [r.id, r]));
  return shifts.flatMap((shift) => {
    const row = byId.get(shift.id);
    return row ? [{ id: shift.id, name: shift.name, x: shift.x[feature] ?? 0, actual: row.actual, reserved: row.reserved, trip: row.trip, rated: row.rated, aside: aside.includes(shift.id), series }] : [];
  });
}

/** 看板上这一批班次的几个数 */
function StatsBlock({ stats, flags, kept }: { stats: EnergyStats; flags: { r2: boolean; rmse: boolean; trips: boolean }; kept?: EnergyStats | null }) {
  return (
    <>
      <dl className="led-stats tabular">
        <LedStat name="mae" label="平均偏差" value={stats.mae} note="千瓦" />
        {flags.rmse && <LedStat name="rmse" label="均方根偏差" value={stats.rmse} note="千瓦" />}
        {flags.r2 && <LedStat name="r2" label="R²（比只报平均数好多少）" value={stats.r2 ?? '—'} />}
        {flags.trips && <LedStat name="trips" label="跳闸" value={stats.trips} note={`个班次，共 ${stats.n} 个`} />}
        {flags.trips && <LedStat name="avgWaste" label="平均每班多订" value={stats.avgWaste} note="千瓦" />}
      </dl>
      {kept && flags.rmse && (
        <div className="led-rule" data-kept-stats>
          <table className="led-table tabular">
            <thead>
              <tr>
                <th>同一条线，偏差这样算</th>
                <th>平均偏差</th>
                <th>均方根偏差</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">含你放到一边的班次</th>
                <td data-cell="all-mae">{stats.mae}</td>
                <td data-cell="all-rmse">{stats.rmse}</td>
              </tr>
              <tr>
                <th scope="row">不含你放到一边的班次</th>
                <td data-cell="kept-mae">{kept.mae}</td>
                <td data-cell="kept-rmse">{kept.rmse}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function EnergyPage({ level }: { level: EnergyLevel }) {
  const tasks = useMemo(() => energyTasks(level), [level]);
  /** 第 6 关：学生在上一张订单上放到一边的班次，下一张订单沿用 */
  const [carried, setCarried] = useState<string[] | null>(null);
  const s = useStation<EnergyTask, EnergyPlan, EnergyResult>(level, tasks, (task) => {
    const base = initialEnergyPlan(level, task);
    return task.mode === 'clean' && task.index > 0 && carried ? { ...base, drop: false, exclude: carried } : base;
  });
  const { task, plan, editable } = s;
  const motion = useProgress((p) => p.settings.motion);
  const playback = usePlayback();
  const [view, setView] = useState<{ task: string; view: View }>({ task: task.id, view: 'train' });
  /** 图上或开关上正指着的班次：配电房的功率表显示它 */
  const [lit, setLit] = useState<string | null>(null);
  /** 回放已经装好的那一次送检 */
  const [armed, setArmed] = useState<EnergyResult | null>(null);
  /** 先表态（第 3 关）：学生自己交过的那条线 */
  const [mine, setMine] = useState<{ slope: number; intercept: number } | null>(null);
  /** 先表态（第 7 关）：猜的是哪一档；交过“照样预估”的方案、看过它开工没有 */
  const [guess, setGuess] = useState<TripBand | null>(null);
  const [sawExtended, setSawExtended] = useState(false);
  /** 师傅要插一句的话（例如放到一边的班次满了）；改了方案就收回 */
  const [notice, setNotice] = useState<string | null>(null);
  // “重做这一关”回到第一张订单的开头：先表态的东西也从头来
  const fresh = s.phase === 'intro' && s.taskIndex === 0;
  useEffect(() => {
    if (!fresh) return;
    setMine(null);
    setGuess(null);
    setSawExtended(false);
    setNotice(null);
    setCarried(null);
  }, [fresh]);

  const live = useMemo(() => runEnergy(task, plan), [task, plan]);
  /** 送检了、正在开工的那一次；教师模式下还没揭晓时先不放 */
  const replaying = s.pending && !s.pending.concealed ? s.pending.result : null;
  // 换了订单，回到历史班次
  const showing: View = replaying ? 'test' : view.task === task.id && s.submitted ? view.view : 'train';
  const shown = replaying ?? (showing === 'test' && s.submitted ? s.submitted : live);

  // 开工：装入回放。一个班次分几小步，关掉动画时直接到结尾
  useEffect(() => {
    if (!replaying) return;
    playback.load(replaying.test.rows.length * SHIFT_TICKS, motionAllowed(motion));
    setArmed(replaying);
    sfx('start');
    // 只在一次新的送检开始回放时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying]);
  // 放完了：出验收结果
  const replayDone = !!replaying && armed === replaying && !playback.active;
  useEffect(() => {
    if (replayDone) s.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayDone]);

  const batchRows = showing === 'test' ? shown.test.rows : shown.train.rows;
  const batchShifts = showing === 'test' ? task.data.test : task.data.train;
  const at = replaying && armed === replaying ? replayAt(playback.pos, batchRows.length) : null;
  const litIndex = lit === null ? -1 : batchRows.findIndex((r) => r.id === lit);
  const room = replaying
    ? { index: at?.index ?? null, settled: at?.settled ?? false, revealed: at?.revealed ?? 0 }
    : { index: litIndex >= 0 ? litIndex : null, settled: true, revealed: batchRows.length };

  // 每亮出一个班次的结果，响一声：跳闸，或者硬币落箱
  const heard = at?.revealed ?? 0;
  useEffect(() => {
    if (!replaying || heard === 0 || !motionAllowed(motion)) return;
    sfx(replaying.test.rows[heard - 1]?.trip ? 'trip' : 'coin');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard]);

  const names = Object.fromEntries(Object.entries(level.readings).map(([key, r]) => [key, r.name]));
  const feature = level.readings[task.feature];
  const featureName = feature?.name ?? task.feature;
  const single = task.mode === 'line' || task.mode === 'descent' || task.mode === 'transfer' || (task.mode === 'clean' && shown.features.length === 1);
  const hasMargin = !!task.sliders.margin;
  const flags = {
    r2: task.autofit || task.mode === 'transfer' || task.mode === 'meters' || task.pass.some((c) => c.type === 'minR2'),
    rmse: task.mode === 'clean',
    trips: hasMargin || task.mode === 'transfer' || task.pass.some((c) => c.type === 'maxTrips' || c.type === 'maxAvgWaste'),
  };
  const { train: trainName, test: testName } = level.batchNames;

  /** 改方案。sound 是这一下操作的声音；拖旋钮不出声 */
  const set = (patch: Partial<EnergyPlan>, type: string, sound?: Sfx) => {
    if (sound) sfx(sound);
    setNotice(null);
    s.setPlan({ ...plan, ...patch }, { type, data: patch });
  };
  const testCount = task.data.test.length;
  /** 先猜再送检：还没猜 */
  const mustGuess = task.stake === 'trips' && guess === null;
  /** 先交自己的线：还没交过 */
  const mustStake = task.stake === 'line' && mine === null;
  const submit = () => {
    if (mustGuess) {
      setNotice(`先回答我的问题：照样预估，${testCount} 个班次会跳闸几个？在控制台上选一个，再送检。`);
      return;
    }
    const result = runEnergy(task, plan);
    const verdict = judgeEnergy(level, task, result);
    setView({ task: task.id, view: 'train' });
    setLit(null);
    setNotice(null);
    if (result.status === 'done') {
      if (task.stake === 'line' && !plan.auto && plan.slope !== undefined && plan.intercept !== undefined) {
        const start = initialEnergyPlan(level, task);
        // 进来时摆好的那条线原样交上来，不算自己拉的
        if (plan.slope === start.slope && plan.intercept === start.intercept) setNotice('这还是进来时那条水平线。先自己拉一拉（拖线的两头，或者拧旋钮），再交上来。');
        else setMine({ slope: plan.slope, intercept: plan.intercept });
      }
      if (task.stake === 'trips' && plan.scope !== 'range') setSawExtended(true);
      if (task.mode === 'clean' && task.index === 0) setCarried(result.excluded);
    }
    // 订单考核的是没见过的那一批：先让那一批班次一个一个地过，放完再出验收结果
    if (result.status === 'done' && !judgedNow) s.stage(result, verdict);
    else s.submit(result, verdict);
  };

  /** 在图上拖线：数值对齐到旋钮的格子上，和拧旋钮是同一回事。没有变就不动，免得拖一下记一串日志 */
  const draggable = editable && showing === 'train';
  const onLine =
    draggable && task.mode === 'line' && task.sliders.slope && task.sliders.intercept
      ? (next: { slope: number; intercept: number }) => {
          const slope = snap(next.slope, task.sliders.slope!);
          const intercept = snap(next.intercept, task.sliders.intercept!);
          if (!plan.auto && slope === plan.slope && intercept === plan.intercept) return;
          set({ slope, intercept, auto: false }, 'drag');
        }
      : undefined;
  const onLevel =
    draggable && task.mode === 'constant' && task.sliders.value
      ? (next: number) => {
          const value = snap(next, task.sliders.value!);
          if (value !== plan.value) set({ value }, 'drag');
        }
      : undefined;

  /** 第 6 关：把一个班次放到一边，或者放回来 */
  const aside = plan.exclude ?? [];
  const toggleAside = (id: string) => {
    if (aside.includes(id)) set({ exclude: aside.filter((x) => x !== id) }, 'exclude', 'remove');
    else if (aside.length >= task.maxExclude) {
      sfx('fail');
      setNotice(`最多放 ${task.maxExclude} 个班次到一边。想换一个，先把放着的再点一下，放回来。`);
    } else set({ exclude: [...aside, id] }, 'exclude', 'place');
  };
  const pick = draggable && task.mode === 'clean' ? { onToggle: toggleAside } : null;

  // ---------- 图 ----------

  const points = useMemo(() => {
    if (shown.status !== 'done') return [];
    if (showing === 'test') return pointsOf(task.data.test, shown.test, task.feature, 0);
    const main = pointsOf(task.data.train, shown.train, task.feature, 0, shown.excluded);
    return shown.extra ? [...main, ...pointsOf(task.data.extra, shown.extra, task.feature, 1)] : main;
  }, [shown, showing, task]);

  const model = shown.predictor;
  const line = single && model ? { slope: model.weights[task.feature] ?? 0, intercept: model.intercept, margin: shown.margin } : null;
  // 第 3 关：自己交过的那条线留在图上，和现在的线并排。两条线重合的时候不用画
  const ghost = single && mine && line && (line.slope !== mine.slope || line.intercept !== mine.intercept) ? { ...mine, label: '灰色虚线：你自己交的那条线' } : null;
  /** 自己的线在上周班次上的成绩：和校准的线对照 */
  const mineStats = useMemo(() => (mine ? runEnergy(task, mine).train.stats : null), [task, mine]);
  // 第 4 关：槽底在哪儿
  const bowl = useMemo(() => (task.mode === 'descent' ? descentBowl(task.data.train, task.feature) : null), [task]);
  // 第 7 关：照样预估实际跳了几个。交过那份方案、看过它开工之后才说
  const guessText =
    task.stake === 'trips' && guess && s.submitted && !s.pending
      ? sawExtended
        ? tripGuessText(guess, tripsIfExtended(task) ?? 0, testCount)
        : `你猜的是“${tripBandText(guess, testCount)}”。这次交的不是“照样预估”，它会跳几个还没有验证：想知道，就选“照样预估”送检一次。`
      : null;
  const guessHit = sawExtended && guess ? tripBandOf(tripsIfExtended(task) ?? 0, testCount) === guess : null;
  const batchName = showing === 'test' ? testName : trainName;
  // 回放时图上标出刚亮出结果的那个班次；功率表还在往上涨的时候先不标，免得图上先把结果说了
  const spotted = at && at.index !== null && at.settled ? (batchRows[at.index]?.id ?? null) : null;
  // 新设备那一关可以换校准用的数据：历史上的成绩看的是“校准用的那些班次”
  const byFit = task.mode === 'transfer' && showing === 'train';
  const stats = showing === 'test' ? shown.test.stats : byFit ? shown.fit : shown.train.stats;
  const resultTitle = replaying ? `${testName}：正在开工` : showing === 'test' ? `${testName}上的结果` : byFit ? `校准用的 ${shown.fitCount} 个班次上的结果` : `${trainName}上的结果`;
  const issueText = shown.issues.map((code) => ENERGY_ISSUE_TEXT[code]).join('');
  const summary =
    shown.status === 'done'
      ? `${batchName}，共 ${stats.n} 个：平均偏差 ${stats.mae} 千瓦，${stats.trips} 个班次订少了。每个班次的数字可以在图下面的开关上或者数据表里看。`
      : '方案还不能运行。';

  // ---------- 订单的每一条要求：现在满足没有 ----------

  const historyOf = (type: string) => ENERGY.constraints[type]?.metric ?? '';
  /** 这张订单的要求量的都是历史班次：不用送检就知道够不够 */
  const judgedNow = task.pass.every((c) => !(historyOf(c.type) in ON_HISTORY));
  const requirements = task.pass.map((c) => {
    const metric = historyOf(c.type);
    // 量历史班次的要求，现在就能判；量送检那一批的，送检之后才知道。上一次送检时方案没能运行的，等于还没有送检
    const direct = !(metric in ON_HISTORY);
    const judged = direct ? live : s.submitted?.status === 'done' ? s.submitted : null;
    const value = judged ? stationConstraintValue(ENERGY, c.type, judged) : Number.NaN;
    const ok = judged && Number.isFinite(value) ? (ENERGY.constraints[c.type]?.bound === 'min' ? value >= c.value : value <= c.value) : null;
    const history = direct || task.mode === 'transfer' ? null : energyMetric(ON_HISTORY[metric], live);
    const note = [history !== null && Number.isFinite(history) ? `${trainName}上现在是 ${history}` : '', judged && Number.isFinite(value) ? `${direct ? '现在是' : '上次送检是'} ${value}` : ''].filter(Boolean).join('；');
    return { type: c.type, text: energyConstraintText(c), ok, note: note || undefined };
  });

  // ---------- 各种玩法的操作 ----------

  const descent = task.descent;
  const steps = plan.steps ?? 0;
  const chosen = plan.meters ?? [];
  const spent = task.meters.filter((m) => chosen.includes(m.key)).reduce((sum, m) => sum + m.cost, 0);
  const spanOf = (key: string) => {
    const values = task.data.train.map((shift) => shift.x[key] ?? 0);
    return Math.max(...values) - Math.min(...values);
  };

  /** 师傅现在说的话：现在最该知道的一件事。拖旋钮时这句话不变，数字看右边的看板 */
  const speech = ((): Speech => {
    if (shown.status !== 'done') return { tone: 'warn', text: issueText || '方案还不能运行。' };
    if (notice && !replaying) return { tone: 'warn', text: notice };
    if (replaying) return { tone: 'info', text: `${testName}开工了，一个班次一个班次地过。看配电房的功率表：涨过了预订线，总开关就跳下来。` };
    if (showing === 'test') return { tone: 'info', text: `这是上一次送检时的方案在${testName}上的结果。改了方案要重新送检才会变。` };
    if (task.mode === 'descent') {
      const now = live.path[live.path.length - 1];
      const before = live.path[live.path.length - 2];
      if (steps === 0 || !now || !before) return { tone: 'info', text: '选一个步长，点“走一步”：预估器朝着偏差变小的方向挪一步。' };
      const worse = now.mae > before.mae;
      return { tone: worse ? 'warn' : 'info', text: `走了 ${steps} 步，平均偏差 ${now.mae} 千瓦，${worse ? '比上一步大了' : now.mae < before.mae ? '比上一步小了' : '和上一步一样'}。${cartMoveText(before, now)}` };
    }
    if (mustGuess) return { tone: 'info', text: `先别急着开工。这台预估器在老设备上 R² 很高，照样用到新设备上，${testCount} 个班次会跳闸几个？在控制台上选一个，猜错了不要紧。` };
    if (guessText && sawExtended) return { tone: 'info', text: `${guessText}现在想办法让它一个也不跳。` };
    if (mustStake) return { tone: 'info', text: '先自己拉一条线：拖线的两头，或者拧旋钮。拉好了点“送检”交上来，过不过都行；交过一次，“一键校准”才能按。' };
    if (plan.auto && mine) return { tone: 'good', text: '黑线是校准算出来的，灰色的虚线是你自己交的那条。右边的看板上有两条线的成绩。拖动旋钮就改回手调。' };
    if (task.stake === 'line' && mine) return { tone: 'info', text: '你的线交过了。现在可以按“一键校准”，看它算出来的线和你的差在哪儿。' };
    if (plan.auto) return { tone: 'good', text: '现在用的是校准算出来的线。拖动旋钮就改回手调。' };
    if (judgedNow) return { tone: 'info', text: `这张订单看的是${trainName}上的结果：右边的要求满足了，就可以送检。` };
    return { tone: 'info', text: `先在${trainName}上把方案调好，再点“送检”。送检时不看${trainName}，看的是${testName}。` };
  })();

  const marginKnob = hasMargin && task.sliders.margin && (
    <DeckKnob name="margin" label="安全余量：每个班次在预估之上再多订" unit="千瓦" slider={task.sliders.margin} value={plan.margin ?? 0} onChange={(margin) => set({ margin }, 'knob')} disabled={!editable} />
  );

  const deck =
    task.mode === 'meters' ? (
      // 选装仪表：和质检线的元件栏一样，一格一块表，末尾是预算
      <div className="hotbar" style={{ '--slots': task.meters.length, '--limits': task.budget !== null ? '8.5rem' : '0rem' } as CSSProperties}>
        <div className="hotbar-info">
          <h2 className="hotbar-title">仪表架</h2>
          <p className="hotbar-note">装上的仪表，预估器会自动校准出它的系数。</p>
        </div>
        <div className="hotbar-row">
          <ul className="hotbar-slots" aria-label="装哪几块仪表">
            {task.meters.map((meter) => {
              const info = level.readings[meter.key];
              const on = chosen.includes(meter.key);
              return (
                <li key={meter.key}>
                  <label className={`slot ${on ? 'is-on' : ''} ${editable ? '' : 'is-locked'}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!editable}
                      onChange={() => set({ meters: on ? chosen.filter((k) => k !== meter.key) : [...chosen, meter.key] }, 'meter', on ? 'remove' : 'place')}
                      data-meter={meter.key}
                      className="slot-check"
                      style={on ? { backgroundImage: spriteUrl('ui:check') } : undefined}
                    />
                    <span className="slot-icon">
                      <Sprite name={`meter:${meter.key}`} px={3} />
                    </span>
                    <span className="slot-name">{info?.meter ?? meter.key}</span>
                    <span className="slot-hint">读{info?.name ?? meter.key}</span>
                    <span className="slot-cost tabular">价钱 {meter.cost}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {task.budget !== null && (
            <dl className="hotbar-limits tabular">
              <div className={spent > task.budget ? 'is-over' : ''} data-spent={spent}>
                <dt>仪表花费{spent > task.budget ? '（超出预算了）' : ''}</dt>
                <dd>
                  {spent} / {task.budget}
                </dd>
              </div>
            </dl>
          )}
        </div>
        {marginKnob && <div className="deck-row">{marginKnob}</div>}
      </div>
    ) : (
      <Deck
        title="预估器"
        note={
          task.mode === 'constant' ? (
            <p className="hotbar-note">所有班次都按这一个数预订。图上的黑线就是它。</p>
          ) : task.mode === 'line' ? (
            <p className="hotbar-note" {...(task.autofit ? { 'data-auto': plan.auto ? 'on' : 'off' } : {})}>
              预估器读{featureName}，按一条线报数：预估功率 = 截距 + 斜率 × {featureName}。
              {task.autofit ? `“一键校准”按${trainName}，直接算出偏差平方和最小的那条线。` : ''}
              {mustStake ? '先交一条自己拉的线，它才能按。' : ''}
            </p>
          ) : task.mode === 'descent' ? (
            <p className="hotbar-note">每按一下“走一步”，预估器朝着偏差变小的方向挪一步，槽里的小车跟着动。步长决定一步挪多大。</p>
          ) : task.mode === 'clean' ? (
            <p className="hotbar-note">上周有一个班次设备卡滞，记录上没写是哪一个。在图上点一个点（或者它下面的开关），把它放到一边：校准时不算它。</p>
          ) : (
            <p className="hotbar-note">定好用哪些数据校准，超出校准范围的班次怎么订。</p>
          )
        }
      >
        <div className="deck-row">
          {task.mode === 'constant' && task.sliders.value && (
            <DeckKnob name="value" label="每个班次预订" unit="千瓦" slider={task.sliders.value} value={plan.value ?? task.sliders.value.min} onChange={(value) => set({ value }, 'knob')} disabled={!editable} />
          )}

          {task.mode === 'line' && task.sliders.slope && task.sliders.intercept && (
            <>
              <DeckKnob
                name="slope"
                label={`斜率：${featureName}每多 1${feature?.unit ?? ''}，多订几千瓦`}
                slider={task.sliders.slope}
                value={plan.auto ? snap(model?.weights[task.feature] ?? 0, task.sliders.slope) : (plan.slope ?? 0)}
                onChange={(slope) => set({ slope, intercept: plan.auto ? snap(model?.intercept ?? 0, task.sliders.intercept!) : (plan.intercept ?? 0), auto: false }, 'knob')}
                disabled={!editable}
              />
              <DeckKnob
                name="intercept"
                label={`截距：${featureName}为 0 时订多少`}
                unit="千瓦"
                slider={task.sliders.intercept}
                value={plan.auto ? snap(model?.intercept ?? 0, task.sliders.intercept) : (plan.intercept ?? 0)}
                onChange={(intercept) => set({ intercept, slope: plan.auto ? snap(model?.weights[task.feature] ?? 0, task.sliders.slope!) : (plan.slope ?? 0), auto: false }, 'knob')}
                disabled={!editable}
              />
            </>
          )}

          {task.mode === 'descent' && descent && (
            <>
              <DeckChoice
                legend="步长"
                note="换了步长，从出厂设置重新走。"
                name="rate"
                options={descent.rates.map((rate) => ({ value: rate, label: String(rate) }))}
                value={plan.rate}
                onChange={(rate) => set({ rate, steps: 0 }, 'rate', 'tap')}
                disabled={!editable}
              />
              <div className="hotbar-limits deck-meter">
                <p className="meter-label">走了</p>
                <p className="meter-value tabular" data-steps={steps}>
                  {steps} 步
                </p>
                <p className="meter-label">最多 {descent.maxSteps} 步</p>
              </div>
            </>
          )}

          {task.mode === 'clean' && (
            <div className="hotbar-limits deck-meter aside-meter" data-aside-count={shown.excluded.length} data-aside={shown.excluded.join(' ')}>
              <p className="meter-label">放到一边的班次</p>
              <p className="meter-value tabular">
                {shown.excluded.length} / {task.maxExclude} 个
              </p>
              <p className="meter-label">
                {shown.excluded.length === 0
                  ? `${trainName}全部拿来校准`
                  : shown.excluded.map((id) => `第 ${task.data.train.findIndex((x) => x.id === id) + 1} 班 ${task.data.train.find((x) => x.id === id)?.name ?? ''}`).join('、')}
              </p>
            </div>
          )}

          {task.mode === 'transfer' && task.stake === 'trips' && (
            <DeckChoice
              legend={`师傅问：照样预估，${testCount} 个班次会跳闸几个？`}
              note={s.submitted ? '已经开过工了，猜的不能再改。' : '先猜，再送检。猜错了不影响通关。'}
              name="guess"
              options={TRIP_BANDS.map((band) => ({ value: band, label: tripBandText(band, testCount) }))}
              value={guess ?? undefined}
              onChange={(band) => {
                sfx('tap');
                setNotice(null);
                setGuess(band);
                logEvent(level.id, 'guess', { task: task.id, guess: band });
              }}
              disabled={!editable || !!s.submitted}
              wrap
            />
          )}

          {task.mode === 'transfer' && (
            <>
              <DeckChoice
                legend="用哪些数据校准"
                name="source"
                options={task.sources.map((source) => ({ value: source, label: ENERGY_SOURCE_NAMES[source], note: ENERGY_SOURCE_NOTES[source] }))}
                value={plan.source ?? task.sources[0]}
                onChange={(source) => set({ source }, 'source', 'tap')}
                disabled={!editable}
              />
              <DeckChoice
                legend="超出校准范围的班次"
                note={`${featureName}超出校准数据的范围时怎么订。设备的铭牌功率是 ${task.nameplate} 千瓦。`}
                name="scope"
                options={[
                  { value: 'all' as const, label: '照样预估', note: '把线接着往外伸。' },
                  { value: 'range' as const, label: '按铭牌功率订', note: '不相信伸出去的线，按设备的最大功率订。' },
                ]}
                value={plan.scope ?? 'all'}
                onChange={(scope) => set({ scope }, 'scope', 'tap')}
                disabled={!editable}
              />
            </>
          )}

          {marginKnob}
        </div>
      </Deck>
    );

  const actions = (
    <>
      {s.submitted && !replaying && (
        <div className="hud-batches" role="group" aria-label="看哪一批班次">
          <span className="hud-caption" aria-hidden>
            班次
          </span>
          {(['train', 'test'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView({ task: task.id, view: v })} aria-pressed={showing === v} data-view={v} className="hud-tab">
              {v === 'train' ? trainName : `${testName}（上次送检）`}
            </button>
          ))}
        </div>
      )}
      {task.mode === 'line' && task.autofit && (
        <Button className="btn-big btn-go" onClick={() => set({ auto: true }, 'autofit', 'start')} disabled={!editable || !!plan.auto || mustStake} data-action="autofit" data-locked={mustStake || undefined}>
          <Sprite name="ui:aim" px={2} />
          一键校准
        </Button>
      )}
      {task.mode === 'clean' && (
        <Button className="btn-big" onClick={() => set({ exclude: [] }, 'exclude', 'remove')} disabled={!editable || aside.length === 0} data-action="clear-aside">
          全部放回来
        </Button>
      )}
      {task.mode === 'descent' && descent && (
        <>
          <Button className="btn-big" onClick={() => set({ steps: 0 }, 'step', 'remove')} disabled={!editable || steps === 0} data-action="reset-steps">
            回到出厂设置
          </Button>
          <Button className="btn-big btn-go" onClick={() => set({ steps: steps + 1 }, 'step', 'tap')} disabled={!editable || steps >= descent.maxSteps} data-action="step">
            <Sprite name="ui:play" px={2} />
            走一步
          </Button>
          <Button className="btn-big" onClick={() => set({ steps: descent.maxSteps }, 'step', 'start')} disabled={!editable || steps >= descent.maxSteps} data-action="step-all">
            走完 {descent.maxSteps} 步
          </Button>
        </>
      )}
    </>
  );

  /** 历史班次里跳闸的，有几个是放到一边的 */
  const asideTrips = shown.train.rows.filter((r) => r.trip && shown.excluded.includes(r.id)).length;

  const side = (
    <>
      {/* 结果：一块黑底亮字的看板 */}
      <section className="led text-sm" aria-label={resultTitle}>
        <h2 className="led-title">{resultTitle}</h2>
        {replaying ? (
          <p className="led-note" data-replaying>
            已经过了 {room.revealed}/{batchRows.length} 个班次。全部过完，验收结果才出来。
          </p>
        ) : shown.status === 'done' ? (
          <div data-summary data-batch={showing}>
            <StatsBlock stats={stats} flags={flags} kept={showing === 'train' ? shown.trainKept : null} />
            {showing === 'train' && flags.rmse && !shown.trainKept && (
              <p className="led-note mt-2" data-no-aside>
                还没有放到一边的班次。放一个，这里就多出“含、不含它”两行，对照两种偏差各变了多少。
              </p>
            )}
            {showing === 'train' && flags.trips && asideTrips > 0 && (
              <p className="led-note mt-2" data-aside-trips={asideTrips}>
                跳闸的班次里有 {asideTrips} 个是你放到一边的班次：校准时没有算它，加多少余量也兜不住它。
              </p>
            )}
            {showing === 'train' && plan.auto && mine && mineStats && (
              <div className="led-rule" data-compare-lines>
                <table className="led-table tabular">
                  <thead>
                    <tr>
                      <th>{trainName}上</th>
                      <th>平均偏差</th>
                      <th>R²</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">你自己交的线</th>
                      <td data-cell="mine-mae">{mineStats.mae}</td>
                      <td data-cell="mine-r2">{mineStats.r2 ?? '—'}</td>
                    </tr>
                    <tr>
                      <th scope="row">一键校准的线</th>
                      <td data-cell="auto-mae">{stats.mae}</td>
                      <td data-cell="auto-r2">{stats.r2 ?? '—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            {guessText && (
              <p className="led-note mt-2" data-guess-result data-hit={guessHit === null ? 'unknown' : guessHit}>
                {guessText}
              </p>
            )}
            <LedRequirements rows={requirements} />
          </div>
        ) : (
          <p className="led-note">方案能运行之后，这里显示结果。</p>
        )}
      </section>

      {task.mode === 'descent' && live.path.length > 1 && (
        <Card title="每一步之后：小车的位置和平均偏差">
          <table className="tabular w-full text-xs" data-path>
            <thead>
              <tr className="text-left text-ink-2">
                <th className="px-3 py-1 font-normal">第几步</th>
                <th className="py-1 font-normal">斜率</th>
                <th className="py-1 font-normal">截距</th>
                <th className="py-1 font-normal">离槽底</th>
                <th className="py-1 pr-3 font-normal">平均偏差</th>
              </tr>
            </thead>
            <tbody>
              {live.path.map((p, i) => {
                const worse = i > 0 && p.mae > live.path[i - 1].mae;
                return (
                  <tr key={p.step} className="border-t border-hairline" data-step={p.step} data-worse={worse}>
                    <th scope="row" className="px-3 py-0.5 text-left font-normal">
                      {p.step === 0 ? '出厂' : p.step}
                    </th>
                    <td className="py-0.5">{p.slope.toFixed(2)}</td>
                    <td className="py-0.5">{p.intercept.toFixed(1)}</td>
                    <td className="py-0.5" data-offset={p.offset}>
                      {Math.abs(p.offset).toFixed(1)}
                      {p.offset < 0 ? '（对面）' : ''}
                    </td>
                    <td className={`py-0.5 pr-3 ${worse ? 'font-semibold' : ''}`}>
                      {p.mae}
                      {worse ? ' ↑' : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {task.mode === 'meters' && model && live.features.length > 0 && (
        <Card title="每块仪表的系数">
          <table className="tabular w-full text-xs" data-weights>
            <thead>
              <tr className="text-left text-ink-2">
                <th className="px-3 py-1 font-normal">读数</th>
                <th className="py-1 font-normal">系数</th>
                <th className="py-1 pr-3 font-normal">影响（千瓦）</th>
              </tr>
            </thead>
            <tbody>
              {live.features.map((key) => (
                <tr key={key} className="border-t border-hairline" data-weight={key}>
                  <th scope="row" className="px-3 py-0.5 text-left font-normal">
                    {level.readings[key]?.name ?? key}
                  </th>
                  <td className="py-0.5">{(model.weights[key] ?? 0).toFixed(3)}</td>
                  <td className="py-0.5 pr-3" data-impact>
                    {Math.abs((model.weights[key] ?? 0) * spanOf(key)).toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 pb-2 pt-1 text-xs text-ink-2">影响：这个读数从{trainName.replace(/的班次$/, '')}的最低值变到最高值，预估功率会变多少。</p>
        </Card>
      )}
    </>
  );

  return (
    <StationStage s={s} mode={task.mode} texts={TEXTS} speech={speech} actions={actions} onSubmit={submit} deck={deck} side={side} decor={DECOR}>
      {/* 预订看板：立在地上的黄线框里 */}
      <section className="zone">
        <h2 className="zone-tag">{replaying ? `${testName}（正在开工）` : showing === 'test' ? `${testName}（上次送检）` : trainName}</h2>
        {task.mode === 'descent' && bowl && live.path.length > 0 && <Bowl path={live.path} bowl={bowl} />}
        {shown.status === 'done' ? (
          <div className="power-row">
          <PowerRoom
            rows={batchRows}
            shifts={batchShifts}
            batchName={batchName}
            reading={single && feature ? { key: task.feature, name: feature.name, unit: feature.unit } : null}
            index={room.index}
            settled={room.settled}
            revealed={room.revealed}
            replaying={!!replaying}
          />
          <EnergyChart
            reveal={replaying ? room.revealed : undefined}
            spot={replaying ? spotted : undefined}
            onLit={setLit}
            onLine={onLine}
            onLevel={onLevel}
            ghost={ghost}
            pick={pick}
            points={points}
            axis={single && feature ? { label: feature.name, unit: feature.unit } : null}
            seriesNames={[batchName, level.batchNames.extra ?? '']}
            line={line}
            range={showing === 'train' ? shown.range : null}
            nameplate={task.mode === 'transfer' ? task.nameplate : null}
            caption={single ? '点是各班次的实际功率，黑线是预订的电量。点在线上面，就是订少了。' : '柱子是各班次的实际功率，横线是预订的电量。柱子顶过横线，就是订少了。'}
            summary={summary}
            footer={
              model && (
                <p className="plot-formula tabular" data-predictor>
                  <Sprite name="predictor" px={2} />
                  <span>
                    {predictorText(model.intercept, model.weights, names)}
                    {shown.margin !== 0 ? `，再加余量 ${shown.margin}` : ''}
                  </span>
                </p>
              )
            }
          />
          </div>
        ) : (
          <div className="plot-board">
            <p className="plot-paper plot-off" data-halted>
              <StatusIcon status="warn" />
              {issueText}
            </p>
          </div>
        )}
        {replaying && playback.total > 0 && <ReplayBar playback={playback} />}
      </section>
    </StationStage>
  );
}
