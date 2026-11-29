import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  attemptsLeft,
  decodeBlueprint,
  encodeBlueprint,
  ENGINE_VERSION,
  findNode,
  hasTrainable,
  SCORE,
  stepsOf,
  validateLine,
  walk,
  type BuildIssue,
  type Item,
  type LineNode,
  type TreeNode,
} from '../../core';
import { Sprite, spriteUrl } from '../art/pixel';
import { Confusion } from '../charts/Confusion';
import { DepthCurve } from '../charts/DepthCurve';
import { ScoreStrip, type ScoredItem } from '../charts/ScoreStrip';
import { levelNumber, neighborsOf } from '../content';
import { play } from '../fx/sound';
import { ReplayClock, SPEEDS, useClockState } from '../line-view/clock';
import { LINE_LAYOUT, layoutTree } from '../line-view/layout';
import { LineView } from '../line-view/LineView';
import { ModelView } from '../line-view/ModelView';
import { buildTimeline, landedBy, type ReplayPace } from '../line-view/replay';
import { lineTree, modelPathIds } from '../line-view/trees';
import { go } from '../router';
import { Briefing, Master, Typed, TYPE_MS, useTalking } from '../scene/Master';
import { useProgress } from '../store/progress';
import { Button, Card, copyText, Dialog, StatusIcon } from '../ui/kit';
import { BinContents, isWrong } from './Bins';
import { Inspector } from './Inspector';
import { ItemTrace } from './ItemTrace';
import { Palette } from './Palette';
import {
  Baselines,
  BetDialog,
  CherryPickDialog,
  CONSTRAINT_TEXT,
  ConstraintList,
  DebriefPanel,
  VerdictDialog,
} from './Panels';
import { findLearner, isSealed, sensorSignature, useLevel, viewKeys } from './store';
import { batchName, firstIssue, issueText, taskOf } from './task';

/** 一批零件的回放节奏：件数多时进得密一些，整段回放控制在八秒左右 */
function paceFor(n: number): ReplayPace {
  return { interval: Math.min(0.12, 6 / Math.max(1, n)), hop: 0.42 };
}

/** 回放进行到哪里了。播放时按四分之一秒取整，避免每一帧都重画箱子。 */
function useReplayTime(clock: ReplayClock, active: boolean): number {
  const [time, setTime] = useState(0);
  useEffect(() => {
    const update = () => {
      const t = clock.now();
      const next = clock.getState().playing ? Math.floor(t / 0.25) * 0.25 : t;
      setTime((prev) => (prev === next ? prev : next));
    };
    update();
    const offFrame = clock.subscribeFrame(update);
    const offState = clock.subscribeState(update);
    return () => {
      offFrame();
      offState();
    };
  }, [clock]);
  return active ? time : Number.POSITIVE_INFINITY;
}

function ReplayControls({ clock, active, onSkip }: { clock: ReplayClock; active: boolean; onSkip(): void }) {
  const state = useClockState(clock);
  if (!active) return null;
  return (
    <div className="replay-bar" role="group" aria-label="回放控制" data-replay>
      <Button small onClick={() => clock.toggle()}>
        {state.playing ? '暂停' : '播放'}
      </Button>
      <Button small onClick={() => clock.step()}>
        单步
      </Button>
      <Button small onClick={onSkip} data-action="skip">
        跳到结尾
      </Button>
      <span className="ml-1 text-xs">速度</span>
      {SPEEDS.map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => clock.setSpeed(s)}
          aria-pressed={state.speed === s}
          className="replay-speed tabular"
        >
          {s}×
        </button>
      ))}
      <div className="replay-track" aria-hidden>
        <div style={{ width: `${state.progress * 100}%` }} />
      </div>
    </div>
  );
}

