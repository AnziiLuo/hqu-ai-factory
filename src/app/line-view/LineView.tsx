import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  formatCondition,
  formatPercent,
  nodeTitle,
  PORT_NAMES,
  readingName,
  sensorName,
  SINK_NAMES,
  treeSize,
  type Item,
  type LineNode,
  type ReadingSpec,
  type TreeNode,
} from '../../core';
import { PartArt, SpriteArt, spriteOf, TONE } from '../art/pixel';
import type { Target } from '../level/store';
import type { ReplayClock } from './clock';
import { toPath, type Placed, type Pt, type TreeLayout } from './layout';
import { partPose, type Timeline } from './replay';

export interface LineViewProps {
  layout: TreeLayout<LineNode>;
  specs: Record<string, ReadingSpec>;
  /** 可以放置、插入元件 */
  editable: boolean;
  target: Target | null;
  selectedNode: string | null;
  /** 有问题的节点，例如缺少上游传感器的闸门 */
  issueNodes: Set<string>;
  /** 各个箱子里已经落了几件；还没有运行时为 null */
  binCounts: Record<string, number> | null;
  /** 各个箱子里放错了几件；不该让人知道时（封存的验收批）为 null */
  binWrong: Record<string, number> | null;
  timeline: Timeline | null;
  clock: ReplayClock;
  /** 正在回放 */
  animating: boolean;
  items: Map<string, Item> | null;
  onTarget(target: Target): void;
  onSelectNode(id: string): void;
}

function onActivate(fn: () => void) {
  return (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  };
}

/**
 * 画面上的一个像素格是两个单位：设备的描边、台阶、图标都落在这张格子上。
 * 整张图在页面上最大按 1.5 倍显示，这时一个像素格是 3 个屏幕像素，和页面上别的像素图一样大。
 */
const U = 2;
/** 设备的厚度：顶面下面露出这么高的一截侧面 */
const DEPTH = 6;
/** 画面左边多留的宽度，放来料斗和小机器人 */
const PAD_L = 34;
/** 画面下边多留的高度，放最下面一排设备的侧面和影子 */
const PAD_B = 12;
/** 画面至少这么高（两排设备）：空的生产线也有个车间的样子，放第一道闸门时画面不会突然长高 */
const MIN_H = 148;
/** 传送带有多宽：正好托住一件带托盘的零件 */
const BELT = 24;
/**
 * 页面上放大几倍：尽量大，放不下就退一档。
 * 这两档下一个像素格都是整数个屏幕像素（3 个、2 个），像素图的每一格一样大；
 * 两档都放不下时才按容器的宽度缩，这时格子会有大有小。
 */
const ZOOMS = [1.5, 1];
/** 带子上相邻两件零件至少隔这么多秒进来，才一件一件分得开 */
const CLEAR_GAP = 0.11;
const K = TONE.outline;
const SHADOW = 'rgba(13,14,22,0.3)';

/** 容器有多宽，单位是 rem 的十六分之一（和图里的单位、和投影模式的放大都对得上） */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setRoom((el.clientWidth * 16) / rem);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, room] as const;
}

/** 估一段字有多宽：汉字一个字宽，字母数字半个多一点 */
function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += ch.charCodeAt(0) > 255 ? 1 : 0.58;
  return em * size;
}

/** 字太长时把字号缩小，让它放得进 max 这么宽 */
function fit(text: string, size: number, max: number): number {
  const width = textWidth(text, size);
  return width <= max ? size : Math.max(8, (size * max) / width);
}

/** 方的设备：顶面、一道高光，下面露出一截侧面，再往下是落在地上的影子 */
function Box({ w, h, top, side }: { w: number; h: number; top: string; side: string }) {
  return (
    <>
      <rect x={U} y={h + DEPTH} width={w - 2 * U} height={4} fill={SHADOW} />
      <rect width={w} height={h + DEPTH} fill={K} />
      <rect x={U} y={U} width={w - 2 * U} height={h - 2 * U} fill={top} />
      <rect x={U} y={U} width={w - 2 * U} height={U} fill="rgba(255,255,255,0.7)" />
      <rect x={U} y={h} width={w - 2 * U} height={DEPTH - U} fill={side} />
    </>
  );
}

