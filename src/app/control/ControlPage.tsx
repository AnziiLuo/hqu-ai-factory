import { useMemo } from 'react';
import { FACTORY_NAME } from '../../../single-file';
import {
  ACTION_COST,
  ACTION_NAMES,
  ACTION_NOTES,
  chosenOption,
  CONTROL,
  CONTROL_ACTIONS,
  CONTROL_ISSUE_TEXT,
  CONTROL_METRIC_TEXT,
  controlConstraintText,
  controlMetric,
  controlTasks,
  controlViolationText,
  initialControlPlan,
  judgeControl,
  PROBLEM_TYPE_NAMES,
  PROBLEM_TYPES,
  runControl,
  stationConstraintValue,
  type ControlLevel,
  type ControlPlan,
  type ControlResult,
  type ControlTask,
  type RefOutcome,
} from '../../core';
import { ALL_LEVELS, LIBRARY, workshopOf } from '../content';
import { play as sfx, type Sfx } from '../fx/sound';
import { Deck, LedRequirements, LedStat, PaperChoice, StationStage, type Speech } from '../station/Stage';
import { useStation, type StationTexts } from '../station/Station';
import { useProgress } from '../store/progress';
import { Button, downloadText, StatusIcon } from '../ui/kit';

/**
 * 控制中心的关卡页。
 *
 * 画面是像素车间（外壳在 station/Stage.tsx）：每个环节是摆在地上的一张卷宗，在上面三选一；
 * 选好了几个环节、花了多少改造成本记在控制台上；订单和要求浮在右边。
 */

const TEXTS: StationTexts<ControlResult> = {
  metricText: CONTROL_METRIC_TEXT,
  metricValue: controlMetric,
  constraintText: controlConstraintText,
  violationText: controlViolationText,
  haltedText: (r) => r.issues.map((code) => CONTROL_ISSUE_TEXT[code]).join(''),
  passText: (r) => `${r.rows.length} 个环节全部达标，改造成本 ${r.cost}。`,
};

const GRADE_TEXT = { pass: '合格', good: '良好', excellent: '优秀' } as const;

/** 控制中心墙根的杂物：配电柜、工具柜、灭火器 */
const DECOR = ['prop:cabinet', 'prop:toolchest', 'prop:ext'] as const;

function OutcomeLine({ outcome, lead }: { outcome: RefOutcome; lead: string }) {
  const ok = outcome.status === 'pass';
  return (
    <p className="flex items-start gap-1.5" data-outcome={outcome.status}>
      <StatusIcon status={ok ? 'good' : 'bad'} />
      <span>
        <span className="font-bold">
          {lead}
          {ok ? '达标' : '不达标'}。
        </span>
        {outcome.summary}。{outcome.why.join('；')}
        {outcome.why.length > 0 ? '。' : ''}
      </span>
    </p>
  );
}

/** 工厂改造记录：各车间的通关情况，加上最后这张订单的方案 */
function recordText(level: ControlLevel, task: ControlTask, result: ControlResult): string {
  const progress = useProgress.getState().levels;
  const lines = [`# ${FACTORY_NAME} 工厂改造记录`, '', `生成时间：${new Date().toLocaleString('zh-CN')}`, '', '数据为教学用的模拟数据。本记录保存在本机，可以被修改，不能作为成绩凭证。', '', '## 各车间'];
  for (const l of ALL_LEVELS) {
    const p = progress[l.id];
    if (p?.status !== 'passed') continue;
    const grades = Object.values(p.best).map((g) => GRADE_TEXT[g]);
    lines.push(`- ${workshopOf(l)?.name ?? ''} ${l.id} ${l.title}：已通关${grades.length > 0 ? `（${grades.join('、')}）` : ''}`);
  }
  lines.push('', `## ${level.id} ${level.title}`, '', ...task.order.map((o) => `> ${o}`), '');
  for (const row of result.rows) {
    const stage = task.stages.find((s) => s.id === row.id)!;
    lines.push(`- ${stage.name}（${PROBLEM_TYPE_NAMES[stage.type]}）：${ACTION_NAMES[row.action]}，${row.label}。结果：${row.outcome.summary}。`);
  }
  lines.push('', `改造成本 ${result.cost}。`, '');
  return lines.join('\n');
}

