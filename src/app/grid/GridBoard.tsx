import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { cellAt, MOVES, xyOf, type Cell, type GridMap, type Move } from '../../core';
import { Sprite, SpriteArt, spriteLayers } from '../art/pixel';

/**
 * 物流区的地面，画成像素的仓库：水泥地砖、货架、油污、路障、充电桩、禁行区，AGV 是一辆驮着木箱的小车。
 * 每个格子是一个方块：可以点的时候是按钮（方向键在格子之间移动焦点，回车或空格等于点一下），
 * 不能点的时候只是一张图，另有一句文字说明。
 * 按钮的名称是一句完整的话（第几行第几列、是什么、探查过没有），只给读屏软件；
 * 格子里看得见的字和数字是它的简写，对读屏软件隐藏，免得念两遍。
 * 格子的种类不只靠颜色区分：每种格子的图案不一样，起点、终点、充电桩、禁行区另有一个字，探查过的格子里有数字。
 * 地面保持上北下南、不斜着画：方向键和箭头要和画面对得上。
 */

export type CellMark =
  /** 已经探查过 */
  | 'explored'
  /** 已经发现、还没探查（当一回芯片时发亮的格子） */
  | 'frontier';

export interface BoardProps {
  /** 当前的地图，学生摆的障碍已经在里面 */
  map: GridMap;
  /** 学生摆的障碍 */
  walls: ReadonlySet<Cell>;
  /** 学生倒的油污 */
  oils?: ReadonlySet<Cell>;
  marks: ReadonlyMap<Cell, CellMark>;
  /** 格子里显示的数字 */
  numbers: ReadonlyMap<Cell, number>;
  /** AGV 走过的路，画成一条线 */
  path: readonly Cell[];
  /** AGV 现在在哪一格 */
  agv: Cell | null;
  /** 学徒在每一格最想走的方向 */
  arrows?: ReadonlyMap<Cell, Move>;
  /** 打滑的格子；通关之后才告诉学生 */
  slick?: ReadonlySet<Cell>;
  /** 充电桩所在的格子 */
  charger?: ReadonlySet<Cell>;
  /** 禁行区的格子；fenced 表示装了护栏，这些格子开不进去 */
  zone?: ReadonlySet<Cell>;
  fenced?: boolean;
  /** 正在查看的格子 */
  selected?: Cell | null;
  /** 能点的时候，整块地面的说明 */
  interactiveLabel?: string;
  /** 刚才点错的格子 */
  wrong?: Cell | null;
  /** 格子能不能点 */
  onCell?: (cell: Cell) => void;
  /** 不能点时，这张图的文字说明 */
  summary: string;
  /** 数字是什么意思，写进每个格子的名称里 */
  numberMeaning: (n: number) => string;
  /** “已发现、待探查”的格子上的数字另有含义时写在这里；不写就和别的格子一样 */
  frontierMeaning?: (n: number) => string;
}

/** 箭头的图是朝上的，别的方向转过去 */
const TURN: Record<Move, string> = { U: '', R: 'rotate-90', D: 'rotate-180', L: '-rotate-90' };

function cellName(props: BoardProps, cell: Cell): string {
  const { map, walls, marks, numbers } = props;
  const { x, y } = xyOf(map, cell);
  const inZone = props.zone?.has(cell) ?? false;
  const kind =
    cell === map.start
      ? '起点'
      : cell === map.goal
        ? '终点，装配线'
        : inZone
          ? props.fenced
            ? '禁行区，装了护栏，开不进去'
            : '禁行区'
          : props.charger?.has(cell)
            ? '充电桩'
            : walls.has(cell)
              ? '你摆的障碍'
              : map.terrain[cell] === 'wall'
                ? '货架'
                : props.oils?.has(cell)
                  ? '你倒的油污'
                  : map.terrain[cell] === 'oil'
                    ? '油污'
                    : '空地';
  const mark = marks.get(cell);
  const n = numbers.get(cell);
  const parts = [`第 ${y + 1} 行第 ${x + 1} 列`, kind];
  if (mark === 'explored') parts.push('已探查');
  if (mark === 'frontier') parts.push('已发现，待探查');
  if (n !== undefined) parts.push(mark === 'frontier' && props.frontierMeaning ? props.frontierMeaning(n) : props.numberMeaning(n));
  const arrow = props.arrows?.get(cell);
  if (arrow) parts.push(`箭头向${MOVES.find((m) => m.move === arrow)!.name}`);
  // 只有学徒试跑的玩法才传 arrows；能开进去的格子（终点除外）都可能有箭头
  else if (props.arrows && cell !== map.goal && map.terrain[cell] !== 'wall') parts.push('还没有箭头');
  if (props.slick?.has(cell)) parts.push('地面打滑');
  if (props.agv === cell) parts.push('AGV 在这里');
  return parts.join('，');
}

