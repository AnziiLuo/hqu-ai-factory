import { useEffect, useMemo, useRef, useState } from 'react';
import { CRACK_LIMIT, formatValue, judgeByReadings, readingName, resolveBatch, ROUND_LIMIT, specOf, type Item } from '../../core';
import { Stamp } from '../art/icons';
import { INK, PixelPart, Sprite, spriteUrl } from '../art/pixel';
import { play } from '../fx/sound';
import { DATASETS, GLOSSARY, levelNumber, neighborsOf } from '../content';
import { go } from '../router';
import { Briefing, Master, Typed, TYPE_MS, useTalking } from '../scene/Master';
import { logEvent, useProgress } from '../store/progress';
import { Button, Card, Dialog, StatusIcon } from '../ui/kit';
import { useLevel } from './store';

type Choice = 'ship' | 'scrap';

const BIN_NAME: Record<Choice, string> = { ship: '发货箱', scrap: '报废箱' };

/** 师傅标准卡上的判定线：量表上画一道线 */
const LIMITS: Record<string, number> = { crack: CRACK_LIMIT, round: ROUND_LIMIT };

/**
 * 量表：一根横条，指针是读数，竖线是标准线，线右边是超标的一段。
 * 对照之后再标出真实尺寸（空心菱形）。数字在旁边另有一份，所以这张图对读屏软件隐藏。
 * 画在 64×11 的像素格上。指针和菱形的位置不取整：读数离标准线只差一点的零件，要看得出在线的哪一边。
 */
function Gauge({ value, limit, truth }: { value: number; limit: number; truth: number | null }) {
  const W = 64;
  const max = limit * 2;
  const x = (v: number) => 2 + (Math.max(0, Math.min(max, v)) / max) * (W - 4);
  const over = value > limit;
  const xl = x(limit);
  const xv = x(value);
  /** 一行一行叠出来的形状：每行是 [离中心的半宽, 第几行] */
  const stack = (cx: number, rows: [number, number][]) => rows.map(([half, y]) => `M${cx - half} ${y}h${half * 2}v1h${-half * 2}z`).join('');
  return (
    <svg viewBox={`0 0 ${W} 11`} className="block w-full" aria-hidden shapeRendering="crispEdges" data-gauge={over ? 'over' : 'under'}>
      {/* 表身：左边一段是合格的，右边一段是超标的 */}
      <rect x={1} y={5} width={W - 2} height={5} fill={INK.k} />
      <rect x={2} y={6} width={W - 4} height={3} fill="#dfe7ee" />
      <rect x={2} y={6} width={W - 4} height={1} fill={INK.w} />
      <rect x={xl} y={6} width={W - 2 - xl} height={3} fill="#f0a39a" />
      <rect x={xl} y={6} width={W - 2 - xl} height={1} fill="#f8cdc6" />
      {[0.25, 0.75].map((f) => (
        <rect key={f} x={x(max * f) - 0.5} y={8} width={1} height={1} fill={INK.d} />
      ))}
      {/* 标准线 */}
      <rect x={xl - 0.5} y={3} width={1} height={8} fill={INK.k} />
      {/* 真实尺寸：空心菱形 */}
      {truth !== null && (
        <>
          <path
            d={stack(x(truth), [
              [0.5, 5],
              [1.5, 6],
              [2.5, 7],
              [1.5, 8],
              [0.5, 9],
            ])}
            fill={INK.k}
          />
          <path
            d={stack(x(truth), [
              [0.5, 6],
              [1.5, 7],
              [0.5, 8],
            ])}
            fill={INK.w}
          />
        </>
      )}
      {/* 读数：朝下的指针 */}
      <path
        d={stack(xv, [
          [3.5, 0],
          [3.5, 1],
          [2.5, 2],
          [1.5, 3],
          [0.5, 4],
        ])}
        fill={INK.k}
      />
      <path
        d={stack(xv, [
          [2.5, 1],
          [1.5, 2],
          [0.5, 3],
        ])}
        fill={over ? INK.r : INK.c}
      />
    </svg>
  );
}

