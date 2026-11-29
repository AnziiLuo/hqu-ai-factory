import { useEffect, type CSSProperties, type ReactNode } from 'react';
import type { StationTask } from '../../core';
import { Stamp } from '../art/icons';
import { Sprite, spriteUrl } from '../art/pixel';
import { GLOSSARY, levelNumber, neighborsOf, workshopOf } from '../content';
import { play as sfx } from '../fx/sound';
import { HintsDialog } from '../level/LinePage';
import { GradeBadge } from '../level/Panels';
import { go } from '../router';
import { Briefing, Master, Typed, TYPE_MS, useTalking } from '../scene/Master';
import { Button, Card, Dialog, StatusIcon } from '../ui/kit';
import { DIM_TEXT, DIMS, snapTo, type KnobRange, type StationSession, type StationTexts } from './Station';

/**
 * 工位关卡的像素版外壳，和质检线、物流区的车间是同一个样子：
 *   顶栏（这是哪一关、几个不常用的按钮）
 *   场景（后墙和地面；这一关的主要内容摆在地上，订单和结果浮在右边）
 *   控制台（师傅、送检、这张订单上能做的操作）
 * 订单的先后、提示、验收、讲解与评级的流程不变，都在 Station.tsx 的 useStation 里；这里只管画面。
 */

export interface Speech {
  tone: 'warn' | 'info' | 'good';
  text: string;
}

const DECOR = ['prop:crates', 'prop:barrel', 'prop:ext'] as const;