/** 一格地面由哪几张图叠成：写在前面的盖在上面 */
function tileLayers(kind: string, explored: boolean, fenced: boolean, oil: boolean): string[] {
  if (kind === 'zone') return fenced ? ['lg:fence', 'lg:zone'] : ['lg:zone'];
  if (kind === 'wall') return ['lg:shelf'];
  const base = explored ? 'lg:explored' : 'lg:floor';
  if (kind === 'start') return ['lg:start', base];
  if (kind === 'goal') return ['lg:goal', base];
  if (kind === 'charger') return ['lg:charger', base];
  if (kind === 'block') return ['lg:block', base];
  return oil ? ['lg:oil', base] : [base];
}

export function GridBoard(props: BoardProps) {
  const { map, walls, oils, marks, numbers, path, agv, wrong, onCell, summary, arrows, slick, selected, charger, zone, fenced } = props;
  const [focus, setFocus] = useState<Cell>(map.start);
  const interactive = !!onCell;
  const cells = map.terrain.map((_, cell) => cell);
  const focusCell = focus < cells.length ? focus : map.start;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };
    const d = delta[event.key];
    if (!d || !interactive) return;
    const { x, y } = xyOf(map, focusCell);
    const next = cellAt(map, x + d[0], y + d[1]);
    event.preventDefault();
    if (next === null) return;
    setFocus(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus();
  };

  const center = (cell: Cell) => {
    const { x, y } = xyOf(map, cell);
    return `${x + 0.5},${y + 0.5}`;
  };
  const agvAt = agv !== null ? xyOf(map, agv) : null;

  return (
    // 一格地面是 16 个像素格，一个像素格在屏幕上是四分之一 rem；放不下时整块一起缩小
    <div className="board" style={{ width: `min(100%, calc(${map.width * 4}rem + 2 * var(--px)))` }} data-board data-interactive={interactive}>
      <div className="relative" style={{ aspectRatio: `${map.width} / ${map.height}` }}>
        <div
          className="board-grid"
          style={{ gridTemplateColumns: `repeat(${map.width}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${map.height}, minmax(0, 1fr))` }}
          role={interactive ? 'group' : 'img'}
          aria-label={interactive ? (props.interactiveLabel ?? '物流区地面。用方向键在格子之间移动，按回车选中。') : summary}
          onKeyDown={onKeyDown}
        >
          {cells.map((cell) => {
            const terrain = map.terrain[cell];
            const mine = walls.has(cell);
            const mark = marks.get(cell);
            const n = numbers.get(cell);
            const isStart = cell === map.start;
            const isGoal = cell === map.goal;
            const inZone = zone?.has(cell) ?? false;
            const isCharger = charger?.has(cell) ?? false;
            const spilled = oils?.has(cell) ?? false;
            const kind = isStart ? 'start' : isGoal ? 'goal' : inZone ? 'zone' : isCharger ? 'charger' : mine ? 'block' : spilled ? 'spill' : terrain;
            const arrow = arrows?.get(cell);
            const ring = selected === cell ? 'selected' : wrong === cell ? 'wrong' : mark === 'frontier' ? 'frontier' : undefined;
            const style = spriteLayers(tileLayers(kind, mark === 'explored', !!fenced, terrain === 'oil' || spilled));
            const content = (
              <>
                {isStart && (
                  <span aria-hidden className="tile-tag">
                    起
                  </span>
                )}
                {isGoal && (
                  <span aria-hidden className="tile-tag is-goal">
                    终
                  </span>
                )}
                {isCharger && (
                  <span aria-hidden className="tile-tag is-charger">
                    充
                  </span>
                )}
                {inZone && (
                  <span aria-hidden className={`tile-tag ${fenced ? 'is-goal' : 'is-zone'}`}>
                    {fenced ? '栏' : '禁'}
                  </span>
                )}
                {(terrain === 'oil' || spilled) && !mine && !slick?.has(cell) && (
                  <span aria-hidden className="tile-tag is-oil at-right">
                    油
                  </span>
                )}
                {slick?.has(cell) && (
                  <span aria-hidden className="tile-tag is-slick at-right">
                    滑
                  </span>
                )}
                {arrow && <Sprite name="lg:arrow" px={3} className={`tile-arrow ${TURN[arrow]}`} />}
                {n !== undefined && !mine && terrain !== 'wall' && (
                  <span aria-hidden className="tile-num tabular">
                    {n}
                  </span>
                )}
              </>
            );
            const data = {
              'data-cell': cell,
              'data-kind': kind,
              'data-mark': mark ?? 'none',
              'data-number': n,
              'data-arrow': arrow ?? 'none',
              'data-slick': slick?.has(cell) ? 'yes' : undefined,
              'data-zone': inZone ? (fenced ? 'fenced' : 'open') : undefined,
              'data-ring': ring,
            } as const;
            return interactive ? (
              <button key={cell} type="button" {...data} tabIndex={cell === focusCell ? 0 : -1} onFocus={() => setFocus(cell)} onClick={() => onCell(cell)} className="tile" style={style}>
                <span className="sr-only">{cellName(props, cell)}</span>
                {content}
              </button>
            ) : (
              <div key={cell} {...data} className="tile" style={style} aria-hidden>
                {content}
              </div>
            );
          })}
        </div>

        {/* 路线和 AGV 画在格子上面，不挡点击。路线是一串橙色的小方块 */}
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${map.width} ${map.height}`} aria-hidden data-route={path.length}>
          {path.length > 1 &&
            [
              { stroke: '#1a1c2c', width: 0.2, dash: '0.2 0.14', offset: 0.04 },
              { stroke: '#ef7d57', width: 0.12, dash: '0.12 0.22', offset: 0 },
            ].map((line) => (
              <polyline
                key={line.stroke}
                points={path.map(center).join(' ')}
                fill="none"
                stroke={line.stroke}
                strokeWidth={line.width}
                strokeLinejoin="miter"
                strokeDasharray={line.dash}
                strokeDashoffset={line.offset}
                shapeRendering="crispEdges"
              />
            ))}
          {agvAt && (
            <g data-agv={agv}>
              <SpriteArt name="ws:logistics" scale={1 / 16} x={agvAt.x} y={agvAt.y} />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

/** 图例里的一小块地面 */
function Swatch({ layers, children }: { layers: string[]; children?: ReactNode }) {
  return (
    <span aria-hidden className="tile-swatch" style={spriteLayers(layers)}>
      {children}
    </span>
  );
}

/** 图例：把地面上各种记号的意思列出来 */
export function BoardLegend({
  oil,
  numbers,
  blocks,
  spills = false,
  explored = true,
  listed = false,
  arrows = false,
  slick = false,
  charger = false,
  zone = null,
}: {
  oil: boolean;
  numbers: string | null;
  blocks: boolean;
  /** 这张订单上学生能不能自己倒油污 */
  spills?: boolean;
  explored?: boolean;
  /** 有没有“在待探查名单里”的格子 */
  listed?: boolean;
  arrows?: boolean;
  slick?: boolean;
  charger?: boolean;
  /** 有禁行区时：装没装护栏 */
  zone?: 'open' | 'fenced' | null;
}) {
  return (
    <ul className="board-legend" aria-label="图例">
      <li>
        <Swatch layers={['lg:shelf']} /> 货架
      </li>
      {charger && (
        <li>
          <Swatch layers={['lg:charger', 'lg:floor']} /> 充电桩
        </li>
      )}
      {zone && (
        <li>
          <Swatch layers={zone === 'fenced' ? ['lg:fence', 'lg:zone'] : ['lg:zone']} />
          {zone === 'fenced' ? '禁行区（装了护栏，开不进去）' : '禁行区'}
        </li>
      )}
      {oil && (
        <li>
          <Swatch layers={['lg:oil', 'lg:floor']} /> {spills ? '油污（你倒的）' : '油污'}
        </li>
      )}
      {blocks && (
        <li>
          <Swatch layers={['lg:block', 'lg:floor']} /> 你摆的障碍
        </li>
      )}
      {explored && (
        <li>
          <Swatch layers={['lg:explored']} /> 探查过的格子
        </li>
      )}
      {listed && (
        <li>
          <span aria-hidden className="tile-swatch is-listed" style={spriteLayers(['lg:floor'])} /> 虚线框：在待探查名单里
        </li>
      )}
      {arrows && (
        <li>
          <Swatch layers={['lg:floor']}>
            <Sprite name="lg:arrow" px={1} className="rotate-90" />
          </Swatch>{' '}
          学徒最想走的方向
        </li>
      )}
      {slick && (
        <li>
          <span aria-hidden className="tile-tag is-slick is-inline">
            滑
          </span>{' '}
          地面打滑
        </li>
      )}
      <li>
        <span aria-hidden className="board-legend-route" /> AGV 走的路
      </li>
      {numbers && <li>格子里的数字：{numbers}</li>}
    </ul>
  );
}
