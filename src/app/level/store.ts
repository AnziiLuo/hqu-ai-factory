import { create } from 'zustand';
import {
  batchByKey,
  betHit,
  createNode,
  detachNode,
  emptySlots,
  findNode,
  fitLine,
  getElement,
  hasTrainable,
  initialSession,
  insertBefore,
  invalidateModels,
  isDescendant,
  itemsReaching,
  judge,
  levelBatches,
  levelRng,
  matchPalette,
  metricValue,
  pickFollowUp,
  reduceSession,
  runLine,
  setSlot,
  updateParams,
  upstreamReadings,
  validateLine,
  walk,
  type Batch,
  type ClassificationSummary,
  type Grade,
  type Level,
  type LevelBatches,
  type LineNode,
  type PaletteEntry,
  type RatingDim,
  type RunResult,
  type SessionState,
  type SlotRef,
  type TrainStep,
} from '../../core';
import { DATASETS, LEVEL_BY_ID } from '../content';
import { clearDraft, loadDraft, logEvent, saveDraft, useProgress } from '../store/progress';
import { gateParamsFor } from './gate';
import { startLine, taskOf } from './task';

/** 放置元件的目标：一个空槽位，或者一段传送带（插到某个节点前面） */
export type Target = { kind: 'slot'; slot: SlotRef } | { kind: 'edge'; childId: string };

export type Selection =
  | { kind: 'node'; id: string }
  | { kind: 'item'; id: string }
  /** 四格表里的一格：真实情况 × 去向 */
  | { kind: 'cell'; truth: 0 | 1; sink: string }
  | null;

/** 一次运行的结果，连同它用的批次（追查零件时要查零件的数据） */
export interface Shown {
  result: RunResult;
  batch: Batch;
}

/** 精细度曲线上的一个点：学生自己试出来的 */
export interface Trial {
  /** 学习机前面装了哪些传感器 */
  sensors: string;
  depth: number;
  batch: 'train' | 'val';
  errors: number;
  n: number;
}

/** 训练好的生产线在试产批、抽检批上的成绩，用来在训练后立刻给出反馈 */
export interface TrainedInfo {
  train: ClassificationSummary;
  val: ClassificationSummary | null;
}

interface LevelStore {
  level: Level | null;
  batches: LevelBatches | null;
  session: SessionState;
  draft: LineNode | null;
  past: (LineNode | null)[];
  future: (LineNode | null)[];
  target: Target | null;
  selection: Selection;
  /** 正在看哪个批次的结果 */
  view: string;
  shown: Record<string, Shown>;
  /** 各学习机的训练过程 */
  traces: Record<string, TrainStep[]>;
  trained: TrainedInfo | null;
  /** 回放：正在放哪个批次；token 变化表示重新开始 */
  replay: { key: string; token: number; done: boolean } | null;
  /** 训练动画：token 变化表示重新播放 */
  trainAnim: { token: number; done: boolean };
  trials: Trial[];
  /** 进入关卡后那次自动运行通过了：主任务不成立，直接去做这个后续任务 */
  offerFollowUp: number;
  /** 教师模式下“先不显示结果”：这次的结果有没有揭晓 */
  revealed: boolean;
  /** 需要向学生说明的事：为什么不能训练、为什么不能送检 */
  notice: 'train' | 'submit' | null;
  hintsShown: number;
  /** 通关时保存的蓝图编号 */
  blueprintKey: number | null;
  finalRating: Partial<Record<RatingDim, Grade>>;
  loading: boolean;

  enter(levelId: string): Promise<void>;
  restart(): void;
  begin(): void;
  goFollowUp(): void;
  finishManual(): void;

  setTarget(target: Target | null): void;
  select(selection: Selection): void;
  setView(key: string): void;
  place(entryIndex: number): void;
  remove(nodeId: string): void;
  setParams(nodeId: string, patch: Record<string, unknown>): void;
  swapPorts(nodeId: string, a: string, b: string): void;
  loadLine(root: LineNode | null): void;
  undo(): void;
  redo(): void;

  train(): boolean;
  run(key?: string): void;
  finishReplay(): void;
  finishTrainAnim(): void;
  reveal(): void;
  revealHint(): void;

  requestSubmit(): void;
  placeBet(choice: number): void;
  cancelBet(): void;
  confirmSubmit(): void;
  continueAfterVerdict(): void;
  dismissNotice(): void;
}

