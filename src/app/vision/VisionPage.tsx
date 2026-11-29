import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  BLANK_KERNEL,
  CLASS_PROBE_KEYS,
  classVerdictText,
  convolve,
  DEFECT_CLASSES,
  DEFECT_NAMES,
  initialVisionPlan,
  judgeVision,
  MAP,
  ORIENTATION_NAMES,
  peak,
  pricesText,
  PROBE_CLASSES,
  PROBE_NAMES,
  runVision,
  seenPixels,
  stationConstraintValue,
  VISION,
  VISION_ISSUE_TEXT,
  VISION_METRIC_TEXT,
  visionConstraintText,
  visionMetric,
  visionTasks,
  visionViolationText,
  windowAt,
  type Kernel,
  type Picture,
  type ProbeClass,
  type VisionLevel,
  type VisionPlan,
  type VisionResult,
  type VisionTask,
} from '../../core';
import { Sprite, spriteUrl } from '../art/pixel';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx, type Sfx } from '../fx/sound';
import { Deck, DeckChoice, DeckKnob, LedRequirements, LedStat, StationStage, type Speech } from '../station/Stage';
import { useStation, type StationTexts } from '../station/Station';
import { useProgress } from '../store/progress';
import { Button, StatusIcon } from '../ui/kit';
import { CameraLine, cameraAt, PHOTO_TICKS, type CameraBin, type CameraItem } from './CameraLine';
import { ConfusionTable, LossCurve, TradeoffChart, type TriedPoint } from './Charts';
import { cellName, FeatureGrid, KernelIcon, PixelGrid, Thumb, WindowSum } from './pictures';

/**
 * 视觉工位的关卡页。
 *
 * 画面是像素车间（外壳在 station/Stage.tsx）：这一批照片排在地上的看片台上，选一张看它的像素和特征图；
 * 自己填的探头是摆在两张图旁边的一台机器（九个数），阈值、预处理这些选项在控制台上；订单和结果浮在右边。
 *
 * 三段回放，各有各的控制条，都只是读内核算好的结果：
 * - 相机线：点“试产运行”，试产批一张一张过相机、落箱；送检时验收批也这样过一遍，过完才出验收结果。
 * - 扫一遍：探头的框在选中的照片上从左上滑到右下，特征图一格一格亮起来。
 * - 学习机：九个数从起点一步一步变成学成的样子，损失曲线跟着长。
 * 设置里关掉动画时，三段都直接到结尾。
 */

type View = 'train' | 'test';

const TEXTS: StationTexts<VisionResult> = {
  metricText: VISION_METRIC_TEXT,
  metricValue: visionMetric,
  constraintText: visionConstraintText,
  violationText: visionViolationText,
  haltedText: (r) => r.issues.map((code) => VISION_ISSUE_TEXT[code]).join(''),
  passText: (r) =>
    r.mode === 'locate'
      ? `验收批 ${r.test.stats.n} 张：平均重叠程度 ${r.test.stats.meanIou}，最差的一张 ${r.test.stats.worstIou}。`
      : r.priced
        ? `验收批 ${r.test.stats.n} 张：漏检 ${r.test.stats.missed} 张，误检 ${r.test.stats.falseAlarm} 张，代价合计 ${r.test.stats.cost} 元。`
        : `验收批 ${r.test.stats.n} 张：判错 ${r.test.stats.errors} 张。`,
};

/** 分类那一关：三个探头各管什么 */
const PROBE_VIEW_NOTES: Record<ProbeClass, string> = { v: '现成的，管竖划痕。', h: '现成的，管横划痕。', spot: '你填的，管斑点。' };

const CELL_NAMES = ['左上', '上', '右上', '左', '中间', '右', '左下', '下', '右下'];

/** 视觉工位墙根的杂物：配电柜、货箱、灭火器 */
const DECOR = ['prop:cabinet', 'prop:crates', 'prop:ext'] as const;

/** “扫一遍”时每一小步挪两格：一共 98 步，速度 1 时十几秒放完 */
const SCAN_STRIDE = 2;
const SCAN_STEPS = Math.ceil((MAP * MAP) / SCAN_STRIDE);
/** 学习机的回放：每个记录点停两小步 */
const LEARN_TICKS = 2;

/** 这张图上实际有什么，写成一句话 */
function contentText(p: Picture): string {
  const parts = [p.scratch ? `一道${p.faint !== undefined ? '浅的' : ''}${ORIENTATION_NAMES[p.scratch]}划痕` : '', p.spot ? '一块斑点' : '', p.dot ? '一个斑点' : '', p.glare ? '一小段反光' : ''].filter(Boolean);
  return `${p.light === 'new' ? '新灯下拍的，' : ''}${parts.length > 0 ? `有${parts.join('和')}` : '干净的'}`;
}