/** 一件零件的对照结论 */
function verdictOf(item: Item, choice: Choice): { agree: boolean; boundary: boolean; text: string } {
  const mine = choice === 'scrap' ? 1 : 0;
  const master = item.label ?? 0;
  const byReadings = judgeByReadings(item);
  const word = (label: number) => (label === 1 ? '缺陷' : '合格');
  const boundary = byReadings !== master;
  if (mine === master) {
    return {
      agree: true,
      boundary,
      text: boundary ? `和师傅一致。不过按读数会判成${word(byReadings)}：这是一件边界件。` : '和师傅一致。',
    };
  }
  if (boundary) {
    return {
      agree: false,
      boundary: true,
      text: `你按读数判为${word(mine)}，师傅按真实尺寸判为${word(master)}。读数在判定线附近，测量误差把它带到了另一边。`,
    };
  }
  return { agree: false, boundary: false, text: `按标准卡，这件的读数应该判为${word(master)}。` };
}

/**
 * 第 1 关：没有机器，亲手分拣。
 * 画面和后面几关是同一个车间：上面是顶栏，中间的地上摆着分拣台，右边是订单和师傅的标准卡，
 * 下面的控制台里是师傅和两只箱子——零件分到哪只，就落进哪只。
 */
export function ManualPage() {
  const s = useLevel();
  const { level, session } = s;
  const teacher = useProgress((p) => p.settings.teacher);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [checked, setChecked] = useState(false);
  const [hints, setHints] = useState(false);
  const scroller = useRef<HTMLElement>(null);

  const batch = useMemo(() => (level?.manual ? resolveBatch(DATASETS, level.manual.batch, 'extra') : null), [level]);
  const items = batch?.items ?? [];
  const sorted = items.filter((item) => choices[item.id]).length;
  const allSorted = items.length > 0 && sorted === items.length;
  const done = session.phase === 'rate';
  const results = checked ? items.map((item) => ({ item, ...verdictOf(item, choices[item.id]) })) : [];
  const disagree = results.filter((r) => !r.agree);
  const boundaryDisagree = disagree.filter((r) => r.boundary);

  // 师傅现在说的一句话：下一步该做什么，或者对照的结论
  const said = !level
    ? ''
    : done
      ? `第 ${levelNumber(level.id)} 关完成了。讲解在上面。`
      : checked
        ? disagree.length === 0
          ? '你和师傅的结论完全一致。'
          : `你和师傅有 ${disagree.length} 件不一致${
              boundaryDisagree.length === disagree.length
                ? `，${disagree.length === 1 ? '它是' : '它们都是'}读数落在判定线附近的边界件。`
                : `，其中 ${boundaryDisagree.length} 件是读数落在判定线附近的边界件。`
            }`
        : allSorted
          ? `${items.length} 件都分完了。点“对照师傅的标准卡”，看看和师傅的结论是不是一样。`
          : sorted === 0
            ? `对照标准卡，把 ${items.length} 件零件分到发货箱和报废箱。量表上，指针过了竖线就是超标。`
            : `已经分了 ${sorted} 件，还剩 ${items.length - sorted} 件。把 ${items.length} 件零件都分完，再和师傅对照。`;
  const talking = useTalking(said, Math.min(2400, said.length * TYPE_MS + 300));

  // 讲解出现在最上面：通关时把画面带回顶上
  useEffect(() => {
    if (!done) return;
    scroller.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [done]);

  if (!level || !level.manual || !batch) return null;

  const specs = batch.readings;
  const { next } = neighborsOf(level.id);

  const choose = (id: string, choice: Choice) => {
    if (checked) return;
    setChoices((c) => ({ ...c, [id]: choice }));
    play('drop');
  };

  const check = () => {
    setChecked(true);
    play('stamp');
    logEvent(level.id, 'manualCheck', {
      disagree: items.filter((item) => !verdictOf(item, choices[item.id]).agree).length,
      choices,
    });
  };

  const again = () => {
    setChoices({});
    setChecked(false);
    s.restart();
  };

  return (
    <div className="px stage" data-level={level.id} data-phase={session.phase}>
      <header className="stage-top">
        <Button small onClick={() => go('/')}>
          ← 工厂地图
        </Button>
        <h1 className="stage-title">
          <span>质检线 第 {levelNumber(level.id)} 关</span> {level.title}
        </h1>
        {teacher && <span className="stage-note">教师模式：不记入进度</span>}
        <div className="ml-auto">
          <Button small onClick={() => setHints(true)} data-action="hints">
            提示
          </Button>
        </div>
      </header>

      <main className="stage-scroll" ref={scroller}>
        {/* 后墙：纯装饰 */}
        <div className="stage-wall" style={{ backgroundImage: spriteUrl('tile:wall') }} aria-hidden>
          <Sprite name="prop:crates" px={3} className="stage-prop" />
          <Sprite name="prop:barrel" px={3} className="stage-prop" />
          <Sprite name="prop:ext" px={3} className="stage-prop" />
        </div>

        <div className="stage-floor is-manual" style={{ backgroundImage: spriteUrl('tile:floor') }}>
          {/*
            订单和标准卡写在分拣台前面：先看要求，再动手。画面上它们在右边；屏幕窄的时候排在分拣台上面。
            这一栏比场景高的时候在自己里面滚动：让键盘也能聚焦到这里，用方向键滚动
          */}
          <div className="stage-side" tabIndex={0} role="group" aria-label="订单和师傅的标准卡，可以滚动查看">
            <section className="clipboard" aria-label="订单" data-order>
              <div className="clipboard-paper">
                <h2 className="clipboard-title">订单</h2>
                <ul className="space-y-1 text-sm font-medium">
                  {level.order.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            </section>

            <Card title="师傅的标准卡">
              <ol className="list-decimal space-y-1 p-3 pl-7 text-sm font-medium">
                {level.manual.standard.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ol>
              <p className="border-t-2 border-dashed border-axis p-3 text-xs text-ink-2">你看到的是传感器读数。师傅用精密量具量的是真实尺寸。</p>
              <div className="border-t-2 border-dashed border-axis p-3 text-xs text-ink-2" aria-hidden>
                <div className="mb-1 font-bold text-ink">怎么看量表</div>
                <div className="gauge-key">
                  <Gauge value={CRACK_LIMIT * 0.55} limit={CRACK_LIMIT} truth={checked ? CRACK_LIMIT * 0.7 : null} />
                </div>
                <ul className="mt-1 space-y-0.5">
                  <li>▼ 指针：传感器的读数</li>
                  <li>┃ 竖线：标准线，右边一段是超标</li>
                  {checked && <li>◇ 菱形：师傅量出的真实尺寸</li>}
                </ul>
              </div>
            </Card>
          </div>

          <div className="stage-main">
            {done && (
              <Card className="p-4">
                <div className="space-y-3 text-sm" data-debrief>
                  <div className="flex items-center gap-4">
                    <p className="flex items-center gap-1.5 text-base font-semibold">
                      <StatusIcon status="good" size={18} />第 {levelNumber(level.id)} 关完成
                    </p>
                    <Stamp text="订单完成" />
                  </div>
                  {level.debrief && (
                    <ul className="list-disc space-y-1 pl-5">
                      {level.debrief.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                  <dl className="space-y-1">
                    {(level.terms ?? []).map((id) =>
                      GLOSSARY[id] ? (
                        <div key={id} className="border-2 border-hairline bg-plane px-2 py-1">
                          <dt className="inline font-bold">{GLOSSARY[id].term}：</dt>
                          <dd className="inline text-ink-2">{GLOSSARY[id].text}</dd>
                        </div>
                      ) : null,
                    )}
                  </dl>
                  <div className="flex flex-wrap gap-2 border-t-2 border-hairline pt-3">
                    {next && (
                      <Button className="btn-big btn-cta" onClick={() => go(`/level/${next.id}`)} data-action="next-level">
                        <Sprite name="ui:play" px={2} />
                        下一关
                      </Button>
                    )}
                    <Button className="btn-big" onClick={() => go('/')}>
                      回到工厂地图
                    </Button>
                    <Button className="btn-big" onClick={again}>
                      重做这一关
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {/* 分拣台：地上黄线框出来的一块，每件零件一张检验卡 */}
            <section className="zone">
              <h2 className="zone-tag">
                分拣台{' '}
                <span className="tabular" data-sorted={sorted}>
                  已分拣 {sorted}/{items.length}
                </span>
              </h2>
              <ul className="bench">
                {items.map((item) => {
                  const choice = choices[item.id];
                  const result = checked ? verdictOf(item, choice) : null;
                  return (
                    <li
                      key={item.id}
                      data-part={item.id}
                      data-picked={choice}
                      data-result={result ? (result.agree ? 'agree' : 'disagree') : undefined}
                      className="bench-part"
                    >
                      <div className="bench-head">
                        <span className="bench-id tabular">零件 {item.id}</span>
                        {choice && (
                          <span className="bench-to" aria-hidden>
                            → {BIN_NAME[choice]}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5">
                        <PixelPart truth={checked ? (item.label ?? null) : null} px={4} />
                        <dl className="tabular min-w-0 flex-1 text-xs">
                          {level.manual!.show.map((reading) => (
                            <div key={reading} className="flex flex-wrap justify-between gap-x-2">
                              <dt className="text-ink-2">{readingName(reading, specs)}</dt>
                              <dd className="font-bold">
                                {formatValue(reading, item.raw[reading] ?? null, specs)}
                                {checked && item.truth?.[reading] !== undefined && (
                                  <span className="font-normal text-ink-2">（真实 {item.truth[reading].toFixed((specOf(reading, specs).digits ?? 2) + 1)}）</span>
                                )}
                              </dd>
                              {LIMITS[reading] !== undefined && typeof item.raw[reading] === 'number' && (
                                <dd className="w-full">
                                  <Gauge value={item.raw[reading] as number} limit={LIMITS[reading]} truth={checked ? (item.truth?.[reading] ?? null) : null} />
                                </dd>
                              )}
                            </div>
                          ))}
                        </dl>
                      </div>
                      <div className="bench-picks" role="group" aria-label={`零件 ${item.id} 放进哪个箱子`}>
                        {(['ship', 'scrap'] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => choose(item.id, c)}
                            aria-pressed={choice === c}
                            disabled={checked || session.phase !== 'build'}
                            data-choice={c}
                            className="pick"
                          >
                            <Sprite name={`bin:${c}`} px={1.5} />
                            {BIN_NAME[c]}
                          </button>
                        ))}
                      </div>
                      {result && (
                        <p className="flex items-start gap-1 text-xs" data-agree={result.agree}>
                          <StatusIcon status={result.agree ? (result.boundary ? 'info' : 'good') : 'bad'} size={12} />
                          <span>
                            师傅的标准：{item.label === 1 ? '缺陷' : '合格'}。{result.text}
                          </span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        </div>
      </main>

      {/* 控制台：师傅说的话、对照和完成，右边是两只箱子。写在场景后面：先分拣，再对照 */}
      <section className="hud" aria-label="控制台">
        <Master talking={talking} />

        <div className="hud-talk">
          <p className="speech speech-left" role="status" data-status={checked && disagree.length > 0 ? 'warn' : 'info'} data-disagree={checked ? disagree.length : undefined}>
            <StatusIcon status={done || (checked && disagree.length === 0) ? 'good' : 'info'} />
            <span>
              <Typed key={said} text={said} />
            </span>
          </p>
          <div className="hud-actions">
            {!checked ? (
              <Button className={`btn-big ${allSorted ? 'btn-cta' : ''}`} onClick={check} disabled={!allSorted || session.phase !== 'build'} data-action="check">
                <Sprite name="ui:stamp" px={2} />
                对照师傅的标准卡
              </Button>
            ) : (
              !done && (
                <Button
                  className="btn-big btn-cta"
                  onClick={() => {
                    play('pass');
                    s.finishManual();
                  }}
                  data-action="finish"
                >
                  <Sprite name="ui:check" px={2} />
                  完成
                </Button>
              )
            )}
          </div>
        </div>

        {/* 两只箱子：零件分到哪只，就落进哪只。只是看的，分拣用的是每件零件下面的按钮 */}
        <div className="hud-crates" aria-hidden data-bench-bins>
          {(['ship', 'scrap'] as const).map((c) => {
            const inside = items.filter((item) => choices[item.id] === c);
            return (
              <div key={c} className={`crate crate-${c}`} data-bin={c}>
                <div className="crate-label">
                  <Sprite name={`bin:${c}`} px={2} />
                  <h4>
                    {BIN_NAME[c]} <span className="tabular">{inside.length} 件</span>
                  </h4>
                </div>
                <div className="crate-well">
                  <ul className="crate-parts">
                    {inside.map((item) => (
                      <li key={item.id}>
                        <PixelPart truth={checked ? (item.label ?? null) : null} px={2} />
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {session.phase === 'intro' && (
        <Briefing
          title={`第 ${levelNumber(level.id)} 关 ${level.title}`}
          intro={['你是这座工厂新来的智能化工程师。第一张订单已经到了。']}
          order={level.order}
          onStart={s.begin}
        />
      )}

      {hints && (
        <Dialog
          open
          wide
          title="提示"
          onClose={() => setHints(false)}
          aside={<Master talking={false} px={3} />}
          footer={
            <Button variant="primary" onClick={() => setHints(false)}>
              知道了
            </Button>
          }
        >
          <ol className="list-decimal space-y-1 pl-5">
            {level.hints.map((hint, i) => (
              <li key={i}>{hint}</li>
            ))}
          </ol>
        </Dialog>
      )}
    </div>
  );
}
