import { useEffect, useMemo, useRef, useState } from 'react';
import {
  cardOutcome,
  initialRepairPlan,
  judgeRepair,
  REPAIR,
  REPAIR_ISSUE_TEXT,
  REPAIR_METRIC_TEXT,
  repairConstraintText,
  repairMetric,
  repairTasks,
  repairViolationText,
  runRepair,
  traceMachines,
  type DiagStats,
  type RepairLevel,
  type RepairPlan,
  type RepairResult,
  type RepairTask,
} from '../../core';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx, type Sfx } from '../fx/sound';
import { LedRequirements, LedStat, StationStage, type Speech } from '../station/Stage';
import { useStation, type StationTexts } from '../station/Station';
import { useProgress } from '../store/progress';
import { StatusIcon } from '../ui/kit';
import { DiagFloor } from './Floor';
import { floorTimeline } from './timeline';
import { VIEWS, type ViewProps } from './views';

/**
 * 维修站的关卡页。学生调方案时，历史体检卡上的结果随手就算出来；送检时按今天的那一批判定。
 *
 * 画面是像素车间（外壳在 station/Stage.tsx）：这张订单上的操作在控制台上，
 * 诊断车间、诊断线、图和工单摆在地上，订单和结果浮在右边。七种玩法各自的画面在 views.tsx 里。
 *
 * 送检之后先“开诊”：今天这一批体检卡一张一张从诊断线上流过去，落进“停机检修”或“放行”
 * （诊断车间在 Floor.tsx）。放完才出验收结果。今天这一批上的成绩，送检之前一个数也不显示。
 */

function passText(r: RepairResult): string {
  if (r.trace) {
    const run = r.trace.runs.find((x) => x.repaired === r.trace!.cause && x.dropped);
    return run ? `检修之后重新生产的一批里，缺陷件降到了 ${run.batch.defects} 件：源头找到了，而且是证实过的。` : '源头找到了。';
  }
  if (r.guess && r.test) return `学习机选的读数都猜出来了，猜错 ${r.guess.mistakes} 次。它长出的树在送检的 ${r.test.stats.n} 台上判错 ${r.test.stats.errors} 台。`;
  if (r.bag) return `${r.bag.size} 台投票。每台都换一把数据重新学，一共 ${r.bag.perDraw.length} 次：最差的一次判错 ${r.bag.worst} 台，最好的一次 ${r.bag.best} 台。`;
  if (r.test) return `送检的 ${r.test.stats.n} 台：漏掉 ${r.test.stats.fn} 台故障，误报 ${r.test.stats.fp} 台，准确率 ${r.test.stats.accuracy}%。`;
  return '通过。';
}

const TEXTS: StationTexts<RepairResult> = {
  metricText: REPAIR_METRIC_TEXT,
  metricValue: repairMetric,
  constraintText: repairConstraintText,
  violationText: repairViolationText,
  haltedText: (r) => r.issues.map((code) => REPAIR_ISSUE_TEXT[code]).join(''),
  passText,
};

/** 在今天这一批上量的指标：送检之前不显示，送检之后看的是上一次送检的结果 */
const ON_TEST = new Set(['missed', 'falseAlarm', 'errors', 'accuracy', 'recall', 'worstErrors', 'spread']);
/** 其中这几个在历史体检卡上有对应的数，可以先看着调 */
const ON_HISTORY: Record<string, string> = { missed: 'trainMissed', falseAlarm: 'trainFalseAlarm', errors: 'trainErrors', accuracy: 'trainAccuracy' };

/** 维修站墙根的杂物：工具柜、油桶、灭火器 */
const DECOR = ['prop:toolchest', 'prop:barrel', 'prop:ext'] as const;

/** 看板上这一批设备的几个数 */
function DiagBlock({ stats }: { stats: DiagStats }) {
  return (
    <dl className="led-stats tabular">
      <LedStat name="missed" label="漏掉的故障" value={stats.fn} note={`台，故障共 ${stats.tp + stats.fn} 台`} />
      <LedStat name="falseAlarm" label="误报" value={stats.fp} note={`台，正常共 ${stats.fp + stats.tn} 台`} />
      <LedStat name="accuracy" label="准确率" value={stats.accuracy} note="%" />
      <LedStat name="recall" label="故障抓住了" value={stats.recall ?? '—'} note={stats.recall === null ? '没有故障' : '%'} />
    </dl>
  );
}