/**
 * 两头收窄的六边形，斜边走成一格一格的台阶。
 * 返回每一条横带：从哪一行到哪一行，两边各缩进多少。
 */
function hexBands(h: number, steps = 4): { y0: number; y1: number; inset: number }[] {
  const half = h / 2;
  const snap = (v: number) => Math.round(v / U) * U;
  const out: { y0: number; y1: number; inset: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const y0 = snap((i * half) / (steps + 1));
    const y1 = snap(((i + 1) * half) / (steps + 1));
    const inset = (steps - i) * U;
    out.push({ y0, y1, inset }, { y0: h - y1, y1: h - y0, inset });
  }
  return out;
}

function Hex({ w, h, fill, dy = 0 }: { w: number; h: number; fill: string; dy?: number }) {
  const bands = hexBands(h);
  return (
    <g transform={dy ? `translate(0 ${dy})` : undefined}>
      {bands.map((b, i) => (
        <rect key={`k${i}`} x={b.inset} y={b.y0} width={w - 2 * b.inset} height={b.y1 - b.y0} fill={K} />
      ))}
      {bands.map((b, i) => {
        const y0 = Math.max(b.y0, U);
        const y1 = Math.min(b.y1, h - U);
        return (
          <rect
            key={`f${i}`}
            x={b.inset + U}
            y={y0}
            width={w - 2 * b.inset - 2 * U}
            height={y1 - y0}
            fill={fill}
          />
        );
      })}
    </g>
  );
}

/** 闸门：黄色的六边形，下面一截深色的侧面 */
function GateBody({ w, h }: { w: number; h: number }) {
  const top = hexBands(h)[0].inset;
  return (
    <>
      <rect x={top + U} y={h + DEPTH} width={w - 2 * top - 2 * U} height={4} fill={SHADOW} />
      <Hex w={w} h={h} fill={TONE.yellowDark} dy={DEPTH} />
      <Hex w={w} h={h} fill={TONE.yellow} />
      <rect x={top + U} y={U} width={w - 2 * top - 2 * U} height={U} fill={TONE.yellowLight} />
    </>
  );
}

/** 箱子：上面一圈箱沿和黑的箱口，下面是箱体。发货箱是木箱，报废箱是铁桶，复核工位是一张木台 */
function Crate({ w, h, sink }: { w: number; h: number; sink: string }) {
  const steel = sink === 'scrap';
  const body = sink === 'ship' ? TONE.wood : steel ? TONE.steel : TONE.woodLight;
  const rim = steel ? TONE.steelDark : TONE.woodDark;
  const planks: number[] = [];
  for (let x = 18; x < w - 6; x += 16) planks.push(x);
  return (
    <>
      <rect x={U} y={h + DEPTH} width={w - 2 * U} height={4} fill={SHADOW} />
      <rect width={w} height={h + DEPTH} fill={K} />
      <rect x={U} y={U} width={w - 2 * U} height={8} fill={rim} />
      <rect x={U} y={U} width={w - 2 * U} height={U} fill="rgba(255,255,255,0.25)" />
      <rect x={6} y={4} width={w - 12} height={4} fill={K} />
      <rect x={U} y={12} width={w - 2 * U} height={h - 12 - U} fill={body} />
      <rect x={U} y={12} width={w - 2 * U} height={U} fill="rgba(255,255,255,0.35)" />
      {planks.map((x) => (
        <rect key={x} x={x} y={14} width={U} height={h - 16} fill="rgba(26,28,44,0.13)" />
      ))}
      <rect x={U} y={h} width={w - 2 * U} height={DEPTH - U} fill={rim} />
    </>
  );
}

interface Line {
  text: string;
  size: number;
  weight?: number;
  fill?: string;
}