const HISTORY_LIMIT = 50;
let tokenCounter = 0;
const nextToken = () => ++tokenCounter;
/** 最近一次进入关卡的凭据，用来丢弃过期的异步结果 */
let enterTicket = 0;
/** 连续调同一个元件的参数（例如拖动滑块）只记一步撤销 */
let lastParamEdit = { nodeId: '', at: 0 };
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function motionOn(): boolean {
  if (!useProgress.getState().settings.motion) return false;
  return !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** 教师模式下可以先不显示结果，让学生先猜 */
function revealNow(): boolean {
  const { teacher, hideResults } = useProgress.getState().settings;
  return !(teacher && hideResults);
}

/** 生产线上装了哪些传感器 */
export function sensorReadings(root: LineNode | null): string[] {
  const out: string[] = [];
  for (const { node } of walk(root)) {
    if (node.type === 'sensor') out.push(String(node.params.reading));
  }
  return out;
}

/** 生产线上的（第一台）学习机 */
export function findLearner(root: LineNode | null): LineNode | null {
  return walk(root).find((v) => v.node.type === 'learner')?.node ?? null;
}

/** 学习机前面装了哪些传感器，写成一个标识 */
export function sensorSignature(root: LineNode | null): string {
  const learner = findLearner(root);
  return learner ? upstreamReadings(root, learner.id).slice().sort().join('+') : '';
}

function trialOf(root: LineNode | null, key: string, result: RunResult): Trial | null {
  if (key !== 'train' && key !== 'val') return null;
  if (result.status !== 'ok') return null;
  const learner = findLearner(root);
  if (!learner) return null;
  return {
    sensors: sensorSignature(root),
    depth: Number(learner.params.maxDepth),
    batch: key,
    errors: result.summary.fn + result.summary.fp,
    n: result.summary.n,
  };
}

function addTrial(trials: Trial[], trial: Trial | null): Trial[] {
  if (!trial) return trials;
  const rest = trials.filter(
    (t) => !(t.sensors === trial.sensors && t.depth === trial.depth && t.batch === trial.batch),
  );
  return [...rest, trial];
}

/** 新放的元件里的第一个空槽位；没有的话取整条线上的第一个 */
function nextTarget(root: LineNode | null, preferUnder: string | null): Target | null {
  const slots = emptySlots(root);
  if (slots.length === 0) return null;
  if (preferUnder) {
    const inside = slots.find(
      (s) => s.parent === preferUnder || (s.parent !== null && isDescendant(root, preferUnder, s.parent)),
    );
    if (inside) return { kind: 'slot', slot: inside };
  }
  return { kind: 'slot', slot: slots[0] };
}

/** 进入关卡时默认看哪个批次 */
function defaultView(level: Level, batches: LevelBatches): string {
  if (batches.val) return 'val';
  if (batches.train) return 'train';
  return Object.keys(level.data.extra ?? {})[0] ?? 'train';
}

export const useLevel = create<LevelStore>((set, get) => {
  /** 记下草稿，供下次回到这一关时恢复 */
  const persistDraft = () => {
    const { level, draft, session } = get();
    if (!level || level.kind !== 'line' || session.phase === 'rate' || session.phase === 'intro') return;
    saveDraft({ levelId: level.id, root: draft, followUp: session.followUp, firstRun: session.firstRun });
  };

  const cancelFlush = () => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
  };

  /** 悄悄训练：恢复草稿、进入关卡时用，不播放动画 */
  const trainQuietly = (root: LineNode | null): { root: LineNode | null; traces: Record<string, TrainStep[]> } => {
    const { level, batches } = get();
    if (!level || !batches?.train || !root || !hasTrainable(root)) return { root, traces: {} };
    const fitted = fitLine(level, root, batches.train, levelRng(level));
    return fitted.issues.length === 0 ? { root: fitted.root, traces: fitted.traces } : { root, traces: {} };
  };

  /**
   * 带学习机的生产线能运行时，算出它在试产批和抽检批上的成绩。
   * 不改动“看到的结果”，只用于训练后的反馈和精细度曲线。
   */
  const measure = (root: LineNode | null, trials: Trial[]): { trained: TrainedInfo | null; trials: Trial[] } => {
    const { level, batches } = get();
    if (!level || !batches?.train || !root || !hasTrainable(root)) return { trained: null, trials };
    if (validateLine(level, root).length > 0) return { trained: null, trials };
    const onTrain = runLine(level, root, batches.train);
    if (onTrain.status !== 'ok') return { trained: null, trials };
    let next = addTrial(trials, trialOf(root, 'train', onTrain));
    let val: ClassificationSummary | null = null;
    if (batches.val) {
      const onVal = runLine(level, root, batches.val);
      if (onVal.status === 'ok') {
        val = onVal.summary;
        next = addTrial(next, trialOf(root, 'val', onVal));
      }
    }
    return { trained: { train: onTrain.summary, val }, trials: next };
  };

  /** 在几个批次上悄悄重算，不播放回放。验收批不重算：那等于免费多送检一次。 */
  const rerun = (root: LineNode | null, keys: string[]): Record<string, Shown> => {
    const { level, batches, session } = get();
    const shown: Record<string, Shown> = {};
    if (!level || !batches) return shown;
    for (const key of keys) {
      if (key === 'test') continue;
      const batch = batchByKey(batches, key, session.poolIndex);
      if (batch) shown[key] = { result: runLine(level, root, batch), batch };
    }
    return shown;
  };

  /** 新放的闸门：按它所用读数的种类和流到这里的试产零件，给一个合理的初始设置 */
  const tuneGate = (root: LineNode | null, node: LineNode): LineNode | null => {
    const { level, batches } = get();
    const reading = String(node.params.reading ?? '');
    if (!level || !batches || node.type !== 'gate' || !reading) return root;
    const specs = (batches.train ?? batches.test[0])?.readings ?? {};
    const states = root && batches.train ? itemsReaching(level, root, node.id, batches.train) : null;
    return updateParams(root, node.id, gateParamsFor(reading, specs, states ? states.map((s) => s.item) : null));
  };

  /** 一次编辑之后的统一处理 */
  const commit = (
    next: LineNode | null,
    edited: SlotRef | { nodeId: string },
    kind: 'structure' | 'params',
    coalesce = false,
  ) => {
    const { level, batches, draft, past, shown, trials } = get();
    if (!level || !batches) return;
    const cleaned = invalidateModels(next, edited);
    // 只调了参数、生产线仍然能运行时，已有的结果直接重算，不用重新播放
    const keep = kind === 'params' && validateLine(level, cleaned).length === 0 ? Object.keys(shown) : [];
    const measured = measure(cleaned, trials);
    if (kind === 'structure') lastParamEdit = { nodeId: '', at: 0 };
    set({
      draft: cleaned,
      past: coalesce ? past : [...past, draft].slice(-HISTORY_LIMIT),
      future: [],
      shown: rerun(cleaned, keep),
      trained: measured.trained,
      trials: measured.trials,
      view: get().view === 'test' ? defaultView(level, batches) : get().view,
      replay: null,
      notice: null,
    });
  };

  const setupTask = (root: LineNode | null) => {
    cancelFlush();
    lastParamEdit = { nodeId: '', at: 0 };
    const fitted = trainQuietly(root);
    const { level, batches } = get();
    const measured = measure(fitted.root, get().trials);
    set({
      draft: fitted.root,
      traces: fitted.traces,
      trained: measured.trained,
      trials: measured.trials,
      past: [],
      future: [],
      shown: {},
      selection: null,
      target: nextTarget(fitted.root, null),
      replay: null,
      trainAnim: { token: nextToken(), done: true },
      offerFollowUp: -1,
      notice: null,
      revealed: true,
      view: level && batches ? defaultView(level, batches) : 'train',
    });
  };

  /** 撤销、重做、载入蓝图之后：换上另一条线 */
  const swapLine = (root: LineNode | null, past: (LineNode | null)[], future: (LineNode | null)[]) => {
    lastParamEdit = { nodeId: '', at: 0 };
    const measured = measure(root, get().trials);
    const { level, batches, view } = get();
    set({
      draft: root,
      past,
      future,
      shown: {},
      trained: measured.trained,
      trials: measured.trials,
      view: view === 'test' && level && batches ? defaultView(level, batches) : view,
      replay: null,
      selection: null,
      target: nextTarget(root, null),
      notice: null,
    });
    persistDraft();
  };

  /** 进入关卡时就该直接去做的后续任务（主任务对这名学生不成立） */
  const startOffer = (): number => {
    const { level, session, draft } = get();
    if (!level || session.followUp !== -1 || session.firstRun === null) return -1;
    return pickFollowUp(
      level,
      { firstRun: session.firstRun, usedReadings: sensorReadings(draft), haltCodes: session.haltCodes },
      'start',
    );
  };

  return {
    level: null,
    batches: null,
    session: initialSession(),
    draft: null,
    past: [],
    future: [],
    target: null,
    selection: null,
    view: 'train',
    shown: {},
    traces: {},
    trained: null,
    replay: null,
    trainAnim: { token: 0, done: true },
    trials: [],
    offerFollowUp: -1,
    revealed: true,
    notice: null,
    hintsShown: 0,
    blueprintKey: null,
    finalRating: {},
    loading: true,

    async enter(levelId) {
      const level = LEVEL_BY_ID[levelId] ?? null;
      const ticket = nextToken();
      enterTicket = ticket;
      cancelFlush();
      if (!level) {
        set({ level: null, batches: null, loading: false });
        return;
      }
      set({ loading: true });
      const batches = levelBatches(level, DATASETS);
      const progress = useProgress.getState();
      const saved = progress.levels[levelId];
      const draft = level.kind === 'line' ? await loadDraft(levelId) : null;
      // 等待期间用户可能已经去了别的关卡
      if (enterTicket !== ticket) return;
      const base = {
        level,
        batches,
        trials: [],
        blueprintKey: null,
        finalRating: {},
        hintsShown: progress.settings.teacher ? 0 : (saved?.hints ?? 0),
        loading: false,
      };
      const counters = {
        poolIndex: Math.min(saved?.poolIndex ?? 0, Math.max(0, level.data.test.length - 1)),
        attemptsUsed: saved?.attemptsUsed ?? 0,
        delays: saved?.delays ?? 0,
      };
      if (draft) {
        // 回到没做完的一关：直接进入搭建阶段
        const followUp = draft.followUp >= 0 && draft.followUp < level.followUps.length ? draft.followUp : -1;
        set({
          ...base,
          session: initialSession({ ...counters, phase: 'build', followUp, firstRun: draft.firstRun }),
        });
        setupTask(draft.root);
        set({ offerFollowUp: startOffer() });
      } else {
        set({ ...base, session: initialSession(counters) });
        setupTask(startLine(level, level.start, progress.latestBlueprint));
      }
      if (!saved) progress.touchLevel(levelId, {});
      logEvent(levelId, 'enter', { resumed: !!draft });
    },

    restart() {
      const { level, session } = get();
      if (!level) return;
      clearDraft(level.id);
      set({
        session: initialSession({
          poolIndex: session.poolIndex,
          attemptsUsed: session.attemptsUsed,
          delays: session.delays,
        }),
        trials: [],
        blueprintKey: null,
        finalRating: {},
      });
      setupTask(startLine(level, level.start, useProgress.getState().latestBlueprint));
      logEvent(level.id, 'restart');
    },

    begin() {
      const { level, batches, session } = get();
      if (!level || !batches || session.phase !== 'intro') return;
      let next = reduceSession(level, session, { type: 'begin' });
      set({ session: next });
      const runOn = level.kind === 'line' ? taskOf(level, next.followUp).start?.runOn : undefined;
      const batch = runOn ? batchByKey(batches, runOn, next.poolIndex) : undefined;
      if (runOn && batch) {
        // 起始生产线先运行一次，让学生看到问题
        const draft = get().draft;
        const result = runLine(level, draft, batch);
        const outcome = result.status === 'halted' ? 'halted' : judge(level, result).status;
        next = reduceSession(level, next, { type: 'firstRun', outcome });
        set({
          session: next,
          shown: { [runOn]: { result, batch } },
          view: runOn,
          replay: { key: runOn, token: nextToken(), done: !motionOn() },
          revealed: revealNow(),
          trials: addTrial(get().trials, trialOf(draft, runOn, result)),
        });
        set({ offerFollowUp: startOffer() });
      }
      persistDraft();
      logEvent(level.id, 'begin', { followUp: next.followUp, firstRun: next.firstRun });
    },

    goFollowUp() {
      const { level, session, offerFollowUp } = get();
      if (!level || offerFollowUp < 0) return;
      const next = reduceSession(level, session, { type: 'skipToFollowUp', followUp: offerFollowUp });
      if (next === session) return;
      set({ session: next });
      setupTask(startLine(level, taskOf(level, next.followUp).start, useProgress.getState().latestBlueprint));
      logEvent(level.id, 'followUp', { index: next.followUp, at: 'start' });
    },

    finishManual() {
      const { level, session } = get();
      if (!level || level.kind !== 'manual' || session.phase !== 'build') return;
      set({ session: { ...session, phase: 'rate' }, finalRating: {} });
      useProgress.getState().markPassed(level.id, {});
      logEvent(level.id, 'pass', {});
    },

    setTarget(target) {
      set({ target });
    },

    select(selection) {
      set({ selection });
    },

    setView(key) {
      const { selection, shown } = get();
      if (key === 'test' && !shown.test) return;
      // 换了批次，原来选中的零件不在这一批里
      set({ view: key, replay: null, selection: selection?.kind === 'node' ? selection : null });
    },

    place(entryIndex) {
      const { level, draft, target, session } = get();
      if (!level || session.phase !== 'build' || !target) return;
      const entry: PaletteEntry | undefined = level.palette[entryIndex];
      if (!entry) return;
      if (target.kind === 'slot') {
        const node = createNode(level, draft, target.slot, entry);
        commit(tuneGate(setSlot(draft, target.slot, node), node), target.slot, 'structure');
        set({ target: nextTarget(get().draft, node.id), selection: { kind: 'node', id: node.id } });
      } else {
        const inserted = insertBefore(level, draft, target.childId, entry);
        if (!inserted) return;
        commit(tuneGate(inserted.root, inserted.node), inserted.slot, 'structure');
        set({ target: nextTarget(get().draft, inserted.node.id), selection: { kind: 'node', id: inserted.node.id } });
      }
      persistDraft();
      logEvent(level.id, 'place', { type: entry.type, params: entry.params, insert: target.kind === 'edge' });
    },

    remove(nodeId) {
      const { level, draft, session } = get();
      if (!level || session.phase !== 'build') return;
      const node = findNode(draft, nodeId);
      const detached = detachNode(draft, nodeId);
      if (!node || !detached) return;
      commit(detached.root, detached.slot, 'structure');
      const here = emptySlots(get().draft).find(
        (s) => s.parent === detached.slot.parent && s.port === detached.slot.port,
      );
      set({ selection: null, target: here ? { kind: 'slot', slot: here } : nextTarget(get().draft, null) });
      persistDraft();
      logEvent(level.id, 'remove', { type: node.type, params: { reading: node.params.reading, sink: node.params.sink } });
    },

    setParams(nodeId, patch) {
      const { level, draft, session } = get();
      if (!level || session.phase !== 'build') return;
      const now = Date.now();
      const coalesce = lastParamEdit.nodeId === nodeId && now - lastParamEdit.at < 900;
      lastParamEdit = { nodeId, at: now };
      commit(updateParams(draft, nodeId, patch), { nodeId }, 'params', coalesce);
      // 拖动滑块时会连续调用：存档和日志等停下来再写
      cancelFlush();
      flushTimer = setTimeout(() => {
        flushTimer = null;
        const current = get();
        if (current.level?.id !== level.id) return;
        persistDraft();
        const node = findNode(current.draft, nodeId);
        if (node) {
          const params = { ...node.params };
          delete params.model;
          logEvent(level.id, 'params', { type: node.type, params });
        }
      }, 400);
    },

    swapPorts(nodeId, a, b) {
      const { level, draft, session } = get();
      if (!level || session.phase !== 'build') return;
      const visit = walk(draft).find((v) => v.node.id === nodeId);
      if (!visit) return;
      const node = visit.node;
      const swapped: LineNode = { ...node, out: { ...node.out, [a]: node.out[b] ?? null, [b]: node.out[a] ?? null } };
      const slot: SlotRef = { parent: visit.parent ? visit.parent.id : null, port: visit.port };
      commit(setSlot(draft, slot, swapped), { nodeId }, 'structure');
      persistDraft();
      logEvent(level.id, 'swap', { type: node.type });
    },

    loadLine(root) {
      const { level, draft, past, session } = get();
      if (!level || session.phase !== 'build') return;
      const fitted = trainQuietly(root);
      set({ traces: fitted.traces });
      swapLine(fitted.root, [...past, draft].slice(-HISTORY_LIMIT), []);
      logEvent(level.id, 'loadLine');
    },

    undo() {
      const { past, future, draft, level, session } = get();
      if (past.length === 0 || session.phase !== 'build') return;
      cancelFlush();
      swapLine(past[past.length - 1], past.slice(0, -1), [draft, ...future]);
      if (level) logEvent(level.id, 'undo');
    },

    redo() {
      const { past, future, draft, level, session } = get();
      if (future.length === 0 || session.phase !== 'build') return;
      cancelFlush();
      swapLine(future[0], [...past, draft], future.slice(1));
      if (level) logEvent(level.id, 'redo');
    },

    train() {
      const { level, batches, draft, session, view } = get();
      if (!level || !batches || session.phase !== 'build' || !batches.train) return false;
      const fitted = fitLine(level, draft, batches.train, levelRng(level));
      if (fitted.issues.length > 0) {
        set({ notice: 'train' });
        return false;
      }
      const measured = measure(fitted.root, get().trials);
      const learner = findLearner(fitted.root);
      set({
        draft: fitted.root,
        traces: fitted.traces,
        trained: measured.trained,
        trials: measured.trials,
        // 训练换了一个模型，之前看到的运行结果不再适用
        shown: {},
        replay: null,
        trainAnim: { token: nextToken(), done: !motionOn() },
        notice: null,
        // 选中学习机，让学生看到它长出了哪些闸门
        selection: learner ? { kind: 'node', id: learner.id } : null,
        view: view === 'test' ? defaultView(level, batches) : view,
      });
      persistDraft();
      logEvent(level.id, 'train', {
        depth: learner?.params.maxDepth,
        sensors: sensorReadings(fitted.root),
        trainErrors: measured.trained ? measured.trained.train.fn + measured.trained.train.fp : null,
        valErrors: measured.trained?.val ? measured.trained.val.fn + measured.trained.val.fp : null,
      });
      return true;
    },

    run(key) {
      const { level, batches, draft, session, shown, trials, view } = get();
      if (!level || !batches) return;
      const batchKey = key ?? view;
      if (batchKey === 'test') return;
      const batch = batchByKey(batches, batchKey, session.poolIndex);
      if (!batch) return;
      const result = runLine(level, draft, batch);
      set({
        shown: { ...shown, [batchKey]: { result, batch } },
        view: batchKey,
        replay: { key: batchKey, token: nextToken(), done: !motionOn() },
        trials: addTrial(trials, trialOf(draft, batchKey, result)),
        revealed: revealNow(),
        selection: null,
        notice: result.status === 'halted' ? 'submit' : null,
      });
      logEvent(level.id, 'run', {
        batch: batchKey,
        status: result.status,
        halt: result.halt?.code,
        missed: result.summary.fn,
        falseAlarm: result.summary.fp,
        reviewed: result.summary.reviewed,
      });
    },

    finishReplay() {
      const { replay } = get();
      if (replay && !replay.done) set({ replay: { ...replay, done: true } });
    },

    finishTrainAnim() {
      const { trainAnim } = get();
      if (!trainAnim.done) set({ trainAnim: { ...trainAnim, done: true } });
    },

    reveal() {
      set({ revealed: true });
    },

    revealHint() {
      const { level, hintsShown, session } = get();
      if (!level) return;
      const total = taskOf(level, session.followUp).hints.length;
      if (hintsShown >= total) return;
      const next = hintsShown + 1;
      set({ hintsShown: next });
      useProgress.getState().touchLevel(level.id, { hints: next });
      logEvent(level.id, 'hint', { layer: next });
    },

    requestSubmit() {
      const { level, draft, session } = get();
      if (!level || session.phase !== 'build') return;
      if (validateLine(level, draft).length > 0) {
        set({ notice: 'submit' });
        return;
      }
      set({ session: reduceSession(level, session, { type: 'requestSubmit' }), notice: null });
    },

    placeBet(choice) {
      const { level, session } = get();
      if (level) set({ session: reduceSession(level, session, { type: 'placeBet', choice }) });
    },

    cancelBet() {
      const { level, session } = get();
      if (level) set({ session: reduceSession(level, session, { type: 'cancelBet' }) });
    },

    confirmSubmit() {
      const { level, batches, draft, session, shown } = get();
      if (!level || !batches || session.phase !== 'bet') return;
      const batch = batches.test[session.poolIndex] ?? batches.test[0];
      if (!batch) return;
      const result = runLine(level, draft, batch);
      const verdict = judge(level, result);
      const betWon =
        level.bet && session.betChoice !== null && result.status === 'ok'
          ? betHit(level, session.betChoice, metricValue(level.bet.metric, result))
          : null;
      const next = reduceSession(level, session, {
        type: 'submitted',
        verdict,
        betWon,
        haltCode: result.halt?.code,
      });
      set({
        session: next,
        shown: { ...shown, test: { result, batch } },
        view: 'test',
        replay: { key: 'test', token: nextToken(), done: !motionOn() },
        revealed: revealNow(),
        selection: null,
        notice: null,
      });
      const progress = useProgress.getState();
      progress.touchLevel(level.id, {
        poolIndex: next.poolIndex,
        attemptsUsed: next.attemptsUsed,
        delays: next.delays,
      });
      if (betWon) progress.addCredibility();
      logEvent(level.id, 'submit', {
        status: verdict.status,
        halt: result.halt?.code,
        missed: result.summary.fn,
        falseAlarm: result.summary.fp,
        reviewed: result.summary.reviewed,
        bet: session.betChoice,
        betWon,
        pool: session.poolIndex,
      });
    },

    continueAfterVerdict() {
      const { level, session, draft, shown } = get();
      if (!level || session.phase !== 'verdict' || !session.verdict) return;
      const passed = session.verdict.status === 'pass';
      const followUp =
        passed && session.followUp === -1
          ? pickFollowUp(
              level,
              { firstRun: session.firstRun, usedReadings: sensorReadings(draft), haltCodes: session.haltCodes },
              'afterPass',
            )
          : -1;
      const next = reduceSession(level, session, { type: 'continue', followUp });
      set({ session: next });
      if (!passed) return;
      const progress = useProgress.getState();
      if (next.phase === 'intro') {
        setupTask(startLine(level, taskOf(level, next.followUp).start, progress.latestBlueprint));
        logEvent(level.id, 'followUp', { index: next.followUp, at: 'afterPass' });
        return;
      }
      // 进入评级：保存蓝图，标为通关
      const rating = session.verdict.rating ?? {};
      const result = shown.test?.result;
      const key = result ? progress.saveBlueprint(level, draft, result, rating) : null;
      progress.markPassed(level.id, rating);
      clearDraft(level.id);
      set({ blueprintKey: key, finalRating: rating });
      logEvent(level.id, 'pass', { rating, delays: next.delays });
    },

    dismissNotice() {
      set({ notice: null });
    },
  };
});