export function StationStage<T extends StationTask, P, R>({
  s,
  mode,
  texts,
  speech,
  actions,
  onSubmit,
  submitLabel = '送检',
  deck,
  side,
  decor = DECOR,
  children,
}: {
  s: StationSession<T, P, R>;
  /** 这张订单的玩法，写在页面的 data-mode 上 */
  mode: string;
  texts: StationTexts<R>;
  /** 做题时师傅说的话：现在最该知道的一件事。通关以后由外壳自己说 */
  speech: Speech;
  /** 控制台上排在“送检”前面的按钮 */
  actions?: ReactNode;
  onSubmit(): void;
  /** “送检”按钮上的字：拆机关是“装回生产线，送检”，控制中心是“交付” */
  submitLabel?: string;
  /** 控制台右边的一块：这张订单上能做的操作 */
  deck: ReactNode;
  /** 右边一栏里，订单下面的东西 */
  side: ReactNode;
  /** 墙根的三件杂物 */
  decor?: readonly string[];
  /** 摆在地上的东西 */
  children: ReactNode;
}) {
  const concealed = !!s.pending?.concealed;
  const { level, task, tasks, taskIndex, phase, outcome } = s;
  const workshop = workshopOf(level)?.name ?? '';
  const levelNo = levelNumber(level.id);
  const { next } = neighborsOf(level.id);
  const ratedDims = DIMS.filter((d) => level.rating?.[d] && s.finalRating[d]);

  const said: Speech = phase === 'rate' ? { tone: 'good', text: `第 ${levelNo} 关完成了。讲解和评级在画面上方。` } : speech;
  // 换了一句话，师傅的嘴跟着动：话有多长，动多久
  const talking = useTalking(said.text, Math.min(2400, said.text.length * TYPE_MS + 300));
  const speaker = <Master talking={false} px={3} />;

  // 验收结果亮出来时的声音：盖章，接着是通过或没通过。方案没能运行时没有章可盖
  const announced = outcome && !outcome.hidden ? outcome.verdict.status : null;
  useEffect(() => {
    if (!announced) return;
    if (announced === 'halted') {
      sfx('fail');
      return;
    }
    sfx('stamp');
    sfx(announced === 'pass' ? 'pass' : 'fail', 0.25);
  }, [announced]);

  return (
    <div className="px stage" data-level={level.id} data-phase={phase} data-task={task.id} data-mode={mode}>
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
        {s.teacher && <span className="stage-note">教师模式：不记入进度</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button small onClick={() => s.setDialog('hints')} data-action="hints">
            提示{s.hintsShown > 0 ? `（${s.hintsShown}/${task.hints.length}）` : ''}
          </Button>
          <Button small onClick={() => s.setDialog('restart')} data-action="restart">
            重做这一关
          </Button>
        </div>
      </header>

      {/*
        控制台：师傅说的话、送检、这张订单上能做的操作。
        画面上它在最下面，但写在场景前面：用键盘的人先到这里，不用先翻过场景里的东西。
      */}
      <section className="hud" aria-label="控制台">
        <Master talking={talking} />

        <div className="hud-talk">
          <p className="speech speech-left" role="status" data-status={said.tone}>
            <StatusIcon status={said.tone === 'warn' ? 'warn' : said.tone === 'good' ? 'good' : 'info'} />
            <span>
              <Typed key={said.text} text={said.text} />
            </span>
          </p>

          <div className="hud-actions">
            {actions}
            <Button className="btn-big btn-cta" onClick={onSubmit} disabled={!s.editable} data-action="submit">
              <Sprite name="ui:stamp" px={2} />
              {submitLabel}
            </Button>
          </div>
        </div>

        {deck}
      </section>

      <main className="stage-scroll">
        {/* 后墙：纯装饰 */}
        <div className="stage-wall" style={{ backgroundImage: spriteUrl('tile:wall') }} aria-hidden>
          {decor.map((name) => (
            <Sprite key={name} name={name} px={3} className="stage-prop" />
          ))}
        </div>

        {/* 车间地面：这一关的主要内容摆在地上，订单和结果浮在右边，往下滚时一直看得见 */}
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
                  {ratedDims.length > 0 && s.finalResult && (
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
                                  <span className="block text-xs font-normal text-ink-2">{texts.metricText[target.metric] ?? target.metric}</span>
                                </th>
                                <td className="py-1">{texts.metricValue(target.metric, s.finalResult!)}</td>
                                <td className="py-1 text-ink-2">≤ {target.good}</td>
                                <td className="py-1 text-ink-2">≤ {target.excellent}</td>
                                <td className="py-1" data-grade={s.finalRating[dim]} data-dim={dim}>
                                  <GradeBadge grade={s.finalRating[dim]!} large pixel />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p className="mt-1 text-xs text-ink-2">各项分别对照参考线，不合成一个总分。想做到优秀，可以回去重做。</p>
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
                    <Button className="btn-big" onClick={s.restart}>
                      重做这一关
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {children}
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

            {side}
          </div>
        </div>
      </main>

      {phase === 'intro' && (
        <Briefing title={taskIndex === 0 ? `第 ${levelNo} 关 ${level.title}` : `${level.title}：下一张订单`} intro={task.intro} order={task.order} onStart={s.begin} />
      )}

      {s.dialog === 'hints' && <HintsDialog hints={task.hints} shown={s.hintsShown} onMore={s.showHint} onClose={() => s.setDialog(null)} speaker={speaker} />}

      {s.dialog === 'restart' && (
        <Dialog
          open
          title="重做这一关"
          onClose={() => s.setDialog(null)}
          footer={
            <>
              <Button onClick={() => s.setDialog(null)}>取消</Button>
              <Button variant="primary" onClick={s.restart} data-action="confirm-restart">
                从头开始
              </Button>
            </>
          }
        >
          <p>这一关会回到第一张订单。已经取得的评级不受影响。</p>
        </Dialog>
      )}

      {concealed && (
        <Dialog
          open
          title="结果已经出来了"
          footer={
            <Button variant="primary" onClick={s.reveal} data-action="reveal">
              揭晓并播放
            </Button>
          }
        >
          <p>先请大家猜一猜：这个方案能通过吗？</p>
        </Dialog>
      )}

      {outcome &&
        (outcome.hidden ? (
          <Dialog
            open
            title="结果已经出来了"
            footer={
              <Button variant="primary" onClick={s.reveal}>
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
            title={outcome.verdict.status === 'pass' ? '验收通过' : outcome.verdict.status === 'halted' ? '方案还不能运行' : '验收没有通过'}
            footer={
              <Button className="btn-big btn-cta" onClick={s.afterVerdict} data-action="continue">
                {outcome.verdict.status === 'pass' ? '继续' : '回去修改'}
              </Button>
            }
          >
            <div className="speech speech-left" data-verdict={outcome.verdict.status}>
              {outcome.verdict.status !== 'halted' && (
                <div className="float-right ml-3">
                  <Stamp
                    text={outcome.verdict.status === 'pass' ? '验收通过' : '退回'}
                    tone={outcome.verdict.status === 'pass' ? 'var(--color-good-text)' : 'var(--color-stamp)'}
                  />
                </div>
              )}
              {outcome.verdict.status === 'halted' ? (
                <p className="flex items-start gap-1.5">
                  <StatusIcon status="bad" />
                  <span>{texts.haltedText(outcome.result)}</span>
                </p>
              ) : outcome.verdict.status === 'pass' ? (
                <ul className="space-y-0.5" data-constraints>
                  <li className="flex items-start gap-1.5">
                    <StatusIcon status="good" />
                    <span>{texts.passText(outcome.result)}</span>
                  </li>
                  {task.pass.map((c) => (
                    <li key={c.type} className="flex items-start gap-1.5">
                      <StatusIcon status="good" />
                      <span>{texts.constraintText(c)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="space-y-0.5" data-constraints>
                  {outcome.verdict.violations.map((v) => (
                    <li key={v.type} className="flex items-start gap-1.5 font-semibold" data-violation={v.type}>
                      <StatusIcon status="bad" />
                      <span>{texts.violationText(v)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {outcome.verdict.status === 'pass' && !task.last && <p className="mt-2 text-ink-2">这张订单完成了，还有下一张。</p>}
            </div>
          </Dialog>
        ))}
    </div>
  );
}

// ---------- 控制台上的东西 ----------

/** 控制台右边的一块：标题、一句说明，下面是这张订单上能做的操作 */
export function Deck({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="hud-deck">
      <div className="hotbar-info">
        <h2 className="hotbar-title">{title}</h2>
        {note}
      </div>
      {children}
    </div>
  );
}

/**
 * 控制台上的一个旋钮：滑块和读数是同一个数，都可以用键盘调。
 * label 里冒号前面是旋钮的名字，后面是它管什么；整句话是滑块的名称。
 */
export function DeckKnob({ name, label, unit, slider, value, onChange, disabled }: { name: string; label: string; unit?: string; slider: KnobRange; value: number; onChange(next: number): void; disabled?: boolean }) {
  const id = `knob-${name}`;
  const cut = label.indexOf('：');
  const fill = Math.min(100, Math.max(0, ((value - slider.min) / (slider.max - slider.min || 1)) * 100));
  return (
    <div className="knob">
      <label htmlFor={id} className="knob-label">
        <strong>{cut < 0 ? label : label.slice(0, cut + 1)}</strong>
        {cut < 0 ? '' : label.slice(cut + 1)}
      </label>
      <div className="knob-row">
        <input
          id={id}
          type="range"
          min={slider.min}
          max={slider.max}
          step={slider.step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(snapTo(Number(e.target.value), slider))}
          data-knob={name}
          className="knob-slider"
          style={{ '--fill': `${fill}%` } as CSSProperties}
        />
        <input
          type="number"
          min={slider.min}
          max={slider.max}
          step={slider.step}
          value={value}
          disabled={disabled}
          aria-label={`${label}（直接填数）`}
          onChange={(e) => e.target.value !== '' && onChange(snapTo(Number(e.target.value), slider))}
          data-knob-input={name}
          className="knob-value tabular"
        />
        {unit && <span className="knob-unit">{unit}</span>}
      </div>
    </div>
  );
}

/**
 * 控制台上几个选项里选一个。选项带说明时排成一排卡片，不带说明时是一排按键。
 * 选中的那个陷下去、变黄，卡片上还多一个对勾。
 */
export function DeckChoice<V extends string | number | boolean>({
  legend,
  note,
  name,
  options,
  value,
  onChange,
  disabled,
  wrap,
}: {
  legend: string;
  note?: string;
  /** 写在按钮的 data-choice 上，供自动测试定位 */
  name: string;
  options: { value: V; label: string; note?: string }[];
  value: V | undefined;
  onChange(next: V): void;
  disabled?: boolean;
  /** 按键上的字长、一排放不下的时候：按键不挤在一排，放不下就折行 */
  wrap?: boolean;
}) {
  const cards = options.some((o) => o.note);
  return (
    <fieldset className={`dial ${cards ? 'is-cards' : ''}`}>
      <legend>{legend}</legend>
      {note && <p className="dial-note">{note}</p>}
      <div className={cards ? 'deck-row' : wrap ? 'dial-keys is-wrap' : 'dial-keys'}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            disabled={disabled}
            aria-pressed={o.value === value}
            data-choice={name}
            data-value={String(o.value)}
            className={cards ? 'opt is-small' : 'hud-tab tabular'}
          >
            {cards ? (
              <>
                <span className="opt-name">{o.label}</span>
                {o.note && <span className="opt-note">{o.note}</span>}
              </>
            ) : (
              o.label
            )}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

// ---------- 纸上的东西 ----------

/**
 * 写在纸上的几个选项里选一个。选项带说明时排成一排卡片，不带说明时是一排小按键。
 * 选中的那个陷下去、变黄，前面（卡片是后面）多一个对勾。
 */
export function PaperChoice<V extends string | number | boolean>({
  legend,
  note,
  name,
  options,
  value,
  onChange,
  disabled,
}: {
  legend: string;
  note?: string;
  /** 写在按钮的 data-choice 上，供自动测试定位 */
  name: string;
  options: { value: V; label: string; note?: string }[];
  value: V | undefined;
  onChange(next: V): void;
  disabled?: boolean;
}) {
  const cards = options.some((o) => o.note);
  return (
    <fieldset className={`seg ${cards ? 'is-cards' : ''}`}>
      <legend>{legend}</legend>
      {note && <p className="seg-note">{note}</p>}
      <div className={cards ? 'deck-row' : 'seg-keys'}>
        {options.map((o) => (
          <button key={String(o.value)} type="button" onClick={() => onChange(o.value)} disabled={disabled} aria-pressed={o.value === value} data-choice={name} data-value={String(o.value)} className={cards ? 'opt' : 'seg-key'}>
            {cards ? (
              <>
                <span className="opt-name">{o.label}</span>
                {o.note && <span className="opt-note">{o.note}</span>}
              </>
            ) : (
              o.label
            )}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

// ---------- 看板上的东西 ----------

/** 看板上的一个数 */
export function LedStat({ name, label, value, note }: { name: string; label: string; value: number | string; note?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-stat={name} data-value={value}>
        {value}
        {note && <span>{note}</span>}
      </dd>
    </div>
  );
}

/** 看板上订单的每一条要求：现在满足没有。ok 为 null 表示要送检之后才知道 */
export function LedRequirements({ rows }: { rows: { type: string; text: string; ok: boolean | null; note?: string }[] }) {
  return (
    <ul className="led-rule space-y-1" data-constraints>
      {rows.map((row) => (
        <li key={row.type} className="flex items-start gap-1.5" data-constraint={row.type} data-ok={row.ok === null ? 'unknown' : row.ok}>
          <StatusIcon status={row.ok === null ? 'info' : row.ok ? 'good' : 'bad'} />
          <span>
            <span className={row.ok === false ? 'font-semibold' : ''}>{row.text}</span>
            {row.note && <span className="tabular block text-xs text-ink-2">{row.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