const NodeBox = memo(function NodeBox({
  placed,
  specs,
  selected,
  issue,
  count,
  wrong,
  animating,
  onSelect,
}: {
  placed: Placed<LineNode>;
  specs: Record<string, ReadingSpec>;
  selected: boolean;
  issue: boolean;
  count: number | null;
  wrong: number | null;
  animating: boolean;
  onSelect(id: string): void;
}) {
  const { x, y, w, h, data: node } = placed;
  const p = node.params as Record<string, unknown>;
  /** 字的中线和最宽能占多少 */
  let mid = w / 2;
  let room = w - 16;
  /** 左边画哪张图标 */
  let icon: string | null = null;
  let shape: ReactNode;
  let lines: Line[];

  // 上一次画的时候箱子里有几件：回放时用来算这一下落了几件
  const lastCount = useRef(count);
  const delta = count !== null && lastCount.current !== null ? count - lastCount.current : 0;
  useEffect(() => {
    lastCount.current = count;
  });
  const landing = animating && delta > 0;

  const lamp = (
    <rect
      x={w - 10}
      y={6}
      width={4}
      height={4}
      fill={TONE.green}
      className={animating ? 'px-lamp px-lamp-busy' : 'px-lamp'}
    />
  );

  switch (node.type) {
    case 'sensor': {
      const reading = String(p.reading ?? '');
      shape = (
        <>
          <Box w={w} h={h} top={TONE.steelLight} side={TONE.steelDark} />
          {lamp}
        </>
      );
      icon = spriteOf(node.type, p);
      lines = [
        { text: sensorName(reading, specs), size: 13, weight: 700 },
        { text: `读${readingName(reading, specs)}`, size: 10.5, fill: 'var(--color-ink-2)' },
      ];
      break;
    }
    case 'gate': {
      const reading = String(p.reading ?? '');
      const text = reading
        ? `${formatCondition(reading, String(p.op ?? '>'), p.threshold as number | string, specs)}？`
        : '还没选读数';
      shape = <GateBody w={w} h={h} />;
      room = w - 28;
      // 黄底上的红字要深一些才看得清
      lines = [{ text, size: 13, weight: 700, fill: reading ? undefined : '#8a1c1c' }];
      break;
    }
    case 'band': {
      shape = <GateBody w={w} h={h} />;
      room = w - 28;
      lines = [
        { text: '三段闸门', size: 13, weight: 700 },
        {
          text: `${formatPercent(Number(p.low))} — ${formatPercent(Number(p.high))}`,
          size: 10.5,
          fill: 'var(--color-ink-2)',
        },
      ];
      break;
    }
    case 'learner': {
      const model = (p.model ?? null) as TreeNode | null;
      shape = (
        <>
          <Box w={w} h={h} top={TONE.blueLight} side={TONE.blue} />
          {lamp}
        </>
      );
      icon = spriteOf(node.type, p);
      lines = [
        { text: '学习机', size: 13, weight: 700 },
        {
          text: model ? `学到 ${treeSize(model)} 道闸门` : '还没训练',
          size: 10.5,
          fill: 'var(--color-ink-2)',
        },
      ];
      break;
    }
    case 'bin': {
      const sink = String(p.sink);
      // 落箱的那一下，箱子顿一顿
      shape = (
        <g key={count ?? -1} className={landing ? 'px-bump' : undefined}>
          <Crate w={w} h={h} sink={sink} />
          <SpriteArt
            name={`mark:${sink === 'scrap' || sink === 'review' ? sink : 'ship'}`}
            scale={U}
            x={7}
            y={19}
          />
        </g>
      );
      mid = 34 + (w - 38) / 2;
      room = w - 40;
      lines = [{ text: SINK_NAMES[sink] ?? sink, size: 13, weight: 700 }];
      if (count !== null) lines.push({ text: `${count} 件`, size: 11, weight: 700 });
      break;
    }
    default:
      shape = <Box w={w} h={h} top={TONE.white} side={TONE.steelDark} />;
      lines = [{ text: node.type, size: 13 }];
  }

  if (icon) {
    mid = 38 + (w - 42) / 2;
    room = w - 44;
  }
  // 读屏软件念的名称要包含屏幕上看得见的字：靠语音操作的人是照着看到的字来喊的
  const label = `${lines.map((line) => line.text).join(' ')}${wrong ? `，错 ${wrong} 件` : ''}${
    issue ? '，设置有问题' : ''
  }`;
  const isBin = node.type === 'bin';
  const firstY = isBin ? (lines.length === 1 ? 36 : 28) : lines.length === 1 ? h / 2 + 4.5 : h / 2 - 3;
  return (
    <g
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      data-node={node.id}
      data-type={node.type}
      className="cursor-pointer"
      onClick={() => onSelect(node.id)}
      onKeyDown={onActivate(() => onSelect(node.id))}
    >
      {/* 选中或有问题时的方框；键盘聚焦时由样式表把它点亮 */}
      <rect
        className="focus-ring"
        x={-4}
        y={-4}
        width={w + 8}
        height={h + DEPTH + 8}
        fill="none"
        stroke={selected ? TONE.white : issue ? TONE.red : 'transparent'}
        strokeWidth={U}
      />
      {shape}
      {icon && (
        <g style={{ pointerEvents: 'none' }} aria-hidden>
          <SpriteArt name={icon} scale={U} x={4} y={h / 2 - 16} />
        </g>
      )}
      {lines.map((line, i) => (
        <text
          key={i}
          x={mid}
          y={firstY + i * 15}
          textAnchor="middle"
          fontSize={fit(line.text, line.size, room)}
          fontWeight={line.weight ?? 400}
          fill={line.fill ?? 'var(--color-ink)'}
          style={{ pointerEvents: 'none' }}
        >
          {line.text}
        </text>
      ))}
      {isBin && landing && (
        <text
          key={`plus${count}`}
          x={w / 2}
          y={10}
          textAnchor="middle"
          fontSize={12}
          fontWeight={800}
          fill={TONE.white}
          stroke={K}
          strokeWidth={3}
          paintOrder="stroke"
          className="px-plus"
          style={{ pointerEvents: 'none' }}
          aria-hidden
        >
          +{delta}
        </text>
      )}
      {isBin && !!wrong && (
        <g
          transform={`translate(${w - 28} -6)`}
          style={{ pointerEvents: 'none' }}
          aria-hidden
          data-wrong-count={wrong}
        >
          <rect width={34} height={14} fill={K} />
          <rect x={U} y={U} width={30} height={10} fill={TONE.red} />
          <text x={17} y={10.5} textAnchor="middle" fontSize={9} fontWeight={800} fill={TONE.white}>
            错 {wrong}
          </text>
        </g>
      )}
      {issue && (
        <g transform={`translate(${w - 6} -5)`} style={{ pointerEvents: 'none' }}>
          <path d="M0 -8 9 8H-9z" fill={K} />
          <path d="M0 -4.5 6 6H-6z" fill="var(--color-warning)" />
          <path d="M0 -1.5v4" stroke="#0b0b0b" strokeWidth={1.6} strokeLinecap="square" />
          <rect x={-0.9} y={3.6} width={1.8} height={1.8} fill="#0b0b0b" />
        </g>
      )}
    </g>
  );
});