/** 这一关有哪些可以反复运行的批次 */
export function viewKeys(level: Level, batches: LevelBatches): string[] {
  const keys: string[] = [];
  if (batches.train) keys.push('train');
  if (batches.val) keys.push('val');
  keys.push(...Object.keys(level.data.extra ?? {}));
  return keys;
}

/** 元件栏里的一项现在能不能用 */
export function entryState(
  level: Level,
  root: LineNode | null,
  target: Target | null,
  entryIndex: number,
): { used: number; disabled: boolean; reason: string } {
  const entry = level.palette[entryIndex];
  let used = 0;
  for (const { node } of walk(root)) if (matchPalette(level, node) === entryIndex) used++;
  if (entry.max !== undefined && used >= entry.max) return { used, disabled: true, reason: '已经放满了' };
  if (!target) return { used, disabled: true, reason: '先在生产线上选一个位置' };
  const ports = getElement(entry.type)?.ports.length ?? 0;
  if (target.kind === 'edge' && ports === 0) return { used, disabled: true, reason: '箱子只能放在支线的末尾' };
  return { used, disabled: false, reason: '' };
}

/**
 * 验收批是不是封存的：限次送检的关卡里，通关之前只告诉结果，不能逐件查看。
 * 否则学生可以对着验收批的错件改方案，等于把验收批用来调参。
 */
export function isSealed(level: Level, session: SessionState, view: string): boolean {
  if (view !== 'test' || level.data.testAttempts === null) return false;
  return !(session.phase === 'rate' || session.verdict?.status === 'pass');
}