/** 探头的九个数。手填时是九个数字框，方向键上下可以一格一格调；学到的、关卡给的只显示 */
function KernelGrid({ kernel, onChange, disabled, fixed, range, label }: { kernel: readonly number[]; onChange?(next: number[]): void; disabled: boolean; fixed: 'learned' | 'given' | null; range: { min: number; max: number }; label: string }) {
  return (
    <div className="kernel" role="group" aria-label={label} data-kernel={fixed ?? 'hand'}>
      {kernel.map((v, i) =>
        fixed ? (
          <span key={i} className="kernel-cell tabular" data-kernel-value={i}>
            {v}
          </span>
        ) : (
          <input
            key={i}
            type="number"
            min={range.min}
            max={range.max}
            step={1}
            value={v}
            disabled={disabled}
            aria-label={`探头${CELL_NAMES[i]}的数`}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              if (e.target.value === '' || !Number.isFinite(n)) return;
              const next = kernel.slice();
              next[i] = Math.min(range.max, Math.max(range.min, n));
              onChange?.(next);
            }}
            data-kernel-cell={i}
            className="kernel-cell tabular"
          />
        ),
      )}
    </div>
  );
}

/** 一张照片的结果，各种玩法统一成界面要用的样子 */
interface Shot {
  id: string;
  /** 落进哪只箱子 */
  bin: string;
  /** 判错了；定位时是没框出来或者框偏了 */
  off: boolean;
  /** 缩略图的说明里接在后面的半句 */
  outcome: string;
}

function shotsOf(result: VisionResult, batch: View): Shot[] {
  if (result.status !== 'done') return [];
  const b = result[batch];
  if (result.mode === 'classify') return b.classRows.map((r) => ({ id: r.id, bin: r.pred, off: r.wrong, outcome: `判成“${DEFECT_NAMES[r.pred]}”${r.wrong ? `，判错了，实际是“${DEFECT_NAMES[r.truth]}”` : ''}` }));
  if (result.mode === 'locate') return b.rows.map((r) => ({ id: r.id, bin: r.box ? 'found' : 'none', off: !r.box || r.iou < 0.5, outcome: r.box ? `重叠程度 ${r.iou}${r.iou < 0.5 ? '，框偏了' : ''}` : '没有框出来' }));
  return b.rows.map((r) => ({ id: r.id, bin: r.pred ? 'flag' : 'pass', off: r.wrong, outcome: `报了“${r.pred ? '有' : '没有'}”${r.wrong ? '，判错了' : ''}` }));
}

function binsOf(task: VisionTask, spot: Kernel): CameraBin[] {
  if (task.mode === 'classify')
    return DEFECT_CLASSES.map((c) => ({
      key: c,
      label: DEFECT_NAMES[c],
      icon: c === 'ok' ? <Sprite name="bin:ship" px={2} /> : <KernelIcon kernel={c === 'spot' ? spot : (task.probes[CLASS_PROBE_KEYS[c]]?.kernel ?? BLANK_KERNEL)} />,
    }));
  if (task.mode === 'locate')
    return [
      { key: 'found', label: '框出来了', icon: <Sprite name="bin:ship" px={2} /> },
      { key: 'none', label: '没框出来', icon: <Sprite name="bin:scrap" px={2} /> },
    ];
  return [
    { key: 'flag', label: '打磨（报了有）', icon: <Sprite name="bin:scrap" px={2} /> },
    { key: 'pass', label: '放行（报了没有）', icon: <Sprite name="bin:ship" px={2} /> },
  ];
}

