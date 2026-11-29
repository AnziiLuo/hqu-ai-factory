import { useEffect, useMemo, useState } from 'react';
import { initialLabState, labTargets, type Demo, type DemoTable, type LabState } from '../../core';
import { Sprite, spriteUrl } from '../art/pixel';
import { DEMOS, GLOSSARY } from '../content';
import { play as sfx } from '../fx/sound';
import { go } from '../router';
import { Master, Typed, TYPE_MS, useTalking } from '../scene/Master';
import { logEvent, useProgress } from '../store/progress';
import { Button, StatusIcon } from '../ui/kit';
import { AttentionLabView, TapeLabView } from './Labs';
import { Figure } from './plots';

/**
 * 拆机演示的页面：一步一步往下看，有“先猜再看”的那一步要先选一个答案才能往下走。
 * 记忆带和谁在看谁各有一步“你来动手”：学生自己调，板子上列着的几件事都做到过一遍才能往下走（教师模式可以直接过）。
 * 演示不计入评级；看到最后一步，就记为“看过”。图都配着同样内容的表格或文字。
 *
 * 画面和关卡是同一间像素车间：这一步的内容写在立在地上的一块板子上，
 * 师傅在下面的控制台上说现在该做什么，“上一步”“下一步”也在那里。
 */

/** 墙根的杂物：工具柜、电缆盘、灭火器 */
const DECOR = ['prop:toolchest', 'prop:reel', 'prop:ext'] as const;

