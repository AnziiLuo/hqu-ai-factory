import { useState } from 'react';
import { FACTORY_NAME } from '../../../single-file';
import { BadgeArt, ElementIcon, Stamp } from '../art/icons';
import { ALL_LEVELS, WORKSHOPS } from '../content';
import { play } from '../fx/sound';
import { go } from '../router';
import { Campus } from '../scene/Campus';
import { useProgress } from '../store/progress';

/**
 * 标题页和开场。
 * 第一次打开（地址里什么都不带）先到这里；看过一次之后直接进厂区，厂区里可以点“重看开场”。
 * “看过了”记在 localStorage 里：它只是一个界面上的小记号，不属于学习进度，不进存档。
 */

const SEEN_KEY = 'reboot-factory:intro-seen';

export function introSeen(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    // 存储不可用时不拦路：直接进厂区
    return true;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // 记不下来也不要紧
  }
}

/** 停产的厂区：所有车间都是零进度 */
const IDLE = WORKSHOPS.filter((w) => !w.planned).map((w) => ({
  id: w.id,
  name: w.name,
  done: 0,
  total: ALL_LEVELS.filter((l) => l.workshop === w.id).length,
  status: '',
}));

const SCENES = [
  {
    title: '工厂停产了',
    lines: ['这座轴承工厂的老生产线停了三个月。', '退货单堆在桌上，车间的灯一盏也没亮。'],
  },
  {
    title: '你来报到',
    lines: ['你是新来的智能化工程师。', '师傅递过来一张工牌：“线是停了，订单可没停。跟我来。”'],
  },
  {
    title: '第一张订单',
    lines: ['质检线上，传感器还没装好。', '第一批零件已经到了：先照着师傅的标准卡，亲手分一遍。'],
  },
];

export function TitlePage() {
  const sound = useProgress((p) => p.settings.sound);
  const setSetting = useProgress((p) => p.setSetting);
  /** -1 是标题页，之后是开场的第几幕 */
  const [scene, setScene] = useState(-1);

  const enter = () => {
    markSeen();
    go('/');
  };
  const next = () => {
    play('tap');
    if (scene + 1 >= SCENES.length) enter();
    else setScene(scene + 1);
  };

  return (
    <div className="rf-sky relative flex min-h-full flex-col items-center overflow-hidden text-white" data-page="title" data-scene={scene}>
      <div className="pointer-events-none absolute inset-0 flex items-end justify-center" aria-hidden>
        <div style={{ width: 'min(100vw, 118vh)', height: '72%' }}>
          <Campus workshops={IDLE} bare />
        </div>
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[#0e1626]/45" aria-hidden />

      <div className="relative z-[1] flex w-full max-w-[44rem] flex-1 flex-col items-center justify-start gap-6 px-5 pb-10 pt-[7vh] text-center">
        {scene === -1 ? (
          <>
            <div className="rf-fade">
              <p className="text-sm tracking-[0.5em] text-[#ffd766]">智能制造 · 人工智能技术基础</p>
              {/* 名字有六个字：窄屏上字跟着屏幕缩小，不折成两行 */}
              <h1 className="mt-3 whitespace-nowrap text-[clamp(2rem,11vw,3.75rem)] leading-none font-black tracking-[0.18em] drop-shadow-[0_4px_0_rgba(0,0,0,0.45)]" data-factory-name>
                {FACTORY_NAME}
              </h1>
              <p className="mt-4 text-base text-white/90">一张一张订单做下去，让停机的生产线重新转起来。</p>
            </div>
            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={next}
                data-action="title-start"
                className="rounded-xl border-b-4 border-[#a8770a] bg-[#ffd766] px-10 py-3 text-xl font-bold text-[#0b0b0b] shadow-lg hover:bg-[#ffe08a] active:translate-y-0.5 active:border-b-2"
              >
                开始上岗
              </button>
              <div className="flex items-center gap-3 text-sm">
                <button type="button" onClick={enter} data-action="title-skip" className="rounded px-2 py-1 text-white underline underline-offset-4 hover:bg-white/10">
                  跳过开场，直接进厂区
                </button>
                <button
                  type="button"
                  onClick={() => setSetting('sound', !sound)}
                  aria-pressed={sound}
                  data-action="title-sound"
                  className="rounded border border-white/60 px-2 py-1 text-white hover:bg-white/10"
                >
                  声音：{sound ? '开' : '关'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <section key={scene} className="rf-fade w-full rounded-2xl border-2 border-[#1a2233] bg-surface p-6 text-left text-ink shadow-2xl" aria-live="polite" data-opening>
            <div className="flex items-center gap-5">
              <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl bg-sunken">
                {scene === 0 && (
                  <svg width={72} height={72} viewBox="0 0 32 32" aria-hidden>
                    <path d="M3 28V14l8 5v-5l8 5V6h6l2 22z" fill="var(--color-steel)" stroke="var(--color-steel-dark)" strokeWidth={1.4} strokeLinejoin="round" />
                    <path d="M7 23h4M14 23h4M21 23h3" stroke="#262e3d" strokeWidth={2.4} />
                    <path d="M6 6l20 20" stroke="var(--color-critical)" strokeWidth={2.6} strokeLinecap="round" />
                  </svg>
                )}
                {scene === 1 && <BadgeArt size={60} />}
                {scene === 2 && <ElementIcon type="bin" params={{ sink: 'ship' }} size={72} />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-ink-2">
                  开场 {scene + 1}/{SCENES.length}
                </p>
                <h2 className="text-2xl font-bold">{SCENES[scene].title}</h2>
                {SCENES[scene].lines.map((line) => (
                  <p key={line} className="mt-1.5 text-base leading-relaxed">
                    {line}
                  </p>
                ))}
              </div>
              {scene === 2 && (
                <div className="hidden shrink-0 sm:block">
                  <Stamp text="急单" />
                </div>
              )}
            </div>
            <div className="mt-5 flex items-center justify-between">
              <button type="button" onClick={enter} data-action="title-skip" className="rounded px-2 py-1 text-sm text-ink-2 underline underline-offset-4 hover:bg-sunken">
                跳过
              </button>
              <button
                type="button"
                onClick={next}
                autoFocus
                data-action="title-next"
                className="rounded-lg border border-accent bg-accent px-6 py-2 text-base font-semibold text-white hover:bg-accent-strong"
              >
                {scene + 1 >= SCENES.length ? '进厂区' : '下一步'}
              </button>
            </div>
          </section>
        )}
      </div>

      <p className="relative z-[1] pb-3 text-xs text-white/80">数据为教学用的模拟数据，不代表真实的工业性能</p>
    </div>
  );
}