export function VisionPage({ level }: { level: VisionLevel }) {
  const tasks = useMemo(() => visionTasks(level), [level]);
  const s = useStation<VisionTask, VisionPlan, VisionResult>(level, tasks, (task) => initialVisionPlan(level, task));
  const { task, plan, editable } = s;
  const motion = useProgress((p) => p.settings.motion);
  /** 相机线、扫一遍、学习机：三段回放各用各的 */
  const playback = usePlayback();
  const scan = usePlayback();
  const learn = usePlayback();

  const [picked, setPicked] = useState<{ key: string; id: string } | null>(null);
  const [view, setView] = useState<{ task: string; view: View }>({ task: task.id, view: 'train' });
  /** 探头的框挪到了哪：只对选中的这一张、这一个探头算数 */
  const [frame, setFrame] = useState<{ key: string; at: number } | null>(null);
  /** 分类：看哪个探头的特征图 */
  const [probeView, setProbeView] = useState<ProbeClass>('spot');
  /** 上一次试产运行时的结果；改了方案就作废 */
  const [trial, setTrial] = useState<{ task: string; result: VisionResult } | null>(null);
  /** 回放已经装好的那一次（试产运行或者送检） */
  const [armed, setArmed] = useState<VisionResult | null>(null);
  const [scanFor, setScanFor] = useState<string | null>(null);
  const [learnFor, setLearnFor] = useState<unknown>(null);
  /** 第 4 关墙上的图：试产运行过的阈值。两张订单是同一批照片、同一个探头，所以点留着 */
  const [tried, setTried] = useState<TriedPoint[]>([]);

  /** 关掉动画时回放直接到结尾，控制条（重放、单步）也就不摆出来 */
  const animated = motionAllowed(motion);

  const live = useMemo(() => runVision(task, plan), [task, plan]);
  const locate = task.mode === 'locate';
  const classify = task.mode === 'classify';
  const normalized = plan.normalize === true;
  const learnedOn = plan.source === 'learned';

  /** 送检了、验收批正在过相机的那一次；教师模式下还没揭晓时先不放 */
  const replaying = s.pending && !s.pending.concealed ? s.pending.result : null;
  const trialNow = trial && trial.task === task.id && !replaying ? trial.result : null;
  const batch: View = replaying ? 'test' : view.task === task.id && view.view === 'test' && s.submitted?.status === 'done' ? 'test' : 'train';
  const shown = replaying ?? (batch === 'test' && s.submitted ? s.submitted : live);
  const batchName = batch === 'test' ? '验收批' : '试产批';

  // 重做这一关：墙上的点清掉
  useEffect(() => {
    if (s.phase === 'intro' && s.taskIndex === 0) setTried([]);
  }, [s.phase, s.taskIndex]);

  // 送检：验收批过相机。一张照片分两小步，关掉动画时直接到结尾
  useEffect(() => {
    if (!replaying) return;
    playback.load(replaying.test.stats.n * PHOTO_TICKS, motionAllowed(motion));
    setArmed(replaying);
    sfx('start');
    // 只在一次新的送检开始回放时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying]);
  const replayDone = !!replaying && armed === replaying && !playback.active;
  useEffect(() => {
    if (replayDone) s.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayDone]);

  // ---------- 这一批照片 ----------

  const pictures = task.data[batch];
  const shots = useMemo(() => shotsOf(shown, batch), [shown, batch]);
  const shotOf = useMemo(() => new Map(shots.map((r) => [r.id, r])), [shots]);
  const seen = useMemo(() => pictures.map((p) => seenPixels(p, shown.normalized)), [pictures, shown.normalized]);
  const scaleMax = useMemo(() => Math.max(1, ...seen.flatMap((px) => px)), [seen]);

  // 相机线上现在放到哪了
  const camResult = replaying ?? (batch === 'test' ? shown : trialNow);
  const camRunning = !!camResult && armed === camResult;
  const cam = camResult ? (camRunning ? cameraAt(playback.pos, pictures.length) : { index: null, revealed: replaying ? 0 : pictures.length }) : { index: null, revealed: 0 };
  const camShots = useMemo(() => (camResult ? shotsOf(camResult, batch) : null), [camResult, batch]);
  const camItems = useMemo(
    (): CameraItem[] | null =>
      camShots &&
      camShots.map((r, i) => ({ id: r.id, px: seen[i] ?? [], bin: r.bin, wrong: r.off, text: `第 ${i + 1} 张：${r.outcome}。` })),
    [camShots, seen],
  );
  /** 验收批正在过相机时，还没落箱的照片先不亮出结果 */
  const revealedIds = useMemo(() => (replaying ? new Set(shots.slice(0, cam.revealed).map((r) => r.id)) : null), [replaying, shots, cam.revealed]);
  const marked = (id: string) => shown.status === 'done' && (!revealedIds || revealedIds.has(id));

  // 每落箱一张，响一声
  const heard = camRunning ? cam.revealed : 0;
  useEffect(() => {
    if (heard === 0 || !camShots || !motionAllowed(motion)) return;
    sfx(camShots[heard - 1]?.off ? 'dropBad' : 'drop');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard]);

  // ---------- 选中的那张图 ----------

  const pickKey = `${task.id}:${batch}`;
  const current = pictures.find((p) => picked?.key === pickKey && p.id === picked.id) ?? pictures.find((p) => marked(p.id) && shotOf.get(p.id)?.off) ?? pictures[0];
  const currentIndex = pictures.indexOf(current);
  const currentPx = seen[currentIndex];
  const currentShot = marked(current.id) ? shotOf.get(current.id) : undefined;
  const currentRow = shown.status === 'done' ? shown[batch].rows.find((r) => r.id === current.id) : undefined;
  const currentClass = shown.status === 'done' ? shown[batch].classRows.find((r) => r.id === current.id) : undefined;

  /** 特征图是哪个探头算的：定位时把装上的几个逐格取大，没有“一个探头” */
  const probeKernel: Kernel | null = shown.status !== 'done' || locate ? null : classify && probeView !== 'spot' ? (task.probes[CLASS_PROBE_KEYS[probeView]]?.kernel ?? null) : shown.kernel;
  const featureMap = useMemo(() => {
    if (shown.status !== 'done') return null;
    if (!locate) return probeKernel ? convolve(currentPx, probeKernel) : null;
    const maps = (plan.probes ?? []).filter((name) => task.probes[name]).map((name) => convolve(currentPx, task.probes[name].kernel));
    return maps.length > 0 ? maps[0].map((_, i) => Math.max(...maps.map((m) => m[i]))) : null;
  }, [shown.status, locate, probeKernel, currentPx, plan.probes, task.probes]);
  const peakAt = featureMap && !locate ? peak(featureMap).at : null;

  // 扫一遍：只对“这一张、这个探头”算数；换了图、改了探头，扫到一半的就作废
  const scanKey = `${pickKey}:${current.id}:${probeKernel?.join(',') ?? ''}:${shown.normalized}`;
  const scanning = scanFor === scanKey && scan.total > 0;
  const scanCell = scanning && scan.active ? Math.min(MAP * MAP - 1, scan.pos * SCAN_STRIDE) : null;
  const upto = scanCell !== null ? scanCell + 1 : MAP * MAP;
  const frameAt = peakAt === null ? null : (scanCell ?? (frame?.key === scanKey ? frame.at : peakAt));
  const startScan = () => {
    sfx('start');
    setScanFor(scanKey);
    setFrame(null);
    scan.load(SCAN_STEPS, motionAllowed(motion));
  };
  const moveFrame = (at: number) => {
    if (scanCell !== null) return;
    setFrame({ key: scanKey, at });
  };

  const lit = useMemo(() => {
    const out = new Set<number>();
    if (!featureMap || scanCell !== null) return out;
    if (locate) featureMap.forEach((v, i) => v >= shown.threshold && out.add(i));
    else if (peakAt !== null) out.add(peakAt);
    return out;
  }, [featureMap, scanCell, locate, shown.threshold, peakAt]);

  const detail = frameAt !== null && probeKernel ? windowAt(currentPx, probeKernel, frameAt) : null;
  const detailNote = !detail ? '' : `${detail.sum >= shown.threshold ? '不低于' : '低于'}阈值 ${shown.threshold}${frameAt === peakAt ? '。这是整张图上最亮的一格' : ''}`;

  const stats = shown[batch].stats;
  const issueText = live.issues.map((code) => VISION_ISSUE_TEXT[code]).join('');
  const verdictLine =
    shown.status !== 'done' || !marked(current.id)
      ? shown.status === 'done'
        ? '这一张还没有过相机。'
        : ''
      : scanCell !== null
        ? `探头正在这张图上滑：已经算了 ${upto}/${MAP * MAP} 格。`
        : classify
          ? currentClass
            ? classVerdictText(currentClass.scores, currentClass.pred, currentClass.truth, shown.threshold)
            : ''
          : !currentRow
            ? ''
            : locate
              ? currentRow.box
                ? `框出来的区域和真实区域的重叠程度是 ${currentRow.iou}。`
                : '一格也不够亮，没有框出区域。'
              : `特征图上最亮的一格是 ${currentRow.score}（${cellName(currentRow.at)}），${currentRow.pred ? '不低于' : '低于'}阈值 ${shown.threshold}，报“${currentRow.pred ? '有' : '没有'}”。${currentRow.wrong ? '判错了。' : '判对了。'}`;

  // ---------- 学习机的回放 ----------

  const learned = learnedOn && shown.status === 'done' ? shown.learned : null;
  useEffect(() => {
    if (!learned) return;
    learn.load(learned.steps.length * LEARN_TICKS, motionAllowed(motion));
    setLearnFor(learned);
    // 只在换了一个学成的探头时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learned]);
  // 回放还没装好的那一下：要放动画就先停在起点，免得学成的样子先闪一下
  const learnShown = !learned
    ? 0
    : learnFor !== learned
      ? motionAllowed(motion)
        ? 1
        : learned.steps.length
      : learn.active
        ? Math.min(learned.steps.length, Math.floor(learn.pos / LEARN_TICKS) + 1)
        : learned.steps.length;
  const learnStep = learned ? learned.steps[learnShown - 1] : null;
  const learning = !!learned && learnShown < learned.steps.length;

  // ---------- 操作 ----------

  /** 改方案。sound 是这一下操作的声音；拖旋钮、填数不出声。改了方案，上一次试产运行的结果就作废，回到试产批 */
  const set = (patch: Partial<VisionPlan>, type: string, sound?: Sfx) => {
    if (!editable) return;
    if (sound) sfx(sound);
    setTrial(null);
    setView({ task: task.id, view: 'train' });
    s.setPlan({ ...plan, ...patch }, { type, data: patch });
  };
  const remember = (result: VisionResult) => {
    if (!task.prices || result.status !== 'done') return;
    const point = { threshold: result.threshold, missed: result.train.stats.missed, falseAlarm: result.train.stats.falseAlarm };
    setTried((list) => [...list.filter((p) => p.threshold !== point.threshold), point]);
  };
  const runTrial = () => {
    if (live.status !== 'done' || !editable) return;
    sfx('start');
    setView({ task: task.id, view: 'train' });
    setTrial({ task: task.id, result: live });
    setArmed(live);
    playback.load(live.train.stats.n * PHOTO_TICKS, motionAllowed(motion));
    remember(live);
  };
  const submit = () => {
    const result = runVision(task, plan);
    const verdict = judgeVision(level, task, result);
    setView({ task: task.id, view: 'train' });
    remember(result);
    // 验收批先一张一张过相机，过完再出验收结果
    if (result.status === 'done') s.stage(result, verdict);
    else s.submit(result, verdict);
  };

  const speech: Speech =
    live.status !== 'done'
      ? { tone: 'warn', text: issueText || '方案还不能运行。' }
      : replaying
        ? { tone: 'info', text: '验收批开工了，一张一张过相机。全部过完，验收结果才出来。' }
        : batch === 'test'
          ? { tone: 'info', text: '这是上一次送检时的方案在验收批上的结果：箱子里打了叉的是判错的，点开看看。改了方案要重新送检才会变。' }
          : learning
            ? { tone: 'info', text: '学习机正在学：九个数从随便取的起点出发，每一轮朝着损失变小的方向挪一小步。' }
            : task.prices
              ? { tone: 'info', text: '调一个阈值，点“试产运行”：试产批过一遍相机，墙上的图多一对点。多试几个，再送检。' }
              : { tone: 'info', text: '地上是试产批的图：点一张，看它的像素和特征图。点“试产运行”，让这一批一张一张过相机。送检时看的是另一批没见过的图。' };

  // ---------- 控制台上的操作 ----------

  const chosen = plan.probes ?? [];
  const normalizeChoice = task.canNormalize && (
    <DeckChoice
      legend="预处理"
      name="normalize"
      options={[
        { value: false, label: '不处理', note: '探头直接看相机拍的图。' },
        { value: true, label: '亮度归一化', note: '先把每张图的平均亮度调到 2，再交给探头。' },
      ]}
      value={normalized}
      onChange={(value) => set({ normalize: value }, 'normalize', 'tap')}
      disabled={!editable}
    />
  );

  const deck = locate ? (
    <Deck title="定位" note={<p className="hotbar-note">装上的探头各算一张特征图，逐格取大；够亮的格子连成的区域就是框出来的划痕。</p>}>
      <div className="deck-row">
        <ul className="hotbar-slots probe-slots" style={{ '--slots': Object.keys(task.probes).length } as CSSProperties} aria-label="装哪几个探头">
          {Object.entries(task.probes).map(([name, info]) => {
            const on = chosen.includes(name);
            return (
              <li key={name}>
                <label className={`slot ${on ? 'is-on' : ''} ${editable ? '' : 'is-locked'}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!editable}
                    onChange={() => set({ probes: on ? chosen.filter((n) => n !== name) : [...chosen, name] }, 'probe', on ? 'remove' : 'place')}
                    data-probe={name}
                    className="slot-check"
                    style={on ? { backgroundImage: spriteUrl('ui:check') } : undefined}
                  />
                  <span className="slot-icon">
                    <KernelIcon kernel={info.kernel} />
                  </span>
                  <span className="slot-name">{info.name}</span>
                  <span className="sr-only">九个数：{[0, 1, 2].map((r) => info.kernel.slice(r * 3, r * 3 + 3).join(' ')).join(' / ')}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <DeckKnob name="spark" label="亮到多少算数：特征图上不低于它的格子框进区域" slider={task.spark} value={plan.spark ?? task.spark.max} onChange={(spark) => set({ spark }, 'knob')} disabled={!editable} />
        {normalizeChoice}
      </div>
    </Deck>
  ) : classify ? (
    <Deck title="相机" note={<p className="hotbar-note">三个探头各在图上滑一遍，各取最亮的一格。哪个探头最亮，就判成它管的那一种。</p>}>
      <div className="deck-row">
        <DeckKnob name="threshold" label="阈值：三个探头最亮的一格都低于它，就算合格" slider={task.threshold} value={plan.threshold ?? task.threshold.min} onChange={(threshold) => set({ threshold }, 'knob')} disabled={!editable} />
        <DeckChoice legend="看哪个探头的特征图" name="probe-view" options={PROBE_CLASSES.map((c) => ({ value: c, label: PROBE_NAMES[c], note: PROBE_VIEW_NOTES[c] }))} value={probeView} onChange={(c) => setProbeView(c)} />
      </div>
    </Deck>
  ) : (
    <Deck title="相机" note={<p className="hotbar-note">探头在图上一格一格挪，每到一处把九个数和底下的九个像素对应相乘再相加，得到特征图。</p>}>
      <div className="deck-row">
        {task.learner && (
          <DeckChoice
            legend="探头从哪来"
            name="source"
            options={[
              { value: 'hand' as const, label: '自己填的', note: '九个数和阈值都由你定。' },
              { value: 'learned' as const, label: '学习机学的', note: '照着试产批，用梯度下降调出九个数和阈值。' },
            ]}
            value={plan.source ?? 'hand'}
            onChange={(source) => set({ source, kernel: plan.kernel ?? BLANK_KERNEL, threshold: plan.threshold ?? task.threshold.min }, 'source', 'tap')}
            disabled={!editable}
          />
        )}
        {!learnedOn && (
          <DeckKnob
            name="threshold"
            label={task.prices ? '阈值：最亮的一格不低于它，就送去打磨' : '阈值：最亮的一格不低于它，就报“有划痕”'}
            slider={task.threshold}
            value={plan.threshold ?? task.threshold.min}
            onChange={(threshold) => set({ threshold }, 'knob')}
            disabled={!editable}
          />
        )}
        {normalizeChoice}
      </div>
    </Deck>
  );

  const actions = (
    <>
      {s.submitted?.status === 'done' && !replaying && (
        <div className="hud-batches" role="group" aria-label="看哪一批照片">
          <span className="hud-caption" aria-hidden>
            照片
          </span>
          {(['train', 'test'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView({ task: task.id, view: v })} aria-pressed={batch === v} data-view={v} className="hud-tab">
              {v === 'train' ? '试产批' : '验收批（上次送检）'}
            </button>
          ))}
        </div>
      )}
      <Button className="btn-big btn-go" onClick={runTrial} disabled={!editable || live.status !== 'done'} data-action="trial">
        <Sprite name="ui:play" px={2} />
        试产运行
      </Button>
    </>
  );

  const resultTitle = replaying ? '验收批：正在过相机' : `${batchName}上的结果`;
  const side = (
    <section className="led text-sm" aria-label={resultTitle}>
      <h2 className="led-title">{resultTitle}</h2>
      {replaying ? (
        <p className="led-note" data-replaying>
          已经过了 {cam.revealed}/{pictures.length} 张。全部过完，验收结果才出来。
        </p>
      ) : shown.status === 'done' ? (
        <div data-summary data-batch={batch}>
          <dl className="led-stats tabular">
            {locate ? (
              <>
                <LedStat name="meanIou" label="平均重叠程度" value={stats.meanIou} />
                <LedStat name="worstIou" label="最差的一张" value={stats.worstIou} />
                <LedStat name="unlocated" label="没框出来" value={stats.unlocated} note={`张，共 ${stats.n} 张`} />
              </>
            ) : classify ? (
              <LedStat name="errors" label="判错" value={stats.errors} note={`张，共 ${stats.n} 张`} />
            ) : task.prices ? (
              <>
                <LedStat name="missed" label="漏检" value={stats.missed} note={`张 × ${task.prices.missed} 元`} />
                <LedStat name="falseAlarm" label="误检" value={stats.falseAlarm} note={`张 × ${task.prices.falseAlarm} 元`} />
                <LedStat name="cost" label="代价合计" value={stats.cost} note="元" />
              </>
            ) : (
              <>
                <LedStat name="errors" label="判错" value={stats.errors} note={`张，共 ${stats.n} 张`} />
                <LedStat name="missed" label="漏报" value={stats.missed} note="张" />
                <LedStat name="falseAlarm" label="误报" value={stats.falseAlarm} note="张" />
              </>
            )}
          </dl>
          {task.prices && <p className="led-note mt-1">{pricesText(task.prices)}。</p>}
          <LedRequirements
            rows={task.pass.map((c) => {
              const info = VISION.constraints[c.type];
              const done = s.submitted?.status === 'done' ? s.submitted : null;
              const value = done ? stationConstraintValue(VISION, c.type, done) : Number.NaN;
              return {
                type: c.type,
                text: visionConstraintText(c),
                ok: done ? (info?.bound === 'min' ? value >= c.value : value <= c.value) : null,
                note: done ? `上次送检是 ${value}` : '送检之后才知道',
              };
            })}
          />
        </div>
      ) : (
        <p className="led-note">方案能运行之后，这里显示结果。</p>
      )}
    </section>
  );

  const kernelShown = learnStep ? learnStep.kernel : task.given ? task.given : learnedOn ? (shown.kernel ?? BLANK_KERNEL) : (plan.kernel ?? BLANK_KERNEL);
  const range = task.kernelRange;

  return (
    <StationStage s={s} mode={task.mode} texts={TEXTS} speech={speech} actions={actions} onSubmit={submit} deck={deck} side={side} decor={DECOR}>
      <section className="zone">
        <h2 className="zone-tag">
          {batchName}的 {pictures.length} 张图{replaying ? '（正在过相机）' : batch === 'test' ? '（上次送检）' : ''}
        </h2>
        {live.status !== 'done' && (
          <p className="sheet is-note mb-3 flex items-start gap-1.5 font-semibold" role="status" data-halted>
            <StatusIcon status="warn" />
            {issueText}
          </p>
        )}

        {/* 看片台：一张一张排开，角上标着判对判错 */}
        <ul className="lightbox" data-gallery data-batch={batch}>
          {pictures.map((p, i) => {
            const shot = marked(p.id) ? shotOf.get(p.id) : undefined;
            const row = shot && shown.status === 'done' ? shown[batch].rows[i] : undefined;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    sfx('tap');
                    setPicked({ key: pickKey, id: p.id });
                  }}
                  aria-pressed={current.id === p.id}
                  aria-label={`第 ${i + 1} 张：${batch === 'test' && !shot ? '还没有过相机' : contentText(p)}。${shot?.outcome ?? ''}`}
                  data-picture={p.id}
                  data-wrong={!locate && !!shot?.off}
                  data-pred={row?.pred ?? (shot && classify ? shot.bin : '')}
                  data-iou={row?.iou ?? ''}
                  className="shot"
                >
                  <Thumb px={seen[i]} max={scaleMax} />
                  {shot && (
                    <span className="shot-mark">
                      <StatusIcon status={shot.off ? 'bad' : 'good'} size={13} />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {/* 相机线，和墙上的图 */}
        <div className="vision-run">
          <div className="vision-run-main">
            <CameraLine
              batchName={batchName}
              items={camItems}
              bins={binsOf(task, plan.kernel ?? BLANK_KERNEL)}
              max={scaleMax}
              index={cam.index}
              revealed={cam.revealed}
              replaying={!!replaying}
              idleText="点“试产运行”：试产批的照片一张一张从相机下面过，判成什么就落进哪只箱子。"
              picked={current.id}
              onPick={(id) => setPicked({ key: pickKey, id })}
            />
            {animated && camRunning && playback.total > 0 && (
              <div data-camera-replay>
                <ReplayBar playback={playback} />
              </div>
            )}
          </div>
          {task.prices && <TradeoffChart points={tried} range={task.threshold} current={plan.threshold ?? task.threshold.min} prices={task.prices} count={task.data.train.length} />}
          {classify && shown.status === 'done' && !replaying && shown[batch].confusion && <ConfusionTable matrix={shown[batch].confusion} batchName={batchName} />}
        </div>

        <div className="vision-detail" data-detail={current.id}>
          {!locate && (
            // 探头：摆在图旁边的一台机器，九个数就是它的九个镜片
            <div className="gate probe">
              <div className="gate-head">
                <Sprite name="ui:aim" px={2} />
                <p className="gate-title">{learnedOn ? '学到的探头' : task.given ? '装好的竖向探头' : classify ? '斑点探头里的九个数' : '探头里的九个数'}</p>
              </div>
              <div className="probe-body">
                <KernelGrid
                  kernel={kernelShown}
                  onChange={(kernel) => set({ kernel }, 'kernel')}
                  disabled={!editable}
                  fixed={learnedOn ? 'learned' : task.given ? 'given' : null}
                  range={range}
                  label={learnedOn ? '学到的探头：九个数' : task.given ? '装好的探头：九个数' : classify ? '斑点探头里的九个数' : '探头里的九个数'}
                />
                {learned && learnStep ? (
                  <p className="probe-note tabular" data-learned-threshold={learnStep.threshold} data-learning={learning ? 'yes' : 'no'}>
                    {learning ? `正在学：现在的阈值是 ${learnStep.threshold}。` : `学到的阈值是 ${learned.threshold}。`}学习机从 {learned.restarts} 个不同的起点各学了一遍，留下的是第 {learned.chosen} 个；这里放的就是它。
                  </p>
                ) : task.given ? (
                  <p className="probe-note tabular">第 1 关的竖向探头。这一关不改它，只调阈值。</p>
                ) : (
                  <p className="probe-note tabular">
                    每个数填 {range.min < 0 ? `−${-range.min}` : range.min} 到 {range.max} 之间的整数。九个数现在加起来是 {(plan.kernel ?? BLANK_KERNEL).reduce((a, b) => a + b, 0)}。
                  </p>
                )}
                {classify && (
                  <ul className="probe-given" aria-label="现成的两个探头">
                    {(['v', 'h'] as const).map((c) => {
                      const info = task.probes[CLASS_PROBE_KEYS[c]];
                      return info ? (
                        <li key={c}>
                          <KernelIcon kernel={info.kernel} />
                          <span>{info.name}</span>
                          <span className="sr-only">九个数：{[0, 1, 2].map((r) => info.kernel.slice(r * 3, r * 3 + 3).join(' ')).join(' / ')}</span>
                        </li>
                      ) : null;
                    })}
                  </ul>
                )}
              </div>
              {learned && animated && (
                <div className="probe-replay" data-learn-replay>
                  <ReplayBar playback={learn} />
                </div>
              )}
            </div>
          )}
          <figure className="sheet">
            <figcaption className="sheet-note mb-1">
              第 {currentIndex + 1} 张的像素{batch === 'test' && !currentShot ? '' : `（${contentText(current)}）`}
              {shown.normalized ? '，归一化之后' : ''}
              {frameAt !== null ? '。橙色的框是探头' : ''}
            </figcaption>
            <PixelGrid
              px={currentPx}
              max={scaleMax}
              boxes={locate ? [...(current.box ? [{ box: current.box, kind: 'truth' as const }] : []), ...(currentRow?.box ? [{ box: currentRow.box, kind: 'found' as const }] : [])] : undefined}
              summary={`16×16 的像素图：${batch === 'test' && !currentShot ? '验收批的一张' : contentText(current)}。`}
              frame={frameAt}
              onFrame={frameAt !== null ? moveFrame : undefined}
            />
          </figure>
          <figure className="sheet">
            <figcaption className="sheet-note mb-1">
              {locate ? '特征图（装上的探头逐格取大），粗框是够亮的格子' : `特征图${classify ? `（${PROBE_NAMES[probeView]}）` : ''}：探头在每个位置上算出来的数，粗框是最亮的一格`}
            </figcaption>
            {featureMap ? (
              <FeatureGrid map={featureMap} lit={lit} summary={`14×14 的特征图。${verdictLine}`} upto={upto} frame={frameAt} onFrame={frameAt !== null ? moveFrame : undefined} />
            ) : (
              <p className="sheet-note">方案能运行之后，这里显示特征图。</p>
            )}
          </figure>
          {detail && frameAt !== null && (
            <div className="sheet vision-window">
              <WindowSum detail={detail} at={frameAt} note={classify ? undefined : detailNote} />
              <div className="vision-scan" data-scan data-scanning={scanCell !== null ? 'yes' : 'no'}>
                <Button small onClick={startScan} disabled={scanCell !== null} data-action="scan">
                  扫一遍
                </Button>
                <span className="sheet-note">框从左上角滑到右下角，特征图一格一格亮起来。</span>
                {animated && scanning && <ReplayBar playback={scan} />}
              </div>
            </div>
          )}
          {learned && <LossCurve learned={learned} shown={learnShown} />}
        </div>

        <div className="sheet is-now mt-3">
          <p className="font-semibold" data-picture-verdict>
            {verdictLine}
          </p>
          {locate && <p className="sheet-note mt-0.5">像素图上，黄色虚线是划痕真实的区域，蓝色实线是框出来的区域。</p>}
        </div>
      </section>
    </StationStage>
  );
}
