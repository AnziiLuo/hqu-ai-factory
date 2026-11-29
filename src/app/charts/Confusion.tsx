import { accuracy, f1, precision, recall, type ClassificationSummary } from '../../core';
import type { Selection } from '../level/store';

/**
 * 四格表（混淆矩阵）与指标。
 * 每一格都是按钮：点一下，箱子里对应的零件就被标出来，指标可以追溯到具体的零件。
 */

function percent(v: number | null): string {
  return v === null ? '未定义' : `${(v * 100).toFixed(1)}%`;
}

export function Confusion({
  summary,
  selection,
  onSelect,
  hasReview,
}: {
  summary: ClassificationSummary;
  selection: Selection;
  onSelect(selection: Selection): void;
  hasReview: boolean;
}) {
  const c = { tp: summary.tp, fp: summary.fp, tn: summary.tn, fn: summary.fn };
  const cells: { truth: 0 | 1; sink: string; count: number; name: string; term: string; wrong: boolean }[] = [
    { truth: 1, sink: 'scrap', count: c.tp, name: '拦下的坏件', term: '真正例 TP', wrong: false },
    { truth: 1, sink: 'ship', count: c.fn, name: '漏放的坏件', term: '假负例 FN（漏报）', wrong: true },
    { truth: 0, sink: 'scrap', count: c.fp, name: '错杀的好件', term: '假正例 FP（误报）', wrong: true },
    { truth: 0, sink: 'ship', count: c.tn, name: '放行的好件', term: '真负例 TN', wrong: false },
  ];
  const isOn = (truth: 0 | 1, sink: string) => selection?.kind === 'cell' && selection.truth === truth && selection.sink === sink;
  const toggle = (truth: 0 | 1, sink: string) => onSelect(isOn(truth, sink) ? null : { kind: 'cell', truth, sink });
  const p = precision(c);

  return (
    <div className="text-sm">
      <p className="mb-1.5 text-xs text-ink-2">
        正类是“缺陷”。点任意一格，箱子里对应的零件会被标出来。{hasReview && `送去复核的 ${summary.reviewed} 件按真实结果处理，不在表里。`}
      </p>
      <table className="w-full border-separate border-spacing-1 text-center">
        <thead>
          <tr className="text-xs text-ink-2">
            <td />
            <th scope="col" className="font-normal">
              判为缺陷（报废）
            </th>
            <th scope="col" className="font-normal">
              判为合格（发货）
            </th>
          </tr>
        </thead>
        <tbody>
          {[1, 0].map((truth) => (
            <tr key={truth}>
              <th scope="row" className="pr-1 text-right text-xs font-normal text-ink-2">
                实际{truth === 1 ? '缺陷' : '合格'}
              </th>
              {cells
                .filter((cell) => cell.truth === truth)
                .map((cell) => (
                  <td key={cell.sink}>
                    {/* 按钮的名称就是里面的字：件数、工厂里的说法、术语 */}
                    <button
                      type="button"
                      onClick={() => toggle(cell.truth, cell.sink)}
                      aria-pressed={isOn(cell.truth, cell.sink)}
                      data-cell={`${cell.truth}-${cell.sink}`}
                      className={`w-full rounded-md border px-2 py-1.5 ${
                        isOn(cell.truth, cell.sink)
                          ? 'border-accent ring-2 ring-accent'
                          : cell.wrong && cell.count > 0
                            ? 'border-critical'
                            : 'border-hairline'
                      } ${cell.wrong && cell.count > 0 ? 'bg-critical-soft' : 'bg-plane'}`}
                    >
                      <span className="block text-lg font-semibold leading-tight">
                        {cell.count}
                        <span className="sr-only"> 件，</span>
                      </span>
                      <span className="block text-xs">
                        {cell.name}
                        <span className="sr-only">，</span>
                      </span>
                      <span className="block text-[11px] text-ink-2">{cell.term}</span>
                    </button>
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="tabular mt-2 grid grid-cols-[auto_auto_1fr] items-baseline gap-x-3 gap-y-1 text-xs">
        <dt className="font-medium">准确率</dt>
        <dd className="font-semibold">{percent(accuracy(c))}</dd>
        <dd className="text-ink-2">
          ({c.tp} + {c.tn}) ÷ {c.tp + c.tn + c.fp + c.fn}：判对的占多少
        </dd>

        <dt className="font-medium">Precision</dt>
        <dd className="font-semibold">{percent(p)}</dd>
        <dd className="text-ink-2">
          {p === null ? '没有零件被判为缺陷，分母为 0，这个指标没有意义' : `${c.tp} ÷ (${c.tp} + ${c.fp})：报废的零件里真正的坏件占多少`}
        </dd>

        <dt className="font-medium">Recall</dt>
        <dd className="font-semibold">{percent(recall(c))}</dd>
        <dd className="text-ink-2">
          {recall(c) === null ? '这一批里没有坏件，分母为 0' : `${c.tp} ÷ (${c.tp} + ${c.fn})：全部坏件里被拦下的占多少`}
        </dd>

        <dt className="font-medium">F1</dt>
        <dd className="font-semibold">{percent(f1(c))}</dd>
        <dd className="text-ink-2">
          {f1(c) === null ? '分母为 0' : `2×${c.tp} ÷ (2×${c.tp} + ${c.fp} + ${c.fn})：把 Precision 和 Recall 合成一个数`}
        </dd>
      </dl>
    </div>
  );
}
