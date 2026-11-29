import { Canvas, type PathSet } from './paint';

/**
 * 厂区的像素画：地面和八栋楼，全部用程序画在像素画布上。
 * 视角是俯视略带正面（看得见屋顶和正面的墙），楼不斜着画，名称牌子立在楼前。
 *
 * 每栋楼有两种样子：一关没过时是灰的、窗户黑着；过了第一关，换上自己的颜色，
 * 窗户按通关的比例亮起来。烟、旗子、闪灯这些会动的东西不画在这里，
 * 这里只给出它们的位置，由画面上的组件另外画。
 */

export const CAMPUS_W = 288;
export const CAMPUS_H = 184;

const K = '#1a1c2c';
const LIT = '#ffcd75';
const GLOW = '#fff3c9';
const DARK = '#2b3347';
const GLINT = '#46506a';
const WHITE = '#f4f4f4';

function hex(n: number): string {
  return Math.round(n).toString(16).padStart(2, '0');
}

/** 两种颜色按比例调在一起：t 为 0 是 a，为 1 是 b */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => hex(v + (pb[i] - v) * t)).join('')}`;
}

/** 一栋楼用到的颜色。停产时整栋楼褪成灰的，只留一点原来的色相 */
interface Tone {
  on: boolean;
  roof: string;
  roofLight: string;
  roofShade: string;
  wall: string;
  wallShade: string;
  wallDark: string;
  door: string;
  doorShade: string;
  steel: string;
  steelLight: string;
  steelDark: string;
}

const GREY = '#737b8c';

function toneOf([roof, shade]: [string, string], on: boolean): Tone {
  const dull = (c: string) => (on ? c : mix(c, GREY, 0.8));
  return {
    on,
    roof: dull(roof),
    roofLight: dull(mix(roof, '#ffffff', 0.4)),
    roofShade: dull(shade),
    wall: on ? '#f4e6c8' : '#a3abb9',
    wallShade: on ? '#dcc9a0' : '#8a93a3',
    wallDark: on ? '#c2ab7c' : '#757e8f',
    door: on ? '#c98f4f' : '#6b7383',
    doorShade: on ? '#8b5a2b' : '#555c6b',
    steel: on ? '#94b0c2' : '#8d96a6',
    steelLight: on ? '#dfe7ee' : '#aab2bf',
    steelDark: on ? '#566c86' : '#5d6575',
  };
}

/** 画的时候问一句“这扇窗亮不亮” */
type Lit = () => boolean;

/** 会动的东西画在哪：都是相对这栋楼左上角的像素位置 */
export interface Marks {
  /** 冒烟的口子 */
  smoke?: [number, number];
  /** 旗杆立在哪（杆脚） */
  flag: [number, number];
  /** 闪灯 */
  lamp?: [number, number];
}

/** 一个任意形状：最外面一圈是描边，里面的颜色由 fill 决定 */
function shape(
  c: Canvas,
  [x0, y0, x1, y1]: [number, number, number, number],
  inside: (x: number, y: number) => boolean,
  fill: (x: number, y: number) => string,
): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      c.set(x, y, edge ? K : fill(x, y));
    }
  }
}

/** 一扇窗：亮着是暖黄的，上沿一道更亮的光；黑着时只有一点反光 */
function glass(c: Canvas, x: number, y: number, w: number, h: number, lit: boolean): void {
  c.box(x, y, w, h, K, lit ? LIT : DARK);
  if (lit) c.rect(x + 1, y + 1, w - 2, 1, GLOW);
  else c.set(x + 1, y + 1, GLINT).set(x + 2, y + 2, GLINT);
  if (w >= 8) c.rect(x + Math.floor(w / 2), y + 1, 1, h - 2, K);
}

/** 正面的一堵墙：屋檐下一道影子，墙根一道深色 */
function wall(c: Canvas, x: number, y: number, w: number, h: number, t: Tone): void {
  c.box(x, y, w, h, K, t.wall);
  c.rect(x + 1, y + 1, w - 2, 2, t.wallShade);
  c.rect(x + 1, y + h - 3, w - 2, 2, t.wallDark);
}

/** 平屋顶：看得见的一条顶面 */
function slab(c: Canvas, x: number, y: number, w: number, h: number, t: Tone): void {
  c.box(x, y, w, h, K, t.roof);
  c.rect(x + 1, y + 1, w - 2, 1, t.roofLight);
  if (h >= 5) c.rect(x + 1, y + h - 3, w - 2, 2, t.roofShade);
}

/** 一扇门：两扇对开，中间一道缝 */
function door(c: Canvas, x: number, y: number, w: number, h: number, t: Tone): void {
  c.box(x, y, w, h, K, t.door);
  c.rect(x + 1, y + 1, w - 2, 1, mix(t.door, '#ffffff', 0.3));
  c.rect(x + Math.floor(w / 2), y + 1, 1, h - 1, t.doorShade);
}

// ---------- 八栋楼 ----------

/** 质检线：锯齿屋顶的大厂房，一根烟囱 */
function quality(c: Canvas, t: Tone, lit: Lit): Marks {
  // 烟囱立在屋顶后面
  c.box(70, 3, 8, 16, K, t.on ? '#b86f50' : t.wallDark);
  c.rect(71, 8, 6, 2, t.on ? '#f4e6c8' : t.wallShade);
  c.box(69, 1, 10, 4, K, t.steelDark);
  // 锯齿屋顶：四个齿，左边是斜坡，右边立着一面采光的玻璃
  for (let i = 0; i < 4; i++) {
    const x0 = 3 + i * 21;
    const top = (x: number) => 26 - Math.round(((x - x0) / 16) * 14);
    shape(
      c,
      [x0, 10, x0 + 16, 27],
      (x, y) => x >= x0 && x <= x0 + 16 && y >= top(x) - 1 && y <= 27,
      (x, y) => (y <= top(x) + 1 ? t.roofLight : y >= 24 ? t.roofShade : t.roof),
    );
    glass(c, x0 + 16, 11, 5, 17, lit());
  }
  wall(c, 2, 27, 88, 31, t);
  c.rect(3, 31, 86, 2, t.roof);
  for (const x of [7, 20, 33, 66, 78]) glass(c, x, 37, 9, 9, lit());
  // 大门，门上一块打着对勾的牌子
  door(c, 46, 41, 16, 17, t);
  c.box(47, 33, 14, 8, K, t.on ? WHITE : t.steelLight);
  const tick = t.on ? '#38b764' : t.steelDark;
  c.line(50, 36, 52, 38, tick).line(51, 36, 53, 38, tick).line(53, 38, 57, 34, tick).line(54, 38, 58, 34, tick);
  return { smoke: [74, 1], flag: [40, 11] };
}

/** 视觉工位：墙上一只大镜头，屋顶上架着相机 */
function vision(c: Canvas, t: Tone, lit: Lit): Marks {
  c.box(20, 9, 4, 3, K, t.steelDark);
  c.box(14, 1, 16, 9, K, t.steelDark);
  c.rect(15, 2, 14, 1, t.steel);
  c.disc(22, 5.5, 3, K).disc(22, 5.5, 2, t.on ? '#73eff7' : DARK);
  slab(c, 1, 11, 42, 8, t);
  wall(c, 3, 18, 38, 34, t);
  c.disc(22, 30, 9.5, K)
    .disc(22, 30, 8.5, t.steelLight)
    .disc(22, 30, 6.5, K)
    .disc(22, 30, 5.5, t.on ? '#41a6f6' : DARK)
    .disc(22, 30, 2.5, t.on ? '#29366f' : '#1f2535');
  if (t.on) c.rect(18, 26, 2, 2, WHITE);
  else c.set(18, 27, GLINT).set(19, 26, GLINT);
  for (const [x, y] of [
    [5, 23],
    [33, 23],
    [5, 36],
    [33, 36],
  ])
    glass(c, x, y, 6, 8, lit());
  door(c, 17, 42, 10, 10, t);
  return { flag: [35, 11] };
}

/** 控制中心：高塔，顶层一圈玻璃的调度室，上面是天线和雷达盘 */
function control(c: Canvas, t: Tone, lit: Lit): Marks {
  c.rect(19, 2, 2, 12, K);
  c.rect(16, 5, 8, 1, K).rect(17, 8, 6, 1, K);
  c.rect(9, 11, 2, 3, K);
  c.disc(10, 8, 4.5, K).disc(10, 8, 3.5, t.steelLight).disc(10, 8, 1.5, t.steelDark);
  slab(c, 5, 13, 30, 5, t);
  wall(c, 7, 17, 26, 14, t);
  for (let i = 0; i < 4; i++) glass(c, 8 + i * 6, 20, 6, 8, lit());
  slab(c, 1, 30, 38, 5, t);
  wall(c, 3, 34, 34, 28, t);
  for (const x of [7, 17, 27]) glass(c, x, 38, 7, 7, lit());
  for (const x of [7, 27]) glass(c, x, 48, 7, 7, lit());
  door(c, 16, 49, 9, 13, t);
  return { lamp: [19, 0], flag: [30, 13] };
}

/** 拆机关：小工棚，墙上一只大齿轮 */
function teardown(c: Canvas, t: Tone, lit: Lit): Marks {
  c.box(29, 1, 6, 8, K, t.steel);
  c.box(28, 0, 8, 3, K, t.steelDark);
  // 瓦屋顶：一道一道的瓦缝
  c.box(0, 7, 40, 13, K, t.roof);
  c.rect(1, 8, 38, 1, t.roofLight);
  for (const y of [11, 14, 17]) c.rect(1, y, 38, 1, t.roofShade);
  wall(c, 2, 19, 36, 27, t);
  // 齿轮：先画大一圈的黑的，再画里面的颜色
  const tooth = t.on ? LIT : t.steelLight;
  const gear = (grow: number, fill: string) => {
    c.disc(13.5, 32.5, 5.5 + grow, fill);
    for (const [x, y, w, h] of [
      [12, 25, 3, 3],
      [12, 37, 3, 3],
      [6, 31, 3, 3],
      [18, 31, 3, 3],
    ])
      c.rect(x - grow, y - grow, w + 2 * grow, h + 2 * grow, fill);
    for (const [x, y] of [
      [8, 27],
      [17, 27],
      [8, 36],
      [17, 36],
    ])
      c.rect(x - grow, y - grow, 2 + 2 * grow, 2 + 2 * grow, fill);
  };
  gear(1, K);
  gear(0, tooth);
  c.disc(13.5, 32.5, 2.5, K).disc(13.5, 32.5, 1.5, t.wallDark);
  glass(c, 26, 23, 8, 7, lit());
  door(c, 25, 33, 10, 13, t);
  return { flag: [5, 7] };
}

/** 物流区：拱顶的大仓库，两扇卷帘门。运转起来以后左边那扇卷上去，看得见里面的货 */
function logistics(c: Canvas, t: Tone, lit: Lit): Marks {
  const top = (x: number) => 15 - Math.round(11 * Math.sin((Math.PI * (x - 1)) / 81));
  shape(
    c,
    [1, 3, 82, 19],
    (x, y) => x >= 1 && x <= 82 && y >= top(x) && y <= 19,
    (x, y) => (y <= top(x) + 1 ? t.roofLight : x % 7 === 3 ? t.roofShade : t.roof),
  );
  wall(c, 1, 18, 82, 32, t);
  c.rect(2, 22, 80, 2, t.roof);
  for (const [x, open] of [
    [7, t.on],
    [33, false],
  ] as [number, boolean][]) {
    c.box(x, 27, 22, 23, K, t.steel);
    c.rect(x + 1, 28, 20, 1, t.steelLight);
    const bottom = open ? 34 : 49;
    for (let y = 30; y < bottom; y += 3) c.rect(x + 1, y, 20, 1, t.steelDark);
    if (open) {
      // 门洞里：黑的，摞着两只木箱
      c.rect(x + 1, 35, 20, 14, '#252b3c');
      c.rect(x + 1, 34, 20, 1, K);
      c.box(x + 3, 41, 8, 8, K, '#c98f4f');
      c.rect(x + 4, 44, 6, 1, '#8b5a2b');
      c.box(x + 11, 43, 7, 6, K, '#e0c389');
      c.rect(x + 12, 45, 5, 1, '#8b5a2b');
    }
  }
  glass(c, 60, 27, 9, 8, lit());
  glass(c, 71, 27, 8, 8, lit());
  door(c, 63, 38, 9, 12, t);
  return { flag: [41, 4] };
}

/** 扳手：维修站山墙上的记号 */
const WRENCH = ['......kk.', '.....k..k', '.....k...', '....kkk.k', '...kkkkk.', '..kkk....', '.kkk.....', 'kkk......', 'kk.......'];

/** 维修站：尖顶的修理间，大门敞着 */
function repair(c: Canvas, t: Tone, lit: Lit): Marks {
  const half = (y: number) => (y - 4) * 1.4 + 1;
  shape(
    c,
    [0, 4, 47, 21],
    (x, y) => y >= 4 && y <= 21 && Math.abs(x + 0.5 - 24) <= half(y),
    (x, y) => (y >= 18 ? t.roofShade : Math.abs(x + 0.5 - 24) > half(y) - 2.5 ? t.roofLight : t.roof),
  );
  c.disc(24, 14, 6, K).disc(24, 14, 5, t.on ? WHITE : t.steelLight);
  c.stamp(WRENCH, 20, 10, { k: t.on ? '#b13e53' : t.steelDark });
  wall(c, 3, 21, 42, 27, t);
  // 修理间：运转时里面亮着灯，台子上一台待修的电机
  c.box(7, 27, 23, 21, K, t.on ? '#3d4760' : DARK);
  if (t.on) {
    c.rect(16, 28, 5, 2, LIT).rect(17, 30, 3, 1, GLOW);
    c.box(11, 37, 14, 8, K, '#94b0c2');
    c.rect(12, 38, 12, 1, '#dfe7ee');
    c.rect(14, 40, 1, 4, '#566c86').rect(17, 40, 1, 4, '#566c86').rect(20, 40, 1, 4, '#566c86');
    c.box(9, 44, 18, 3, K, '#8b5a2b');
  } else {
    c.rect(8, 28, 21, 1, GLINT);
  }
  glass(c, 33, 26, 9, 8, lit());
  door(c, 33, 37, 9, 11, t);
  return { flag: [24, 4] };
}

/** 闪电：能源站的记号 */
const BOLT = [
  '....kkkk.',
  '...kyyyk.',
  '..kyyyk..',
  '.kyyyk...',
  'kyyyykkkk',
  'kkkkyyyyk',
  '...kyyyk.',
  '..kyyyk..',
  '.kyyk....',
  '.kyk.....',
  '.kk......',
];

/** 能源站：一座冷却塔，旁边是配电房 */
function energy(c: Canvas, t: Tone, lit: Lit): Marks {
  const half = (y: number) => (y <= 24 ? 8.5 - 2.5 * ((y - 7) / 17) : 6 + 6.5 * Math.pow((y - 24) / 35, 1.4));
  const light = t.on ? '#eef2f5' : '#b6bdc9';
  const mid = t.on ? '#c7d2dc' : '#9aa3b2';
  const shade = t.on ? '#94b0c2' : '#7e8798';
  shape(
    c,
    [0, 7, 27, 59],
    (x, y) => y >= 7 && y <= 59 && Math.abs(x + 0.5 - 14) <= half(y),
    (x, y) => {
      // 塔身上一红一白两道环
      if (y === 12 || y === 13) return t.on ? '#b13e53' : shade;
      const d = x + 0.5 - 14;
      return d > half(y) * 0.35 ? shade : d < -half(y) * 0.5 ? light : mid;
    },
  );
  c.rect(7, 7, 14, 1, K).rect(8, 8, 12, 1, '#333c57');
  // 配电房
  slab(c, 26, 27, 34, 6, t);
  wall(c, 27, 32, 32, 28, t);
  c.stamp(BOLT, 38, 36, { k: K, y: t.on ? LIT : t.steelLight });
  glass(c, 30, 37, 6, 8, lit());
  glass(c, 50, 37, 6, 8, lit());
  // 变压器
  c.box(30, 49, 12, 11, K, t.steel);
  c.rect(31, 50, 10, 1, t.steelLight);
  for (const x of [33, 36, 39]) c.rect(x, 52, 1, 6, t.steelDark);
  door(c, 46, 48, 9, 12, t);
  return { smoke: [14, 6], flag: [50, 27] };
}

/** 演示厅：条纹遮阳棚的小放映间，顶上一块屏 */
function demos(c: Canvas, t: Tone, lit: Lit): Marks {
  c.box(7, 0, 22, 12, K, t.on ? '#29366f' : DARK);
  for (let i = 0; i < 7; i++) c.rect(15, 2 + i, i < 4 ? 2 * (i + 1) : 2 * (7 - i), 1, t.on ? LIT : GLINT);
  const stripe = t.on ? WHITE : '#aab2bf';
  for (let x = 1; x < 35; x++) c.rect(x, 12, 1, 6, Math.floor((x - 1) / 4) % 2 === 0 ? t.roof : stripe);
  c.rect(0, 11, 36, 1, K).rect(0, 11, 1, 8, K).rect(35, 11, 1, 8, K).rect(0, 18, 36, 1, K);
  wall(c, 3, 18, 30, 24, t);
  glass(c, 6, 23, 11, 9, lit());
  door(c, 21, 26, 9, 16, t);
  c.rect(7, 35, 9, 1, t.wallDark).rect(7, 37, 6, 1, t.wallDark);
  return { flag: [30, 0] };
}

/** 一栋楼：在厂区的哪里、多大、屋顶什么颜色、怎么画 */
interface Plan {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 屋顶的颜色：受光的、背光的 */
  accent: [string, string];
  paint(c: Canvas, t: Tone, lit: Lit): Marks;
}

const PLANS: Plan[] = [
  { id: 'quality', x: 12, y: 14, w: 92, h: 58, accent: ['#3a9a92', '#2a7272'], paint: quality },
  { id: 'vision', x: 122, y: 20, w: 44, h: 52, accent: ['#9a7fd4', '#7459ad'], paint: vision },
  { id: 'control', x: 182, y: 10, w: 40, h: 62, accent: ['#41a6f6', '#3277c4'], paint: control },
  { id: 'teardown', x: 238, y: 26, w: 40, h: 46, accent: ['#8cc751', '#689d39'], paint: teardown },
  { id: 'logistics', x: 6, y: 116, w: 84, h: 50, accent: ['#ef7d57', '#c95c3b'], paint: logistics },
  { id: 'repair', x: 98, y: 118, w: 48, h: 48, accent: ['#d15668', '#a53d50'], paint: repair },
  { id: 'energy', x: 178, y: 106, w: 60, h: 60, accent: ['#f0c04a', '#cc972b'], paint: energy },
  { id: 'demos', x: 246, y: 124, w: 36, h: 42, accent: ['#e08ac0', '#b9619b'], paint: demos },
];

/** 一栋楼占的地方 */
export interface Lot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const LOTS: Lot[] = PLANS.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));

export interface BuildingArt extends Marks {
  set: PathSet;
  /** 这栋楼有几扇窗，亮了几扇 */
  windows: number;
  lit: number;
}

const BUILT = new Map<string, BuildingArt>();
const WINDOWS = new Map<string, number>();

/** 这栋楼一共几扇窗：空画一遍，数一数问了几次 */
function windowCount(plan: Plan): number {
  const known = WINDOWS.get(plan.id);
  if (known !== undefined) return known;
  let n = 0;
  plan.paint(new Canvas(plan.w, plan.h), toneOf(plan.accent, false), () => {
    n += 1;
    return false;
  });
  WINDOWS.set(plan.id, n);
  return n;
}

/**
 * 一栋楼的图。frac 是通关的比例：0 是停产的灰楼；大于 0 换上颜色，窗户按比例亮，至少亮一扇。
 * 亮哪几扇是固定的一个打散的次序，进度往前走，亮着的窗只增不减。
 */
export function buildingArt(id: string, frac: number): BuildingArt | null {
  const plan = PLANS.find((p) => p.id === id);
  if (!plan) return null;
  const level = Math.max(0, Math.min(1, frac));
  const windows = windowCount(plan);
  const lit = level > 0 ? Math.max(1, Math.round(level * windows)) : 0;
  const key = `${id}:${lit}`;
  const hit = BUILT.get(key);
  if (hit) return hit;
  // 第几扇窗排在第几个亮
  const order = Array.from({ length: windows }, (_, i) => i).sort((a, b) => ((a * 7 + 3) % 10) - ((b * 7 + 3) % 10) || a - b);
  const turn = new Map(order.map((win, at) => [win, at]));
  const c = new Canvas(plan.w, plan.h);
  let asked = 0;
  const marks = plan.paint(c, toneOf(plan.accent, level > 0), () => turn.get(asked++)! < lit);
  const art: BuildingArt = { ...marks, set: c.toPaths(), windows, lit };
  BUILT.set(key, art);
  return art;
}

// ---------- 会动的小东西 ----------

/** 下一张订单在这里：一只带叹号的黄色气泡 */
const MARKER = [
  '.kkkkkkk.',
  'kyyyyyyyk',
  'kyyykyyyk',
  'kyyykyyyk',
  'kyyykyyyk',
  'kyyyyyyyk',
  'kyyykyyyk',
  'kyyyyyyyk',
  '.kkyyykk.',
  '...kyk...',
  '....k....',
];

/** 旗子的两个样子：平着的，和尾巴垂下去一格的 */
const FLAG_A = ['kkkkkkk', 'kwwwwwk', 'kyyyyyk', 'kyyyyyk', 'kkkkkkk'];
const FLAG_B = ['kkkk...', 'kwwwkkk', 'kyyywwk', 'kyyyyyk', 'kkkkyyk', '...kkkk'];

/** 一团烟 */
const PUFF = ['.ww.', 'wwww', 'wwaa', '.aa.'];

const PROPS: Record<string, string[]> = { marker: MARKER, 'flag:a': FLAG_A, 'flag:b': FLAG_B, puff: PUFF };
const PROP_INK = { k: K, y: LIT, w: GLOW, a: '#c7d2dc' };
const PROP_BUILT = new Map<string, PathSet>();

export type PropName = 'marker' | 'flag:a' | 'flag:b' | 'puff';

export function propArt(name: PropName): PathSet {
  let hit = PROP_BUILT.get(name);
  if (!hit) {
    const rows = PROPS[name];
    hit = new Canvas(rows[0].length, rows.length).stamp(rows, 0, 0, PROP_INK).toPaths();
    PROP_BUILT.set(name, hit);
  }
  return hit;
}

// ---------- 地面 ----------

const TREE = [
  '....kkkkk....',
  '..kkGGGGGkk..',
  '.kGGlGGGGGGk.',
  '.kGlGGGGGGGk.',
  'kGGGGGGGGGTGk',
  'kGGGGGGGGGTGk',
  'kGGGGGGGGTTGk',
  'kGGGGGGGTTGGk',
  '.kGGGGTTTTGk.',
  '.kTGGTTTTTTk.',
  '..kkTTTTTkk..',
  '....kkkkk....',
  '.....knk.....',
  '.....knk.....',
  '....kknkk....',
];
const TREE_INK = { k: K, G: '#3f9a4f', l: '#7cc267', T: '#2c7a47', n: '#8b5a2b' };

const BUSH = ['.kkkk.kkk..', 'kGGGGkGGGk.', 'kGlGGGGGGGk', 'kGGGGGTGGTk', '.kkkkkkkkk.'];

const CRATES = [
  '....kkkkkkkk....',
  '....keeeeeek....',
  '....kettttek....',
  '....ketnntek....',
  '....kettttek....',
  'kkkkkkkkkkkkkkkk',
  'keeeeeekkeeeeeek',
  'kettttekkettttek',
  'ketnntekketnntek',
  'kettttekkettttek',
  'kkkkkkkkkkkkkkkk',
];
const CRATE_INK = { k: K, e: '#e0c389', t: '#c98f4f', n: '#8b5a2b' };

let GROUND: PathSet | null = null;

/** 地面：水泥场地、草坪、两条路、围栏和大门、树 */
export function groundArt(): PathSet {
  if (GROUND) return GROUND;
  const W = CAMPUS_W;
  const H = CAMPUS_H;
  const c = new Canvas(W, H);
  const yard = '#bcc6cf';
  const joint = '#a9b4bf';
  const grass = '#5fa757';
  const grassDark = '#4f9449';
  const grassLight = '#7cc267';
  const road = '#454c60';
  const roadDark = '#363c4e';
  const curb = '#e6ecf1';

  // 场地：水泥地坪，一格一格的伸缩缝
  c.rect(2, 2, W - 4, H - 4, yard);
  for (let x = 18; x < W - 4; x += 16) c.rect(x, 2, 1, H - 4, joint);
  for (let y = 18; y < H - 4; y += 16) c.rect(2, y, W - 4, 1, joint);

  // 草坪：靠围栏的一圈，和楼与楼之间的几块
  const lawn = (x: number, y: number, w: number, h: number) => {
    c.rect(x, y, w, h, grass);
    c.rect(x, y, w, 1, grassLight);
    for (let j = y + 2; j < y + h - 1; j += 3) {
      for (let i = x + ((j * 5) % 7); i < x + w - 1; i += 7) c.set(i, j, grassDark).set(i + 1, j - 1, grassDark);
    }
  };
  lawn(2, 2, W - 4, 9);
  lawn(2, 11, 8, 73);
  lawn(W - 8, 11, 6, 73);
  lawn(105, 46, 16, 28);
  lawn(167, 46, 14, 28);
  lawn(223, 46, 14, 28);
  lawn(2, 108, 3, 72);
  lawn(W - 5, 108, 3, 72);
  lawn(147, 150, 4, 30);
  lawn(171, 150, 6, 30);
  lawn(239, 140, 6, 40);
  lawn(91, 140, 6, 40);

  // 横着的主路，和从大门进来的那一条
  const hy = 88;
  const vx = 152;
  c.rect(2, hy - 2, W - 4, 2, curb).rect(2, hy + 18, W - 4, 2, curb);
  c.rect(2, hy, W - 4, 18, road);
  c.rect(2, hy, W - 4, 1, roadDark).rect(2, hy + 17, W - 4, 1, roadDark);
  c.rect(vx - 2, hy + 18, 2, H - hy - 20, curb).rect(vx + 18, hy + 18, 2, H - hy - 20, curb);
  c.rect(vx, hy + 17, 18, H - hy - 19, road);
  for (let x = 8; x < W - 10; x += 12) {
    if (x > vx - 8 && x < vx + 22) continue;
    c.rect(x, hy + 8, 6, 2, LIT);
  }
  for (let y = hy + 24; y < H - 14; y += 12) c.rect(vx + 8, y, 2, 6, LIT);
  // 路口的斑马线
  for (let x = vx + 1; x < vx + 17; x += 4) c.rect(x, hy + 20, 2, 6, curb);

  // 围栏：一圈铁栏杆，隔一段一根柱子；下边正中是大门
  const fence = (x: number, y: number, w: number, h: number) => {
    c.rect(x, y, w, h, K);
    if (w > h) for (let i = x + 1; i < x + w - 1; i += 6) c.rect(i, y, 2, h, '#566c86');
    else for (let j = y + 1; j < y + h - 1; j += 6) c.rect(x, j, w, 2, '#566c86');
  };
  fence(0, 0, W, 2);
  fence(0, 0, 2, H);
  fence(W - 2, 0, 2, H);
  fence(0, H - 2, vx - 4, 2);
  fence(vx + 22, H - 2, W - vx - 22, 2);
  for (const x of [vx - 6, vx + 20]) {
    c.box(x, H - 12, 6, 12, K, '#e0c389');
    c.rect(x + 1, H - 11, 4, 1, WHITE);
    c.box(x - 1, H - 14, 8, 3, K, '#b13e53');
  }

  // 路灯：立在楼与楼之间，楼前的地方留给牌子
  for (const x of [24, 113, 174, 230]) {
    c.rect(x, hy - 12, 1, 11, K);
    c.box(x - 2, hy - 14, 5, 3, K, LIT);
  }

  // 树、灌木、货箱
  for (const [x, y] of [
    [106, 44],
    [168, 44],
    [224, 44],
    [W - 15, 40],
    [-1, 60],
  ])
    c.stamp(TREE, x, y, TREE_INK);
  for (const x of [20, 58, 96, 140, 200, 250]) c.stamp(BUSH, x, 4, { k: K, G: '#3f9a4f', l: '#7cc267', T: '#2c7a47' });
  c.stamp(CRATES, 72, 168, CRATE_INK);

  GROUND = c.toPaths();
  return GROUND;
}
