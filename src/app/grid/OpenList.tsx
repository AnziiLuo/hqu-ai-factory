import {
  CHIP_NAMES,
  OPEN_LIST_NOTES,
  SPENT_ONLY_LIST,
  SPENT_ONLY_NAME,
  xyOf,
  type Cell,
  type ChipType,
  type GridMap,
  type OpenItem,
} from '../../core';

/**
 * 待探查名单：已经发现、还没探查的格子。四种芯片的区别只有一条——名单里先取谁，所以把名单画出来。
 *
 * 箱子一律按放进名单的先后排，不按取的先后排：
 * - 铺开找：排成一队，取队头（最早进来的）。
 * - 走到黑：叠成一摞，取最上面（最晚进来的）。
 * - 直奔目标、两头都算：排开，每只箱子上写着分数，取分数最小的。
 *
 * 回放时标出下一个要取的箱子；学生接手时不标，由学生按规矩自己找。
 * 指着一只箱子，地面上对应的格子亮起来。
 */

/** “走到黑”的一摞最多画几只，再往下的只说还压着几只：它只从最上面取，下面的看不看都一样 */
const STACK_SHOWN = 7;

/** 箱子上写的数：这种芯片取的时候看的那个数。“走到黑”看的是先后，箱子上不写数 */
export function openItemNumber(type: ChipType, item: OpenItem): number | null {
  if (type === 'bfs') return item.d;
  if (type === 'greedy') return item.h;
  if (type === 'astar') return item.g + item.h;
  return null;
}

const where = (map: GridMap, cell: Cell): string => {
  const { x, y } = xyOf(map, cell);
  return `第 ${y + 1} 行第 ${x + 1} 列`;
};

/** 一只箱子写成一句话，给读屏软件 */
function itemText(map: GridMap, type: ChipType, item: OpenItem, spent: boolean): string {
  const at = where(map, item.cell);
  if (spent) return `${at}，已花 ${item.g}`;
  if (type === 'bfs') return `${at}，离起点 ${item.d} 步`;
  if (type === 'greedy') return `${at}，估计还剩 ${item.h}`;
  if (type === 'astar') return `${at}，已花 ${item.g}，估计还剩 ${item.h}，合计 ${item.g + item.h}`;
  return at;
}

export function OpenList({
  map,
  type,
  open,
  picking,
  hot,
  onHot,
  spent = false,
}: {
  map: GridMap;
  type: ChipType;
  /** 内核记下的名单，按取的先后排：第一项是下一个要取的 */
  open: readonly OpenItem[];
  /** 学生正在接手：不标出下一个取谁 */
  picking: boolean;
  /** 正指着哪一格 */
  hot: Cell | null;
  onHot(cell: Cell | null): void;
  /** 自己拼出来的“只看已花”：箱子上只写已花的时间，不写估计 */
  spent?: boolean;
}) {
  const note = spent ? SPENT_ONLY_LIST : OPEN_LIST_NOTES[type];
  const next = open[0]?.cell ?? null;
  // 按放进名单的先后排。“走到黑”的一摞从上往下画，所以最晚进来的排最前
  const arrival = open.slice().sort((a, b) => a.seq - b.seq);
  const stack = type === 'dfs';
  const ordered = stack ? arrival.reverse() : arrival;
  const shown = stack ? ordered.slice(0, STACK_SHOWN) : ordered;
  const buried = ordered.length - shown.length;

  return (
    <section
      className="openlist px-panel"
      aria-label="待探查名单"
      data-open-list={type}
      data-open-count={open.length}
      data-picking={picking ? 'yes' : 'no'}
    >
      <h3 className="openlist-title">
        待探查名单 <span className="tabular">{open.length}</span>
      </h3>
      <p className="openlist-rule">
        {spent ? SPENT_ONLY_NAME : CHIP_NAMES[type]}：{note.shape}。{note.rule}
      </p>
      {open.length === 0 ? (
        <p className="openlist-empty">名单是空的。</p>
      ) : (
        <>
          {!stack && (
            <p className="openlist-end" aria-hidden>
              {type === 'bfs' ? '队头' : '先放进来的'} ↓
            </p>
          )}
          {stack && (
            <p className="openlist-end" aria-hidden>
              最上面 ↓
            </p>
          )}
          <ol className={`ol-crates ${stack ? 'is-stack' : ''}`}>
            {shown.map((item) => {
              const { x, y } = xyOf(map, item.cell);
              const n = openItemNumber(type, item);
              const isNext = !picking && item.cell === next;
              return (
                <li
                  key={item.cell}
                  className={`ol-crate ${isNext ? 'is-next' : ''} ${hot === item.cell ? 'is-hot' : ''}`}
                  data-open-cell={item.cell}
                  data-next={isNext ? 'yes' : undefined}
                  onPointerEnter={() => onHot(item.cell)}
                  onPointerLeave={() => onHot(null)}
                >
                  <span className="sr-only">
                    {itemText(map, type, item, spent)}
                    {isNext ? '。下一个取它' : ''}
                  </span>
                  <span aria-hidden className="crate-at tabular">
                    {y + 1}行{x + 1}列
                  </span>
                  {n !== null && (
                    <span aria-hidden className="crate-num tabular">
                      {type === 'astar' && !spent ? `${item.g}+${item.h}=${n}` : n}
                    </span>
                  )}
                  {isNext && (
                    <span aria-hidden className="crate-flag">
                      取它
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {buried > 0 && <p className="openlist-more">下面还压着 {buried} 只。</p>}
        </>
      )}
      <p className="openlist-key">
        {spent
          ? '箱子上的数：已花的时间。'
          : type === 'bfs'
          ? '箱子上的数：离起点几步。'
          : type === 'greedy'
            ? '箱子上的数：估计离终点还剩几格。'
            : type === 'astar'
              ? '箱子上的数：已花的时间＋估计还剩的时间。'
              : '后放进来的压在上面。'}
      </p>
    </section>
  );
}