/**
 * 传送带上移动的零件。位置每帧直接写进 DOM。
 * 零件在设备里面的时候不画；最后一段从传送带抛进箱口，划一道弧线并缩小。
 */
function PartsLayer({
  timeline,
  layout,
  clock,
  animating,
  items,
  uid,
}: {
  timeline: Timeline;
  layout: TreeLayout<LineNode>;
  clock: ReplayClock;
  animating: boolean;
  items: Map<string, Item> | null;
  uid: string;
}) {
  const refs = useRef(new Map<string, SVGGElement>());

  /**
   * 件数多的时候零件一件挨着一件，在带子上糊成一条，看不出是一件一件的零件：这时每几件只画一件。
   * 只是少画，不是少算：箱子上的件数、下面箱子里的零件都是全的。停在半路的零件一定画。
   */
  const drawn = useMemo(() => {
    const [first, second] = timeline.tracks;
    const gap = second ? second.start - first.start : 1;
    const stride = Math.max(1, Math.ceil(CLEAR_GAP / Math.max(gap, 0.001) - 1e-9));
    return timeline.tracks.filter((track, index) => track.stuck || index % stride === 0);
  }, [timeline]);

  /** 每个零件最后抛向哪里：它落进的那只箱子的箱口 */
  const drops = useMemo(() => {
    const map = new Map<string, Pt>();
    for (const track of drawn) {
      const bin = track.sinkNode ? layout.byId.get(track.sinkNode) : null;
      if (bin) map.set(track.itemId, [bin.x + bin.w / 2, bin.y + 6]);
    }
    return map;
  }, [drawn, layout]);

  useEffect(() => {
    const apply = (t: number) => {
      // 不在回放时按“已经全部走完”显示：只剩停在半路的零件
      const time = animating ? t : Number.POSITIVE_INFINITY;
      for (const track of drawn) {
        const el = refs.current.get(track.itemId);
        if (!el) continue;
        const pose = partPose(track, time, timeline.hop);
        if (!pose) {
          el.style.display = 'none';
          continue;
        }
        let [px, py] = pose.at;
        let scale = '';
        const drop = pose.toss === null ? undefined : drops.get(track.itemId);
        if (pose.toss !== null && drop) {
          const g = pose.toss;
          px += (drop[0] - px) * g;
          py += (drop[1] - py) * g - Math.sin(Math.PI * g) * 14;
          scale = ` scale(${(1 - 0.55 * g).toFixed(2)})`;
        }
        el.setAttribute('transform', `translate(${px.toFixed(1)} ${py.toFixed(1)})${scale}`);
        el.style.display = '';
      }
    };
    apply(clock.now());
    return clock.subscribeFrame(apply);
  }, [timeline, drawn, clock, animating, drops]);

  return (
    <g style={{ pointerEvents: 'none' }} aria-hidden data-parts={drawn.length}>
      {drawn.map((track) => {
        // 好坏在落箱之前看不出来；托盘颜色是看得见的
        const tray = items?.get(track.itemId)?.raw.tray;
        const kind = tray === '灰' ? 'g' : tray === '蓝' ? 'b' : 'p';
        return (
          <g
            key={track.itemId}
            ref={(el) => {
              if (el) refs.current.set(track.itemId, el);
              else refs.current.delete(track.itemId);
            }}
            style={{ display: 'none' }}
            data-stuck={track.stuck || undefined}
          >
            {track.stuck && (
              <rect
                x={-16}
                y={-16}
                width={32}
                height={32}
                fill="none"
                stroke={TONE.red}
                strokeWidth={U}
                className="px-pulse"
              />
            )}
            <use href={`#${uid}-${kind}`} />
          </g>
        );
      })}
    </g>
  );
}

