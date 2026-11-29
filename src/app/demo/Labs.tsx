import { useMemo, useState } from 'react';
import {
  attentionMove,
  attentionSwitch,
  attentionText,
  attentionView,
  tapeHourText,
  tapeRecord,
  tapeRows,
  tapeTurn,
  tapeVerdictText,
  tapeView,
  type AttentionLab,
  type LabState,
  type TapeLab,
} from '../../core';
import { motionAllowed, usePlayback } from '../fx/playback';
import { ReplayBar } from '../fx/ReplayBar';
import { play as sfx } from '../fx/sound';
import { DeckKnob } from '../station/Stage';
import { useProgress } from '../store/progress';
import { Button } from '../ui/kit';
import { SeriesPlot, WeightBars } from './plots';
import { TAPE_TICKS, tapeAt } from './timeline';

/**
 * 拆机演示里“你来动手”的两块面板。
 * 这里不算任何结果：状态、报没报警、关注权重、做没做到、给学生看的句子，都是内核（core/demo/lab.ts）给的；
 * 面板只管把学生做的那一下交给内核换成新的状态，再把内核给的东西摆出来。
 */

type TapeState = Extract<LabState, { kind: 'tape' }>;
type AttentionState = Extract<LabState, { kind: 'attention' }>;

/** 记忆带：拧“记住多少”，看每个小时的状态和灯；看明白了一档就记下来；可以从头一个小时一个小时地走一遍 */
export function TapeLabView({ lab, state, onState }: { lab: TapeLab; state: TapeState; onState(next: LabState): void }) {
  const motion = useProgress((p) => p.settings.motion);
  const playback = usePlayback();
  const [picked, setPicked] = useState(lab.spikeAt);
  const view = useMemo(() => tapeView(lab, state.keep), [lab, state.keep]);
  const rows = useMemo(() => tapeRows(lab, state), [lab, state]);
  const hours = lab.series.length;
  const walking = playback.active;
  const shown = walking ? tapeAt(playback.pos, hours) : { readings: hours, states: hours, lamps: hours };
  // 正在看的是哪个小时：走一遍的时候是刚来读数的那个小时，平时是学生点的那一个
  const hour = walking ? Math.max(0, shown.readings - 1) : picked;
  const arriving = walking && shown.states < shown.readings;
  const hourText = walking && shown.readings === 0 ? '从第 1 小时开始。' : arriving ? `第 ${hour + 1} 小时：来了新读数 ${lab.series[hour]}。` : tapeHourText(lab, view, hour);
  const recorded = state.tried.includes(state.keep);

  return (
    <div className="lab-body" data-lab="tape" data-keep={view.keep} data-fooled={view.fooled ? 'yes' : 'no'} data-rise={view.rise ?? 'none'} data-ok={view.ok ? 'yes' : 'no'} data-walking={walking ? 'yes' : 'no'}>
      <div className="lab-controls">
        <DeckKnob name="keep" label="记住多少：新状态里旧状态占几成" slider={lab.keep} value={state.keep} onChange={(keep) => onState(tapeTurn(state, keep))} disabled={walking} />
        <Button
          onClick={() => {
            sfx('start');
            playback.load(hours * TAPE_TICKS, motionAllowed(motion));
          }}
          disabled={walking}
          data-action="tape-walk"
        >
          从头走一遍
        </Button>
        <Button className="btn-cta" onClick={() => onState(tapeRecord(state))} disabled={walking || recorded} data-action="tape-record">
          {recorded ? '这一档记过了' : '记下这一档'}
        </Button>
      </div>
      {walking && <ReplayBar playback={playback} />}

      <div className="demo-figure">
        <SeriesPlot
          summary={`温度读数和状态（记住 ${view.keep}）随时间的变化。${tapeVerdictText(lab, view)}`}
          lines={[
            { name: '温度读数', values: lab.series, shown: shown.readings },
            { name: `状态（记住 ${view.keep}）`, values: view.states, shown: shown.states },
          ]}
          threshold={{ value: lab.threshold, name: '报警线' }}
          cursor={shown.readings > 0 ? hour + 1 : undefined}
        />
      </div>

      <div className="lab-hours" role="group" aria-label="每个小时的输出。点一个小时，看它的状态是怎么算出来的">
        {lab.series.map((x, t) => {
          const lit = t < shown.lamps;
          const alarm = view.alarms[t];
          return (
            <button key={t} type="button" className="lab-hour" onClick={() => setPicked(t)} disabled={walking} aria-pressed={t === hour} data-hour={t + 1} data-alarm={!lit ? 'pending' : alarm ? 'yes' : 'no'}>
              {/* 看得见的是“第几小时”和一个字；读屏软件读下面那一整句 */}
              <span className="tabular" aria-hidden>
                {t + 1}
              </span>
              <span aria-hidden>{!lit ? '…' : alarm ? '报' : '—'}</span>
              <span className="sr-only">{lit ? `第 ${t + 1} 小时：读数 ${x}，状态 ${view.states[t]}，${alarm ? '报警' : '不报'}` : `第 ${t + 1} 小时：还没走到`}</span>
            </button>
          );
        })}
      </div>

      <p className="lab-line tabular" data-hour-text>
        {hourText}
      </p>
      <p className="lab-line" role="status" data-lab-verdict>
        {walking ? '正在一个小时一个小时地走。走完了再看这一档合不合用。' : tapeVerdictText(lab, view)}
      </p>

      <div className="demo-figure">
        {rows.length === 0 ? (
          <p className="text-xs text-ink-2" data-tried="0">
            试过的几档：还没有记。拧到一档，看明白了，点“记下这一档”。
          </p>
        ) : (
          <table className="tabular w-full text-xs" data-tried={rows.length}>
            <caption className="pb-1 text-left text-ink-2">试过的几档</caption>
            <thead>
              <tr className="text-left text-ink-2">
                {['记住多少', `第 ${lab.spikeAt + 1} 小时（毛刺）的状态`, '毛刺', '持续升温', '这一档'].map((h) => (
                  <th key={h} scope="col" className="py-0.5 pr-3 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.keep} className="border-t border-hairline" data-tried-keep={row.keep} data-tried-kind={row.kind}>
                  <th scope="row" className="py-0.5 pr-3 text-left font-bold">
                    {row.keep}
                  </th>
                  <td className="py-0.5 pr-3">{row.spike}</td>
                  <td className="py-0.5 pr-3">{row.fooled}</td>
                  <td className="py-0.5 pr-3">{row.rise}</td>
                  <td className="py-0.5 pr-3 font-bold">{row.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** 谁在看谁：把那个字往前往后挪，开关“看位置”，看它最关注谁 */
export function AttentionLabView({ lab, state, onState }: { lab: AttentionLab; state: AttentionState; onState(next: LabState): void }) {
  const view = useMemo(() => attentionView(lab, state.slot, state.position), [lab, state.slot, state.position]);
  const act = (next: AttentionState) => {
    if (next === state) return;
    sfx('tap');
    onState(next);
  };
  const share = `${Math.round(view.topWeight * 100)}%`;

  return (
    <div className="lab-body" data-lab="attention" data-slot={state.slot} data-position={state.position ? 'on' : 'off'} data-top={view.top} data-sentence={view.sentence.join(' ')}>
      <ol className="lab-sentence" aria-label={`现在的句子：${view.sentence.join(' ')}`}>
        {view.sentence.map((word, j) => {
          const role = j === view.at ? 'query' : word === view.top ? 'top' : 'other';
          return (
            <li key={`${word}-${j}`} className="lab-word" data-word-role={role}>
              <span className="lab-word-text">{word}</span>
              <span className="lab-word-tag">{role === 'query' ? '在看别的词' : role === 'top' ? `最关注 ${share}` : ' '}</span>
            </li>
          );
        })}
      </ol>

      <div className="lab-controls">
        <Button onClick={() => act(attentionMove(lab, state, -1))} disabled={state.slot === 0} data-action="move-left">
          ← “{lab.query}”往前挪一格
        </Button>
        <Button onClick={() => act(attentionMove(lab, state, 1))} disabled={state.slot === lab.words.length} data-action="move-right">
          “{lab.query}”往后挪一格 →
        </Button>
        <fieldset className="lab-switch">
          <legend>打分时看不看位置</legend>
          <div className="deck-row">
            <button type="button" className="opt" aria-pressed={state.position} onClick={() => act(attentionSwitch(lab, state, true))} data-position-opt="on">
              {state.position ? '✓ ' : ''}看位置
            </button>
            <button type="button" className="opt" aria-pressed={!state.position} onClick={() => act(attentionSwitch(lab, state, false))} data-position-opt="off">
              {state.position ? '' : '✓ '}不看位置
            </button>
          </div>
        </fieldset>
      </div>

      <div className="demo-figure">
        <WeightBars summary={attentionText(lab, view)} items={view.weights.map((w, j) => ({ text: w.text, weight: w.weight, self: j === view.at }))} />
      </div>
      <p className="lab-line" role="status" data-lab-verdict>
        {attentionText(lab, view)}
      </p>
    </div>
  );
}
