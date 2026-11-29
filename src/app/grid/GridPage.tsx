import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  ARRIVE,
  checkGridConstraints,
  checkNext,
  checkPick,
  CHIP_NAMES,
  CHIP_NOTES,
  chipTitle,
  composeChip,
  composedNote,
  composedTitle,
  decodeGridBlueprint,
  encodeGridBlueprint,
  ENGINE_VERSION,
  frontierOf,
  GRID_ISSUE_TEXT,
  gridConstraintText,
  gridConstraintValue,
  gridMetric,
  gridTasks,
  gridViolationText,
  handoverRange,
  HEURISTIC_LABELS,
  HEURISTIC_NOTES,
  judgeGrid,
  KNOB_SCORE_IDLE,
  KNOB_SCORE_LABELS,
  KNOB_SCORE_NOTES,
  KNOB_SCORES,
  KNOB_TAKE_LABELS,
  KNOB_TAKE_NOTES,
  KNOB_TAKES,
  knobsOf,
  MOVES,
  nextErrorText,
  NO_STICKERS,
  oilIssues,
  OPEN_LIST_NOTES,
  pickErrorText,
  qOf,
  RATE_CONSTRAINT,
  resolveChip,
  runPlan,
  SPENT_ONLY_LIST,
  spentOnly,
  stepDistances,
  STICKER_NAMES,
  STICKER_NOTES,
  stickerOptions,
  stickersTitle,
  stickerValueText,
  successRate,
  wallIssues,
  withOil,
  withWalls,
  xyOf,
  type Cell,
  type Chip,
  type Grade,
  type GridLevel,
  type GridMap,
  type GridPlan,
  type GridResult,
  type GridTask,
  type HeuristicName,
  type KnobScore,
  type KnobTake,
  type Move,
  type OpenItem,
  type RatingDim,
  type StickerKey,
  type Trip,
  type Verdict,
} from '../../core';
import { Stamp } from '../art/icons';
import { Sprite, spriteUrl } from '../art/pixel';
import { GLOSSARY, levelNumber, neighborsOf, workshopOf } from '../content';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx } from '../fx/sound';
import { HintsDialog } from '../level/LinePage';
import { GradeBadge } from '../level/Panels';
import { go } from '../router';
import { Briefing, Master, Typed, TYPE_MS, useTalking } from '../scene/Master';
import { logEvent, useProgress } from '../store/progress';
import { Button, Card, copyText, Dialog, StatusIcon } from '../ui/kit';
import { BoardLegend, GridBoard, type CellMark } from './GridBoard';
import { OpenList, openItemNumber } from './OpenList';

/** 物流区的关卡页：手动驾驶、当一回芯片、选芯片和摆障碍、贴奖励贴纸让学徒试跑，四种玩法共用 */

const DIM_TEXT: Record<RatingDim, string> = { quality: '质量', cost: '成本', simplicity: '简洁度' };
const DIMS: RatingDim[] = ['quality', 'cost', 'simplicity'];
const METRIC_TEXT: Record<string, string> = {
  extraSteps: '比最少步数多走的步数',
  bumps: '碰撞次数',
  mistakes: '点错次数',
  walls: '用了几个障碍',
  oils: '倒了几格油污',
  expanded: '探查格数',
  steps: '步数',
  cost: '耗时',
  avgSteps: '平均每趟步数',
  avgBumps: '平均每趟碰撞',
  episodes: '学徒试跑了几趟',
  avgCharges: '平均每趟充电',
  successRate: '到达率',
  misses: '试送没送到的趟数',
  testZoneTrips: '试送时闯进禁行区的趟数',
  trainZoneTrips: '试跑时闯进禁行区的趟数',
};
/** 箭头的图是朝上的，别的方向转过去 */
const MOVE_TURN: Record<Move, string> = { U: '', R: 'rotate-90', D: 'rotate-180', L: '-rotate-90' };

/** 验收结果出来时的声音：盖章，接着是通过或没通过 */
function announce(passed: boolean): void {
  sfx('stamp');
  sfx(passed ? 'pass' : 'fail', 0.25);
}
const KEY_MOVE: Record<string, Move> = { ArrowUp: 'U', ArrowRight: 'R', ArrowDown: 'D', ArrowLeft: 'L' };

interface RunRow {
  key: string;
  title: string;
  walls: number;
  oils: number;
  arrived: boolean;
  steps: number;
  cost: number;
  expanded: number;
  /** 学徒试跑的玩法：送到几趟；最后一栏按关卡不同，是平均碰撞、平均充电，或闯进禁行区的趟数（试跑时／试送时） */
  arrivals?: string;
  extra?: string;
}

/** 学徒试跑的玩法里，“试过的做法”最后一栏的数：有禁行区时是闯入的趟数（试跑时／试送时），有充电桩时是平均充电次数，否则是平均碰撞 */
function learnExtra(result: GridResult): string {
  const l = result.learn!;
  if (l.hasZone) return `${l.planned ? '—' : l.trainZoneTrips}／${l.test.zoneTrips}`;
  if (l.hasCharger) return String(l.test.avgCharges);
  return String(l.test.avgBumps);
}

/** 试送的一趟，写成一句话 */
function tripText(map: GridMap, trip: Trip, index: number, cap: number): string {
  const extras = `${trip.bumps > 0 ? `，撞了 ${trip.bumps} 次` : ''}${trip.trespasses > 0 ? `，闯进禁行区 ${trip.trespasses} 格` : ''}`;
  if (trip.arrived) return `第 ${index + 1} 趟：送到了，走了 ${trip.steps} 步${extras}。`;
  const { x, y } = xyOf(map, trip.path[trip.path.length - 1]);
  const why = trip.steps >= cap ? `走满 ${cap} 步还没到` : `走了 ${trip.steps} 步，停在第 ${y + 1} 行第 ${x + 1} 列：这一格没有箭头`;
  return `第 ${index + 1} 趟：没送到，${why}${extras}。`;
}

/**
 * 试送的每一趟各是什么结果，排成一排小方块：✓ 送到，✕ 没送到，“禁”闯进过禁行区。
 * 点一个方块，地面上画出这一趟走的路。方块很多，所以只有一个停靠点，左右方向键在方块之间移动。
 */
