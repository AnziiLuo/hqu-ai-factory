import { useMemo, type ReactNode } from 'react';
import {
  attemptsLeft,
  batchByKey,
  cherryPickForLevel,
  cherryPickGap,
  CHERRY_PICK_SETUP,
  constraintValue,
  judge,
  metricValue,
  presetLine,
  relaxedRules,
  runLine,
  walk,
  type Constraint,
  type Grade,
  type Level,
  type LevelBatches,
  type LineNode,
  type RatingDim,
  type RunResult,
  type SessionState,
  type Violation,
} from '../../core';
import { Medal, Stamp } from '../art/icons';
import { PixelMedal } from '../art/pixel';
import { GLOSSARY, levelNumber } from '../content';
import { Button, Dialog, StatusIcon } from '../ui/kit';
import { batchName } from './task';

export const CONSTRAINT_TEXT: Record<string, { name: string; unit: string }> = {
  maxMissed: { name: '漏放', unit: '件' },
  maxFalseAlarm: { name: '错杀', unit: '件' },
  maxErrors: { name: '判错', unit: '件' },
  maxReview: { name: '送复核', unit: '件' },
  maxTotalCost: { name: '总成本', unit: '' },
};

/** 约束清单：每一条的实际值和上限，达标与否用图标加文字表示 */
export function ConstraintList({
  constraints,
  result,
  violations,
}: {
  constraints: Constraint[];
  result: RunResult;
  violations?: Violation[];
}) {
  return (
    <ul className="space-y-0.5 text-sm" data-constraints>
      {constraints.map((c) => {
        const text = CONSTRAINT_TEXT[c.type] ?? { name: c.type, unit: '' };
        const value = constraintValue(c.type, result);
        const bad = violations ? violations.some((v) => v.type === c.type) : !(value <= c.value);
        return (
          <li key={c.type} className="flex items-center gap-1.5" data-ok={!bad}>
            <StatusIcon status={bad ? 'bad' : 'good'} />
            <span className={bad ? 'font-semibold' : ''}>
              {text.name}{' '}
              <span className="tabular">
                {value}
                {text.unit}
              </span>
            </span>
            <span className="tabular text-ink-2">
              （最多 {c.value}
              {text.unit}）{bad ? '超出' : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const GRADE_TEXT: Record<Grade, string> = { pass: '达标', good: '良好', excellent: '优秀' };
const DIM_TEXT: Record<RatingDim, string> = { quality: '质量', cost: '成本', simplicity: '简洁度' };
const METRIC_TEXT: Record<string, string> = {
  errors: '判错件数',
  elementCost: '传感器花费',
  totalCost: '总成本',
  elementCount: '元件数',
};

export function GradeBadge({
  grade,
  large = false,
  pixel = false,
}: {
  grade: Grade;
  large?: boolean;
  /** 像素画面里用像素画的奖章 */
  pixel?: boolean;
}) {
  // 三档是铜、银、金三种奖章，章面上的星星（像素奖章是横杠）个数也不同，旁边还有文字：不只靠颜色
  return (
    <span className="inline-flex items-center gap-1 font-medium">
      {pixel ? (
        <PixelMedal grade={grade} px={large ? 3 : 2} className={large ? 'rf-pop' : ''} />
      ) : (
        <Medal grade={grade} size={large ? 30 : 18} pop={large} />
      )}
      {GRADE_TEXT[grade]}
    </span>
  );
}

export function RatingTable({
  level,
  rating,
  result,
}: {
  level: Level;
  rating: Partial<Record<RatingDim, Grade>>;
  result: RunResult | null;
}) {
  const dims = (['quality', 'cost', 'simplicity'] as RatingDim[]).filter(
    (d) => level.rating?.[d] && rating[d],
  );
  if (dims.length === 0) return null;
  return (
    <table className="tabular w-full text-sm" data-rating>
      <thead>
        <tr className="text-left text-xs text-ink-2">
          <th className="py-0.5 font-normal">评级</th>
          <th className="py-0.5 font-normal">你的方案</th>
          <th className="py-0.5 font-normal">良好</th>
          <th className="py-0.5 font-normal">优秀</th>
          <th className="py-0.5 font-normal">结果</th>
        </tr>
      </thead>
      <tbody>
        {dims.map((dim) => {
          const target = level.rating![dim]!;
          return (
            <tr key={dim} className="border-t border-hairline">
              <th scope="row" className="py-1 text-left font-medium">
                {DIM_TEXT[dim]}
                <span className="block text-xs font-normal text-ink-2">
                  {METRIC_TEXT[target.metric] ?? target.metric}
                </span>
              </th>
              <td className="py-1">{result ? metricValue(target.metric, result) : '—'}</td>
              <td className="py-1 text-ink-2">≤ {target.good}</td>
              <td className="py-1 text-ink-2">≤ {target.excellent}</td>
              <td className="py-1" data-grade={rating[dim]}>
                <GradeBadge grade={rating[dim]!} large pixel />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- 下注 ----------

function rangeText(range: [number, number | null]): string {
  const [lo, hi] = range;
  if (hi === null) return `${lo} 件以上`;
  return lo === hi ? `${lo} 件` : `${lo}—${hi} 件`;
}

export function BetDialog({
  level,
  session,
  onPick,
  onCancel,
  onConfirm,
}: {
  level: Level;
  session: SessionState;
  onPick(choice: number): void;
  onCancel(): void;
  onConfirm(): void;
}) {
  const left = attemptsLeft(level, session);
  const what = level.bet?.metric === 'errors' ? '判错' : '漏放';
  return (
    <Dialog
      open
      title="送检验收"
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>再调一调</Button>
          <Button
            variant="primary"
            onClick={onConfirm}
            disabled={!!level.bet && session.betChoice === null}
            data-action="confirm-submit"
          >
            送检
          </Button>
        </>
      }
    >
      <p>验收批是一批没有见过的零件。送检之后才知道结果。</p>
      {left !== null && (
        <p className="mt-1.5 rounded bg-sunken px-2 py-1.5">
          这个验收批还能送检 <strong className="tabular">{left}</strong>{' '}
          次。次数用完还没通过，就换一批新的验收批，并记一次交付延期。
        </p>
      )}
      {level.bet && (
        <fieldset className="mt-3">
          <legend className="font-medium">送检之前先估一下：验收批会{what}几件？</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {level.bet.ranges.map((range, i) => (
              <label
                key={i}
                className={`cursor-pointer rounded-md border px-3 py-1.5 ${session.betChoice === i ? 'border-accent bg-accent-soft ring-2 ring-accent' : 'border-axis bg-surface'}`}
              >
                <input
                  type="radio"
                  name="bet"
                  className="sr-only"
                  checked={session.betChoice === i}
                  onChange={() => onPick(i)}
                  data-bet={i}
                />
                {rangeText(range)}
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink-2">估中了，工程师信誉加一。信誉不影响通关。</p>
        </fieldset>
      )}
    </Dialog>
  );
}

// ---------- 验收结果 ----------

export function VerdictDialog({
  level,
  session,
  result,
  haltText,
  hidden,
  onReveal,
  onContinue,
  speaker,
}: {
  level: Level;
  session: SessionState;
  result: RunResult;
  haltText: string | null;
  /** 教师模式下先不显示结果 */
  hidden: boolean;
  onReveal(): void;
  onContinue(): void;
  /** 谁在宣布结果：画在正文左边的头像。不传就只有文字 */
  speaker?: ReactNode;
}) {
  const verdict = session.verdict!;
  const left = attemptsLeft(level, session);
  const passed = verdict.status === 'pass';

  if (hidden) {
    return (
      <Dialog
        open
        title="验收结果已经出来了"
        footer={
          <Button variant="primary" onClick={onReveal}>
            揭晓结果
          </Button>
        }
      >
        <p>先请大家猜一猜：这条生产线能通过验收吗？</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      wide={!!speaker}
      aside={speaker}
      title={passed ? '验收通过' : verdict.status === 'halted' ? '生产线停下了' : '验收没有通过'}
      footer={
        <Button variant="primary" onClick={onContinue} data-action="continue">
          {passed ? '继续' : '回去修改'}
        </Button>
      }
    >
      <div data-verdict={verdict.status}>
        {verdict.status !== 'halted' && (
          <div className="float-right ml-3">
            <Stamp
              text={passed ? '验收通过' : '退回'}
              tone={passed ? 'var(--color-good-text)' : 'var(--color-stamp)'}
            />
          </div>
        )}
        {verdict.status === 'halted' ? (
          <>
            <p className="flex items-start gap-1.5">
              <StatusIcon status="bad" />
              <span>{haltText ?? '生产线无法运行。'}</span>
            </p>
            <p className="mt-2 text-ink-2">
              生产线没有运行，验收批没有透露任何信息，所以这次送检不计入次数。
            </p>
          </>
        ) : (
          <>
            <p className="mb-1.5 text-ink-2">验收批 {result.summary.n} 件，结果如下：</p>
            <ConstraintList constraints={level.pass} result={result} violations={verdict.violations} />
          </>
        )}

        {session.betWon !== null && (
          <p className="mt-2 flex items-center gap-1.5">
            <StatusIcon status={session.betWon ? 'good' : 'info'} />
            {session.betWon ? '你估中了，工程师信誉加一。' : '这次没有估中。'}
          </p>
        )}

        {verdict.status === 'fail' &&
          (session.rotated ? (
            <p className="mt-2 rounded bg-warning-soft px-2 py-1.5">
              <StatusIcon status="warn" />{' '}
              这个验收批的送检次数用完了。已经换了一批新的验收批，记一次交付延期（累计 {session.delays} 次）。
            </p>
          ) : (
            left !== null && (
              <p className="mt-2 text-ink-2">
                这个验收批还能送检 <strong className="tabular">{left}</strong>{' '}
                次。先在抽检批上把方案调好，再送检。
              </p>
            )
          ))}
      </div>
    </Dialog>
  );
}

// ---------- 讲解与评级 ----------

export function DebriefPanel({
  level,
  rating,
  result,
  delays,
  note,
  onNote,
  blueprintCode,
  onCopy,
  copied,
  nextId,
  onNext,
  onMap,
  onReplay,
}: {
  level: Level;
  rating: Partial<Record<RatingDim, Grade>>;
  result: RunResult | null;
  delays: number;
  /** null 表示没有蓝图可以写说明（教师模式、手动分拣关） */
  note: string | null;
  onNote(text: string): void;
  blueprintCode: string | null;
  onCopy(): void;
  copied: boolean;
  nextId: string | null;
  onNext(): void;
  onMap(): void;
  onReplay(): void;
}) {
  return (
    <div className="space-y-3 text-sm" data-debrief>
      <div className="flex items-center gap-4">
        <p className="flex items-center gap-1.5 text-base font-semibold">
          <StatusIcon status="good" size={18} />第 {levelNumber(level.id)} 关完成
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
                <div key={id} className="rounded border border-hairline bg-plane px-2 py-1">
                  <dt className="inline font-medium">{GLOSSARY[id].term}：</dt>
                  <dd className="inline text-ink-2">{GLOSSARY[id].text}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </section>
      )}

      {level.rating && Object.keys(rating).length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">三项评级</h3>
          <RatingTable level={level} rating={rating} result={result} />
          <p className="mt-1 text-xs text-ink-2">
            三项各自对照参考线，不合成一个总分。想把某一项做到优秀，可以回去重做。
            {delays > 0 ? ` 本关交付延期 ${delays} 次。` : ''}
          </p>
        </section>
      )}

      {note !== null && (
        <section>
          <label htmlFor="handover" className="mb-1 block font-semibold">
            交接说明（选填）
          </label>
          <textarea
            id="handover"
            rows={2}
            maxLength={300}
            value={note}
            onChange={(e) => onNote(e.target.value)}
            placeholder="用一句话说明：你用了哪些读数，为什么这样搭。"
            className="w-full rounded border border-axis bg-surface px-2 py-1"
          />
        </section>
      )}

      {blueprintCode && (
        <section>
          <h3 className="mb-1 font-semibold">蓝图码</h3>
          <p className="mb-1 text-xs text-ink-2">
            把它发给同学，对方在这一关点“载入蓝图”就能运行你的生产线。
          </p>
          <div className="flex items-start gap-2">
            <code
              className="min-w-0 flex-1 break-all rounded border border-hairline bg-plane px-2 py-1 text-xs"
              data-blueprint-code
            >
              {blueprintCode}
            </code>
            <Button small onClick={onCopy}>
              {copied ? '已复制' : '复制'}
            </Button>
          </div>
        </section>
      )}

      <div className="flex flex-wrap gap-2 border-t border-hairline pt-3">
        {nextId && (
          <Button variant="primary" onClick={onNext} data-action="next-level">
            下一关
          </Button>
        )}
        <Button onClick={onMap}>回到工厂地图</Button>
        <Button onClick={onReplay}>重做这一关</Button>
      </div>
    </div>
  );
}

// ---------- 对照线 ----------

/** 对照线在某个批次上的结果，和学生的生产线并排 */
export function Baselines({
  level,
  batches,
  viewKey,
  poolIndex,
  mine,
  carried,
}: {
  level: Level;
  batches: LevelBatches;
  viewKey: string;
  poolIndex: number;
  mine: RunResult | null;
  /** 沿用的蓝图：关卡编号 → 生产线 */
  carried(levelId: string): LineNode | null;
}) {
  const rows = useMemo(() => {
    const batch = batchByKey(batches, viewKey, poolIndex);
    if (!batch) return [];
    const rules = relaxedRules(level);
    return level.baselines.flatMap((b) => {
      let root: LineNode | null = null;
      if (b.line) root = presetLine(level, batches, b.line, false, rules).root;
      else if (b.carryFrom) root = carried(b.carryFrom);
      if (!root) return [];
      // 对照线里的元件可能不在这一关的元件栏里（例如上一关的线），所以只看它的结果
      const allowed = walk(root).every((v) => level.palette.some((e) => e.type === v.node.type));
      if (!allowed) return [];
      const result = runLine(rules, root, batch);
      return result.status === 'ok' ? [{ label: b.label, result }] : [];
    });
  }, [level, batches, viewKey, poolIndex, carried]);

  if (rows.length === 0) return null;
  const all = mine && mine.status === 'ok' ? [{ label: '现在的生产线', result: mine }, ...rows] : rows;
  return (
    <table className="tabular w-full text-xs" data-baselines>
      <caption className="mb-1 text-left text-ink-2">和对照线比一比（{batchName(level, viewKey)}）</caption>
      <thead>
        <tr className="text-left text-ink-2">
          <th className="py-0.5 font-normal">方案</th>
          <th className="py-0.5 font-normal">漏放</th>
          <th className="py-0.5 font-normal">错杀</th>
          <th className="py-0.5 font-normal">达标</th>
        </tr>
      </thead>
      <tbody>
        {all.map((row) => {
          const ok = judge(level, row.result).status === 'pass';
          return (
            <tr key={row.label} className="border-t border-hairline">
              <td className="py-0.5">{row.label}</td>
              <td className="py-0.5">{row.result.summary.fn} 件</td>
              <td className="py-0.5">{row.result.summary.fp} 件</td>
              <td className="py-0.5">
                <StatusIcon status={ok ? 'good' : 'bad'} /> {ok ? '是' : '否'}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- 第 7 关的演示 ----------

export function CherryPickDialog({
  level,
  batches,
  onDone,
}: {
  level: Level;
  batches: LevelBatches;
  onDone(): void;
}) {
  const result = useMemo(() => cherryPickForLevel(level, batches), [level, batches]);
  if (!result) return null;
  const picked = result.onPicking[result.best];
  const sorted = result.onPicking.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const gap = cherryPickGap(result);
  const limit = level.pass.find((c) => c.type === 'maxErrors')?.value;
  return (
    <Dialog
      open
      wide
      title="如果反复送检，挑最好的一次"
      footer={
        <Button variant="primary" onClick={onDone} data-action="demo-done">
          明白了，开始
        </Button>
      }
    >
      <div data-cherry>
        <p>
          机器人替你做了一个实验：把同样的学习机训练了 {result.onPicking.length}{' '}
          次，每次只随机抽一半试产零件来学（精细度
          {CHERRY_PICK_SETUP.depth}），然后把这 {result.onPicking.length} 个方案全都拿到同一个验收批上送检。
        </p>
        <p className="mt-2">
          {result.onPicking.length} 个方案在这个验收批上判错 {sorted[0]}—{sorted[sorted.length - 1]}{' '}
          件，中间水平是 {median} 件。挑出成绩最好的那一个：
        </p>
        <table className="tabular mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-2">
              <th className="py-0.5 font-normal">批次（每批 {result.pickingSize} 件）</th>
              <th className="py-0.5 font-normal">挑出的方案判错</th>
              {limit !== undefined && <th className="py-0.5 font-normal">达标（最多 {limit} 件）</th>}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-hairline">
              <td className="py-1">被反复送检的验收批</td>
              <td className="py-1 font-semibold">{picked} 件</td>
              {limit !== undefined && (
                <td className="py-1">
                  <StatusIcon status={picked <= limit ? 'good' : 'bad'} /> {picked <= limit ? '是' : '否'}
                </td>
              )}
            </tr>
            {result.bestOnFresh.map((errors, i) => (
              <tr key={i} className="border-t border-hairline">
                <td className="py-1">没见过的新批次 {i + 1}</td>
                <td className="py-1 font-semibold">{errors} 件</td>
                {limit !== undefined && (
                  <td className="py-1">
                    <StatusIcon status={errors <= limit ? 'good' : 'bad'} /> {errors <= limit ? '是' : '否'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2">
          同一个方案，换一批零件就多错了约 {gap.toFixed(1)}{' '}
          件。它并没有比别的方案学得更好，只是碰巧适合被拿来挑选的那一批。
        </p>
        <p className="mt-2 rounded bg-sunken px-2 py-1.5">
          所以从这一关起，每个验收批只能送检 {level.data.testAttempts}{' '}
          次。调整方案请用抽检批，它可以无限次运行。
        </p>
      </div>
    </Dialog>
  );
}