/**
 * 立在传送带旁边的小牌子：深色的底，白字。压在什么颜色的地面上都看得清。
 * x 是牌子的左边、中间还是右边，由 anchor 决定；y 是牌子的上边。
 */
function FloorTag({
  x,
  y,
  anchor = 'start',
  children,
}: {
  x: number;
  y: number;
  anchor?: 'start' | 'middle' | 'end';
  children: string;
}) {
  const w = Math.ceil(textWidth(children, 11) / U) * U + 8;
  const left = anchor === 'start' ? x : anchor === 'middle' ? x - w / 2 : x - w;
  return (
    <g transform={`translate(${left} ${y})`}>
      <rect width={w} height={14} fill={K} />
      <rect x={U} y={U} width={w - 2 * U} height={10} fill={TONE.slate} />
      <text x={w / 2} y={11} textAnchor="middle" fontSize={11} fontWeight={800} fill={TONE.white}>
        {children}
      </text>
    </g>
  );
}

export function LineView(props: LineViewProps) {
  const {
    layout,
    specs,
    editable,
    target,
    selectedNode,
    issueNodes,
    binCounts,
    binWrong,
    timeline,
    clock,
    animating,
    items,
  } = props;
  // 同一页上的图各用各的编号，零件的图样靠它引用
  const uid = `line${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const viewW = layout.width + PAD_L;
  const viewH = Math.max(layout.height, MIN_H) + PAD_B;
  const [box, room] = useRoom();
  const zoom = ZOOMS.find((z) => viewW * z <= room) ?? null;

  const slotLabel = (parent: string | null, port: string): string => {
    if (parent === null) return '生产线的起点';
    const node = layout.byId.get(parent)?.data;
    const portName = PORT_NAMES[port] ?? '';
    return `${node ? nodeTitle(node, specs) : ''}${portName ? `的“${portName}”一边` : '的后面'}`;
  };

  return (
    <div ref={box} data-zoom={zoom ?? 'fit'}>
      <svg
        viewBox={`${-PAD_L} 0 ${viewW} ${viewH}`}
        role="group"
        aria-label="生产线"
        // 设备是这一屏的主角，尽量放大；怎么都放不下时跟着容器缩小，整条线始终看得全
        style={{ width: zoom ? `${(viewW * zoom) / 16}rem` : '100%', maxWidth: '100%', height: 'auto' }}
        // 靠左：来料斗一直在同一个地方，线往右边长，加一个元件不会让整条线挪位置
        className="block select-none"
        shapeRendering="crispEdges"
      >
        <defs>
          <g id={`${uid}-p`}>
            <PartArt truth={null} scale={U} />
          </g>
          <g id={`${uid}-g`}>
            <PartArt truth={null} tray="灰" scale={U} />
          </g>
          <g id={`${uid}-b`}>
            <PartArt truth={null} tray="蓝" scale={U} />
          </g>
        </defs>

        {/* 传送带：深色的带面，上面一道一道的横档，回放时往前滚 */}
        {layout.edges.map((edge) => (
          <g key={edge.key} aria-hidden>
            <path
              d={toPath(edge.points)}
              fill="none"
              stroke={SHADOW}
              strokeWidth={BELT}
              transform="translate(0 4)"
            />
            <path
              d={toPath(edge.points)}
              fill="none"
              stroke={K}
              strokeWidth={BELT}
              strokeLinejoin="miter"
              strokeLinecap="butt"
            />
            <path
              d={toPath(edge.points)}
              fill="none"
              stroke={TONE.slate}
              strokeWidth={BELT - 2 * U}
              strokeLinejoin="miter"
              strokeLinecap="butt"
            />
            <path
              d={toPath(edge.points)}
              fill="none"
              stroke={TONE.steelDark}
              strokeWidth={BELT - 4 * U}
              strokeLinejoin="miter"
              strokeDasharray="2 6"
              className={animating ? 'px-belt' : undefined}
            />
            {/* 输出口的名称：直行的立在带子上方，拐弯的立在竖着那一段的左边 */}
            {PORT_NAMES[edge.port] &&
              (edge.labelAnchor === 'end' ? (
                <FloorTag x={edge.labelAt[0] - 11} y={edge.labelAt[1] - 23} anchor="end">
                  {PORT_NAMES[edge.port]}
                </FloorTag>
              ) : (
                <FloorTag x={edge.labelAt[0]} y={edge.labelAt[1] - 21}>
                  {PORT_NAMES[edge.port]}
                </FloorTag>
              ))}
          </g>
        ))}

        {/* 来料斗，和守在旁边的小机器人 */}
        <g transform={`translate(${layout.entry[0]} ${layout.entry[1]})`} aria-hidden>
          <rect x={-22} y={8} width={26} height={4} fill={SHADOW} />
          <SpriteArt name="hopper" scale={U} x={-28} y={-32} />
          <FloorTag x={-10} y={14} anchor="middle">
            来料
          </FloorTag>
          <g transform="translate(-30 50)">
            <rect x={6} y={32} width={20} height={4} fill={SHADOW} />
            <g className={animating ? 'px-hop' : undefined}>
              <SpriteArt name="robot" scale={U} />
            </g>
          </g>
        </g>

        {/* 空槽位 */}
        {layout.slots.map((slot) => {
          const isTarget =
            target?.kind === 'slot' && target.slot.parent === slot.parent && target.slot.port === slot.port;
          const pick = () => props.onTarget({ kind: 'slot', slot: { parent: slot.parent, port: slot.port } });
          const tone = isTarget ? TONE.yellow : TONE.white;
          return (
            <g
              key={slot.key}
              transform={`translate(${slot.x} ${slot.y})`}
              role="button"
              tabIndex={editable ? 0 : -1}
              aria-label={`空槽位：${slotLabel(slot.parent, slot.port)}`}
              aria-pressed={isTarget}
              aria-disabled={!editable}
              data-slot={slot.key}
              className={editable ? 'cursor-pointer' : ''}
              onClick={editable ? pick : undefined}
              onKeyDown={editable ? onActivate(pick) : undefined}
            >
              <rect
                className={`focus-ring ${isTarget && editable ? 'px-pulse' : ''}`}
                x={1}
                y={1}
                width={slot.w - 2}
                height={slot.h - 2}
                fill={isTarget ? 'rgba(255,205,117,0.35)' : 'rgba(26,28,44,0.22)'}
                stroke={tone}
                strokeWidth={U}
                strokeDasharray="6 4"
              />
              <rect x={slot.w / 2 - 2} y={slot.h / 2 - 9} width={4} height={18} fill={tone} />
              <rect x={slot.w / 2 - 9} y={slot.h / 2 - 2} width={18} height={4} fill={tone} />
            </g>
          );
        })}

        {/* 元件 */}
        {layout.nodes.map((placed) => {
          const isBin = placed.data.type === 'bin';
          return (
            <NodeBox
              key={placed.id}
              placed={placed}
              specs={specs}
              selected={selectedNode === placed.id}
              issue={issueNodes.has(placed.id)}
              count={isBin && binCounts ? (binCounts[placed.id] ?? 0) : null}
              wrong={isBin && binWrong ? (binWrong[placed.id] ?? 0) : null}
              animating={animating}
              onSelect={props.onSelectNode}
            />
          );
        })}

        {/* 在某个元件前面加装：传送带上的加号 */}
        {editable &&
          !animating &&
          layout.edges
            .filter((edge) => !edge.toSlot)
            .map((edge) => {
              const child = layout.byId.get(edge.child)?.data;
              const isTarget = target?.kind === 'edge' && target.childId === edge.child;
              const pick = () => props.onTarget({ kind: 'edge', childId: edge.child });
              return (
                <g
                  key={`h-${edge.key}`}
                  transform={`translate(${edge.handleAt[0] - 5} ${edge.handleAt[1]})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`在${child ? nodeTitle(child, specs) : '这里'}前面加装元件`}
                  aria-pressed={isTarget}
                  data-insert={edge.child}
                  className="cursor-pointer"
                  onClick={pick}
                  onKeyDown={onActivate(pick)}
                >
                  {/* 命中区域比看得见的方块大 */}
                  <rect x={-12} y={-12} width={24} height={24} fill="transparent" />
                  <rect
                    className="focus-ring"
                    x={-8}
                    y={-8}
                    width={16}
                    height={16}
                    fill={K}
                    stroke="transparent"
                    strokeWidth={U}
                  />
                  <rect x={-6} y={-6} width={12} height={12} fill={isTarget ? TONE.yellow : TONE.white} />
                  <rect x={-1} y={-4} width={2} height={8} fill={K} />
                  <rect x={-4} y={-1} width={8} height={2} fill={K} />
                </g>
              );
            })}

        {timeline && (
          <PartsLayer
            timeline={timeline}
            layout={layout}
            clock={clock}
            animating={animating}
            items={items}
            uid={uid}
          />
        )}
      </svg>
    </div>
  );
}