function ImportDialog({
  levelId,
  onLoad,
  onClose,
}: {
  levelId: string;
  onLoad(root: LineNode | null): void;
  onClose(): void;
}) {
  const level = useLevel((s) => s.level);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** 版本不一致的蓝图：先说明，再点一次才载入 */
  const [stale, setStale] = useState(false);

  const load = () => {
    const decoded = decodeBlueprint(text);
    if (!decoded.ok) {
      setError(
        decoded.error === 'checksum'
          ? '蓝图码不完整，可能是复制时漏了一段。'
          : decoded.error === 'format'
            ? '这不是一段蓝图码。蓝图码以 RF1. 开头。'
            : '蓝图码损坏，无法读取。',
      );
      return;
    }
    const bp = decoded.blueprint;
    if (bp.levelId !== levelId) {
      setError(`这张蓝图是第 ${levelNumber(bp.levelId)} 关的，不能在这一关载入。`);
      return;
    }
    if (level && bp.root) {
      const issues = validateLine(level, bp.root, { allowUntrained: true });
      const blocking = issues.find((i) =>
        ['unknownElement', 'notInPalette', 'badParams', 'duplicateId'].includes(i.code),
      );
      if (blocking) {
        setError('这张蓝图里有这一关不能用的元件，没有载入。');
        return;
      }
    }
    // 关卡或程序改过之后，同一张蓝图的结果可能不同：可以载入查看，但要说清楚
    if (level && !stale && (bp.levelVersion !== level.version || bp.engine !== ENGINE_VERSION)) {
      setStale(true);
      return;
    }
    onLoad(bp.root);
    onClose();
  };

  return (
    <Dialog
      open
      title="载入蓝图"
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
        把同学发来的蓝图码粘贴到这里。载入后会替换现在的生产线，可以用“撤销”回到原来的。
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
        <p
          className="mt-1.5 flex items-start gap-1.5 rounded bg-warning-soft px-2 py-1.5"
          role="alert"
          data-stale
        >
          <StatusIcon status="warn" />
          <span>
            这张蓝图是在另一个版本的关卡或程序上做的。可以载入查看，但它在这里的结果可能和对方看到的不一样，要重新送检才算数。
          </span>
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

export function HintsDialog({
  hints,
  shown,
  onMore,
  onClose,
  speaker,
}: {
  hints: string[];
  shown: number;
  onMore(): void;
  onClose(): void;
  /** 谁在给提示：画在左边的头像。不传就只有文字 */
  speaker?: ReactNode;
}) {
  const names = ['看哪里', '想什么', '怎么做'];
  return (
    <Dialog
      open
      title="提示"
      onClose={onClose}
      wide={!!speaker}
      aside={speaker}
      footer={
        <>
          {shown < hints.length && (
            <Button onClick={onMore} data-action="more-hint">
              {shown === 0 ? '看第一条提示' : '再给一点提示'}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            知道了
          </Button>
        </>
      }
    >
      <p className="mb-2 text-ink-2">提示一共 {hints.length} 层，一层比一层具体。看提示不影响评级。</p>
      {shown === 0 && <p>还没有看过提示。</p>}
      <ol className="space-y-1.5">
        {hints.slice(0, shown).map((hint, i) => (
          <li key={i} className="rounded border border-hairline bg-plane px-2 py-1.5">
            <span className="mr-1.5 text-xs font-semibold text-ink-2">{names[i] ?? `第 ${i + 1} 层`}</span>
            {hint}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

export function LinePage() {
  const s = useLevel();
  const { level, batches, session, draft, shown, view, replay, selection } = s;
  const settings = useProgress((p) => p.settings);
  const blueprints = useProgress((p) => p.blueprints);
  const setBlueprintNote = useProgress((p) => p.setBlueprintNote);
  const latestBlueprint = useProgress((p) => p.latestBlueprint);

  const clock = useMemo(() => new ReplayClock(), []);
  useEffect(() => () => clock.dispose(), [clock]);

  const [dialog, setDialog] = useState<'hints' | 'import' | 'restart' | null>(null);
  const [demoShown, setDemoShown] = useState(false);
  const [copied, setCopied] = useState(false);

  const layout = useMemo(() => layoutTree(lineTree(draft), LINE_LAYOUT), [draft]);
  const current = shown[view] ?? null;
  const visible = current && s.revealed ? current : null;
  const timeline = useMemo(
    () => (visible ? buildTimeline(visible.result, layout, paceFor(visible.batch.items.length)) : null),
    [visible, layout],
  );

  const active = !!replay && !replay.done && replay.key === view && s.revealed;
  const replayToken = replay?.token ?? 0;
  const finishReplay = s.finishReplay;

  useEffect(() => {
    if (!active) return;
    if (!timeline || timeline.duration <= 0) {
      finishReplay();
      return;
    }
    clock.onDone = finishReplay;
    clock.load(
      timeline.duration,
      timeline.tracks.filter((t) => !t.stuck).map((t) => t.end),
    );
    clock.play();
    return () => clock.pause();
    // 只在开始一段新的回放时重新装载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, replayToken, clock]);

  const time = useReplayTime(clock, active);
  const landed = useMemo(
    () => (active && timeline ? landedBy(timeline, time) : null),
    [active, timeline, time],
  );

  const itemsById = useMemo(() => {
    if (!visible) return null;
    const map = new Map<string, Item>();
    for (const item of visible.batch.items) map.set(item.id, item);
    return map;
  }, [visible]);

  // 封存的验收批只告诉总数，不能让人从生产线上看出哪只箱子里放错了几件
  const sealedNow = level ? isSealed(level, session, view) : true;
  const bins = useMemo(() => {
    if (!timeline) return null;
    const counts: Record<string, number> = {};
    const wrong: Record<string, number> = {};
    for (const track of timeline.tracks) {
      if (!track.sinkNode || (landed && !landed.has(track.itemId))) continue;
      counts[track.sinkNode] = (counts[track.sinkNode] ?? 0) + 1;
      const item = itemsById?.get(track.itemId);
      if (item && track.sink && isWrong(item, track.sink))
        wrong[track.sinkNode] = (wrong[track.sinkNode] ?? 0) + 1;
    }
    return { counts, wrong: sealedNow ? null : wrong };
  }, [timeline, landed, itemsById, sealedNow]);

  // 声音：零件落箱、验收结果。只在回放时响，结果直接显示时不响
  const landedCount = landed?.size ?? 0;
  useEffect(() => {
    if (active && landedCount > 0) play('drop');
  }, [active, landedCount]);
  const wrongCount = bins?.wrong ? Object.values(bins.wrong).reduce((a, b) => a + b, 0) : 0;
  useEffect(() => {
    if (active && wrongCount > 0) play('dropBad');
  }, [active, wrongCount]);
  const verdictStatus = session.verdict?.status ?? null;
  const phase = session.phase;
  useEffect(() => {
    if (phase !== 'verdict' || !verdictStatus) return;
    play('stamp');
    play(verdictStatus === 'pass' ? 'pass' : 'fail', 0.25);
  }, [phase, verdictStatus]);

  const issues: BuildIssue[] = useMemo(() => (level ? validateLine(level, draft) : []), [level, draft]);
  const issueNodes = useMemo(() => {
    const set = new Set<string>();
    for (const issue of issues) {
      if (issue.nodeId && issue.code !== 'emptySlot') set.add(issue.nodeId);
    }
    return set;
  }, [issues]);

  // 状态行：现在最该知道的一件事，由师傅说出来
  const status = useMemo((): { tone: 'warn' | 'info' | 'good'; text: string } | null => {
    if (!level || !batches) return null;
    const specs = (batches.train ?? batches.test[0]).readings;
    const shownNow = shown[view] && s.revealed && !active ? shown[view] : null;
    const halted = shownNow?.result.status === 'halted' ? shownNow.result.halt : null;
    if (halted) return { tone: 'warn', text: issueText(halted, level, specs) };
    const blocking =
      s.notice === 'train'
        ? firstIssue(validateLine(level, draft, { allowUntrained: true }))
        : firstIssue(issues);
    if (blocking) return { tone: s.notice ? 'warn' : 'info', text: issueText(blocking, level, specs) };
    if (s.trained && hasTrainable(draft)) {
      const part = (name: string, x: { fn: number; fp: number; reviewed: number; n: number }) =>
        `${name} ${x.n} 件：漏放 ${x.fn}、错杀 ${x.fp}${x.reviewed > 0 ? `、送复核 ${x.reviewed}` : ''}`;
      const t = s.trained.train;
      const v = s.trained.val;
      return {
        tone: 'good',
        text: `学习机训练好了。${part(batchName(level, 'train'), t)}${v ? `；${part(batchName(level, 'val'), v)}` : ''}。点“运行”可以看零件怎样流过生产线。`,
      };
    }
    return { tone: 'good', text: '生产线可以运行了。' };
  }, [level, batches, shown, view, s.revealed, s.notice, s.trained, active, draft, issues]);
  // 换了一句话，师傅的嘴跟着动：话有多长，动多久
  const said = status?.text ?? '';
  const talking = useTalking(said, Math.min(2400, said.length * TYPE_MS + 300));

  if (!level || !batches || !status) return null;

  const task = taskOf(level, session.followUp);
  const specs = (batches.train ?? batches.test[0]).readings;
  const building = session.phase === 'build';
  const editable = building && !active && s.offerFollowUp < 0;
  const done = session.phase === 'rate';
  const learner = findLearner(draft);
  const canTrain = level.palette.some((e) => e.type === 'learner');
  const untrained = !!learner && learner.params.model === null;
  const keys = [...viewKeys(level, batches), ...(shown.test ? ['test'] : [])];
  const sealed = sealedNow;
  const left = attemptsLeft(level, session);
  const selectedNode = selection?.kind === 'node' ? findNode(draft, selection.id) : null;
  const selectedItem = selection?.kind === 'item' ? (itemsById?.get(selection.id) ?? null) : null;
  const sinks = [
    'ship',
    'scrap',
    ...(level.palette.some((e) => e.type === 'bin' && e.params?.sink === 'review') ? ['review'] : []),
  ];
  const reviewCap = level.pass.find((c) => c.type === 'maxReview')?.value ?? null;
  const settled = visible && !active ? visible : null;
  const comparable = settled ? settled.batch.items.length === (batches.test[0]?.items.length ?? -1) : false;
  const { next } = neighborsOf(level.id);
  const ready = issues.length === 0 && !untrained;

  // 打分表用到的数据：每个零件的缺陷可能性
  const bandNode = walk(draft).find((v) => v.node.type === 'band')?.node ?? null;
  const scored: ScoredItem[] = [];
  if (settled && settled.result.status === 'ok' && !sealed && level.charts.includes('scores')) {
    const score = new Map<string, number>();
    for (const step of settled.result.steps) {
      const v = step.readings?.[SCORE];
      if (step.type === 'learner' && typeof v === 'number') score.set(step.itemId, v);
    }
    for (const item of settled.batch.items) {
      const v = score.get(item.id);
      if (v !== undefined) scored.push({ item, score: v });
    }
  }

  // 被追查的零件在学习机里走过的路
  let learnerPath: ('yes' | 'no')[] | null = null;
  if (selectedItem && visible) {
    const step = stepsOf(visible.result, selectedItem.id).find((x) => x.type === 'learner');
    if (step?.inner) learnerPath = step.inner.map((i) => i.taken);
  }

  const blueprintCode =
    done && draft
      ? encodeBlueprint({
          kind: 'line',
          format: 1,
          engine: ENGINE_VERSION,
          levelId: level.id,
          levelVersion: level.version,
          root: draft,
        })
      : null;
  const savedNote =
    s.blueprintKey !== null ? (blueprints.find((b) => b.key === s.blueprintKey)?.note ?? null) : null;
  // 蓝图写进数据库后编号会变；按编号找不到时，取这一关最新的一张
  const noteTarget =
    s.blueprintKey !== null
      ? (blueprints.find((b) => b.key === s.blueprintKey) ?? latestBlueprint(level.id))
      : null;

  const startTask = () => {
    if (session.followUp === -1 && level.extensions.includes('q07.cherryPick') && !demoShown) {
      setDemoShown(true);
      return;
    }
    s.begin();
  };
  const showDemo =
    demoShown &&
    session.phase === 'intro' &&
    session.followUp === -1 &&
    level.extensions.includes('q07.cherryPick');

  const summary = settled && settled.result.status === 'ok' ? settled.result.summary : null;

  return (
    <div className="px stage" data-level={level.id} data-phase={session.phase}>
      {/* 顶栏：这是哪一关，和几个不常用的按钮 */}
      <header className="stage-top">
        <Button small onClick={() => go('/')}>
          ← 工厂地图
        </Button>
        <h1 className="stage-title">
          <span>质检线 第 {levelNumber(level.id)} 关</span> {level.title}
        </h1>
        {settings.teacher && <span className="stage-note">教师模式：不记入进度</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button small onClick={() => setDialog('hints')} data-action="hints">
            提示{s.hintsShown > 0 ? `（${s.hintsShown}/${task.hints.length}）` : ''}
          </Button>
          <Button small onClick={s.undo} disabled={!editable || s.past.length === 0}>
            撤销
          </Button>
          <Button small onClick={s.redo} disabled={!editable || s.future.length === 0}>
            重做
          </Button>
          <Button small onClick={() => setDialog('import')} disabled={!editable} data-action="import">
            载入蓝图
          </Button>
          <Button small onClick={() => setDialog('restart')} data-action="restart">
            重做这一关
          </Button>
        </div>
      </header>

      {/*
        控制台：师傅说的话、运行和送检、元件栏。
        画面上它在最下面，但写在场景前面：用键盘的人先到这里，不用先翻过箱子里的上百个零件。
      */}
      <section className="hud" aria-label="控制台">
        <Master talking={talking} />

        <div className="hud-talk">
          <p className="speech speech-left" role="status" data-status={status.tone}>
            <StatusIcon status={status.tone === 'warn' ? 'warn' : status.tone === 'good' ? 'good' : 'info'} />
            <span>
              <Typed key={status.text} text={status.text} />
            </span>
          </p>

          <div className="hud-actions">
            {canTrain && (
              <Button
                variant={untrained ? 'primary' : 'default'}
                className="btn-big"
                onClick={() => s.train()}
                disabled={!editable || !learner}
                data-action="train"
              >
                训练学习机
              </Button>
            )}
            <div className="hud-batches" role="group" aria-label="选择批次">
              <span className="hud-caption" aria-hidden>
                批次
              </span>
              {keys.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => s.setView(key)}
                  aria-pressed={view === key}
                  disabled={active}
                  data-view={key}
                  className="hud-tab"
                >
                  {batchName(level, key)}
                  {shown[key] ? '' : ' ·'}
                </button>
              ))}
            </div>
            <Button
              className="btn-big btn-go"
              onClick={() => {
                play('start');
                s.run();
              }}
              disabled={!building || active || view === 'test' || s.offerFollowUp >= 0}
              data-action="run"
            >
              <Sprite name="ui:play" px={2} />在{batchName(level, view === 'test' ? keys[0] : view)}上运行
            </Button>
            <Button
              className={`btn-big ${ready ? 'btn-cta' : ''}`}
              onClick={s.requestSubmit}
              disabled={!editable}
              data-action="submit"
            >
              <Sprite name="ui:stamp" px={2} />
              送检验收
            </Button>
          </div>
        </div>

        <Palette
          level={level}
          root={draft}
          target={s.target}
          specs={specs}
          disabled={!editable}
          onPlace={(index) => {
            play('place');
            s.place(index);
          }}
        />
      </section>

      <main className="stage-scroll">
        {/* 后墙：纯装饰 */}
        <div className="stage-wall" style={{ backgroundImage: spriteUrl('tile:wall') }} aria-hidden>
          <Sprite name="prop:crates" px={3} className="stage-prop" />
          <Sprite name="prop:barrel" px={3} className="stage-prop" />
          <Sprite name="prop:ext" px={3} className="stage-prop" />
        </div>

        {/* 车间地面：生产线、货箱和图表都摆在地上，订单和设置浮在右边，往下滚时一直看得见 */}
        <div className="stage-floor" style={{ backgroundImage: spriteUrl('tile:floor') }}>
          <div className="stage-main">
            {done && (
              <Card className="p-4">
                <DebriefPanel
                  level={level}
                  rating={s.finalRating}
                  result={shown.test?.result ?? null}
                  delays={session.delays}
                  note={noteTarget ? (savedNote ?? noteTarget.note) : null}
                  onNote={(text) => noteTarget?.key !== undefined && setBlueprintNote(noteTarget.key, text)}
                  blueprintCode={blueprintCode}
                  onCopy={async () => {
                    if (blueprintCode && (await copyText(blueprintCode))) {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }
                  }}
                  copied={copied}
                  nextId={next?.id ?? null}
                  onNext={() => next && go(`/level/${next.id}`)}
                  onMap={() => go('/')}
                  onReplay={s.restart}
                />
              </Card>
            )}

            {/* 生产线：画在地面的黄线框里 */}
            <section className="zone">
              <h2 className="zone-tag">生产线</h2>
              <div className="zone-line">
                <LineView
                  layout={layout}
                  specs={specs}
                  editable={editable}
                  target={editable ? s.target : null}
                  selectedNode={selection?.kind === 'node' ? selection.id : null}
                  issueNodes={issueNodes}
                  binCounts={bins?.counts ?? null}
                  binWrong={bins?.wrong ?? null}
                  timeline={timeline}
                  clock={clock}
                  animating={active}
                  items={itemsById}
                  onTarget={s.setTarget}
                  onSelectNode={(id) =>
                    s.select(selection?.kind === 'node' && selection.id === id ? null : { kind: 'node', id })
                  }
                />
              </div>
              <ReplayControls clock={clock} active={active} onSkip={() => clock.finish()} />
              {current && !s.revealed && (
                <div className="zone-sign">
                  <span>结果已经算好了。先请大家猜一猜，再揭晓。</span>
                  <Button small variant="primary" onClick={s.reveal}>
                    揭晓并播放
                  </Button>
                </div>
              )}
            </section>
          </div>

          {/* 这一栏比场景高的时候在自己里面滚动：让键盘也能聚焦到这里，用方向键滚动 */}
          <div className="stage-side" tabIndex={0} role="group" aria-label="订单、设置与追查，可以滚动查看">
            {/* 订单：夹板上的一张单子 */}
            <section className="clipboard" aria-label="订单" data-order>
              <div className="clipboard-paper">
                <h2 className="clipboard-title">订单</h2>
                <ul className="space-y-1 text-sm font-medium">
                  {task.order.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                {(left !== null || session.delays > 0) && (
                  <dl className="clipboard-facts tabular">
                    {left !== null && (
                      <div data-attempts={left}>
                        <dt>本批还能送检</dt>
                        <dd>{left} 次</dd>
                      </div>
                    )}
                    {session.delays > 0 && (
                      <div>
                        <dt>交付延期</dt>
                        <dd>{session.delays} 次</dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            </section>

            {/* 设置与追查 */}
            <Card title={selectedItem ? '追查这件零件' : selectedNode ? '元件设置' : '设置与追查'}>
              <div className="p-3">
                {selectedItem && visible ? (
                  <>
                    <ItemTrace
                      item={selectedItem}
                      result={visible.result}
                      batch={visible.batch}
                      root={draft}
                      showTruth={!(level.data.unreliableLabels && view === 'train' && !done)}
                      labelNote={level.data.unreliableLabels && view === 'train' ? '夜班记录' : '师傅的标准'}
                    />
                    {learner && learner.params.model !== null && learnerPath && (
                      <div className="mt-3">
                        <h4 className="mb-1 text-xs font-semibold text-ink-2">它在学习机里走过的路</h4>
                        <ModelView
                          model={learner.params.model as TreeNode}
                          specs={specs}
                          highlight={modelPathIds(learnerPath)}
                          growing={false}
                          token={0}
                          onGrown={() => {}}
                        />
                      </div>
                    )}
                  </>
                ) : selectedNode ? (
                  <Inspector
                    level={level}
                    node={selectedNode}
                    root={draft}
                    specs={specs}
                    trainBatch={batches.train ?? null}
                    editable={editable}
                    highlightPath={null}
                    growing={!s.trainAnim.done}
                    growToken={s.trainAnim.token}
                    onGrown={s.finishTrainAnim}
                    onChange={(patch) => s.setParams(selectedNode.id, patch)}
                    onSwap={() => s.swapPorts(selectedNode.id, 'yes', 'no')}
                    onRemove={() => s.remove(selectedNode.id)}
                    onClose={() => s.select(null)}
                  />
                ) : (
                  <ul className="list-disc space-y-1 pl-4 text-sm text-ink-2">
                    <li>点生产线上的元件，可以改它的设置或把它拆掉。</li>
                    <li>点箱子里的零件，可以追查它经过的每一步。</li>
                    <li>点传送带上的加号，可以在那里加装元件。</li>
                  </ul>
                )}
              </div>
            </Card>
          </div>

          <div className="stage-more">
            {/* 结果：地上的货箱，上面一块记数的看板 */}
            <section className="zone">
              <h2 className="zone-tag">{batchName(level, view)}的结果</h2>
              {!visible && (
                <p className="zone-sign">还没有在这一批上运行。点下面的“运行”，看零件怎样流过生产线。</p>
              )}

              {settled && summary && (
                <div className="led" data-summary>
                  {comparable ? (
                    <>
                      <p className="led-note">
                        {view === 'test'
                          ? '验收结果'
                          : `按验收要求衡量（这一批和验收批一样是 ${settled.batch.items.length} 件）`}
                      </p>
                      <ConstraintList constraints={level.pass} result={settled.result} />
                    </>
                  ) : (
                    <>
                      <dl className="led-counts tabular">
                        <div>
                          <dt>共</dt>
                          <dd>{summary.n} 件</dd>
                        </div>
                        <div className={summary.fn > 0 ? 'is-bad' : ''}>
                          <dt>漏放</dt>
                          <dd>{summary.fn} 件</dd>
                        </div>
                        <div className={summary.fp > 0 ? 'is-bad' : ''}>
                          <dt>错杀</dt>
                          <dd>{summary.fp} 件</dd>
                        </div>
                        {summary.reviewed > 0 && (
                          <div>
                            <dt>送复核</dt>
                            <dd>{summary.reviewed} 件</dd>
                          </div>
                        )}
                      </dl>
                      <p className="led-note tabular">
                        验收要求（
                        {level.pass
                          .map((c) => `${CONSTRAINT_TEXT[c.type]?.name ?? c.type}最多 ${c.value}`)
                          .join('、')}
                        ）是按验收批的件数定的。
                      </p>
                    </>
                  )}
                  {(level.costs?.reviewPerItem || level.costs?.scrapGood || level.costs?.missedDefect) && (
                    <p className="led-note tabular" data-cost>
                      成本 {settled.result.cost.total}：传感器 {settled.result.cost.elements}，复核{' '}
                      {settled.result.cost.review}，错件损失 {settled.result.cost.loss}（教学设定的单位）
                    </p>
                  )}
                </div>
              )}

              {visible && visible.result.status === 'ok' && (
                <BinContents
                  result={visible.result}
                  batch={visible.batch}
                  landed={landed}
                  sinks={sinks}
                  selectedItem={selection?.kind === 'item' ? selection.id : null}
                  onSelect={(id) =>
                    s.select(selection?.kind === 'item' && selection.id === id ? null : { kind: 'item', id })
                  }
                  sealed={sealed}
                  highlight={
                    selection?.kind === 'cell' ? { truth: selection.truth, sink: selection.sink } : null
                  }
                  cap={reviewCap}
                />
              )}

              {level.baselines.length > 0 && view !== 'test' && (
                <div className="px-panel mt-3 p-3 empty:hidden">
                  <Baselines
                    level={level}
                    batches={batches}
                    viewKey={view}
                    poolIndex={session.poolIndex}
                    mine={settled?.result ?? null}
                    carried={(id) => latestBlueprint(id)?.root ?? null}
                  />
                </div>
              )}
            </section>

            {level.charts.includes('depthCurve') && (
              <Card title="精细度曲线">
                <div className="p-3">
                  <DepthCurve
                    trials={s.trials}
                    sensors={sensorSignature(draft)}
                    depth={learner ? Number(learner.params.maxDepth) : null}
                    names={{ train: batchName(level, 'train'), val: batchName(level, 'val') }}
                  />
                </div>
              </Card>
            )}

            {level.charts.includes('scores') && (
              <Card title="打分表">
                <div className="p-3">
                  {bandNode && scored.length > 0 ? (
                    <ScoreStrip
                      scored={scored}
                      low={Number(bandNode.params.low)}
                      high={Number(bandNode.params.high)}
                      editable={editable}
                      selectedItem={selection?.kind === 'item' ? selection.id : null}
                      onChange={(patch) => s.setParams(bandNode.id, patch)}
                      onSelect={(id) => s.select({ kind: 'item', id })}
                    />
                  ) : (
                    <p className="text-sm text-ink-2">
                      {sealed
                        ? '验收批是封存的，这里不显示每个零件的分数。'
                        : !bandNode
                          ? '生产线上有“三段闸门”时，这里显示每个零件的缺陷可能性和两条阈值线。'
                          : '先在抽检批上运行，这里会显示每个零件的缺陷可能性。'}
                    </p>
                  )}
                </div>
              </Card>
            )}

            {level.charts.includes('confusion') && settled && settled.result.status === 'ok' && !sealed && (
              <Card title="四格表与指标">
                <div className="p-3">
                  <Confusion
                    summary={settled.result.summary}
                    selection={selection}
                    onSelect={s.select}
                    hasReview={sinks.includes('review')}
                  />
                </div>
              </Card>
            )}
          </div>
        </div>
      </main>

      {/* 对话框 */}
      {session.phase === 'intro' && !showDemo && (
        <Briefing
          title={session.followUp >= 0 ? '新的任务' : `第 ${levelNumber(level.id)} 关 ${level.title}`}
          intro={task.intro}
          order={task.order}
          onStart={startTask}
        />
      )}
      {showDemo && <CherryPickDialog level={level} batches={batches} onDone={s.begin} />}

      {building && s.offerFollowUp >= 0 && !active && (
        <Dialog
          open
          title="你的生产线没有出错"
          footer={
            <Button variant="primary" onClick={s.goFollowUp} data-action="follow-up">
              去看看
            </Button>
          }
        >
          <p>这批货在你的生产线上分得很好，达到了验收要求。</p>
          <p className="mt-1.5">不过，工厂里还有别的生产线遇到了麻烦。</p>
        </Dialog>
      )}

      {session.phase === 'bet' && (
        <BetDialog
          level={level}
          session={session}
          onPick={s.placeBet}
          onCancel={s.cancelBet}
          onConfirm={s.confirmSubmit}
        />
      )}

      {session.phase === 'verdict' && shown.test && (!s.revealed || !active) && (
        <VerdictDialog
          level={level}
          session={session}
          result={shown.test.result}
          haltText={shown.test.result.halt ? issueText(shown.test.result.halt, level, specs) : null}
          hidden={!s.revealed}
          onReveal={s.reveal}
          onContinue={s.continueAfterVerdict}
          speaker={<Master talking={false} px={3} />}
        />
      )}

      {dialog === 'hints' && (
        <HintsDialog
          hints={task.hints}
          shown={s.hintsShown}
          onMore={s.revealHint}
          onClose={() => setDialog(null)}
          speaker={<Master talking={false} px={3} />}
        />
      )}
      {dialog === 'import' && (
        <ImportDialog levelId={level.id} onLoad={s.loadLine} onClose={() => setDialog(null)} />
      )}
      {dialog === 'restart' && (
        <Dialog
          open
          title="重做这一关"
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>取消</Button>
              <Button
                variant="danger"
                onClick={() => {
                  s.restart();
                  setDemoShown(false);
                  setDialog(null);
                }}
                data-action="confirm-restart"
              >
                重新开始
              </Button>
            </>
          }
        >
          <p>
            现在的生产线会被清掉，回到这一关刚开始的样子。已经保存的蓝图和评级不受影响，送检次数也不会恢复。
          </p>
        </Dialog>
      )}
    </div>
  );
}
