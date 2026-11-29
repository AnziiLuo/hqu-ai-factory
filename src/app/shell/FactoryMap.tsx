import { FACTORY_NAME } from '../../../single-file';
import type { Grade, RatingDim } from '../../core';
import { ALL_LEVELS, CONTENT_VERSION, DEMOS, levelNumber, WORKSHOPS, type AnyLevel, type Workshop } from '../content';
import { PixelMedal, Sprite, spriteUrl } from '../art/pixel';
import { play } from '../fx/sound';
import { GradeBadge } from '../level/Panels';
import { Campus } from '../scene/Campus';
import { go } from '../router';
import { useProgress } from '../store/progress';
import { Button, StatusIcon } from '../ui/kit';
import { isSingleFile, levelAccess, suggestedLevel, type Access } from './access';

const DIM_SHORT: Record<RatingDim, string> = { quality: '质量', cost: '成本', simplicity: '简洁度' };

/** 每个车间地图上的说法：一关是什么，通关了叫什么 */
const WORKSHOP_WORDS: Record<string, { unit: string; done: string; todo: string; idle: string; allDone: string }> = {
  quality: { unit: '个工位', done: '运转', todo: '待修复', idle: '停机', allDone: '全线恢复运转' },
  logistics: { unit: '条线路', done: '通车', todo: '待开通', idle: '停运', allDone: '线路全部开通' },
  energy: { unit: '路供电', done: '接通', todo: '待接通', idle: '未接通', allDone: '供电全部接通' },
  repair: { unit: '个诊断台', done: '启用', todo: '待启用', idle: '停用', allDone: '诊断台全部启用' },
  vision: { unit: '台相机', done: '上线', todo: '待上线', idle: '离线', allDone: '相机全部上线' },
  control: { unit: '张综合订单', done: '交付', todo: '待交付', idle: '未接单', allDone: '综合订单全部交付' },
  teardown: { unit: '个元件', done: '拆解', todo: '待拆解', idle: '未拆', allDone: '元件全部拆解过了' },
};
const DEFAULT_WORDS = { unit: '关', done: '完成', todo: '待完成', idle: '未开始', allDone: '全部完成' };
const wordsOf = (workshop: string) => WORKSHOP_WORDS[workshop] ?? DEFAULT_WORDS;

/** 职级：按通关的关数升。最高一级写的数只是个记号，实际按关卡总数算（见 rankOf） */
const RANKS: [number, string][] = [
  [44, '总工程师'],
  [30, '高级工程师'],
  [15, '工程师'],
  [5, '助理工程师'],
  [0, '见习工程师'],
];
export function rankOf(passedCount: number, total: number): { name: string; next: { name: string; need: number } | null } {
  // 关卡总数变了也成立：最高一级要求全部通关
  const ladder = RANKS.map(([n, name], i) => [i === 0 ? total : Math.min(n, total), name] as [number, string]);
  const at = ladder.findIndex(([n]) => passedCount >= n);
  const up = at > 0 ? ladder[at - 1] : null;
  return { name: ladder[at][1], next: up ? { name: up[1], need: up[0] - passedCount } : null };
}

/**
 * 一个车间的示意图：一条传送带，各关是带子上的一台台设备。通关的亮绿灯，带子转到最后一台通关的设备为止；
 * 下一张订单所在的那一台是黄的。每台下面写着状态，所以不只靠颜色。
 */