function Table({ table }: { table: DemoTable }) {
  return (
    <div className="max-h-80 overflow-y-auto" tabIndex={0} role="group" aria-label={`${table.caption}，可以滚动查看`}>
      <table className="tabular w-full text-xs" data-demo-table>
        <caption className="pb-1 text-left text-ink-2">{table.caption}</caption>
        <thead>
          <tr className="text-left text-ink-2">
            {table.head.map((h) => (
              <th key={h} scope="col" className="py-0.5 pr-3 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i} className="border-t border-hairline">
              {row.map((cell, j) => (
                <td key={j} className="py-0.5 pr-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DemoPage({ demoId }: { demoId: string }) {
  const demo: Demo | undefined = useMemo(() => DEMOS.find((d) => d.id === demoId), [demoId]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  // 动手的那一步：学生调到哪了、做过什么（内核的 LabState）。按第几步记，回到上一步再回来还在
  const [labs, setLabs] = useState<Record<number, LabState>>({});
  const teacher = useProgress((p) => p.settings.teacher);

  useEffect(() => {
    if (demo) logEvent(demo.id, 'enter', {});
  }, [demo]);

  const last = demo ? index === demo.steps.length - 1 : false;
  useEffect(() => {
    if (demo && last) useProgress.getState().markPassed(demo.id, {});
  }, [demo, last]);

  const step = demo?.steps[index];
  const picked = answers[index];
  const answered = picked !== undefined;
  const lab = step?.lab;
  const labState = lab ? (labs[index] ?? initialLabState(lab)) : null;
  const targets = lab && labState ? labTargets(lab, labState) : [];
  const labOpen = targets.filter((t) => !t.met).length;
  const guessing = !!step?.question && !answered;
  const working = !!lab && labOpen > 0 && !teacher;
  const blocked = guessing || working;
  const said =
    !demo || !step
      ? ''
      : guessing
        ? '先猜一猜：在板子上选一个答案，再往下看。'
        : working
          ? `这一步你来动手：板子上列着 ${targets.length} 件事，还差 ${labOpen} 件。都做到了，再往下看。`
          : last
            ? '看完了。这个演示不计入评级；板子最下面是这次省略了什么，和用到的术语。'
            : lab
              ? '几件事都做到了。还想再调调看也行；看完了点“下一步”。'
              : `第 ${index + 1} 步：${step.title}。看完了点“下一步”。`;
  const talking = useTalking(said, Math.min(2400, said.length * TYPE_MS + 300));

  if (!demo || !step) {
    return (
      <div className="px yard yard-notice" style={{ backgroundImage: spriteUrl('tile:yard') }} data-page="notice">
        <div className="px-panel">
          <h1 className="text-lg font-extrabold">没有这个演示</h1>
          <Button className="btn-big btn-cta mt-2" onClick={() => go('/')}>
            回到工厂地图
          </Button>
        </div>
      </div>
    );
  }

  const turn = (to: number) => {
    sfx('tap');
    setIndex(to);
  };

  /** 学生做了一下：记下内核给的新状态；这一下新做到的事响一声、记一条日志 */
  const changeLab = (next: LabState) => {
    if (!lab) return;
    const fresh = labTargets(lab, next)
      .filter((t, i) => t.met && !targets[i]?.met)
      .map((t) => t.id);
    setLabs((all) => ({ ...all, [index]: next }));
    if (fresh.length === 0) return;
    sfx(labTargets(lab, next).every((t) => t.met) ? 'pass' : 'drop');
    logEvent(demo.id, 'lab', { step: index, reached: fresh, state: next });
  };

  return (
    <div className="px stage" data-demo={demo.id} data-step={index}>
      <header className="stage-top">
        <Button small onClick={() => go('/')}>
          ← 工厂地图
        </Button>
        <h1 className="stage-title">
          <span>拆机演示</span> {demo.title}
        </h1>
        <span className="stage-note">演示，不计入评级</span>
      </header>

      {/* 控制台写在场景前面：用键盘的人先到“下一步”，不用先翻过板子上的东西。画面上它在最下面 */}
      <section className="hud" aria-label="控制台">
        <Master talking={talking} />
        <div className="hud-talk">
          <p className="speech speech-left" role="status" data-status={blocked ? 'warn' : 'info'}>
            <StatusIcon status={blocked ? 'warn' : 'info'} />
            <span>
              <Typed key={said} text={said} />
            </span>
          </p>
          <div className="hud-actions">
            <Button className="btn-big" onClick={() => turn(index - 1)} disabled={index === 0} data-action="prev-step">
              上一步
            </Button>
            <span className="hud-step tabular">
              第 {index + 1} 步，共 {demo.steps.length} 步
            </span>
            {last ? (
              <Button className="btn-big btn-cta ml-auto" onClick={() => go('/')} data-action="finish-demo">
                看完了，回到工厂地图
              </Button>
            ) : (
              <Button className="btn-big btn-cta ml-auto" onClick={() => turn(index + 1)} disabled={blocked} data-action="next-step">
                <Sprite name="ui:play" px={2} />
                下一步
              </Button>
            )}
          </div>
        </div>
      </section>

      <main className="stage-scroll">
        <div className="stage-wall" style={{ backgroundImage: spriteUrl('tile:wall') }} aria-hidden>
          {DECOR.map((name) => (
            <Sprite key={name} name={name} px={3} className="stage-prop" />
          ))}
        </div>

        <div className="demo-floor" style={{ backgroundImage: spriteUrl('tile:floor') }}>
          <div className="px-panel demo-board p-4">
            <div className="space-y-3 text-sm">
              <h2 className="demo-step" data-step-title>
                {step.title}
              </h2>
              {step.lines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}

              {step.question && (
                <fieldset className="quiz" data-question>
                  <legend>先猜再看</legend>
                  <p>{step.question.prompt}</p>
                  <div className="deck-row mt-2">
                    {step.question.options.map((option, k) => {
                      const right = answered && k === step.question!.answer;
                      const wrong = answered && k === picked && !right;
                      return (
                        <button
                          key={k}
                          type="button"
                          disabled={answered}
                          aria-pressed={picked === k}
                          onClick={() => {
                            sfx(k === step.question!.answer ? 'pass' : 'fail');
                            setAnswers((a) => ({ ...a, [index]: k }));
                            logEvent(demo.id, 'guess', { step: index, picked: k, right: k === step.question!.answer });
                          }}
                          data-option={k}
                          data-right={answered ? right : undefined}
                          className="opt"
                        >
                          {right && <StatusIcon status="good" />}
                          {wrong && <StatusIcon status="bad" />}
                          {option}
                        </button>
                      );
                    })}
                  </div>
                  {answered && (
                    <p className="mt-2" role="status" data-explain data-correct={picked === step.question.answer}>
                      <span className="font-bold">{picked === step.question.answer ? '猜对了。' : '没猜对。'}</span>
                      {step.question.explain}
                    </p>
                  )}
                </fieldset>
              )}

              {lab && labState && (
                <fieldset className="quiz lab" data-lab-step data-lab-open={labOpen}>
                  <legend>你来动手</legend>
                  <ul className="lab-targets" aria-label="要做到的几件事">
                    {targets.map((t) => {
                      return (
                        <li key={t.id} data-target={t.id} data-met={t.met ? 'yes' : 'no'}>
                          <span className="lab-tick" aria-hidden>
                            {t.met ? '✓' : '□'}
                          </span>
                          <span>
                            {t.text}
                            <span className="sr-only">{t.met ? '（做到了）' : '（还没做到）'}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {lab.kind === 'tape' && labState.kind === 'tape' && <TapeLabView lab={lab} state={labState} onState={changeLab} />}
                  {lab.kind === 'attention' && labState.kind === 'attention' && <AttentionLabView lab={lab} state={labState} onState={changeLab} />}
                </fieldset>
              )}

              {step.figure && (
                <div className="demo-figure">
                  <Figure figure={step.figure} answered={!step.question || answered} />
                </div>
              )}
              {step.table && (
                <div className="demo-figure">
                  <Table table={step.table} />
                </div>
              )}

              {last && (
                <section className="space-y-2 border-t border-hairline pt-3" data-demo-end>
                  <p>{demo.omitted}</p>
                  <dl className="space-y-1">
                    {demo.terms.map((id) =>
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
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