export function ControlPage({ level }: { level: ControlLevel }) {
  const tasks = useMemo(() => controlTasks(level, LIBRARY), [level]);
  const s = useStation<ControlTask, ControlPlan, ControlResult>(level, tasks, (task) => initialControlPlan(level, task));
  const { task, plan, editable } = s;

  const live = useMemo(() => runControl(task, plan), [task, plan]);
  /** 改一个环节的选择。sound 是这一下操作的声音 */
  const patch = (id: string, change: Partial<ControlPlan['choices'][string]>, type: string, sound: Sfx = 'tap') => {
    sfx(sound);
    s.setPlan({ choices: { ...plan.choices, [id]: { ...plan.choices[id], ...change } } }, { type, data: { stage: id, ...change } });
  };
  const submit = () => {
    const result = runControl(task, plan);
    s.submit(result, judgeControl(level, task, result));
  };

  const spent = task.stages.reduce((sum, stage) => sum + (plan.choices[stage.id]?.action ? ACTION_COST[plan.choices[stage.id].action!] : 0), 0);
  const decided = task.stages.filter((stage) => chosenOption(stage, plan.choices[stage.id]) && (!task.askType || plan.choices[stage.id]?.type)).length;
  const delivered = s.finalResult ?? s.submitted;

  const issueText = live.issues.map((code) => CONTROL_ISSUE_TEXT[code]).join('');
  const speech: Speech =
    live.status !== 'done'
      ? { tone: 'info', text: `${issueText}每个环节都要定下来：沿用旧蓝图、先重验，还是重搭。` }
      : { tone: 'good', text: `${task.stages.length} 个环节都选好了，可以交付。达不达标，交付之后才知道。` };

  const deck = (
    <Deck title="改造方案" note={<p className="hotbar-note">沿用最省钱，重搭最贵。重验花一点钱，换来的是交付之前就知道旧蓝图还行不行。</p>}>
      <div className="deck-row">
        <div className="hotbar-limits deck-meter">
          <p className="meter-label">选好的环节</p>
          <p className="meter-value tabular">
            {decided} / {task.stages.length}
          </p>
        </div>
        <div className="hotbar-limits deck-meter">
          <p className="meter-label">改造成本</p>
          <p className="meter-value tabular">{spent}</p>
        </div>
        <p className="deck-tip">
          {CONTROL_ACTIONS.map((a) => `${ACTION_NAMES[a]} ${ACTION_COST[a]}`).join('，')}。
        </p>
      </div>
    </Deck>
  );

  const side = (
    <section className="led text-sm" aria-label="这张订单">
      <h2 className="led-title">这张订单</h2>
      <div data-summary data-batch="plan">
        <dl className="led-stats tabular">
          <LedStat name="decided" label="选好的环节" value={decided} note={`个，共 ${task.stages.length} 个`} />
          <LedStat name="cost" label="改造成本" value={spent} />
        </dl>
        <LedRequirements
          rows={task.pass.map((c) => {
            const value = s.submitted ? stationConstraintValue(CONTROL, c.type, s.submitted) : Number.NaN;
            return { type: c.type, text: controlConstraintText(c), ok: s.submitted && s.submitted.status === 'done' ? value <= c.value : null, note: s.submitted && s.submitted.status === 'done' ? `上次交付是 ${value} 个` : '交付之后才知道' };
          })}
        />
        {live.status !== 'done' && (
          <p className="led-note mt-2 flex items-start gap-1.5" data-halted>
            <StatusIcon status="info" />
            {issueText}
          </p>
        )}
      </div>
    </section>
  );

  return (
    <StationStage s={s} mode="control" texts={TEXTS} speech={speech} onSubmit={submit} submitLabel="交付" deck={deck} side={side} decor={DECOR}>
      {s.phase === 'rate' && s.finalResult && (
        <section className="zone">
          <h2 className="zone-tag">和参考方案比一比</h2>
          <div className="sheet">
            <table className="sheet-table tabular" data-references>
              <thead>
                <tr>
                  <th>方案</th>
                  <th>不达标的环节</th>
                  <th>重搭的环节</th>
                  <th>改造成本</th>
                </tr>
              </thead>
              <tbody>
                {[{ label: '你的方案', result: s.finalResult }, ...level.references.map((r) => ({ label: r.label, result: runControl(task, level.plans[r.plan]) }))].map((row, i) => (
                  <tr key={i} className={i === 0 ? 'is-chosen' : ''} data-reference={i}>
                    <th scope="row">{row.label}</th>
                    <td>{row.result.failed}</td>
                    <td>{row.result.rebuilt}</td>
                    <td data-cost={row.result.cost}>{row.result.cost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="sheet-note mt-1.5">硬性要求都满足就算通关。成本低的不一定更好：多花的钱买的是稳妥。</p>
            {level.record && (
              <Button className="btn-big mt-2" onClick={() => downloadText(`${FACTORY_NAME}-工厂改造记录.md`, recordText(level, task, s.finalResult!), 'text/markdown')} data-action="export-record">
                导出工厂改造记录
              </Button>
            )}
          </div>
        </section>
      )}

      <section className="zone">
        <h2 className="zone-tag">{task.stages.length} 个环节</h2>
        <div className="sheets">
          {task.stages.map((stage) => {
            const choice = plan.choices[stage.id];
            const row = delivered?.rows.find((r) => r.id === stage.id);
            return (
              <section key={stage.id} className="sheet dossier" data-stage={stage.id}>
                <div>
                  <h3 className="sheet-title">{stage.name}</h3>
                  <p className="dossier-brief">{stage.brief}</p>
                  <p className="sheet-note">现有的蓝图：{stage.blueprint.label.replace(/^[^：]*：/, '')}</p>
                </div>

                {task.askType && (
                  <PaperChoice
                    legend="这是哪一类问题"
                    name={`type-${stage.id}`}
                    options={PROBLEM_TYPES.map((t) => ({ value: t, label: PROBLEM_TYPE_NAMES[t] }))}
                    value={choice?.type}
                    onChange={(type) => patch(stage.id, { type }, 'type')}
                    disabled={!editable}
                  />
                )}

                <PaperChoice
                  legend="怎么办"
                  name={`action-${stage.id}`}
                  options={CONTROL_ACTIONS.map((a) => ({ value: a, label: ACTION_NAMES[a], note: ACTION_NOTES[a] }))}
                  value={choice?.action}
                  onChange={(action) => patch(stage.id, { action, pick: undefined }, 'action', action === 'rebuild' ? 'place' : 'tap')}
                  disabled={!editable}
                />

                {choice?.action === 'revalidate' && (
                  <div className="receipt" role="status" data-revalidated={stage.id} data-ok={stage.blueprint.outcome.status === 'pass'}>
                    <OutcomeLine outcome={stage.blueprint.outcome} lead="重验的结果：" />
                  </div>
                )}

                {choice?.action === 'rebuild' && stage.rebuild.length > 1 && (
                  <PaperChoice
                    legend="怎么搭"
                    note="搭好之后的结果，交付时才知道。"
                    name={`pick-${stage.id}`}
                    options={stage.rebuild.map((o, i) => ({ value: i, label: o.label, note: o.note }))}
                    value={choice.pick}
                    onChange={(pick) => patch(stage.id, { pick }, 'pick')}
                    disabled={!editable}
                  />
                )}

                {row && (
                  <div className="receipt" data-delivered={stage.id} data-ok={row.ok}>
                    <p className="sheet-note">
                      上次交付的是：{ACTION_NAMES[row.action]}，{row.label}
                    </p>
                    <OutcomeLine outcome={row.outcome} lead="交付的结果：" />
                    {row.unverified && <p className="mt-1 font-bold">这个环节的条件变了，旧蓝图没有验证就沿用了。</p>}
                    {row.mistyped && <p className="mt-1 font-bold">问题类型判断得不对。</p>}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </section>
    </StationStage>
  );
}