function WorkshopBelt({ workshop, levels, passed, current }: { workshop: Workshop; levels: AnyLevel[]; passed: Set<string>; current: string | null }) {
  const words = wordsOf(workshop.id);
  const doneCount = levels.filter((l) => passed.has(l.id)).length;
  const lastPassed = levels.reduce((last, level, i) => (passed.has(level.id) ? i : last), -1);
  const run = levels.length > 1 && lastPassed > 0 ? lastPassed / (levels.length - 1) : 0;
  return (
    <div className="belt" role="img" aria-label={`${workshop.name}示意图：${levels.length} ${words.unit}，${doneCount} ${words.unit}已${words.done}`}>
      <div className="belt-track" aria-hidden>
        <div className="belt-run" style={{ width: `${run * 100}%` }} />
      </div>
      <ol className="belt-nodes" aria-hidden>
        {levels.map((level) => {
          const done = passed.has(level.id);
          const here = current === level.id;
          return (
            <li key={level.id} className="belt-node" data-state={done ? 'done' : here ? 'here' : 'idle'}>
              <span className="belt-box tabular">
                <span className={`belt-lamp ${here ? 'px-pulse' : ''}`} />
                {levelNumber(level.id)}
              </span>
              <span className="belt-word">{done ? words.done : here ? words.todo : words.idle}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 一关：一张订单卡。通关的盖一个对勾，没开的挂一把锁 */
function LevelCard({
  level,
  access,
  status,
  best,
  suggested,
}: {
  level: AnyLevel;
  access: Access;
  status: 'passed' | 'started' | 'new';
  best: Partial<Record<RatingDim, Grade>>;
  suggested: boolean;
}) {
  const open = access === 'open';
  const dims = (Object.keys(DIM_SHORT) as RatingDim[]).filter((d) => best[d]);
  // 物流区、能源站、维修站的关卡给各项评级另起了名字，例如“路线”“碰撞”
  const dimName = (d: RatingDim) => ('ratingNames' in level ? level.ratingNames?.[d] : undefined) ?? DIM_SHORT[d];
  return (
    <li>
      <button
        type="button"
        disabled={!open}
        onClick={() => {
          play('tap');
          go(`/level/${level.id}`);
        }}
        data-level-card={level.id}
        data-access={access}
        data-status={status}
        data-suggested={suggested || undefined}
        className="ticket"
      >
        <span className="ticket-top">
          <span className="ticket-no tabular">第 {levelNumber(level.id)} 关</span>
          <span className="ticket-state">
            {status === 'passed' && (
              <span className="ticket-tag is-done">
                <Sprite name="ui:check" px={1.5} />
                已通关
              </span>
            )}
            {status === 'started' && open && <span className="ticket-tag">进行中</span>}
            {access === 'locked' && (
              <span className="ticket-tag is-locked">
                <Sprite name="ui:lock" px={1.25} />
                先完成前一关
              </span>
            )}
            {access === 'closed' && (
              <span className="ticket-tag is-locked">
                <Sprite name="ui:lock" px={1.25} />
                老师还没有开放
              </span>
            )}
            {suggested && status !== 'started' && <span className="ticket-tag is-next">建议从这里开始</span>}
          </span>
        </span>
        <span className="ticket-title">{level.title}</span>
        <span className="ticket-order">{level.order[0]}</span>
        {dims.length > 0 && (
          <span className="ticket-medals">
            {dims.map((d) => (
              <span key={d} className="flex items-center gap-1">
                <span className="text-ink-2">{dimName(d)}</span>
                <GradeBadge grade={best[d]!} pixel />
              </span>
            ))}
          </span>
        )}
      </button>
    </li>
  );
}

export function FactoryMap({ onSettings }: { onSettings(): void }) {
  const progress = useProgress((p) => p.levels);
  const course = useProgress((p) => p.course);
  const settings = useProgress((p) => p.settings);
  const credibility = useProgress((p) => p.credibility);
  const storageOk = useProgress((p) => p.storageOk);

  const passed = new Set(ALL_LEVELS.filter((l) => progress[l.id]?.status === 'passed').map((l) => l.id));
  const suggested = suggestedLevel(ALL_LEVELS, progress, course, settings.teacher);
  /** 已经建成的车间，各带着自己的关卡 */
  const built = WORKSHOPS.filter((w) => !w.planned)
    .map((w) => ({ workshop: w, levels: ALL_LEVELS.filter((l) => l.workshop === w.id) }))
    .filter((g) => g.levels.length > 0);

  const rank = rankOf(passed.size, ALL_LEVELS.length);
  const medals: Record<Grade, number> = { pass: 0, good: 0, excellent: 0 };
  for (const p of Object.values(progress)) for (const g of Object.values(p.best ?? {})) if (g) medals[g] += 1;
  const demosSeen = DEMOS.filter((d) => progress[d.id]?.status === 'passed').length;

  return (
    <div className="px yard" style={{ backgroundImage: spriteUrl('tile:yard') }} data-page="map">
      {/* 顶栏：和车间里的一样，深色的一条 */}
      <header className="stage-top yard-top">
        <div className="min-w-0">
          <h1 className="stage-title" data-factory-name>
            {FACTORY_NAME}
          </h1>
          <p className="yard-lead">
            {course.name ? `${course.name} · ` : ''}你是这座轴承工厂新来的智能化工程师。一张一张订单做下去，让停机的生产线和停运的物流线路重新运转。
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {settings.teacher && <span className="stage-note">教师模式</span>}
          <span className="yard-cred tabular" title="下注估中的次数">
            工程师信誉 <strong>{credibility}</strong>
          </span>
          <Button small onClick={() => go('/glossary')}>
            术语手册
          </Button>
          <Button small onClick={onSettings} data-action="settings">
            设置
          </Button>
        </div>
      </header>

      <div className="yard-body">
        {!storageOk && (
          <p className="px-panel yard-alert" role="alert">
            <StatusIcon status="warn" />
            这个浏览器不允许保存数据，进度只在本次打开期间有效。关闭页面前，请在“设置”里导出存档。
          </p>
        )}

        <section className="yard-hero" aria-label="厂区" data-hero>
          {/* 厂区是 288 格宽的像素画：放得下时一格正好三个像素（54rem），放不下再缩。围栏外面是草地 */}
          <div className="flex items-center bg-[#5fa757]">
            <div className="mx-auto w-full" style={{ maxWidth: 'min(100%, 54rem, 132vh)' }}>
              <Campus
                workshops={[
                  ...built.map(({ workshop, levels }) => {
                    const words = wordsOf(workshop.id);
                    const n = levels.filter((l) => passed.has(l.id)).length;
                    return { id: workshop.id, name: workshop.name, done: n, total: levels.length, status: `已${words.done} ${n}/${levels.length} ${words.unit}` };
                  }),
                  { id: 'demos', name: '拆机演示', done: demosSeen, total: DEMOS.length, status: `看过 ${demosSeen}/${DEMOS.length} 个演示`, hint: '看有哪些演示' },
                ]}
                suggested={suggested?.workshop ?? null}
                onPick={(id) => {
                  play('tap');
                  const board = document.getElementById(`ws-${id}`);
                  board?.scrollIntoView({ block: 'start', behavior: 'auto' });
                  board?.focus();
                }}
              />
            </div>
          </div>
          {/* 右边一条：工牌和下一张订单，像车间里的控制台 */}
          <div className="yard-desk">
            <div className="px-panel flex items-center gap-3 p-3" data-badge>
              <Sprite name="badge" px={3} />
              <div className="min-w-0 text-sm">
                <div className="text-xs font-bold tracking-widest text-ink-2">工牌</div>
                <div className="text-lg font-extrabold leading-tight" data-rank>
                  {rank.name}
                </div>
                <div className="tabular text-xs text-ink-2">
                  通关 {passed.size}/{ALL_LEVELS.length} 关{rank.next ? `，再过 ${rank.next.need} 关升${rank.next.name}` : ''}
                </div>
                <div className="tabular mt-1 flex items-center gap-2.5 text-sm font-bold" data-medals>
                  {(['excellent', 'good', 'pass'] as Grade[]).map((g) => (
                    <span key={g} className="flex items-center gap-1">
                      <PixelMedal grade={g} px={1.5} />
                      <span className="sr-only">{g === 'excellent' ? '金' : g === 'good' ? '银' : '铜'}章</span>
                      {medals[g]}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="clipboard flex flex-1 flex-col" data-next-order>
              <div className="clipboard-paper flex flex-1 flex-col text-sm">
                <div className="clipboard-title">{suggested ? '下一张订单' : '订单'}</div>
                {suggested ? (
                  <>
                    <div className="flex items-center gap-2">
                      <Sprite name={`ws:${suggested.workshop}`} px={2} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink-2">
                          {WORKSHOPS.find((w) => w.id === suggested.workshop)?.name} 第 {levelNumber(suggested.id)} 关
                        </div>
                        <div className="text-base font-extrabold">{suggested.title}</div>
                      </div>
                    </div>
                    <ul className="mt-2 space-y-0.5 border-t-2 border-dashed border-axis pt-2 font-medium">
                      {suggested.order.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    <div className="min-h-3 flex-1" />
                    <Button
                      className="btn-big btn-cta"
                      onClick={() => {
                        play('tap');
                        go(`/level/${suggested.id}`);
                      }}
                      data-action="take-order"
                    >
                      <Sprite name="ui:play" px={2} />
                      接单
                    </Button>
                  </>
                ) : (
                  <p className="flex-1 text-ink-2">现在没有等着做的订单。可以回到做过的关卡，把评级做得更好。</p>
                )}
              </div>
            </div>

            <button type="button" onClick={() => go('/title')} className="yard-link" data-action="replay-intro">
              重看开场
            </button>
          </div>
        </section>

        {built.map(({ workshop, levels }) => {
          const words = wordsOf(workshop.id);
          const doneCount = levels.filter((l) => passed.has(l.id)).length;
          return (
            <section key={workshop.id} className="shop" aria-labelledby={`ws-${workshop.id}`} data-workshop={workshop.id}>
              <div className="shop-head">
                <Sprite name={`ws:${workshop.id}`} px={2} />
                <div className="min-w-0">
                  <h2 id={`ws-${workshop.id}`} tabIndex={-1} className="shop-name">
                    {workshop.name} <span>{workshop.topic}</span>
                  </h2>
                  {workshop.note && <p className="shop-note">{workshop.note}</p>}
                </div>
                <span className="shop-count tabular" data-passed={doneCount} data-complete={doneCount === levels.length || undefined}>
                  {doneCount === levels.length ? words.allDone : `已${words.done} ${doneCount}/${levels.length} ${words.unit}`}
                </span>
              </div>
              <WorkshopBelt workshop={workshop} levels={levels} passed={passed} current={suggested?.workshop === workshop.id ? suggested.id : null} />
              <ul className="tickets">
                {levels.map((level) => {
                  const p = progress[level.id];
                  return (
                    <LevelCard
                      key={level.id}
                      level={level}
                      access={levelAccess(level, ALL_LEVELS, progress, course, settings.teacher)}
                      status={p?.status === 'passed' ? 'passed' : p ? 'started' : 'new'}
                      best={p?.best ?? {}}
                      suggested={suggested?.id === level.id}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })}

        <section className="shop" aria-labelledby="ws-demos" data-demos>
          <div className="shop-head">
            <Sprite name="ws:demos" px={2} />
            <div className="min-w-0">
              <h2 id="ws-demos" tabIndex={-1} className="shop-name">
                拆机演示 <span>反向传播、循环网络、注意力</span>
              </h2>
              <p className="shop-note">每个大约 5 分钟，一步一步往下看，中间有一两次“先猜再看”。演示不计入评级，随时可以看。</p>
            </div>
            <span className="shop-count tabular" data-complete={demosSeen === DEMOS.length || undefined}>
              看过 {demosSeen}/{DEMOS.length} 个
            </span>
          </div>
          <ul className="tickets">
            {DEMOS.map((demo) => {
              const seen = progress[demo.id]?.status === 'passed';
              return (
                <li key={demo.id}>
                  <button
                    type="button"
                    onClick={() => {
                      play('tap');
                      go(`/demo/${demo.id}`);
                    }}
                    data-demo-card={demo.id}
                    data-status={seen ? 'seen' : 'new'}
                    className="ticket"
                  >
                    <span className="ticket-top">
                      <span className="ticket-no">接在{demo.entry}</span>
                      {seen && (
                        <span className="ticket-tag is-done">
                          <Sprite name="ui:check" px={1.5} />
                          看过了
                        </span>
                      )}
                    </span>
                    <span className="ticket-title">{demo.title}</span>
                    <span className="ticket-order">{demo.concepts}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {WORKSHOPS.some((w) => w.planned) && (
          <section className="shop" aria-labelledby="ws-planned">
            <div className="shop-head">
              <h2 id="ws-planned" className="shop-name">
                规划中的车间 <span>还没有建成</span>
              </h2>
            </div>
            <ul className="tickets">
              {WORKSHOPS.filter((w) => w.planned).map((w) => (
                <li key={w.id} className="ticket is-planned">
                  <span className="ticket-title">{w.name}</span>
                  <span className="ticket-order">{w.topic}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="yard-foot tabular">
          程序版本 {__APP_VERSION__}
          {isSingleFile() ? '（单文件版）' : ''} · 内容版本 {CONTENT_VERSION} · 数据为教学用的模拟数据，不代表真实的工业性能 · 进度保存在当前浏览器里
        </footer>
      </div>
    </div>
  );
}