function TripStrip({ map, trips, cap, selected, onSelect }: { map: GridMap; trips: Trip[]; cap: number; selected: number | null; onSelect(index: number | null): void }) {
  const [focus, setFocus] = useState(0);
  const at = Math.min(focus, trips.length - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(trips.length - 1, at + delta));
    setFocus(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-trip="${next}"]`)?.focus();
  };
  return (
    <div className="led-rule" data-trips={trips.length}>
      <p className="led-note mb-1">试送的 {trips.length} 趟，一格一趟。点一格，地面上画出这一趟走的路。</p>
      <div className="trips" role="group" aria-label="试送的每一趟。用左右方向键移动，按回车查看这一趟走的路。" onKeyDown={onKeyDown}>
        {trips.map((trip, i) => (
          <button
            key={i}
            type="button"
            tabIndex={i === at ? 0 : -1}
            onFocus={() => setFocus(i)}
            onClick={() => onSelect(selected === i ? null : i)}
            aria-pressed={selected === i}
            aria-label={tripText(map, trip, i, cap)}
            data-trip={i}
            data-outcome={trip.arrived ? 'arrived' : 'missed'}
            data-trespass={trip.trespasses > 0 ? 'yes' : 'no'}
            className="trip"
          >
            <span aria-hidden>{trip.trespasses > 0 ? '禁' : trip.arrived ? '✓' : '✕'}</span>
          </button>
        ))}
      </div>
      <p className="led-note mt-1 min-h-4" role="status" data-trip-note>
        {selected !== null && trips[selected] ? tripText(map, trips[selected], selected, cap) : ''}
      </p>
    </div>
  );
}

/** 学生接手的那几步：从第几步到第几步，点错了几次，做完没有 */
interface Takeover {
  from: number;
  to: number;
  mistakes: number;
  done: boolean;
}

/** 接手时，名单里的格子上写的数是什么意思 */
const LISTED_MEANING: Record<Chip['type'], (n: number) => string> = {
  bfs: (n) => `离起点 ${n} 步`,
  dfs: (n) => `名单里第 ${n} 个放进来的`,
  greedy: (n) => `估计还剩 ${n}`,
  astar: (n) => `已花加估计，合计 ${n}`,
};
const LISTED_LEGEND: Record<Chip['type'], string> = {
  bfs: '离起点几步',
  dfs: '第几个放进名单',
  greedy: '估计离终点还剩几格',
  astar: '已花的时间＋估计还剩的时间',
};

/** 进入一个任务时的方案：有预置的用预置的；只有一种芯片可选时替学生选上 */
function initialPlan(level: GridLevel, task: GridTask): GridPlan {
  if (task.startPlan && level.plans[task.startPlan]) return level.plans[task.startPlan];
  if (task.mode === 'plan' && task.chips.length === 1) {
    const chip = resolveChip(task, { type: task.chips[0].type });
    if (chip) return { chip };
  }
  if (task.mode === 'learn') return { stickers: NO_STICKERS, episodes: 0 };
  return {};
}

/** 回放一共多少步：先一格一格探查，再让 AGV 沿着找到的路开过去 */
function playbackLength(result: GridResult | null, task?: GridTask): number {
  if (result?.learn) return newFrames(result, task) + Math.max(0, result.path.length - 1);
  if (!result?.search) return 0;
  return result.search.trace.length + Math.max(0, result.path.length - 1);
}

/** 学徒最近一批试跑记下了几次箭头：回放时先一帧一帧放它们，再放第一趟试送 */
function newFrames(result: GridResult, task?: GridTask): number {
  const learn = result.learn;
  if (!learn || !task?.learn || learn.planned || learn.episodes === 0) return 0;
  return Math.min(learn.frames.length, task.learn.batch / task.learn.frameEvery);
}

function Stat({ name, label, value, note }: { name: string; label: string; value: number | string; note?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-stat={name}>
        {value}
        {note && <span>{note}</span>}
      </dd>
    </div>
  );
}

function ImportDialog({ level, task, onLoad, onClose }: { level: GridLevel; task: GridTask; onLoad(plan: GridPlan): void; onClose(): void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  const load = () => {
    const decoded = decodeGridBlueprint(text);
    if (!decoded.ok) {
      setError(
        decoded.error === 'checksum'
          ? '蓝图码不完整，可能是复制时漏了一段。'
          : decoded.error === 'format'
            ? '这不是一段蓝图码。蓝图码以 RF1. 开头。'
            : decoded.error === 'schema'
              ? '这段蓝图码不是物流区的方案，没有载入。'
              : '蓝图码损坏，无法读取。',
      );
      return;
    }
    const bp = decoded.blueprint;
    if (bp.levelId !== level.id) {
      setError(`这份方案是第 ${levelNumber(bp.levelId)} 关的，不能在这一关载入。`);
      return;
    }
    if (bp.task !== task.id) {
      setError('这份方案是这一关另一张订单的，不能用在现在这张订单上。');
      return;
    }
    const plan: GridPlan = { chip: bp.plan.chip, walls: bp.plan.walls, ...(bp.plan.oils?.length ? { oils: bp.plan.oils } : {}) };
    if (runPlan(task, plan).status === 'halted') {
      setError('这份方案里有这张订单不能用的芯片、障碍或油污，没有载入。');
      return;
    }
    if (!stale && (bp.levelVersion !== level.version || bp.engine !== ENGINE_VERSION)) {
      setStale(true);
      return;
    }
    onLoad(plan);
    onClose();
  };

  return (
    <Dialog
      open
      title="载入方案"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={load} disabled={text.trim() === ''} data-action="load-blueprint">
            {stale ? '仍然载入' : '载入'}
          </Button>
        </>
      }
    >
      <label htmlFor="bp-code" className="mb-1 block">
        把同学发来的蓝图码粘贴到这里。载入后会替换现在选的芯片和摆的障碍、倒的油污。
      </label>
      <textarea
        id="bp-code"
        rows={4}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
          setStale(false);
        }}
        className="w-full rounded border border-axis bg-surface px-2 py-1 font-mono text-xs"
      />
      {stale && (
        <p className="mt-1.5 flex items-start gap-1.5 rounded bg-warning-soft px-2 py-1.5" role="alert" data-stale>
          <StatusIcon status="warn" />
          <span>这份方案是在另一个版本的关卡或程序上做的。可以载入查看，但它在这里的结果可能和对方看到的不一样。</span>
        </p>
      )}
      {error && (
        <p className="mt-1.5 flex items-start gap-1.5 text-critical" role="alert">
          <StatusIcon status="bad" />
          {error}
        </p>
      )}
    </Dialog>
  );
}

export function GridPage({ level }: { level: GridLevel }) {
  const settings = useProgress((p) => p.settings);
  const tasks = useMemo(() => gridTasks(level), [level]);
  const playback = usePlayback();

  const [taskIndex, setTaskIndex] = useState(0);
  const [phase, setPhase] = useState<'intro' | 'build' | 'rate'>('intro');
  const [plan, setPlan] = useState<GridPlan>(() => initialPlan(level, tasks[0]));
  /** 选芯片的玩法里，最近一次运行的结果；改了方案就作废 */
  const [shown, setShown] = useState<GridResult | null>(null);
  /** 教师模式下先不显示结果 */
  const [concealed, setConcealed] = useState(false);
  const [verdict, setVerdict] = useState<{ verdict: Verdict; result: GridResult; hidden: boolean } | null>(null);
  const [hintsShown, setHintsShown] = useState<Record<string, number>>({});
  const [dialog, setDialog] = useState<'hints' | 'import' | 'restart' | null>(null);
  const [notice, setNotice] = useState<{ cell: Cell | null; text: string; tone?: 'info' } | null>(null);
  /** 接手几步：这一关里已经接手过的芯片；这一次运行里接手的情况；名单上正指着哪一格 */
  const [handed, setHanded] = useState<ReadonlySet<string>>(() => new Set());
  const [takeover, setTakeover] = useState<Takeover | null>(null);
  const [hot, setHot] = useState<Cell | null>(null);
  /** 自己拼芯片：两个旋钮各拧到哪一档。先取“分数最小的”、分数还没定时拼不出芯片，所以旋钮另记一份 */
  const [knob, setKnob] = useState<{ take: KnobTake | null; score: KnobScore | null }>({ take: null, score: null });
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [finalRating, setFinalRating] = useState<Partial<Record<RatingDim, Grade>>>({});
  const [copied, setCopied] = useState(false);
  /** 学徒试跑的玩法：正在看哪一格的分数 */
  const [inspect, setInspect] = useState<Cell | null>(null);
  /** 学徒试跑的玩法：正在看试送的第几趟；不选时地面上画的是第一趟 */
  const [viewTrip, setViewTrip] = useState<number | null>(null);

  const task = tasks[taskIndex];
  const map = task.map;
  /** 这张订单上有没有油污：地图上本来就有的，或者学生可以自己倒的。有油污才显示耗时 */
  const hasOil = map.terrain.includes('oil') || task.maxOils > 0;
  /** 点“运行”才出结果的玩法：选芯片、学徒试跑 */
  const auto = task.mode === 'plan' || task.mode === 'learn';
  const learning = task.mode === 'learn';
  const workshop = workshopOf(level)?.name ?? '';
  const { next } = neighborsOf(level.id);
  const editable = phase === 'build' && !verdict;
  const hideResults = settings.teacher && settings.hideResults;

  // 进入关卡：记一条进度和一条日志
  useEffect(() => {
    const progress = useProgress.getState();
    if (!progress.levels[level.id]) progress.touchLevel(level.id, {});
    logEvent(level.id, 'enter', { resumed: false });
    // 只在进入时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 手动驾驶和当一回芯片：结果随着每一步操作实时算出来 */
  const live = useMemo(() => (auto ? null : runPlan(task, plan)), [auto, task, plan]);
  const result = auto ? shown : live;
  const walls = useMemo(() => new Set(plan.walls ?? []), [plan.walls]);
  const oils = useMemo(() => new Set(plan.oils ?? []), [plan.oils]);
  const dist = useMemo(() => stepDistances(map), [map]);
  const exploredByMe = useMemo(() => new Set(live?.trace?.explored ?? []), [live]);

  // ---------- 流程 ----------

  /**
   * 装入回放。handover 为真、这张订单写了接手、这种芯片在这一关里还没有接手过时，放到一半停下，等学生点几格。
   * 接手是操作，不是动画：关掉动画时照样停在那里。
   */
  const play = (res: GridResult, animate: boolean, handover = false) => {
    const total = playbackLength(res, task);
    const chip = res.search?.chip;
    const range = handover && chip && !handed.has(chipTitle(chip)) ? handoverRange(task.handover, res.search!.trace.length) : null;
    setTakeover(range ? { ...range, mistakes: 0, done: false } : null);
    setHot(null);
    playback.load(total, animate && motionAllowed(settings.motion), range ? range.from : null);
  };

  const record = (res: GridResult, chip: Chip | undefined) => {
    if (res.status === 'done' && res.learn) {
      const l = res.learn;
      const title = l.planned ? '按地图规划' : `${stickersTitle(l.stickers)}${l.fence ? '，装了护栏' : ''}，试跑 ${l.episodes} 趟`;
      const row: RunRow = { key: title, title, walls: 0, oils: 0, arrived: res.arrived, steps: l.test.avgSteps, cost: 0, expanded: 0, arrivals: `${l.test.arrivals}/${l.test.trips.length}`, extra: learnExtra(res) };
      setRuns((rows) => [...rows.filter((r) => r.key !== title), row]);
      return;
    }
    if (res.status !== 'done' || !chip) return;
    const ran = res.search?.chip ?? chip;
    const title = task.compose ? composedTitle(ran) : chipTitle(ran, task.chips.some((c) => (c.heuristics?.length ?? 0) > 1));
    const sorted = (cells: readonly Cell[] | undefined) => (cells ?? []).slice().sort((a, b) => a - b).join(',');
    const key = `${title}|${sorted(plan.walls)}|${sorted(plan.oils)}`;
    const row: RunRow = { key, title, walls: res.walls, oils: res.oils, arrived: res.arrived, steps: res.steps, cost: res.cost, expanded: res.expanded };
    setRuns((rows) => [...rows.filter((r) => r.key !== key), row]);
  };

  const enterTask = (index: number) => {
    const target = tasks[index];
    const first = initialPlan(level, target);
    setTaskIndex(index);
    setPlan(first);
    setShown(null);
    setConcealed(false);
    setVerdict(null);
    setNotice(null);
    setRuns([]);
    setInspect(null);
    setViewTrip(null);
    setTakeover(null);
    setHot(null);
    setKnob({ take: null, score: null });
    playback.load(0, false);
    return { target, first };
  };

  const begin = () => {
    setPhase('build');
    logEvent(level.id, 'begin', { task: task.id });
    // 有的订单进来时先让一份预置方案跑一遍，学生看到的是它的结果
    if (task.startPlan && ((task.mode === 'plan' && plan.chip) || learning)) {
      const res = runPlan(task, plan);
      setShown(res);
      record(res, plan.chip);
      if (hideResults) setConcealed(true);
      else play(res, true);
    }
  };

  const restart = () => {
    enterTask(0);
    setPhase('intro');
    setFinalRating({});
    setDialog(null);
    setHanded(new Set());
    logEvent(level.id, 'restart');
  };

  const changePlan = (nextPlan: GridPlan) => {
    setPlan(nextPlan);
    setShown(null);
    setConcealed(false);
    setNotice(null);
    setInspect(null);
    setViewTrip(null);
    setTakeover(null);
    setHot(null);
    playback.load(0, false);
  };

  /** 学徒的方案：贴纸、试跑趟数，装了护栏时带上护栏 */
  const learnPlan = (stickers: GridPlan['stickers'], episodes: number, fence: boolean): GridPlan => (fence ? { stickers, episodes, fence } : { stickers, episodes });

  /** 学徒再试跑一批：在前面学到的基础上接着学 */
  const trainMore = () => {
    if (!editable || !task.learn) return;
    const nextPlan = learnPlan(plan.stickers ?? NO_STICKERS, (plan.policy ? 0 : (plan.episodes ?? 0)) + task.learn.batch, plan.fence === true);
    const res = runPlan(task, nextPlan);
    sfx('start');
    setPlan(nextPlan);
    setShown(res);
    setNotice(null);
    setViewTrip(null);
    record(res, undefined);
    logEvent(level.id, 'train', {
      task: task.id,
      stickers: nextPlan.stickers,
      fence: nextPlan.fence === true,
      episodes: nextPlan.episodes,
      arrivals: res.learn?.test.arrivals,
      avgSteps: res.learn?.test.avgSteps,
      avgBumps: res.learn?.test.avgBumps,
      avgCharges: res.learn?.test.avgCharges,
      trainZoneTrips: res.learn?.trainZoneTrips,
      testZoneTrips: res.learn?.test.zoneTrips,
    });
    if (hideResults) setConcealed(true);
    else play(res, true);
  };

  const chooseSticker = (key: StickerKey, value: number) => {
    if (!editable) return;
    const current = plan.stickers ?? NO_STICKERS;
    if ((current[key] ?? 0) === value && !plan.policy) return;
    changePlan(learnPlan({ ...current, [key]: value }, 0, plan.fence === true));
    logEvent(level.id, 'sticker', { key, value });
  };

  /** 装上或拆掉禁行区的护栏：地面变了，学徒要从头学 */
  const chooseFence = (on: boolean) => {
    if (!editable || !task.fence || (plan.fence === true) === on) return;
    changePlan(learnPlan(plan.stickers ?? NO_STICKERS, 0, on));
    logEvent(level.id, 'fence', { on });
  };

  const run = () => {
    if (!editable || task.mode !== 'plan') return;
    const res = runPlan(task, plan);
    setShown(res);
    record(res, plan.chip);
    logEvent(level.id, 'run', { task: task.id, chip: plan.chip, walls: plan.walls ?? [], oils: plan.oils ?? [], steps: res.steps, cost: res.cost, expanded: res.expanded, arrived: res.arrived });
    if (res.status === 'halted') {
      setNotice({ cell: null, text: res.issues.map((code) => GRID_ISSUE_TEXT[code]).join('') });
      return;
    }
    sfx('start');
    setNotice(null);
    if (hideResults) setConcealed(true);
    else play(res, true, true);
  };

  const reveal = () => {
    setConcealed(false);
    if (shown) play(shown, true, task.mode === 'plan');
  };

  /** 学生正在接手：回放停在那里，等学生按芯片的规矩点出下一格 */
  const picking = !!takeover && !takeover.done && playback.held && !!shown?.search && !concealed;

  const endHandover = (how: 'done' | 'skipped') => {
    const chip = shown?.search?.chip;
    if (!takeover || !chip) return;
    setHanded((set) => new Set(set).add(chipTitle(chip)));
    setTakeover({ ...takeover, done: true });
    setNotice(null);
    playback.release();
    logEvent(level.id, 'handover', { task: task.id, chip, how, mistakes: takeover.mistakes });
  };

  /** 接手时点了一格：对了回放往前走一格，错了说明原因 */
  const pickNext = (cell: Cell) => {
    const search = shown?.search;
    if (!picking || !takeover || !search) return;
    const step = search.trace[playback.pos];
    if (!step?.open) return;
    const explored = new Set(search.trace.slice(0, playback.pos).map((s) => s.cell));
    const check = checkNext(shown.map, search.chip.type, step.open, explored, cell);
    logEvent(level.id, 'handoverPick', { task: task.id, cell, ok: check.ok, error: check.ok ? undefined : check.error });
    if (!check.ok) {
      sfx('remove');
      setTakeover({ ...takeover, mistakes: takeover.mistakes + 1 });
      setNotice({ cell, text: nextErrorText(check, task.compose && spentOnly(search.chip)) });
      return;
    }
    sfx('tap');
    if (playback.pos + 1 >= takeover.to) {
      // 最后一格：先把它探查了，再放行
      playback.nudge();
      endHandover('done');
      return;
    }
    // 点的是并列的另一格：也算对，但回放按芯片自己取的那一格走，要说一声
    setNotice(check.exact ? null : { cell: null, tone: 'info', text: '这一格和芯片取的那一格排在同一档，算对。芯片自己取的是先放进名单的那一格，回放按它走。' });
    playback.nudge();
  };

  const submit = () => {
    if (!editable) return;
    const res = auto ? runPlan(task, plan) : live!;
    const v = judgeGrid(level, task, res);
    if (auto) {
      setShown(res);
      record(res, plan.chip);
      setConcealed(false);
      setViewTrip(null);
      play(res, false);
    }
    setVerdict({ verdict: v, result: res, hidden: hideResults });
    if (!hideResults) announce(v.status === 'pass');
    logEvent(level.id, 'submit', { task: task.id, status: v.status, violations: v.violations, plan });
  };

  const afterVerdict = () => {
    if (!verdict) return;
    const passed = verdict.verdict.status === 'pass';
    setVerdict(null);
    if (!passed) return;
    if (!task.last) {
      enterTask(taskIndex + 1);
      setPhase('intro');
      logEvent(level.id, 'followUp', { index: taskIndex + 1, at: 'afterPass' });
      return;
    }
    const rating = verdict.verdict.rating ?? {};
    setFinalRating(rating);
    setPhase('rate');
    useProgress.getState().markPassed(level.id, rating);
    logEvent(level.id, 'pass', { rating });
  };

  // ---------- 三种玩法各自的操作 ----------

  const drive = (move: Move) => {
    if (!editable || task.mode !== 'drive' || live?.arrived) return;
    sfx('tap');
    setPlan((p) => ({ ...p, route: `${p.route ?? ''}${move}` }));
  };

  const pick = (cell: Cell) => {
    if (!editable || task.mode !== 'trace' || live?.arrived) return;
    const check = checkPick(map, exploredByMe, cell, dist);
    setPlan((p) => ({ ...p, picks: [...(p.picks ?? []), cell] }));
    setNotice(check.ok ? null : { cell, text: pickErrorText(check) });
    logEvent(level.id, 'pick', { cell, ok: check.ok, error: check.ok ? undefined : check.error });
  };

  const toggleWall = (cell: Cell) => {
    if (!editable || task.mode !== 'plan' || task.maxWalls === 0) return;
    const current = plan.walls ?? [];
    if (current.includes(cell)) {
      sfx('remove');
      changePlan({ ...plan, walls: current.filter((c) => c !== cell) });
      logEvent(level.id, 'wall', { cell, on: false });
      return;
    }
    if (current.length >= task.maxWalls) {
      setNotice({ cell, text: `障碍已经摆满 ${task.maxWalls} 个。想换个位置，先点一下已有的障碍把它拿走。` });
      return;
    }
    if (wallIssues(map, [...current, cell], task.maxWalls).length > 0) {
      setNotice({ cell, text: '这里不能摆障碍：起点、终点和货架上不能摆。' });
      return;
    }
    sfx('place');
    changePlan({ ...plan, walls: [...current, cell] });
    logEvent(level.id, 'wall', { cell, on: true });
  };

  /** 倒一格油污，或者把倒过的擦掉 */
  const toggleOil = (cell: Cell) => {
    if (!editable || task.mode !== 'plan' || task.maxOils === 0) return;
    const current = plan.oils ?? [];
    if (current.includes(cell)) {
      sfx('remove');
      changePlan({ ...plan, oils: current.filter((c) => c !== cell) });
      logEvent(level.id, 'oil', { cell, on: false });
      return;
    }
    if (current.length >= task.maxOils) {
      setNotice({ cell, text: `油污已经倒满 ${task.maxOils} 格。想换个位置，先点一下倒过的格子把它擦掉。` });
      return;
    }
    if (oilIssues(withWalls(map, plan.walls ?? []), [...current, cell], task.maxOils).length > 0) {
      setNotice({ cell, text: '这里不能倒油污：起点、终点、货架和已经有油污的格子上不能倒。' });
      return;
    }
    sfx('place');
    changePlan({ ...plan, oils: [...current, cell] });
    logEvent(level.id, 'oil', { cell, on: true });
  };

  /** 自己拼芯片：拧一下旋钮。拼得出芯片就换上，拼不出（分数还没定）就先空着 */
  const turnKnob = (take: KnobTake, score: KnobScore | null) => {
    if (!editable) return;
    const made = composeChip(take, score);
    const chip = made ? resolveChip(task, made) : null;
    setKnob({ take, score });
    const rest: GridPlan = { ...plan };
    delete rest.chip;
    changePlan(chip ? { ...rest, chip } : rest);
    logEvent(level.id, 'knob', { take, score, chip });
  };

  const chooseChip = (type: Chip['type'], heuristic?: HeuristicName) => {
    if (!editable) return;
    const chip = resolveChip(task, heuristic ? { type, heuristic } : { type });
    if (!chip) return;
    changePlan({ ...plan, chip });
    logEvent(level.id, 'chip', chip);
  };

  const showHint = () => {
    const seen = Math.min(task.hints.length, (hintsShown[task.id] ?? 0) + 1);
    setHintsShown((h) => ({ ...h, [task.id]: seen }));
    const stored = useProgress.getState().levels[level.id]?.hints ?? 0;
    if (seen > stored) useProgress.getState().touchLevel(level.id, { hints: Math.min(3, seen) });
    logEvent(level.id, 'hint', { task: task.id, layer: seen });
  };

  // ---------- 地面上画什么 ----------

  const board = useMemo(() => {
    const marks = new Map<Cell, CellMark>();
    const numbers = new Map<Cell, number>();
    const arrows = new Map<Cell, Move>();
    /** 这一步之前的待探查名单；找到终点之后是空的 */
    let open: readonly OpenItem[] = [];
    let path: readonly Cell[] = [];
    let agv: Cell | null = map.start;
    if (task.mode === 'drive' && live) {
      path = live.path;
      agv = live.path[live.path.length - 1] ?? map.start;
    } else if (task.mode === 'trace' && live) {
      for (const cell of exploredByMe) {
        marks.set(cell, 'explored');
        numbers.set(cell, dist[cell]);
      }
      if (!live.arrived) {
        for (const cell of frontierOf(map, exploredByMe)) {
          marks.set(cell, 'frontier');
          numbers.set(cell, dist[cell]);
        }
      } else {
        path = live.path;
        agv = map.goal;
      }
    } else if (task.mode === 'plan' && shown?.search && !concealed) {
      const trace = shown.search.trace;
      const explored = Math.min(playback.pos, trace.length);
      for (let i = 0; i < explored; i++) {
        marks.set(trace[i].cell, 'explored');
        // 学生接手时，格子里只留名单上的数，免得两种数字混在一起
        if (!picking) numbers.set(trace[i].cell, i + 1);
      }
      // 名单里的格子画上虚线框；学生接手时再写上这种芯片取的时候看的那个数
      open = trace[playback.pos]?.open ?? [];
      const type = shown.search.chip.type;
      const arrival = open.slice().sort((a, b) => a.seq - b.seq);
      for (const item of open) {
        marks.set(item.cell, 'frontier');
        if (picking) numbers.set(item.cell, openItemNumber(type, item) ?? arrival.indexOf(item) + 1);
      }
      if (playback.pos >= trace.length && shown.path.length > 0) {
        const k = Math.min(playback.pos - trace.length, shown.path.length - 1);
        path = shown.path.slice(0, k + 1);
        agv = shown.path[k];
      }
    } else if (task.mode === 'learn' && shown?.learn && !concealed) {
      // 先一帧一帧放最近一批试跑里箭头的变化，再放第一趟试送
      const l = shown.learn;
      const fresh = newFrames(shown, task);
      const frame = playback.pos >= fresh ? l.policy : l.frames[l.frames.length - fresh + playback.pos - 1];
      frame?.forEach((move, cell) => {
        if (move) arrows.set(cell, move);
      });
      const picked = viewTrip !== null && playback.pos >= playback.total ? l.test.trips[viewTrip] : undefined;
      if (picked) {
        // 回放结束后点了试送的某一趟：画出这一趟走的整条路
        path = picked.path;
        agv = picked.path[picked.path.length - 1];
      } else if (playback.pos >= fresh && shown.path.length > 0) {
        const k = Math.min(playback.pos - fresh, shown.path.length - 1);
        path = shown.path.slice(0, k + 1);
        agv = shown.path[k];
      }
    }
    return { marks, numbers, path, agv, arrows, open };
  }, [task, live, shown, concealed, playback.pos, playback.total, map, exploredByMe, dist, viewTrip, picking]);

  const stickers = plan.stickers ?? NO_STICKERS;
  const episodes = plan.policy ? 0 : (plan.episodes ?? 0);
  const fenced = learning && plan.fence === true;
  const chargerCells = useMemo(() => new Set(task.learn?.charger ?? []), [task.learn]);
  const zoneCells = useMemo(() => new Set(task.learn?.zone ?? []), [task.learn]);
  /** 这张订单按到达率算，不要求试送的每一趟都送到 */
  const byRate = learning && task.pass.some((c) => c.type === RATE_CONSTRAINT);
  /** 界面上出现的贴纸：只有“不贴”一档的不出现 */
  const stickerChoices = useMemo(() => (task.learn ? stickerOptions(task.learn).filter((o) => o.values.length > 1) : []), [task.learn]);

  // 学生摆了障碍、还没有运行时，地面上也要把障碍画出来；装了护栏的禁行区同样先画出来
  const drafted = useMemo(() => withOil(withWalls(map, fenced ? (task.learn?.zone ?? []) : (plan.walls ?? [])), plan.oils ?? []), [map, plan.walls, plan.oils, fenced, task.learn]);
  const boardMap = task.mode === 'plan' && shown && !concealed ? shown.map : drafted;
  const settled = !auto || (!!shown && !concealed && !playback.active);
  /** 学徒试跑的玩法：回放结束（或揭晓）之后才给出的结果。试送的数字和每格的分数都等它 */
  const learnRun = learning && settled ? (shown?.learn ?? null) : null;
  const summary = learning
    ? learnRun
      ? `照着箭头试送 ${learnRun.test.trips.length} 趟，送到 ${learnRun.test.arrivals} 趟，平均每趟 ${learnRun.test.avgSteps} 步，碰撞 ${learnRun.test.avgBumps} 次。`
      : shown?.learn
        ? `${map.width} 列 ${map.height} 行的地面，${concealed ? '结果还没有揭晓' : '正在回放'}。`
        : `${map.width} 列 ${map.height} 行的地面，学徒还没有学到箭头。`
    : !result
    ? `${map.width} 列 ${map.height} 行的地面，AGV 在起点。`
    : result.arrived
      ? `AGV 到了装配线，走了 ${result.steps} 步${result.expanded > 0 ? `，探查了 ${result.expanded} 个格子` : ''}。`
      : `${map.width} 列 ${map.height} 行的地面，AGV 还没有到装配线。`;
  // 学徒记的分数是试跑结束时的；回放还在放前面的箭头时先不让点，免得分数和地面上的箭头对不上
  const scores = learnRun?.q ?? null;
  const onCell = !editable
    ? undefined
    : picking
      ? pickNext
      : learning
        ? scores
          ? (cell: Cell) => setInspect(cell)
          : undefined
        : task.mode === 'trace' && !live?.arrived
          ? pick
          : task.mode === 'plan' && task.maxWalls > 0 && !playback.active
            ? toggleWall
            : task.mode === 'plan' && task.maxOils > 0 && !playback.active
              ? toggleOil
              : undefined;
  /** 接手时这种芯片的名字和规矩 */
  const shownType = shown?.search?.chip.type ?? null;
  /** 正在放的是自己拼出来的“只看已花”：名单和说明里只提已花的时间，不提估计 */
  const shownSpent = task.compose && !!shown?.search && spentOnly(shown.search.chip);
  const shownName = shown?.search ? (task.compose ? composedTitle(shown.search.chip) : CHIP_NAMES[shown.search.chip.type]) : '';
  const shownRule = shownType ? (shownSpent ? SPENT_ONLY_LIST.rule : OPEN_LIST_NOTES[shownType].rule) : '';
  /** 写了接手的订单：先运行、看过它怎么找路，才能送检 */
  const runFirst = task.mode === 'plan' && !!task.handover && !shown;

  const inspected = inspect !== null && scores && boardMap.terrain[inspect] !== 'wall' && inspect !== map.goal ? qOf(scores, inspect) : null;
  /** 学徒试跑的玩法：现在这份结果违反了哪几条要求 */
  const learnViolations = learnRun && result ? checkGridConstraints(result, task.pass) : [];
  const allArrive = !learnViolations.some((v) => v.type === ARRIVE);
  const slick = useMemo(() => new Set(phase === 'rate' && task.learn ? task.learn.slick : []), [phase, task.learn]);
  const selected = plan.chip ?? null;
  /** 自己拼芯片：两个旋钮现在各在哪一档。装着芯片时以芯片为准（载入的方案、预置的方案也对得上） */
  const made = task.compose && selected ? knobsOf(selected) : null;
  const knobTake = made?.take ?? (selected ? null : knob.take);
  const knobScore = made?.score ?? knob.score;
  const selectedEntry = selected ? task.chips.find((c) => c.type === selected.type) : undefined;
  const heuristics = selectedEntry?.heuristics && selectedEntry.heuristics.length > 1 ? selectedEntry.heuristics : null;
  const blueprintCode =
    phase === 'rate' && task.mode === 'plan' && plan.chip
      ? encodeGridBlueprint({ kind: 'grid', format: 1, engine: ENGINE_VERSION, levelId: level.id, levelVersion: level.version, task: task.id, plan: { chip: plan.chip, walls: plan.walls ?? [], ...(plan.oils?.length ? { oils: plan.oils } : {}) } })
      : null;
  const ratedDims = DIMS.filter((d) => level.rating?.[d] && finalRating[d]);

  const levelNo = levelNumber(level.id);
  /** 师傅现在说的话：现在最该知道的一件事 */
  const status: { tone: 'warn' | 'info' | 'good'; text: string } = notice
    ? { tone: notice.tone ?? 'warn', text: notice.text }
    : picking && takeover && shownType
      ? {
          tone: 'info',
          text: `接下来 ${takeover.to - playback.pos} 格你来点。按“${shownName}”的规矩，名单里下一个该探查哪一格？在地面上点它。${shownRule}`,
        }
      : phase === 'rate'
      ? { tone: 'good', text: `第 ${levelNo} 关完成了。讲解和评级在地面上方。` }
      : concealed
        ? { tone: 'info', text: '结果已经算好了。先请大家猜一猜，再揭晓。' }
        : auto && shown && playback.active
          ? { tone: 'info', text: '正在回放……' }
          : task.mode === 'drive'
            ? live?.arrived
              ? { tone: 'good', text: '货送到装配线了。点“送检”交货。' }
              : { tone: 'info', text: '点箭头开车。点过一次箭头之后，也可以直接按键盘上的方向键。' }
            : task.mode === 'trace'
              ? live?.arrived
                ? { tone: 'good', text: '你点到装配线了。点“送检”交货。' }
                : {
                    tone: 'info',
                    text: '虚线框住的格子是“已经发现、还没探查”的，数字是它离起点几步。点一个格子，就是探查它；探查之后，它旁边的格子会被发现。',
                  }
              : task.mode === 'plan'
                ? !selected
                  ? { tone: 'info', text: !task.compose ? '先选一种芯片。' : knobTake === 'min' ? '再定分数怎么算：拧第二个旋钮。' : '先拼芯片：定下名单里先取谁。' }
                  : !shown
                    ? {
                        tone: 'info',
                        text: `${task.compose ? '拼好了' : '选好芯片'}，点“运行”看它怎么找路。${task.maxWalls > 0 ? '点地面上的空格摆一个障碍，再点一下拿走。' : ''}${task.maxOils > 0 ? '点地面上的空格倒一格油污，再点一下擦掉。' : ''}`,
                      }
                    : shown.arrived
                      ? { tone: 'good', text: summary }
                      : { tone: 'warn', text: '没有找到去装配线的路：路被堵死了。' }
                : !shown?.learn
                  ? {
                      tone: 'info',
                      text: '学徒不看地图。它每做一步，按贴纸得分；试跑得多了，就朝得分高的方向走。贴好贴纸，点“试跑”让学徒去学。',
                    }
                  : { tone: 'good', text: `${summary}点一个格子，可以看学徒给四个方向各记了多少分。` };
  // 换了一句话，师傅的嘴跟着动：话有多长，动多久
  const talking = useTalking(status.text, Math.min(2400, status.text.length * TYPE_MS + 300));
  const speaker = <Master talking={false} px={3} />;

  return (
    <div className="px stage" data-level={level.id} data-phase={phase} data-task={task.id} data-mode={task.mode}>
      {/* 顶栏：这是哪一关，和几个不常用的按钮 */}
      <header className="stage-top">
        <Button small onClick={() => go('/')}>
          ← 工厂地图
        </Button>
        <h1 className="stage-title">
          <span>
            {workshop} 第 {levelNo} 关
          </span>{' '}
          {level.title}
        </h1>
        {settings.teacher && <span className="stage-note">教师模式：不记入进度</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button small onClick={() => setDialog('hints')} data-action="hints">
            提示{(hintsShown[task.id] ?? 0) > 0 ? `（${hintsShown[task.id]}/${task.hints.length}）` : ''}
          </Button>
          {task.mode === 'plan' && (
            <Button small onClick={() => setDialog('import')} disabled={!editable} data-action="import">
              载入方案
            </Button>
          )}
          <Button small onClick={() => setDialog('restart')} data-action="restart">
            重做这一关
          </Button>
        </div>
      </header>

      {/*
        控制台：师傅说的话、运行和送检、这张订单上能做的操作。
        画面上它在最下面，但写在场景前面：用键盘的人先到这里，不用先翻过地面上的几十个格子。
      */}
      <section className="hud" aria-label="控制台">
        <Master talking={talking} />

        <div className="hud-talk">
          <p className="speech speech-left" role="status" data-status={status.tone} data-notice={notice ? 'yes' : 'no'}>
            <StatusIcon status={status.tone === 'warn' ? 'warn' : status.tone === 'good' ? 'good' : 'info'} />
            <span {...(notice && !notice.tone ? { 'data-pick-error': '' } : {})}>
              <Typed key={status.text} text={status.text} />
            </span>
          </p>

          <div className="hud-actions">
            {task.mode === 'drive' && (
              <Button className="btn-big" onClick={() => changePlan({})} disabled={!editable || !plan.route} data-action="reset-drive">
                回到起点重开
              </Button>
            )}
            {task.mode === 'trace' && (
              <Button className="btn-big" onClick={() => changePlan({})} disabled={!editable || !(plan.picks ?? []).length} data-action="reset-trace">
                从头再点
              </Button>
            )}
            {learning && task.learn && (
              <>
                <Button className="btn-big" onClick={() => changePlan(learnPlan(stickers, 0, fenced))} disabled={!editable || episodes === 0 || playback.active} data-action="reset-learn">
                  从头学
                </Button>
                <Button className="btn-big btn-go" onClick={trainMore} disabled={!editable || playback.active || episodes >= task.learn.maxEpisodes} data-action="run">
                  <Sprite name="ui:play" px={2} />
                  试跑 {task.learn.batch} 趟
                </Button>
              </>
            )}
            {task.mode === 'plan' && (
              <Button className="btn-big btn-go" onClick={run} disabled={!editable || !selected || playback.active} data-action="run">
                <Sprite name="ui:play" px={2} />
                运行
              </Button>
            )}
            <Button className="btn-big btn-cta" onClick={submit} disabled={!editable || (task.mode === 'plan' && !selected) || playback.active || runFirst} data-action="submit">
              <Sprite name="ui:stamp" px={2} />
              送检
            </Button>
          </div>
        </div>

        {task.mode === 'drive' && (
          <div className="hud-deck is-pad">
            <div className="hotbar-info">
              <span className="hotbar-title">驾驶台</span>
            </div>
            <div
              className="pad"
              role="group"
              aria-label="方向"
              onKeyDown={(e) => {
                const move = KEY_MOVE[e.key];
                if (!move) return;
                e.preventDefault();
                drive(move);
              }}
            >
              {MOVES.map(({ move, name }) => (
                <button
                  key={move}
                  type="button"
                  onClick={() => drive(move)}
                  disabled={!editable || !!live?.arrived}
                  aria-label={`向${name}开一格`}
                  data-move={move}
                  className={`pad-key ${
                    move === 'U' ? 'col-start-2 row-start-1' : move === 'L' ? 'col-start-1 row-start-2' : move === 'R' ? 'col-start-3 row-start-2' : 'col-start-2 row-start-2'
                  }`}
                >
                  <Sprite name="lg:arrow" px={2} className={MOVE_TURN[move]} />
                </button>
              ))}
            </div>
          </div>
        )}

        {task.mode === 'plan' && (
          <div className="hud-deck">
            <div className="hotbar-info">
              <span className="hotbar-title">{task.compose ? '拼一块导航芯片' : '导航芯片'}</span>
              <span className="hotbar-note">{task.compose ? '拧两个旋钮拼出一块芯片，点“运行”看它怎么找路。' : '选一种装到 AGV 上，点“运行”看它怎么找路。'}</span>
            </div>
            <div className="deck-row">
              {task.compose && (
                <>
                  <fieldset className="dial" data-knob="take">
                    <legend>名单里先取谁</legend>
                    <div className="deck-row">
                      {KNOB_TAKES.map((t) => (
                        <button key={t} type="button" onClick={() => turnKnob(t, knobScore)} disabled={!editable} aria-pressed={knobTake === t} data-take={t} className="opt is-small">
                          <span className="opt-name">{KNOB_TAKE_LABELS[t]}</span>
                          <span className="opt-note">{KNOB_TAKE_NOTES[t]}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="dial" data-knob="score" data-idle={knobTake === 'min' ? 'no' : 'yes'}>
                    <legend>分数怎么算</legend>
                    <div className="deck-row">
                      {KNOB_SCORES.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => turnKnob('min', s)}
                          disabled={!editable || knobTake !== 'min'}
                          aria-pressed={knobTake === 'min' && knobScore === s}
                          data-score={s}
                          className="opt is-small"
                        >
                          <span className="opt-name">{KNOB_SCORE_LABELS[s]}</span>
                          <span className="opt-note">{KNOB_SCORE_NOTES[s]}</span>
                        </button>
                      ))}
                    </div>
                    {(knobTake === 'first' || knobTake === 'last') && (
                      <p className="dial-note" data-knob-idle>
                        {KNOB_SCORE_IDLE}
                      </p>
                    )}
                  </fieldset>
                </>
              )}
              <div role="group" aria-label="选一种导航芯片" className="deck-row min-w-0 flex-1" hidden={task.compose}>
                {(task.compose ? [] : task.chips).map((entry) => (
                  <button
                    key={entry.type}
                    type="button"
                    onClick={() => chooseChip(entry.type)}
                    disabled={!editable}
                    aria-pressed={selected?.type === entry.type}
                    data-chip={entry.type}
                    className="opt"
                  >
                    <span className="opt-name">
                      <Sprite name={`chip:${entry.type}`} px={2} />
                      {CHIP_NAMES[entry.type]}
                    </span>
                    <span className="opt-note">{CHIP_NOTES[entry.type]}</span>
                  </button>
                ))}
              </div>
              {task.maxOils > 0 && (
                <div className="hotbar-limits deck-meter">
                  <p className="meter-label">油污（点地面上的空格倒）</p>
                  <p className="meter-value tabular" data-oils={oils.size}>
                    {oils.size}/{task.maxOils}
                  </p>
                  <Button small onClick={() => changePlan({ ...plan, oils: [] })} disabled={!editable || oils.size === 0} data-action="clear-oils">
                    全部擦掉
                  </Button>
                </div>
              )}
              {task.maxWalls > 0 && (
                <div className="hotbar-limits deck-meter">
                  <p className="meter-label">障碍（点地面上的空格摆放）</p>
                  <p className="meter-value tabular" data-walls={walls.size}>
                    {walls.size}/{task.maxWalls}
                  </p>
                  <Button small onClick={() => changePlan({ ...plan, walls: [] })} disabled={!editable || walls.size === 0} data-action="clear-walls">
                    全部拿走
                  </Button>
                </div>
              )}
            </div>
            {task.compose && (
              <p className="hotbar-note" role="status" data-composed={selected ? (spentOnly(selected) ? 'spent' : selected.type) : 'none'}>
                {selected ? `拼出来的是“${composedTitle(selected)}”。${composedNote(selected)}` : '还没有拼出芯片。'}
              </p>
            )}
            {heuristics && selected && !task.compose && (
              <fieldset className="dial is-wide">
                <legend>怎样估计还剩多少时间</legend>
                <div className="deck-row">
                  {heuristics.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => chooseChip(selected.type, h)}
                      disabled={!editable}
                      aria-pressed={selected.heuristic === h}
                      data-heuristic={h}
                      className="opt is-small"
                    >
                      <span className="opt-name">{HEURISTIC_LABELS[h]}</span>
                      <span className="opt-note">{HEURISTIC_NOTES[h]}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
        )}

        {learning && task.learn && (
          <div className="hud-deck">
            <div className="hotbar-info">
              <span className="hotbar-title">奖励贴纸</span>
              <span className="hotbar-note">学徒每做一步，按贴纸得分。换了贴纸{task.fence ? '或护栏' : ''}，学徒要从头学。</span>
            </div>
            <div className="deck-row">
              {stickerChoices.map(({ key, values }) => (
                <fieldset key={key} className="dial">
                  <legend>{STICKER_NAMES[key]}</legend>
                  <p className="dial-note">{STICKER_NOTES[key]}</p>
                  <div className="dial-keys">
                    {values.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => chooseSticker(key, value)}
                        disabled={!editable || playback.active}
                        aria-pressed={(stickers[key] ?? 0) === value}
                        data-sticker={key}
                        data-value={value}
                        className="hud-tab tabular"
                      >
                        {stickerValueText(value)}
                      </button>
                    ))}
                  </div>
                </fieldset>
              ))}
              {task.fence && (
                <fieldset className="dial">
                  <legend>禁行区的护栏</legend>
                  <p className="dial-note">装上护栏，禁行区和货架一样开不进去。装或拆，学徒都要从头学。</p>
                  <div className="dial-keys">
                    {[false, true].map((on) => (
                      <button
                        key={String(on)}
                        type="button"
                        onClick={() => chooseFence(on)}
                        disabled={!editable || playback.active}
                        aria-pressed={fenced === on}
                        data-fence={on ? 'on' : 'off'}
                        className="hud-tab"
                      >
                        {on ? '装护栏' : '不装'}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className="hotbar-limits deck-meter">
                <p className="meter-label">{plan.policy ? '现在的箭头' : '学徒试跑了'}</p>
                <p className="meter-value tabular" data-episodes={episodes}>
                  {plan.policy ? '按地图规划' : `${episodes} 趟`}
                </p>
                <p className="meter-label">最多 {task.learn.maxEpisodes} 趟</p>
              </div>
            </div>
          </div>
        )}
      </section>

      <main className="stage-scroll">
        {/* 后墙：纯装饰 */}
        <div className="stage-wall" style={{ backgroundImage: spriteUrl('tile:wall') }} aria-hidden>
          <Sprite name="prop:crates" px={3} className="stage-prop" />
          <Sprite name="prop:barrel" px={3} className="stage-prop" />
          <Sprite name="prop:ext" px={3} className="stage-prop" />
        </div>

        {/* 车间地面：仓库的地面画在黄线框里，订单和结果浮在右边 */}
        <div className="stage-floor" style={{ backgroundImage: spriteUrl('tile:floor') }}>
          <div className="stage-main">
            {phase === 'rate' && (
              <Card className="p-4">
                <div className="space-y-3 text-sm" data-debrief>
                  <div className="flex items-center gap-4">
                    <p className="flex items-center gap-1.5 text-base font-semibold">
                      <StatusIcon status="good" size={18} />第 {levelNo} 关完成
                    </p>
                    <Stamp text="验收通过" />
                  </div>
                  {level.debrief && (
                    <section>
                      <h3 className="mb-1 font-semibold">刚才发生了什么</h3>
                      <ul className="list-disc space-y-1 pl-5">
                        {level.debrief.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {level.terms && level.terms.length > 0 && (
                    <section>
                      <h3 className="mb-1 font-semibold">这一关的术语</h3>
                      <dl className="space-y-1">
                        {level.terms.map((id) =>
                          GLOSSARY[id] ? (
                            <div key={id} className="term">
                              <dt className="inline">{GLOSSARY[id].term}：</dt>
                              <dd className="inline">{GLOSSARY[id].text}</dd>
                            </div>
                          ) : null,
                        )}
                      </dl>
                    </section>
                  )}
                  {ratedDims.length > 0 && result && (
                    <section>
                      <h3 className="mb-1 font-semibold">评级</h3>
                      <table className="tabular w-full text-sm" data-rating>
                        <thead>
                          <tr className="text-left text-xs text-ink-2">
                            <th className="py-0.5 font-normal">评级</th>
                            <th className="py-0.5 font-normal">你的结果</th>
                            <th className="py-0.5 font-normal">良好</th>
                            <th className="py-0.5 font-normal">优秀</th>
                            <th className="py-0.5 font-normal">结果</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ratedDims.map((dim) => {
                            const target = level.rating![dim]!;
                            return (
                              <tr key={dim} className="border-t border-hairline">
                                <th scope="row" className="py-1 text-left font-medium">
                                  {level.ratingNames?.[dim] ?? DIM_TEXT[dim]}
                                  <span className="block text-xs font-normal text-ink-2">{METRIC_TEXT[target.metric] ?? target.metric}</span>
                                </th>
                                <td className="py-1">{gridMetric(target.metric, result)}</td>
                                <td className="py-1 text-ink-2">≤ {target.good}</td>
                                <td className="py-1 text-ink-2">≤ {target.excellent}</td>
                                <td className="py-1" data-grade={finalRating[dim]} data-dim={dim}>
                                  <GradeBadge grade={finalRating[dim]!} large pixel />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p className="mt-1 text-xs text-ink-2">各项分别对照参考线，不合成一个总分。想做到优秀，可以回去重做。</p>
                    </section>
                  )}
                  {blueprintCode && (
                    <section>
                      <h3 className="mb-1 font-semibold">蓝图码</h3>
                      <p className="mb-1 text-xs text-ink-2">把它发给同学，对方在这一关的同一张订单上点“载入方案”，就能运行你的方案。</p>
                      <div className="flex items-start gap-2">
                        <code className="min-w-0 flex-1 break-all border-2 border-[var(--k)] bg-[#fffdf4] px-2 py-1 text-xs" data-blueprint-code>
                          {blueprintCode}
                        </code>
                        <Button
                          small
                          onClick={async () => {
                            if (await copyText(blueprintCode)) {
                              setCopied(true);
                              setTimeout(() => setCopied(false), 1500);
                            }
                          }}
                        >
                          {copied ? '已复制' : '复制'}
                        </Button>
                      </div>
                    </section>
                  )}
                  <div className="flex flex-wrap gap-2 border-t border-hairline pt-3">
                    {next && (
                      <Button className="btn-big btn-cta" onClick={() => go(`/level/${next.id}`)} data-action="next-level">
                        下一关
                      </Button>
                    )}
                    <Button className="btn-big" onClick={() => go('/')}>
                      回到工厂地图
                    </Button>
                    <Button className="btn-big" onClick={restart}>
                      重做这一关
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {/* 仓库的地面：画在地上的黄线框里 */}
            <section className="zone">
              <h2 className="zone-tag">物流区地面</h2>
              <div className="board-row">
                <GridBoard
                  map={boardMap}
                  walls={walls}
                  oils={oils}
                  marks={board.marks}
                  numbers={board.numbers}
                  path={board.path}
                  agv={board.agv}
                  wrong={notice?.cell ?? null}
                  arrows={learning ? board.arrows : undefined}
                  slick={slick}
                  charger={chargerCells}
                  zone={zoneCells}
                  fenced={fenced}
                  selected={inspected ? inspect : hot}
                  onCell={onCell}
                  summary={summary}
                  interactiveLabel={
                    picking
                      ? '物流区地面。用方向键在格子之间移动，按回车选中下一个该探查的格子。'
                      : learning
                        ? '物流区地面。用方向键在格子之间移动，按回车查看学徒在这一格记的分数。'
                        : undefined
                  }
                  numberMeaning={(n) => (task.mode === 'trace' ? `离起点 ${n} 步` : `第 ${n} 个探查`)}
                  frontierMeaning={picking && shownType ? (shownSpent ? (n) => `已花 ${n}` : LISTED_MEANING[shownType]) : undefined}
                />

                {/* 待探查名单：摆在地面旁边，回放时跟着变 */}
                {task.mode === 'plan' && shown?.search && !concealed && (
                  <OpenList map={boardMap} type={shown.search.chip.type} open={board.open} picking={picking} hot={hot} onHot={setHot} spent={shownSpent} />
                )}
              </div>

              {auto && shown && !concealed && playback.total > 0 && (
                <ReplayBar playback={playback}>
                  {picking && settings.teacher && (
                    <Button small onClick={() => endHandover('skipped')} data-action="skip-handover">
                      跳过接手
                    </Button>
                  )}
                </ReplayBar>
              )}

              {concealed && (
                <div className="zone-sign mt-3" data-concealed>
                  <span>
                    {!learning
                      ? '已经跑完了。先请大家猜一猜：它探查了多少格？走的路是不是最短？'
                      : shown?.learn?.planned
                        ? '按地图规划的箭头已经试送完了。先请大家猜一猜：它走哪条路？每趟会撞几次？'
                        : zoneCells.size > 0
                          ? '学徒试跑完了。先请大家猜一猜：试送的这些趟，到达率有多高？有没有闯进禁行区的？'
                          : chargerCells.size > 0
                            ? '学徒试跑完了。先请大家猜一猜：它学会把货送到装配线了吗？一趟要进几次充电桩？'
                            : '学徒试跑完了。先请大家猜一猜：箭头会指向哪条路？试送时会撞几次？'}
                  </span>
                  <Button small variant="primary" onClick={reveal} data-action="reveal">
                    揭晓并播放
                  </Button>
                </div>
              )}

              {/* 图例和几句说明：写在一张纸上，摆在地面下边 */}
              <div className="px-panel board-notes">
                <BoardLegend
                  oil={hasOil}
                  blocks={task.maxWalls > 0}
                  spills={task.maxOils > 0}
                  explored={!learning}
                  listed={task.mode === 'plan' && !!shown?.search && !concealed}
                  arrows={learning}
                  slick={slick.size > 0}
                  charger={chargerCells.size > 0}
                  zone={zoneCells.size > 0 ? (fenced ? 'fenced' : 'open') : null}
                  numbers={
                    task.mode === 'trace'
                      ? '离起点几步'
                      : task.mode === 'plan'
                        ? picking && shownType
                          ? `虚线框里是${shownSpent ? '已花的时间' : LISTED_LEGEND[shownType]}`
                          : '第几个被探查'
                        : null
                  }
                />
                {learning && phase !== 'rate' && <p>箭头是学徒在这一格最想走的方向。试跑之后点一个格子，可以看它给四个方向各记了多少分。</p>}
                {slick.size > 0 && task.learn && (
                  <p data-slick-note>
                    现在可以告诉你了：标着“滑”的格子地面打滑。AGV 从这些格子出发时，每次有 {Math.round(task.learn.slipChance * 100)}% 的可能滑向两侧。
                  </p>
                )}
                {hasOil && <p>开进一格油污要花 {map.oilCost} 份时间，开进平地花 1 份。</p>}
              </div>
            </section>
          </div>

          {/* 这一栏比场景高的时候在自己里面滚动：让键盘也能聚焦到这里，用方向键滚动 */}
          <div className="stage-side" tabIndex={0} role="group" aria-label="订单与结果，可以滚动查看">
            {/* 订单：夹板上的一张单子 */}
            <section className="clipboard" aria-label="订单" data-order>
              <div className="clipboard-paper">
                <h2 className="clipboard-title">订单</h2>
                <ul className="space-y-1 text-sm font-medium">
                  {task.order.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                {tasks.length > 1 && (
                  <p className="clipboard-facts tabular">
                    第 {taskIndex + 1} 张订单，共 {tasks.length} 张
                  </p>
                )}
              </div>
            </section>

            {/* 结果：一块黑底亮字的看板 */}
            <section className="led text-sm" aria-label="这一趟的结果">
              <h2 className="led-title">这一趟的结果</h2>
              {!result || !settled ? (
                <p className="led-note">
                  {auto ? (shown && !concealed ? '正在回放……' : learning ? '贴好贴纸，点“试跑”让学徒去学。每次试跑完，会照着箭头试送几趟。' : '选好芯片，点“运行”看它怎么找路。') : ''}
                </p>
              ) : learnRun ? (
                <div data-summary data-arrived={result.arrived}>
                  <p className="led-note mb-1">照着现在的箭头试送 {learnRun.test.trips.length} 趟，不再探索：</p>
                  <dl className="led-stats tabular">
                    <Stat name="arrivals" label="送到" value={learnRun.test.arrivals} note={`共 ${learnRun.test.trips.length} 趟`} />
                    {byRate && <Stat name="successRate" label="到达率" value={`${successRate(learnRun.test)}%`} />}
                    <Stat name="avgSteps" label="平均每趟步数" value={learnRun.test.avgSteps} note={result.shortestSteps !== null ? `最少 ${result.shortestSteps}` : undefined} />
                    <Stat name="avgBumps" label="平均每趟碰撞" value={learnRun.test.avgBumps} />
                    {learnRun.hasCharger && <Stat name="avgCharges" label="平均每趟充电" value={learnRun.test.avgCharges} note="次" />}
                    {learnRun.hasZone && <Stat name="testZoneTrips" label="试送时闯进禁行区" value={learnRun.test.zoneTrips} note="趟" />}
                    {learnRun.hasZone && (
                      <Stat name="trainZoneTrips" label="试跑时闯进禁行区" value={learnRun.planned ? '—' : learnRun.trainZoneTrips} note={learnRun.planned ? undefined : `趟，共试跑 ${learnRun.episodes} 趟`} />
                    )}
                    <Stat name="episodes" label="学徒试跑" value={learnRun.planned ? '没有' : learnRun.episodes} note={learnRun.planned ? '按地图规划' : '趟'} />
                  </dl>
                  {!learnRun.planned && task.learn && (
                    <p className="led-note mt-2" data-reached={learnRun.reachedLately}>
                      最近 {task.learn.batch} 趟试跑里，有 {learnRun.reachedLately} 趟开到了装配线
                      {learnRun.hasZone ? `，有 ${learnRun.zoneLately} 趟闯进过禁行区` : ''}（试跑时带着探索，会故意乱走几步）。
                    </p>
                  )}
                  <ul className="led-rule space-y-0.5" data-constraints>
                    {!byRate && (
                      <li className="flex items-center gap-1.5" data-ok={result.arrived}>
                        <StatusIcon status={result.arrived ? 'good' : 'bad'} />
                        试送的每一趟都送到
                      </li>
                    )}
                    {task.pass.map((c) => {
                      // 没有全部送到（而且这张订单不按到达率算）时，别的要求先不判
                      const ok = allArrive && learnViolations.every((v) => v.type !== c.type);
                      const value = gridConstraintValue(c.type, result);
                      return (
                        <li key={c.type} className="flex items-center gap-1.5" data-ok={ok} data-constraint={c.type}>
                          <StatusIcon status={ok ? 'good' : allArrive ? 'bad' : 'info'} />
                          <span>
                            <span className={!ok && allArrive ? 'font-semibold' : ''}>{gridConstraintText(c)}</span>
                            {allArrive && Number.isFinite(value) && (
                              <span className="tabular text-ink-2">
                                （现在 {value}
                                {c.type === RATE_CONSTRAINT ? '%' : ''}）
                              </span>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {task.learn && (learnRun.hasZone || byRate) && <TripStrip map={map} trips={learnRun.test.trips} cap={task.learn.tripCap} selected={viewTrip} onSelect={setViewTrip} />}
                </div>
              ) : (
                <div data-summary data-arrived={result.arrived}>
                  {task.mode === 'plan' && !result.arrived && (
                    <p className="mb-2 flex items-start gap-1.5">
                      <StatusIcon status="bad" />
                      没有找到去装配线的路：路被堵死了。
                    </p>
                  )}
                  <dl className="led-stats tabular">
                    {task.mode !== 'trace' || result.arrived ? (
                      <Stat
                        name="steps"
                        label="走的步数"
                        value={result.arrived || task.mode === 'drive' ? result.steps : '—'}
                        note={result.arrived && result.shortestSteps !== null ? `最少 ${result.shortestSteps}` : undefined}
                      />
                    ) : null}
                    {hasOil && <Stat name="cost" label="耗时" value={result.arrived ? result.cost : '—'} note={result.arrived && result.bestCost !== null ? `最省时 ${result.bestCost}` : undefined} />}
                    {task.mode !== 'drive' && <Stat name="expanded" label="探查格数" value={result.expanded} />}
                    {task.mode === 'drive' && <Stat name="bumps" label="碰撞" value={result.bumps} />}
                    {task.mode === 'trace' && <Stat name="mistakes" label="点错" value={result.mistakes} />}
                    {task.mode === 'plan' && takeover?.done && <Stat name="handoverMistakes" label="接手时点错" value={takeover.mistakes} note="次" />}
                  </dl>
                  <ul className="led-rule space-y-0.5" data-constraints>
                    <li className="flex items-center gap-1.5" data-ok={result.arrived}>
                      <StatusIcon status={result.arrived ? 'good' : 'info'} />
                      {task.mode === 'trace' ? '点到装配线' : '送到装配线'}
                    </li>
                    {task.pass.map((c) => {
                      const value = gridConstraintValue(c.type, result);
                      const ok = result.arrived && judgeGrid(level, task, result).violations.every((v) => v.type !== c.type);
                      return (
                        <li key={c.type} className="flex items-center gap-1.5" data-ok={ok} data-constraint={c.type}>
                          <StatusIcon status={ok ? 'good' : result.arrived ? 'bad' : 'info'} />
                          <span>
                            <span className={!ok && result.arrived ? 'font-semibold' : ''}>{gridConstraintText(c)}</span>
                            {result.arrived && Number.isFinite(value) && <span className="tabular text-ink-2">（现在 {value}）</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>

            {inspected && inspect !== null && (
              <Card title="学徒在这一格记的分数">
                <div className="p-3 text-sm" data-q={inspect}>
                  <p className="mb-1.5 text-xs text-ink-2">
                    第 {Math.floor(inspect / map.width) + 1} 行第 {(inspect % map.width) + 1} 列。分数是学徒的估计：从这里朝这个方向走，往后一共能得多少分。
                  </p>
                  <ul className="tabular space-y-0.5">
                    {MOVES.map(({ move, name }, i) => {
                      const best = inspected[i] === Math.max(...inspected) && !inspected.every((v) => v === inspected[0]);
                      return (
                        <li key={move} className={`flex items-center justify-between px-1.5 ${best ? 'q-best' : ''}`} data-q-move={move} data-best={best}>
                          <span className="flex items-center gap-1.5">
                            <Sprite name="lg:arrow" px={1} className={MOVE_TURN[move]} /> 向{name}
                            {best ? '（最高）' : ''}
                          </span>
                          <span>{inspected[i].toFixed(2)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </Card>
            )}

            {learning && runs.length > 0 && !concealed && (
              <Card title="试过的做法">
                <table className="tabular w-full text-xs" data-runs>
                  <thead>
                    <tr className="text-left text-ink-2">
                      <th className="px-3 py-1 font-normal">做法</th>
                      <th className="py-1 pr-2 font-normal">送到</th>
                      <th className="py-1 pr-2 font-normal">步数</th>
                      <th className="py-1 pr-3 font-normal">{zoneCells.size > 0 ? '闯入（试跑／试送）' : chargerCells.size > 0 ? '充电' : '碰撞'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((row) => (
                      <tr key={row.key} className="border-t border-hairline" data-run={row.title}>
                        <th scope="row" className="px-3 py-1 text-left font-medium">
                          {row.title}
                        </th>
                        <td className="whitespace-nowrap py-1 pr-2">{row.arrivals}</td>
                        <td className="whitespace-nowrap py-1 pr-2">{row.steps}</td>
                        <td className="whitespace-nowrap py-1 pr-3">{row.extra}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}

            {task.mode === 'plan' && runs.length > 0 && !concealed && !playback.active && (
              <Card title="跑过的方案">
                <table className="tabular w-full text-xs" data-runs>
                  <thead>
                    <tr className="text-left text-ink-2">
                      <th className="px-3 py-1 font-normal">方案</th>
                      <th className="py-1 font-normal">步数</th>
                      {hasOil && <th className="py-1 font-normal">耗时</th>}
                      <th className="py-1 pr-3 font-normal">探查</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((row) => (
                      <tr key={row.key} className="border-t border-hairline" data-run={row.title}>
                        <th scope="row" className="px-3 py-1 text-left font-medium">
                          {row.title}
                          {row.walls > 0 ? `，${row.walls} 个障碍` : ''}
                          {row.oils > 0 ? `，倒了 ${row.oils} 格油污` : ''}
                        </th>
                        <td className="py-1">{row.arrived ? row.steps : '没到'}</td>
                        {hasOil && <td className="py-1">{row.arrived ? row.cost : '—'}</td>}
                        <td className="py-1 pr-3">{row.expanded}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        </div>
      </main>

      {phase === 'intro' && (
        <Briefing title={taskIndex === 0 ? `第 ${levelNo} 关 ${level.title}` : `${level.title}：下一张订单`} intro={task.intro} order={task.order} onStart={begin} />
      )}

      {dialog === 'hints' && <HintsDialog hints={task.hints} shown={hintsShown[task.id] ?? 0} onMore={showHint} onClose={() => setDialog(null)} speaker={speaker} />}

      {dialog === 'import' && (
        <ImportDialog
          level={level}
          task={task}
          onClose={() => setDialog(null)}
          onLoad={(loaded) => {
            changePlan(loaded);
            logEvent(level.id, 'loadPlan', { task: task.id });
          }}
        />
      )}

      {dialog === 'restart' && (
        <Dialog
          open
          title="重做这一关"
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>取消</Button>
              <Button variant="primary" onClick={restart} data-action="confirm-restart">
                从头开始
              </Button>
            </>
          }
        >
          <p>这一关会回到第一张订单。已经取得的评级不受影响。</p>
        </Dialog>
      )}

      {verdict &&
        (verdict.hidden ? (
          <Dialog
            open
            title="结果已经出来了"
            footer={
              <Button
                variant="primary"
                onClick={() => {
                  announce(verdict.verdict.status === 'pass');
                  setVerdict({ ...verdict, hidden: false });
                }}
              >
                揭晓结果
              </Button>
            }
          >
            <p>先请大家猜一猜：这个方案能通过吗？</p>
          </Dialog>
        ) : (
          <Dialog
            open
            wide
            aside={speaker}
            title={verdict.verdict.status === 'pass' ? '验收通过' : verdict.verdict.status === 'halted' ? '方案还不能运行' : '验收没有通过'}
            footer={
              <Button className="btn-big btn-cta" onClick={afterVerdict} data-action="continue">
                {verdict.verdict.status === 'pass' ? '继续' : '回去修改'}
              </Button>
            }
          >
            <div className="speech speech-left" data-verdict={verdict.verdict.status}>
              {verdict.verdict.status === 'halted' ? (
                <p className="flex items-start gap-1.5">
                  <StatusIcon status="bad" />
                  <span>{verdict.result.issues.map((code) => GRID_ISSUE_TEXT[code]).join('')}</span>
                </p>
              ) : verdict.verdict.status === 'pass' ? (
                <ul className="space-y-0.5" data-constraints>
                  <li className="flex items-center gap-1.5">
                    <StatusIcon status="good" />
                    {verdict.result.learn
                      ? verdict.result.arrived
                        ? `试送 ${verdict.result.learn.test.trips.length} 趟全部送到：平均每趟 ${verdict.result.steps} 步，碰撞 ${verdict.result.bumps} 次。`
                        : `试送 ${verdict.result.learn.test.trips.length} 趟，送到 ${verdict.result.learn.test.arrivals} 趟，到达率 ${successRate(verdict.result.learn.test)}%。`
                      : `送到了装配线：走了 ${verdict.result.steps} 步${hasOil ? `，耗时 ${verdict.result.cost}` : ''}${verdict.result.expanded > 0 ? `，探查了 ${verdict.result.expanded} 个格子` : ''}。`}
                  </li>
                  {task.pass.map((c) => (
                    <li key={c.type} className="flex items-center gap-1.5">
                      <StatusIcon status="good" />
                      {gridConstraintText(c)}
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="space-y-0.5" data-constraints>
                  {verdict.verdict.violations.map((v) => (
                    <li key={v.type} className="flex items-center gap-1.5 font-semibold" data-violation={v.type}>
                      <StatusIcon status="bad" />
                      {gridViolationText(v)}
                    </li>
                  ))}
                </ul>
              )}
              {verdict.verdict.status === 'pass' && !task.last && <p className="mt-2 text-ink-2">这张订单完成了，还有下一张。</p>}
            </div>
          </Dialog>
        ))}
    </div>
  );
}