export function RepairPage({ level }: { level: RepairLevel }) {
  const tasks = useMemo(() => repairTasks(level), [level]);
  const s = useStation<RepairTask, RepairPlan, RepairResult>(level, tasks, (task) => initialRepairPlan(level, task));
  const { task, plan, editable } = s;
  const motion = useProgress((p) => p.settings.motion);
  const playback = usePlayback();
  /** 回放已经装好的那一次送检 */
  const [armed, setArmed] = useState<RepairResult | null>(null);
  const floorRef = useRef<HTMLElement>(null);

  const live = useMemo(() => runRepair(task, plan), [task, plan]);
  const view = VIEWS[task.mode];
  const { train: trainName, test: testName } = level.batchNames;

  /** 送检了、正在开诊的那一次；教师模式下还没揭晓时先不放 */
  const replaying = s.pending && !s.pending.concealed ? s.pending.result : null;
  /** 诊断车间里摆的是哪一次：正在放的，或者上一次送检的 */
  // 学习机的树还没猜完的那次送检不摆出来：摆了就把还没猜的闸门亮出来了
  const lastShown = s.submitted?.test && !(s.submitted.guess && repairMetric('unguessed', s.submitted) > 0) ? s.submitted : null;
  const floorResult = replaying ?? lastShown;
  const timeline = useMemo(() => (floorResult ? floorTimeline(floorResult) : null), [floorResult]);

  // 一批有上百张卡：回放默认快一档，想细看可以调慢、单步
  useEffect(() => {
    playback.setSpeed(2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 开诊：装入回放。关掉动画时直接到结尾
  useEffect(() => {
    if (!replaying) return;
    const animate = motionAllowed(motion);
    playback.load(floorTimeline(replaying).total, animate);
    setArmed(replaying);
    sfx('start');
    if (animate) floorRef.current?.scrollIntoView({ block: 'nearest' });
    // 只在一次新的送检开始回放时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying]);
  // 放完了：出验收结果
  const replayDone = !!replaying && armed === replaying && !playback.active;
  useEffect(() => {
    if (replayDone) s.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayDone]);

  // 回放还没装好的那一瞬间按第 0 步画，免得先把结果亮出来
  const at = replaying && timeline ? timeline.at(armed === replaying ? playback.pos : 0) : null;

  // 每落箱一台，响一声：判对了是落箱的声音，漏掉的、白停的是另一种
  const heard = at?.revealed ?? 0;
  useEffect(() => {
    if (!replaying || heard === 0 || !motionAllowed(motion)) return;
    const row = replaying.test?.rows[heard - 1];
    if (!row) return;
    const outcome = cardOutcome(row);
    sfx(outcome === 'missed' || outcome === 'falseStop' ? 'dropBad' : 'drop');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard]);

  const submit = () => {
    const result = runRepair(task, plan);
    const verdict = judgeRepair(level, task, result);
    // 有今天这一批的诊断结果，就先让体检卡一张一张过完，再出验收结果。
    // 学习机的树还没猜完时不放：放了就把还没猜的闸门亮出来了
    const hidden = task.mode === 'guess' && repairMetric('unguessed', result) > 0;
    if (result.status === 'done' && result.test && !hidden) s.stage(result, verdict);
    else s.submit(result, verdict);
  };

  const props: ViewProps = {
    level,
    task,
    plan,
    result: live,
    editable,
    set(patch: Partial<RepairPlan>, type: string, sound?: Sfx) {
      if (sound) sfx(sound);
      s.setPlan({ ...plan, ...patch }, { type, data: patch });
    },
  };

  // ---------- 订单的每一条要求：现在满足没有 ----------

  const metricOf = (type: string) => (type in REPAIR.constraints ? REPAIR.constraints[type] : null);
  const rows = task.pass.map((c) => {
    const info = metricOf(c.type);
    const metric = info?.metric ?? '';
    // 量历史体检卡、或者不分批次的要求，现在就能判；量今天这一批的，送检之后才知道。
    // 上一次送检时探头读不到数的，等于还没有送检
    const direct = !ON_TEST.has(metric);
    const judged = direct ? live : s.submitted?.test ? s.submitted : null;
    const value = judged ? repairMetric(metric, judged) : Number.NaN;
    const ok = judged && Number.isFinite(value) ? (info?.bound === 'min' ? value >= c.value : value <= c.value) : null;
    const history = !direct && metric in ON_HISTORY ? repairMetric(ON_HISTORY[metric], live) : Number.NaN;
    const notes = [Number.isFinite(history) ? `${trainName}上现在是 ${history}` : '', !direct && Number.isFinite(value) ? `上次送检是 ${value}` : ''].filter(Boolean);
    return { type: c.type, text: repairConstraintText(c), ok, note: notes.join('；') || undefined };
  });
  /** 这张订单的要求都不用等送检：右边的看板上现在就看得出满足没有 */
  const judgedNow = task.pass.every((c) => !ON_TEST.has(metricOf(c.type)?.metric ?? ''));

  const machines = task.trace ? traceMachines(task.trace) : [];
  const cause = live.trace?.cause ? machines.find((m) => m.id === live.trace!.cause)?.name : null;
  const issueText = live.issues.map((code) => REPAIR_ISSUE_TEXT[code]).join('');
  const total = floorResult?.test?.rows.length ?? task.data.test.length;

  /** 师傅现在说的话：现在最该知道的一件事。数字看右边的看板 */
  const speech = ((): Speech => {
    if (replaying) return { tone: 'info', text: `${testName}开诊了，一张一张地过。看两个去处：冒烟的是漏掉的故障，挂黄牌的是白停的好设备。` };
    if (live.status === 'halted') return { tone: 'warn', text: issueText || '方案还不能运行。' };
    if (live.trace) {
      if (!cause) return { tone: 'info', text: '先看线索，检修一台试试，再点名。点名之前要证实。' };
      return live.trace.verified ? { tone: 'good', text: `你点名的是${cause}：检修它之后缺陷降下来了，已经证实。可以送检了。` } : { tone: 'warn', text: `你点名的是${cause}：还只是线索，没有证实。` };
    }
    if (live.text && live.text.stated.missing > 0) {
      return live.text.stated.marks.length > 0
        ? { tone: 'info', text: '先表态：在样张上点出你认为不该交给学习机的词，再装脱敏器，看它抹掉的和你点的一样不一样。' }
        : { tone: 'info', text: '先表态：给每个新词配一个你觉得意思最近的老词，再换词向量探头，看它是怎么换的。' };
    }
    if (live.bag) {
      if (live.bag.size === 1) return { tone: 'info', text: `只有一台的时候，多点几次“抓一把”：看它长出来的树、它没学过的卡上判错几张，是不是每一把都不一样。送检时看的是${testName}。` };
      return { tone: 'info', text: `${live.bag.size} 台各抓各的、各学各的，诊断时一台一票。送检时每台还要各换 ${live.bag.perDraw.length} 把数据重新学，看最差的一次。` };
    }
    if (judgedNow) return { tone: 'info', text: '这张订单的要求现在就能看出满足没有：等右边都打上了绿勾，再点“送检”。' };
    return { tone: 'info', text: `先在${trainName}上把方案调好，再点“送检”。送检时不看${trainName}，看的是${testName}。` };
  })();

  const resultTitle = replaying ? `${testName}：正在诊断` : task.mode === 'trace' ? '追查的结论' : `${trainName}上的结果`;
  const side = (
    <>
      {/* 结果：一块黑底亮字的看板 */}
      <section className="led text-sm" aria-label={resultTitle}>
        <h2 className="led-title">{resultTitle}</h2>
        {replaying ? (
          <p className="led-note" data-replaying>
            已经过了 {at?.revealed ?? 0}/{total} 台。全部过完，验收结果才出来。
          </p>
        ) : (
          <div data-summary data-batch="train">
            {live.train && !live.bag && <DiagBlock stats={live.train.stats} />}
            {live.bag && (
              <>
                <dl className="led-stats tabular" data-unseen>
                  {live.bag.machines.map((m, k) => (
                    <LedStat key={k} name={`unseen-${k}`} label={`第 ${k + 1} 台：它没学过的 ${m.unseen} 张里判错`} value={m.unseenErrors} note="张" />
                  ))}
                </dl>
                <p className="led-note">每台只拿它没抓到的卡考它自己。{testName}上判得怎样、稳不稳，送检之后才知道。</p>
              </>
            )}
            {live.text && !live.text.scrub && (
              <p className="led-warn" data-pii-leaks={live.text.piiLeaks}>
                <StatusIcon status="warn" />
                没有装脱敏器：工单原样交给了学习机。
              </p>
            )}
            {live.trace && (
              <p data-cause={live.trace.cause ?? ''} data-verified={live.trace.verified}>
                {cause ? `你点名的是${cause}：${live.trace.verified ? '检修它之后缺陷降下来了，已经证实。' : '还只是线索，没有证实。'}` : '还没有点名。'}
              </p>
            )}
            {live.status === 'halted' && !live.train && <p className="led-note">{issueText}</p>}
            <LedRequirements rows={rows} />
          </div>
        )}
      </section>

      {lastShown?.test && !replaying && (
        <section className="led text-sm" aria-label={`${testName}上的结果（上次送检）`}>
          <h2 className="led-title">{testName}上的结果（上次送检）</h2>
          <div data-submitted>
            <DiagBlock stats={lastShown.test.stats} />
            {lastShown.bag && (
              <dl className="led-stats tabular led-rule">
                <LedStat name="worstErrors" label="换数据重新学，最差的一次判错" value={lastShown.bag.worst} note="台" />
                <LedStat name="bestErrors" label="最好的一次判错" value={lastShown.bag.best} note="台" />
              </dl>
            )}
          </div>
        </section>
      )}
    </>
  );

  return (
    <StationStage s={s} mode={task.mode} texts={TEXTS} speech={speech} actions={view.Actions ? <view.Actions {...props} /> : undefined} onSubmit={submit} deck={<view.Deck {...props} />} side={side} decor={DECOR}>
      {/* 诊断车间：今天这一批体检卡从这里过。追查批次那一关没有体检卡，不摆 */}
      {task.mode !== 'trace' && (
        <section className="zone" ref={floorRef}>
          <h2 className="zone-tag">
            诊断车间：{testName}
            {replaying ? '（正在诊断）' : floorResult ? '（上次送检）' : ''}
          </h2>
          <DiagFloor level={level} task={task} result={floorResult} at={at} replaying={!!replaying} batchName={testName} />
          {replaying && playback.total > 0 && <ReplayBar playback={playback} />}
        </section>
      )}
      <section className="zone">
        <h2 className="zone-tag">{view.zone(props)}</h2>
        <view.Main {...props} />
      </section>
    </StationStage>
  );
}
