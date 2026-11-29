import type { KeyboardEvent } from 'react';
import { buildingArt, CAMPUS_H, CAMPUS_W, groundArt, LOTS, propArt, type Lot, type PropName } from '../art/campus';
import type { PathSet } from '../art/paint';

/**
 * 厂区全景：一张像素画，地面和楼都在 art/campus 里用程序画好，这里把它们摆上去，
 * 再加上会动的东西（烟、旗子、闪灯、下一张订单的标记）和楼前的牌子。
 * 每个车间一栋楼。一关没过时是灰的、窗户黑着；通关一部分，换上颜色，亮起相应比例的窗户，烟囱冒烟；
 * 全部通关，楼顶插旗。楼前的牌子写着名称和进度，所以状态不只靠颜色表达。
 */

export interface CampusWorkshop {
  id: string;
  name: string;
  /** 通关了几关 */
  done: number;
  total: number;
  /** 读屏软件念的一句话，例如“已运转 3/9 个工位” */
  status: string;
  /** 点了以后去看什么，接在读屏软件念的那句话后面。不写就是“看这个车间的订单” */
  hint?: string;
}

/** 画面上边多留出的几格：楼顶上的标记和旗子要用 */
const TOP = 8;
const K = '#1a1c2c';
const GRASS = '#5fa757';
/** 牌子的大小 */
const PLATE_W = 26;
const PLATE_H = 12;
/** 牌子上的字先按四倍大小排，再缩回去：字号太小时，有的浏览器会把它放大到设置里的最小字号 */
const TEXT = 4;

function Paths({ set, x = 0, y = 0 }: { set: PathSet; x?: number; y?: number }) {
  return (
    <g transform={x || y ? `translate(${x} ${y})` : undefined}>
      {set.paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </g>
  );
}

function Prop({ name, x, y, className }: { name: PropName; x: number; y: number; className?: string }) {
  // 动画改的是 transform，所以位置写在外面一层
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={className}>
        <Paths set={propArt(name)} />
      </g>
    </g>
  );
}

function Building({ lot, frac, complete }: { lot: Lot; frac: number; complete: boolean }) {
  const art = buildingArt(lot.id, frac);
  if (!art) return null;
  const on = frac > 0;
  return (
    <g transform={`translate(${lot.x} ${lot.y})`}>
      <Paths set={art.set} />
      {/* 烟：一团停在口子上，另外三团一团接一团往上飘 */}
      {on && art.smoke && (
        <>
          <Prop name="puff" x={art.smoke[0] - 1} y={art.smoke[1] - 6} />
          {[0, 1, 2].map((i) => (
            <g key={i} transform={`translate(${art.smoke![0] - 2} ${art.smoke![1] - 5})`}>
              <g className="rf-smoke" style={{ animationDelay: `${i * 1.05}s`, opacity: 0 }}>
                <Paths set={propArt('puff')} />
              </g>
            </g>
          ))}
        </>
      )}
      {art.lamp && (
        <>
          <rect x={art.lamp[0] - 1} y={art.lamp[1] - 1} width={4} height={4} fill={K} />
          <rect x={art.lamp[0]} y={art.lamp[1]} width={2} height={2} fill={on ? '#ef7d57' : '#566c86'} className={on ? 'rf-blink' : undefined} />
        </>
      )}
      {/* 全部通关：楼顶插旗 */}
      {complete && (
        <g data-flag={lot.id}>
          <rect x={art.flag[0]} y={art.flag[1] - 12} width={1} height={12} fill={K} />
          <Prop name="flag:a" x={art.flag[0] + 1} y={art.flag[1] - 12} className="rf-frame-a" />
          <Prop name="flag:b" x={art.flag[0] + 1} y={art.flag[1] - 12} className="rf-frame-b" />
        </g>
      )}
    </g>
  );
}

export function Campus({
  workshops,
  suggested,
  onPick,
  bare,
}: {
  workshops: CampusWorkshop[];
  /** 下一张订单在哪个车间：楼顶有一个跳动的标记 */
  suggested?: string | null;
  /** 不传时只是一张图，不能点 */
  onPick?: (id: string) => void;
  /** 不画牌子：标题页上只要一张背景图 */
  bare?: boolean;
}) {
  const byId = new Map(workshops.map((w) => [w.id, w]));
  /** 有车间的那几栋楼。没有对应车间的楼照样画，只是一直灰着，也没有牌子 */
  const known = LOTS.filter((lot) => byId.has(lot.id));

  const activate = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick?.(id);
    }
  };

  return (
    <svg
      viewBox={`0 ${-TOP} ${CAMPUS_W} ${CAMPUS_H + TOP}`}
      className="block h-full w-full select-none"
      shapeRendering="crispEdges"
      role={onPick ? 'group' : 'img'}
      aria-label="厂区全景"
      data-campus
    >
      <g aria-hidden>
        <rect x={0} y={-TOP} width={CAMPUS_W} height={TOP} fill={GRASS} />
        <Paths set={groundArt()} />
        {LOTS.map((lot) => {
          const w = byId.get(lot.id);
          const building = <Building lot={lot} frac={w && w.total > 0 ? w.done / w.total : 0} complete={!!w && w.total > 0 && w.done === w.total} />;
          // 鼠标点楼本身也可以；键盘和读屏软件用楼前的牌子
          return w && onPick ? (
            <g key={lot.id} onClick={() => onPick(lot.id)} className="cursor-pointer" data-lot={lot.id}>
              {building}
            </g>
          ) : (
            <g key={lot.id} data-lot={lot.id}>
              {building}
            </g>
          );
        })}
      </g>

      {/* 牌子：名称和进度。按钮的名称以牌子上看得见的字开头（名称、几分之几），语音操作的人照着牌子喊就能点到 */}
      {!bare &&
        known.map((lot) => {
          const w = byId.get(lot.id)!;
          const cx = Math.round(lot.x + lot.w / 2);
          const px = cx - PLATE_W / 2;
          const py = lot.y + lot.h + 1;
          const complete = w.total > 0 && w.done === w.total;
          const plate = (
            <>
              <rect className="focus-ring" x={0.5} y={0.5} width={PLATE_W - 1} height={PLATE_H - 1} fill="#fbf3dc" stroke={K} strokeWidth={1} />
              <g transform={`translate(${PLATE_W / 2} 0) scale(${1 / TEXT})`}>
                <text y={5.1 * TEXT} textAnchor="middle" fontSize={4.3 * TEXT} fontWeight={800} fill="#0b0b0b">
                  {w.name}
                </text>
                <text y={10 * TEXT} textAnchor="middle" fontSize={3.8 * TEXT} fontWeight={600} fill="#33322f" className="tabular">
                  {complete ? '✓ ' : ''}
                  {w.done}/{w.total}
                </text>
              </g>
            </>
          );
          return (
            <g key={lot.id}>
              {suggested === lot.id && (
                <g aria-hidden data-marker={lot.id}>
                  <Prop name="marker" x={cx - 4} y={lot.y - 10} className="rf-bob" />
                </g>
              )}
              {onPick ? (
                <g
                  transform={`translate(${px} ${py})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${w.name} ${w.done}/${w.total}，${w.status}。${w.hint ?? '看这个车间的订单'}`}
                  data-building={lot.id}
                  className="cursor-pointer"
                  onClick={() => onPick(lot.id)}
                  onKeyDown={activate(lot.id)}
                >
                  {plate}
                </g>
              ) : (
                <g transform={`translate(${px} ${py})`} aria-hidden>
                  {plate}
                </g>
              )}
            </g>
          );
        })}
    </svg>
  );
}
