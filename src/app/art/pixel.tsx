import type { ReactNode } from 'react';

/**
 * 像素图。每张图是一组字符串，一个字符一个像素，颜色查下面的色板。
 * 画成 SVG 的小方块：放大不糊，不用带图片文件，单文件版照常可用。
 * 都是装饰，旁边总有文字，所以对读屏软件隐藏。
 *
 * 色板以 Sweetie 16 为底，另加木头、肤色和车间地面的几种颜色。
 * “#”不是固定的颜色：它跟着所在位置的文字颜色走，用来画按钮上的小图标。
 */
export const INK: Record<string, string> = {
  k: '#1a1c2c',
  P: '#5d275d',
  r: '#b13e53',
  o: '#ef7d57',
  y: '#ffcd75',
  l: '#a7f070',
  G: '#38b764',
  T: '#257179',
  N: '#29366f',
  b: '#3b5dc9',
  c: '#41a6f6',
  C: '#73eff7',
  w: '#f4f4f4',
  a: '#c7d2dc',
  g: '#94b0c2',
  d: '#566c86',
  s: '#333c57',
  // 木头和肤色
  n: '#8b5a2b',
  t: '#c98f4f',
  e: '#e0c389',
  p: '#f2c9a0',
  // 车间地面：绿色地坪漆
  f: '#4c9a6a',
  F: '#428a5d',
  // 奖章的暗面
  Y: '#c58a2c',
  // 厂区的草地，和厂区全景里的草坪同色
  m: '#5fa757',
  M: '#4f9449',
  L: '#7cc267',
  // 物流区：探查过的地砖、禁行区的底色
  B: '#8fc4f5',
  R: '#f6c9c9',
  '#': 'currentColor',
};

/** 场景里直接用到的几种颜色，和色板一致 */
export const TONE = {
  outline: INK.k,
  steelLight: '#dfe7ee',
  steel: INK.g,
  steelDark: INK.d,
  slate: INK.s,
  yellow: INK.y,
  yellowLight: '#ffe7a8',
  yellowDark: '#c58a2c',
  blueLight: '#cfe3fb',
  blue: INK.b,
  wood: INK.t,
  woodLight: INK.e,
  woodDark: INK.n,
  white: INK.w,
  red: INK.r,
  green: INK.G,
};

// ---------- 大块的图用程序画：一张字符网格，往上面填矩形 ----------

class Grid {
  private cells: string[][];
  constructor(
    readonly w: number,
    readonly h: number,
    fill = '.',
  ) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
  }
  set(x: number, y: number, ch: string): this {
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.cells[y][x] = ch;
    return this;
  }
  rect(x: number, y: number, w: number, h: number, ch: string): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, ch);
    return this;
  }
  /** 带描边的矩形 */
  box(x: number, y: number, w: number, h: number, edge: string, fill: string): this {
    return this.rect(x, y, w, h, edge).rect(x + 1, y + 1, w - 2, h - 2, fill);
  }
  /** 一行里的一段：第 y 行，从 x 起 w 格 */
  span(y: number, x: number, w: number, ch: string): this {
    return this.rect(x, y, w, 1, ch);
  }
  /** 给画好的形状描一圈边：挨着形状的空格子填上 ch */
  outline(ch: string): this {
    const hit: [number, number][] = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.cells[y][x] !== '.') continue;
        const near = [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ].some(([i, j]) => i >= 0 && i < this.w && j >= 0 && j < this.h && this.cells[j][i] !== '.');
        if (near) hit.push([x, y]);
      }
    for (const [x, y] of hit) this.cells[y][x] = ch;
    return this;
  }
  rows(): string[] {
    return this.cells.map((row) => row.join(''));
  }
}

/** 地面：一块地砖，右边和下边是砖缝。地坪漆是平的，只有两处磨痕 */
function floorTile(): string[] {
  const g = new Grid(16, 16, 'f');
  g.rect(15, 0, 1, 16, 'F').rect(0, 15, 16, 1, 'F');
  for (const [x, y] of [
    [4, 5],
    [11, 10],
  ])
    g.set(x, y, 'F');
  return g.rows();
}

/** 后墙：波纹铁皮墙面，一扇窗、一盏灯、一块告示板，下面一道管子和黄黑警示条 */
function wallTile(): string[] {
  const W = 96;
  const H = 24;
  const g = new Grid(W, H, 'd');
  // 铁皮的波纹
  for (let x = 3; x < W; x += 4) g.rect(x, 2, 1, 16, 's');
  g.rect(0, 0, W, 1, 'k').rect(0, 1, W, 1, 's');
  // 窗：四格玻璃，上亮下暗，一道反光
  g.box(6, 4, 34, 11, 'k', 'c');
  g.rect(7, 11, 32, 3, 'b');
  for (const x of [14, 22, 30]) g.rect(x, 5, 1, 9, 'k');
  for (const x of [8, 16, 24, 32]) {
    g.set(x + 3, 6, 'C')
      .set(x + 2, 7, 'C')
      .set(x + 1, 8, 'C')
      .set(x + 3, 7, 'w');
  }
  g.rect(5, 15, 36, 1, 'k').rect(5, 16, 36, 1, 'g');
  // 壁灯
  g.box(49, 3, 8, 3, 'k', 's');
  g.box(50, 6, 6, 3, 'k', 'y');
  g.set(51, 7, 'w');
  // 告示板：红色的题头，下面几行字
  g.box(64, 4, 24, 11, 'k', 'w');
  g.rect(65, 5, 22, 2, 'r');
  for (const [x, y, n] of [
    [66, 8, 14],
    [66, 10, 18],
    [66, 12, 10],
  ])
    g.rect(x, y, n, 1, 'd');
  // 管子和法兰
  g.rect(0, 17, W, 1, 'k').rect(0, 18, W, 1, 'w').rect(0, 19, W, 1, 'g').rect(0, 20, W, 1, 'k');
  for (const x of [44, 92]) g.box(x, 16, 3, 6, 'k', 'g');
  // 警示条
  for (let y = 21; y < H; y++) for (let x = 0; x < W; x++) g.set(x, y, (x + y) % 8 < 4 ? 'y' : 'k');
  g.rect(0, 21, W, 1, 'k');
  return g.rows();
}

/** 厂区页的底：草地，一块 16 格，上面几撮深色的草和两点亮色 */
function yardTile(): string[] {
  const g = new Grid(16, 16, 'm');
  for (const [x, y] of [
    [2, 3],
    [10, 6],
    [5, 12],
    [13, 14],
  ])
    g.set(x, y, 'M').set(x + 1, y - 1, 'M');
  g.set(7, 2, 'L').set(14, 9, 'L');
  return g.rows();
}

/**
 * 奖章：一条蓝绶带，下面一块八角的章。铜、银、金三档不只靠颜色区分：
 * 章面上的横杠是一道、两道、三道。
 */
function medalArt(tone: string, shade: string, pips: number): string[] {
  const g = new Grid(12, 14);
  g.box(3, 0, 6, 5, 'k', 'b').rect(5, 1, 2, 3, 'c');
  const inset = [3, 2, 1, 1, 1, 1, 1, 1, 2, 3];
  inset.forEach((x, i) => g.rect(x, 4 + i, 12 - 2 * x, 1, 'k'));
  inset.slice(1, -1).forEach((x, i) => g.rect(x + 1, 5 + i, 10 - 2 * x, 1, tone));
  // 右下是暗面，左上一道高光
  g.rect(9, 8, 1, 3, shade).rect(8, 11, 2, 1, shade).rect(6, 12, 3, 1, shade);
  g.set(3, 6, 'w').set(2, 7, 'w');
  for (const y of pips === 1 ? [8] : pips === 2 ? [7, 9] : [6, 8, 10]) g.rect(4, y, 4, 1, 'k');
  return g.rows();
}

/** 工牌：一个夹子，一张白卡片，上面一张戴安全帽的照片和几行字 */
function badgeArt(): string[] {
  const g = new Grid(14, 18);
  g.box(0, 3, 14, 15, 'k', 'w');
  g.box(5, 0, 4, 5, 'k', 'b');
  g.rect(1, 16, 12, 1, 'a');
  g.box(2, 6, 6, 7, 'k', 'c');
  g.rect(4, 7, 2, 1, 'y').rect(3, 8, 4, 1, 'y').rect(4, 9, 2, 1, 'p').rect(3, 10, 4, 2, 'b');
  g.rect(9, 7, 3, 1, 'd').rect(9, 9, 3, 1, 'd').rect(9, 11, 2, 1, 'd');
  g.rect(2, 14, 10, 1, 'r');
  return g.rows();
}

// ---------- 物流区的地面：一格 16×16 ----------

/** 仓库的地砖：水泥地，右边和下边是砖缝。explored 是探查过的：蓝色，里面多一圈线 */
function depotTile(explored: boolean): string[] {
  const g = new Grid(16, 16, explored ? 'B' : 'a');
  g.rect(15, 0, 1, 16, explored ? 'c' : 'g').rect(0, 15, 16, 1, explored ? 'c' : 'g');
  if (explored) {
    g.rect(1, 1, 13, 1, 'c').rect(1, 13, 13, 1, 'c').rect(1, 1, 1, 13, 'c').rect(13, 1, 1, 13, 'c');
  } else {
    g.set(4, 5, 'g').set(11, 10, 'g');
  }
  return g.rows();
}

/** 货架：三层，每层摆着几只箱子 */
function shelfTile(): string[] {
  const g = new Grid(16, 16, 's');
  g.box(0, 0, 16, 16, 'k', 's');
  const boxes = [
    ['t', 'b', 't'],
    ['G', 't', 'o'],
    ['t', 't', 'b'],
  ];
  boxes.forEach((row, level) => {
    const y = 1 + level * 5;
    row.forEach((ink, i) => {
      const x = 1 + i * 5;
      g.rect(x, y + 1, 4, 3, ink)
        .rect(x, y + 1, 4, 1, 'e')
        .set(x + 1, y + 2, 'k');
    });
    if (level < 2) g.rect(1, y + 4, 14, 1, 'g');
  });
  return g.rows();
}

/** 禁行区：浅红的地面上一道道红色斜线 */
function zoneTile(): string[] {
  const g = new Grid(16, 16, 'R');
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x + y) % 8 < 2) g.set(x, y, 'r');
  return g.rows();
}

/** 护栏：围着格子一圈黄黑相间的栏杆。盖在禁行区上面 */
function fenceArt(): string[] {
  const g = new Grid(16, 16);
  for (let i = 0; i < 16; i++) {
    const ink = i % 4 < 2 ? 'y' : 'k';
    for (const t of [0, 1])
      g.set(i, t, ink)
        .set(i, 15 - t, ink)
        .set(t, i, ink)
        .set(15 - t, i, ink);
  }
  g.rect(2, 2, 12, 1, 'k').rect(2, 13, 12, 1, 'k').rect(2, 2, 1, 12, 'k').rect(13, 2, 1, 12, 'k');
  return g.rows();
}

/** 学生摆的障碍：一块橙白相间的路障，顶上一盏黄灯 */
function barrierArt(): string[] {
  const g = new Grid(16, 16);
  g.box(6, 1, 4, 4, 'k', 'y');
  g.box(1, 4, 14, 6, 'k', 'w');
  for (let y = 5; y < 9; y++) for (let x = 2; x < 14; x++) if ((x + y) % 4 < 2) g.set(x, y, 'o');
  g.rect(3, 10, 2, 4, 'k').rect(11, 10, 2, 4, 'k').rect(2, 13, 4, 1, 'k').rect(10, 13, 4, 1, 'k');
  return g.rows();
}

/** 油污：地上一摊深色的油，旁边溅出一滴 */
function oilArt(): string[] {
  const g = new Grid(16, 16);
  g.span(4, 5, 4, 's').span(5, 3, 8, 's').span(6, 3, 10, 's').span(7, 3, 10, 's').span(8, 4, 9, 's').span(9, 6, 6, 's');
  g.span(12, 12, 2, 's');
  g.outline('k');
  g.set(6, 5, 'w').set(5, 6, 'w').set(9, 8, 'd').set(10, 8, 'd');
  return g.rows();
}

/** 充电桩：一块深色的充电板，上面一道闪电，角上一盏绿灯 */
function chargerArt(): string[] {
  const g = new Grid(16, 16);
  g.box(2, 2, 12, 12, 'k', 's');
  g.span(4, 8, 2, 'y').span(5, 7, 2, 'y').span(6, 6, 2, 'y').span(7, 6, 4, 'y');
  g.span(8, 8, 2, 'y').span(9, 7, 2, 'y').span(10, 6, 2, 'y');
  g.set(12, 3, 'l');
  return g.rows();
}

/** 起点：地上画的停车位，四个角各一道蓝色的折线 */
function startArt(): string[] {
  const g = new Grid(16, 16);
  for (const [x, y, dx, dy] of [
    [1, 1, 1, 1],
    [14, 1, -1, 1],
    [1, 14, 1, -1],
    [14, 14, -1, -1],
  ]) {
    for (let i = 0; i < 5; i++) {
      g.set(x + i * dx, y, 'b')
        .set(x + i * dx, y + dy, 'b')
        .set(x, y + i * dy, 'b')
        .set(x + dx, y + i * dy, 'b');
    }
  }
  return g.rows();
}

/** 终点：装配线的交货口，黑白格 */
function goalArt(): string[] {
  const g = new Grid(16, 16);
  g.box(1, 1, 14, 14, 'k', 'w');
  for (let y = 2; y < 14; y++)
    for (let x = 2; x < 14; x++)
      if ((Math.floor((x - 2) / 3) + Math.floor((y - 2) / 3)) % 2 === 0) g.set(x, y, 'k');
  return g.rows();
}

/** 箭头：朝上，黑色，外面一圈白边，压在什么地面上都看得清。别的方向是把它转过去 */
function arrowArt(): string[] {
  const g = new Grid(11, 11);
  g.span(1, 5, 1, 'k').span(2, 4, 3, 'k').span(3, 3, 5, 'k').span(4, 2, 7, 'k');
  g.rect(4, 5, 3, 5, 'k');
  g.outline('w');
  return g.rows();
}

/** 导航芯片：一块芯片，屏幕上画着它找路的办法 */
function chipArt(kind: 'bfs' | 'dfs' | 'greedy' | 'astar'): string[] {
  const g = new Grid(16, 16);
  for (const x of [3, 6, 9, 12]) g.rect(x, 0, 1, 2, 'k').rect(x, 14, 1, 2, 'k');
  g.box(1, 2, 14, 12, 'k', 'T');
  g.box(3, 4, 10, 8, 'k', 's');
  if (kind === 'bfs') {
    // 一圈一圈向外
    g.rect(7, 7, 2, 2, 'l');
    g.span(5, 5, 6, 'C').span(10, 5, 6, 'C').rect(5, 5, 1, 6, 'C').rect(10, 5, 1, 6, 'C');
  } else if (kind === 'dfs') {
    // 一条道拐来拐去
    g.rect(5, 5, 1, 5, 'y').span(9, 5, 3, 'y').rect(7, 6, 1, 4, 'y').span(6, 7, 4, 'y').rect(10, 6, 1, 5, 'y');
  } else if (kind === 'greedy') {
    // 一支箭直奔靶子
    g.span(8, 4, 5, 'w').set(8, 7, 'w').set(8, 9, 'w').set(7, 6, 'w').set(7, 10, 'w');
    g.rect(10, 6, 2, 4, 'r').set(10, 7, 'w');
  } else {
    // 一颗星
    g.rect(7, 5, 2, 6, 'y').rect(5, 7, 6, 2, 'y').set(6, 6, 'y').set(9, 6, 'y').set(6, 9, 'y').set(9, 9, 'y');
  }
  return g.rows();
}

// ---------- 能源站 ----------

/**
 * 配电柜里的一只开关，一个班次一只。合着的时候手柄在上、灯是绿的；
 * 跳闸的时候手柄掉到下面、灯是红的：手柄的位置不一样，不只靠颜色区分。
 */
function breakerArt(tripped: boolean): string[] {
  const g = new Grid(12, 16);
  g.box(0, 0, 12, 16, 'k', 'a');
  for (const [x, y] of [
    [0, 0],
    [11, 0],
    [0, 15],
    [11, 15],
  ])
    g.set(x, y, '.');
  // 指示灯
  g.box(2, 2, 8, 4, 'k', tripped ? 'r' : 'G');
  g.set(3, 3, tripped ? 'o' : 'l');
  // 手柄的槽，和槽里的手柄
  g.box(3, 7, 6, 8, 'k', 's');
  if (tripped) g.rect(4, 11, 4, 3, 'o').rect(4, 11, 4, 1, 'y');
  else g.rect(4, 8, 4, 3, 'w').rect(4, 10, 4, 1, 'g');
  return g.rows();
}

/** 配电房里用电的设备：一台电机带着飞轮。停转时机身发灰，指示灯是红的，飞轮上没有反光 */
function motorArt(running: boolean): string[] {
  const g = new Grid(26, 18);
  // 底座和地脚
  g.box(1, 14, 24, 3, 'k', 'd').rect(2, 15, 22, 1, 's');
  g.rect(3, 17, 3, 1, 'k').rect(20, 17, 3, 1, 'k');
  // 机身和散热片
  g.box(2, 4, 16, 11, 'k', running ? 'b' : 'd');
  g.rect(3, 5, 14, 1, running ? 'c' : 'g');
  for (const x of [5, 8, 11, 14]) g.rect(x, 7, 1, 7, running ? 'N' : 's');
  // 接线盒和指示灯
  g.box(6, 1, 8, 4, 'k', 'a');
  g.set(8, 2, running ? 'l' : 'r').set(9, 2, running ? 'G' : 'r');
  // 轴和飞轮
  g.rect(18, 9, 2, 2, 'a');
  g.box(20, 3, 5, 13, 'k', 'g');
  g.rect(21, 4, 1, 11, 'a');
  if (running) g.rect(22, 6, 2, 2, 'y').rect(22, 12, 2, 2, 'y');
  else g.rect(22, 9, 2, 2, 'd');
  return g.rows();
}

/** 浪费箱：一只敞口的铁皮箱，里面露着几枚硬币 */
function wasteBinArt(): string[] {
  const g = new Grid(16, 13);
  g.box(0, 3, 16, 10, 'k', 'd');
  g.rect(1, 4, 14, 1, 'g').rect(1, 5, 14, 2, 's');
  g.rect(3, 9, 10, 1, 's').rect(3, 11, 10, 1, 's');
  // 箱口露出来的硬币
  g.rect(3, 4, 3, 2, 'y').rect(7, 3, 3, 3, 'y').rect(11, 4, 2, 2, 'y');
  g.set(8, 2, 'k').set(7, 2, 'k').set(9, 2, 'k').set(8, 4, 'Y');
  return g.rows();
}

/** 预估器：一台带屏幕的小机器，屏幕上一条往右上走的线，下面两个旋钮 */
function predictorArt(): string[] {
  const g = new Grid(16, 16);
  g.box(1, 1, 14, 13, 'k', 'g');
  g.rect(2, 2, 12, 1, 'a');
  g.box(3, 3, 10, 6, 'k', 's');
  for (const [x, y] of [
    [4, 7],
    [5, 7],
    [6, 6],
    [7, 6],
    [8, 5],
    [9, 5],
    [10, 4],
    [11, 4],
  ])
    g.set(x, y, 'y');
  g.set(5, 5, 'C').set(8, 7, 'C').set(10, 6, 'C');
  g.box(3, 10, 3, 3, 'k', 'w').box(7, 10, 3, 3, 'k', 'w');
  g.set(12, 11, 'l');
  g.rect(3, 14, 2, 1, 'k').rect(11, 14, 2, 1, 'k');
  return g.rows();
}

/** 墙根的配电柜：两扇门，左边一块黄底的闪电警示牌，顶上三盏灯 */
function cabinetArt(): string[] {
  const g = new Grid(16, 22);
  g.box(0, 0, 16, 22, 'k', 'g');
  g.rect(1, 1, 14, 1, 'a').rect(14, 2, 1, 19, 'd');
  g.set(3, 3, 'l').set(5, 3, 'y').set(7, 3, 'r');
  g.box(2, 5, 6, 15, 'k', 'a').box(8, 5, 6, 15, 'k', 'a');
  g.rect(3, 7, 4, 5, 'y');
  for (const [x, y] of [
    [5, 7],
    [4, 8],
    [4, 9],
    [5, 9],
    [5, 10],
    [4, 11],
  ])
    g.set(x, y, 'k');
  g.rect(9, 10, 1, 4, 'k');
  for (const y of [14, 16, 18]) g.rect(3, y, 4, 1, 'd');
  for (const y of [16, 18]) g.rect(10, y, 3, 1, 'd');
  return g.rows();
}

/** 墙根的电缆盘：两片木盘夹着一卷橙色的电缆 */
function reelArt(): string[] {
  const g = new Grid(18, 16);
  g.box(0, 0, 4, 16, 'k', 't').box(14, 0, 4, 16, 'k', 't');
  g.rect(1, 1, 1, 14, 'e').rect(15, 1, 1, 14, 'e');
  g.box(3, 3, 12, 10, 'k', 'o');
  for (const y of [5, 7, 9, 11]) g.rect(4, y, 10, 1, 'r');
  return g.rows();
}

/** 墙根的工具柜：红色的铁皮柜，四层抽屉，底下两个轮子 */
function toolchestArt(): string[] {
  const g = new Grid(18, 21);
  g.box(0, 0, 18, 19, 'k', 'r');
  g.rect(1, 1, 16, 1, 'o').rect(16, 2, 1, 16, 'P');
  for (const y of [2, 6, 10, 14]) {
    g.box(2, y, 14, 4, 'k', 'r');
    g.rect(3, y + 1, 12, 1, 'o');
    g.rect(7, y + 2, 4, 1, 'a');
  }
  g.box(2, 18, 4, 3, 'k', 'd').box(12, 18, 4, 3, 'k', 'd');
  return g.rows();
}

// ---------- 维修站 ----------

/**
 * 诊断车间里的一台设备，落箱之后有四个样子，形状各不相同，不只靠颜色区分：
 *   run    放行、照常运转：绿灯，机身上一个转着的轮子
 *   fix    停机检修（真有故障）：机身上压着一把扳手
 *   tag    白停了一个班（误停）：右上角挂着一块黄牌
 *   smoke  漏掉的故障：机身发暗、裂了一道口子、红灯（上面另外冒着烟）
 */
function unitArt(state: 'run' | 'fix' | 'tag' | 'smoke'): string[] {
  const g = new Grid(12, 12);
  const dark = state === 'smoke';
  // 地脚和机身
  g.rect(1, 11, 3, 1, 'k').rect(8, 11, 3, 1, 'k');
  g.box(0, 2, 12, 9, 'k', dark ? 's' : 'g');
  g.rect(1, 3, 10, 1, dark ? 'd' : 'a');
  // 顶上的指示灯
  g.box(2, 0, 4, 3, 'k', state === 'run' ? 'l' : state === 'smoke' ? 'r' : 'y');
  if (state === 'run') {
    // 轮子
    g.box(4, 5, 5, 5, 'k', 'w').set(6, 7, 'k');
  } else if (state === 'fix') {
    // 扳手：一道斜着的白杠，一头开着口
    for (let i = 0; i < 5; i++) g.set(3 + i, 9 - i, 'w').set(4 + i, 9 - i, 'w');
    g.set(8, 4, 'w').set(9, 4, 'w').set(9, 6, 'w').set(9, 5, 'k').set(2, 9, 'k');
  } else if (state === 'tag') {
    // 轮子停着，右上角一块黄牌
    g.box(2, 5, 5, 5, 'k', 'a').set(4, 7, 'k');
    g.box(7, 1, 5, 6, 'k', 'y').rect(9, 3, 1, 2, 'k');
  } else {
    // 裂口
    for (const [x, y] of [
      [5, 4],
      [6, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [6, 9],
    ])
      g.set(x, y, 'o');
    g.set(9, 5, 'r').set(3, 8, 'k');
  }
  return g.rows();
}

/** 体检卡：一张小卡片，上面一条蓝边，三行读数，一段波形 */
function checkCardArt(): string[] {
  const g = new Grid(10, 12);
  g.box(0, 0, 10, 12, 'k', 'w');
  g.rect(1, 1, 8, 2, 'c');
  g.rect(2, 4, 5, 1, 'd').rect(2, 6, 3, 1, 'd');
  for (const [x, y] of [
    [2, 9],
    [3, 8],
    [4, 9],
    [5, 10],
    [6, 9],
    [7, 8],
  ])
    g.set(x, y, 'r');
  return g.rows();
}

/** 只会切一刀的小学习机：一个小方盒，屏幕上一道竖线把两边分开，顶上一根天线 */
function stumpArt(): string[] {
  const g = new Grid(12, 14);
  g.rect(5, 0, 2, 1, 'y').rect(5, 1, 2, 2, 'k');
  g.box(0, 3, 12, 10, 'k', 'T');
  g.box(2, 5, 8, 6, 'k', 's');
  g.rect(6, 6, 1, 4, 'y');
  g.set(4, 7, 'c').set(4, 9, 'c').set(8, 7, 'o').set(8, 8, 'o');
  g.rect(1, 13, 3, 1, 'k').rect(8, 13, 3, 1, 'k');
  return g.rows();
}

// ---------- 小图一格一格手画 ----------

const ART: Record<string, string[]> = {
  /** 维修站的诊断车间：设备的四个样子、冒的烟、体检卡、只会切一刀的小学习机 */
  'repair:unit': unitArt('run'),
  'repair:unit-fix': unitArt('fix'),
  'repair:unit-tag': unitArt('tag'),
  'repair:unit-smoke': unitArt('smoke'),
  'repair:puff': ['.aa..', 'awwa.', 'awwwa', '.awa.', '..a..'],
  'repair:card': checkCardArt(),
  'repair:stump': stumpArt(),
  'breaker:on': breakerArt(false),
  'breaker:off': breakerArt(true),
  /** 配电房：用电的设备（开着、停转）、浪费箱、掉进箱里的硬币 */
  'power:motor': motorArt(true),
  'power:motor-off': motorArt(false),
  'power:bin': wasteBinArt(),
  'power:coin': ['.kkkkk.', 'kyyyyyk', 'kyYYYyk', 'kyYyYyk', 'kyYYYyk', 'kyyyyyk', '.kkkkk.'],
  /** 能源站第 4 关：U 形槽里的小车（预估器现在的位置） */
  'power:cart': ['.kkkkkkkkk.', 'kyyyyyyyyyk', 'kyoooooooyk', 'kyoooooooyk', 'kkkkkkkkkkk', '.kkk...kkk.', '.kak...kak.', '.kkk...kkk.'],
  predictor: predictorArt(),
  'prop:cabinet': cabinetArt(),
  'prop:reel': reelArt(),
  'prop:toolchest': toolchestArt(),

  /** 能源站的四块仪表，都是 16×16。负载表：一格一格亮起来的电平表 */
  'meter:load': [
    '................',
    '...kkkkkkkkkk...',
    '...kssssssssk...',
    '...ksddddddsk...',
    '...kssssssssk...',
    '...ksddddddsk...',
    '...kssssssssk...',
    '...ksyyyyyysk...',
    '...kssssssssk...',
    '...ksGGGGGGsk...',
    '...kssssssssk...',
    '...ksGGGGGGsk...',
    '...kssssssssk...',
    '...kkkkkkkkkk...',
    '....kk....kk....',
    '................',
  ],
  /** 转速表：圆表盘，一根指针，右上一段红线区，下面一个读数窗 */
  'meter:speed': [
    '................',
    '.....kkkkkk.....',
    '...kkwwwwwwkk...',
    '..kwwkwwwwkwrk..',
    '.kwwwwwwwwwkwrk.',
    'kwkwwwwwwwkwwwrk',
    'kwwwwwwwwkwwwwrk',
    'kwwwwwwkkwwwwwwk',
    'kwkwwwwkkwwwwkwk',
    'kwwwwwwwwwwwwwwk',
    '.kwwwssssssswwk.',
    '.kwwwsyysyysswk.',
    '..kkwwwwwwwwkk..',
    '....kkkkkkkk....',
    '................',
    '................',
  ],
  /** 温度计：一根玻璃管，红色的液柱，旁边几道刻度 */
  'meter:temp': [
    '................',
    '......kkkk......',
    '.....kwwwwk.....',
    '.....kwwwwk.k...',
    '.....kwwwwk.....',
    '.....kwrrwk.kk..',
    '.....kwrrwk.....',
    '.....kwrrwk.k...',
    '.....kwrrwk.....',
    '.....kwrrwk.kk..',
    '....kkwrrwkk....',
    '...kwwrrrrwwk...',
    '...kwrrrrrrwk...',
    '...kwrrrrrrwk...',
    '....kwrrrrwk....',
    '.....kkkkkk.....',
  ],
  /** 班组牌：挂着的一块黄牌子，上面一个编号 */
  'meter:crew': [
    '................',
    '....k......k....',
    '....k......k....',
    '.kkkkkkkkkkkkkk.',
    '.kyyyyyyyyyyyyk.',
    '.kyyykkkkkyyyyk.',
    '.kyyyyyyykyyyyk.',
    '.kyyyyyyykyyyyk.',
    '.kyyyykkkkyyyyk.',
    '.kyyyyyyykyyyyk.',
    '.kyyyyyyykyyyyk.',
    '.kyyykkkkkyyyyk.',
    '.kyyyyyyyyyyyyk.',
    '.kYYYYYYYYYYYYk.',
    '.kkkkkkkkkkkkkk.',
    '................',
  ],

  'tile:floor': floorTile(),
  'tile:wall': wallTile(),
  'tile:yard': yardTile(),
  'medal:pass': medalArt('t', 'n', 1),
  'medal:good': medalArt('a', 'g', 2),
  'medal:excellent': medalArt('y', 'Y', 3),
  badge: badgeArt(),
  'lg:floor': depotTile(false),
  'lg:explored': depotTile(true),
  'lg:shelf': shelfTile(),
  'lg:zone': zoneTile(),
  'lg:fence': fenceArt(),
  'lg:block': barrierArt(),
  'lg:oil': oilArt(),
  'lg:charger': chargerArt(),
  'lg:start': startArt(),
  'lg:goal': goalArt(),
  'lg:arrow': arrowArt(),
  'chip:bfs': chipArt('bfs'),
  'chip:dfs': chipArt('dfs'),
  'chip:greedy': chipArt('greedy'),
  'chip:astar': chipArt('astar'),

  /** 师傅：黄安全帽，白眉白胡子，蓝工装，左胸一块工牌 */
  master: [
    '................................',
    '............kkkkkkkk............',
    '..........kkyyyyyyyykk..........',
    '.........kyyywwyyyyyyyk.........',
    '........kyyywwyyyyyyyyyk........',
    '.......kyyyywyyyyyyyyyyyk.......',
    '.......kyyyyyyyyyyyyyyyyk.......',
    '......kyyyyyyyyyyyyyyyyyyk......',
    '......kyyyyyyyyyyyyyyyyook......',
    '......kooooooooooooooooook......',
    '....kkyyyyyyyyyyyyyyyyyyyykk....',
    '....kkkkkkkkkkkkkkkkkkkkkkkk....',
    '.......kttttttttttttttttk.......',
    '.......kppddddppppddddppk.......',
    '.......kpppwkppppppwkpppk.......',
    '......kppppkkppppppkkppppk......',
    '......kppooppppptppppooppk......',
    '.......kpppppppttpppppppk.......',
    '.......kpppwwwwwwwwwwpppk.......',
    '.......kppwwwwwkkwwwwwppk.......',
    '.......kpwwgwwwwwwwwgwwpk.......',
    '........kwwwwgwwwwgwwwwk........',
    '.........kgwwwwwwwwwwgk.........',
    '..........kggwwwwwwggk..........',
    '.....kkkkkkkggggggggkkkkkkk.....',
    '...kcccccbbwkkkkkkkkwbbccccck...',
    '..kNbbbbbbbwwwwwwwwwwbbbbbbbNk..',
    '.kNbbbbbbbbbwwwwwwwwbbbbbbbbbNk.',
    '.kNbbyyybbbbbwwwwwwbbbbbbbbbbNk.',
    '.kNbbykybbbbbbwwwwbbbbbbbbbbbNk.',
    '.kNbbyyybbbbbbbwwbbbbbbbbbbbbNk.',
    '.kNbbbbbbbbbbbbbbbbbbbbbbbbbbNk.',
  ],

  /** 小机器人：守在生产线旁边，等着听安排 */
  robot: [
    '.......kk.......',
    '.......kk.......',
    '...kkkkkkkkkk...',
    '..kggggggggggk..',
    '..kgkkkkkkkkgk..',
    '..kgkCCkkCCkgk..',
    '..kgkCCkkCCkgk..',
    '..kgkkkkkkkkgk..',
    '..kggggggggggk..',
    '...kkkkkkkkkk...',
    '.kk.kddddddk.kk.',
    'kgk.kdyyGrdk.kgk',
    'kgk.kddddddk.kgk',
    '.k..kddddddk..k.',
    '....kkkkkkkk....',
    '....kd....dk....',
    '...kkk....kkk...',
    '................',
  ],

  /** 裂纹仪：放大镜对着一道裂纹 */
  'sensor:crack': [
    '................',
    '....kkkkkk......',
    '..kkCCCCCCkk....',
    '.kCCCwwCCCCCk...',
    '.kCCwCCrCCCCk...',
    'kCCCCCrrCCCCCk..',
    'kCCCCrrCCCCCCk..',
    'kCCCCCrrCCCCCk..',
    'kCCCCCCrrCCCCk..',
    '.kCCCCCCrCCCk...',
    '.kCCCCCCCCCCk...',
    '..kkCCCCCCkkk...',
    '....kkkkkknnk...',
    '..........knnk..',
    '...........knnk.',
    '............kkk.',
  ],
  /** 圆度仪：一只百分表 */
  'sensor:round': [
    '................',
    '.....kkkkkk.....',
    '...kkwwwwwwkk...',
    '..kwwwkwwkwwwk..',
    '.kwwwwwwwwrwwwk.',
    '.kwkwwwwwrwwkwk.',
    '.kwwwwwwrwwwwwk.',
    '.kwwwwwkkwwwwwk.',
    '.kwkwwwkkwwwkwk.',
    '.kwwwwwwwwwwwwk.',
    '..kwwwkwwkwwwk..',
    '...kkwwwwwwkk...',
    '.....kkkkkk.....',
    '.......kk.......',
    '......kbbk......',
    '.......kk.......',
  ],
  /** 颜色仪：一灰一蓝两块色板 */
  'sensor:tray': [
    '................',
    '................',
    '.kkkkkkk.kkkkkkk',
    '.kgggggk.kccccck',
    '.kgwgggk.kcwccck',
    '.kgggggk.kccccck',
    '.kgggggk.kccccck',
    '.kdddddk.kbbbbbk',
    '.kkkkkkk.kkkkkkk',
    '....k.......k...',
    '....kkkkkkkkk...',
    '........k.......',
    '......kkkkk.....',
    '......kyyyk.....',
    '......kkkkk.....',
    '................',
  ],
  /** 粗糙度仪：一根探针划过起伏的表面 */
  'sensor:rough': [
    '................',
    '.....kkkkkk.....',
    '.....kggggk.....',
    '.....kgwwgk.....',
    '.....kggggk.....',
    '.....kkkkkk.....',
    '.......kk.......',
    '.......kk.......',
    '.......rr.......',
    '................',
    '..k...k...k...k.',
    '.kdk.kdk.kdk.kdk',
    'kdddkdddkdddkddd',
    'dddddddddddddddd',
    'kkkkkkkkkkkkkkkk',
    '................',
  ],
  /** 称重台：台面上一只表头 */
  'sensor:weight': [
    '................',
    '......kkkk......',
    '.....kwwwwk.....',
    '.....kwrwwk.....',
    '.....kwwwwk.....',
    '......kkkk......',
    '.......kk.......',
    '.......kk.......',
    '.kkkkkkkkkkkkkk.',
    '.kggggggggggggk.',
    '.kkkkkkkkkkkkkk.',
    '...kddddddddk...',
    '..kddddddddddk..',
    '..kdyydddddddk..',
    '..kkkkkkkkkkkk..',
    '................',
  ],
  /** 复检单读取器：一张单子，一道扫描线 */
  'sensor:recheck': [
    '................',
    '..kkkkkkkkkk....',
    '..kwwwwwwwwkk...',
    '..kwddddddwwk...',
    '..kwwwwwwwwwk...',
    '..kwddddwwwwk...',
    '..kwwwwwwwwwk...',
    '..kwkwkkwkwkk...',
    '..kwkwkkwkwwk...',
    '..kwwwwwwwwwk...',
    'rrrrrrrrrrrrrrrr',
    '..kwwwwwwwwwk...',
    '..kkkkkkkkkkk...',
    '................',
    '................',
    '................',
  ],
  /** 别的传感器：一只半圆的表盘 */
  sensor: [
    '................',
    '................',
    '....kkkkkkkk....',
    '..kkwwwwwwwwkk..',
    '.kwwwkwwwwkwwwk.',
    '.kwwwwwwwwwrwwk.',
    'kwwkwwwwwrrwkwwk',
    'kwwwwwwwrrwwwwwk',
    'kwwwwwwkkwwwwwwk',
    'kkkkkkkkkkkkkkkk',
    '.kddddddddddddk.',
    '.kdyydddddddGdk.',
    '.kkkkkkkkkkkkkk.',
    '................',
    '................',
    '................',
  ],
  /** 闸门：黄色的牌子，上面一个分岔的箭头 */
  gate: [
    '................',
    '................',
    '...kkkkkkkkkk...',
    '..kyyyyyyyyyyk..',
    '.kyyyyyyyyyyyyk.',
    'kyyyyyyysssssyyk',
    'kyyyyyysyyyyyyyk',
    'kysssssyyyyyyyyk',
    'kysssssyyyyyyyyk',
    'kyyyyyysyyyyyyyk',
    'kyyyyyyysssssyyk',
    '.kyyyyyyyyyyyyk.',
    '..kyyyyyyyyyyk..',
    '...kkkkkkkkkk...',
    '................',
    '................',
  ],
  /** 三段闸门：分成三岔 */
  band: [
    '................',
    '................',
    '...kkkkkkkkkk...',
    '..kyyyyyyyyyyk..',
    '.kyyyyyyyyyyyyk.',
    'kyyyyyyysssssyyk',
    'kyyyyyysyyyyyyyk',
    'kyssssssssssssyk',
    'kyssssssssssssyk',
    'kyyyyyysyyyyyyyk',
    'kyyyyyyysssssyyk',
    '.kyyyyyyyyyyyyk.',
    '..kyyyyyyyyyyk..',
    '...kkkkkkkkkk...',
    '................',
    '................',
  ],
  /** 学习机：一块带屏幕的芯片，屏幕上是它长出来的岔路 */
  learner: [
    '...k..k..k..k...',
    '...k..k..k..k...',
    '.kkkkkkkkkkkkkk.',
    '.kbbbbbbbbbbbbk.',
    '.kbkkkkkkkkkkbk.',
    '.kbksssGGssskbk.',
    '.kbkssGssGsskbk.',
    '.kbksGssssGskbk.',
    '.kbkGGssssGGkbk.',
    '.kbksssssssskbk.',
    '.kbkkkkkkkkkkbk.',
    '.kbbbbybbybbbbk.',
    '.kkkkkkkkkkkkkk.',
    '...k..k..k..k...',
    '...k..k..k..k...',
    '................',
  ],
  /** 视觉工位的相机：一个镜头朝下的铁盒子，角上一盏黄灯 */
  'vision:camera': [
    '......kkkk......',
    '.....kddddk.....',
    '.kkkkkkkkkkkkkk.',
    '.kggggggggggggk.',
    '.kgkkkkkkkkkygk.',
    '.kgksssssskgggk.',
    '.kgkscCCcskgggk.',
    '.kgksCwCcskgggk.',
    '.kgksCCccskgggk.',
    '.kgksccccskgggk.',
    '.kgksssssskgggk.',
    '.kgkkkkkkkkgggk.',
    '.kddddddddddddk.',
    '.kkkkkkkkkkkkkk.',
    '....kk....kk....',
    '....kk....kk....',
  ],
  /** 发货箱：木箱，一个对勾 */
  'bin:ship': [
    '................',
    '.kkkkkkkkkkkkkk.',
    '.knnnnnnnnnnnnk.',
    '.kkkkkkkkkkkkkk.',
    '.kttttttttttttk.',
    '.ktttttttttwttk.',
    '.kttttttttwwttk.',
    '.ktwtttttwwtttk.',
    '.ktwwtttwwttttk.',
    '.kttwwtwwtttttk.',
    '.ktttwwwttttttk.',
    '.kttttwtttttttk.',
    '.kttttttttttttk.',
    '.knnnnnnnnnnnnk.',
    '.kkkkkkkkkkkkkk.',
    '................',
  ],
  /** 报废箱：铁桶，一个叉 */
  'bin:scrap': [
    '................',
    '.kkkkkkkkkkkkkk.',
    '.kddddddddddddk.',
    '.kkkkkkkkkkkkkk.',
    '..kggggggggggk..',
    '..kgrrggggrrgk..',
    '..kggrrggrrggk..',
    '..kgggrrrrgggk..',
    '..kggggrrggggk..',
    '..kgggrrrrgggk..',
    '..kggrrggrrggk..',
    '..kgrrggggrrgk..',
    '..kggggggggggk..',
    '..kddddddddddk..',
    '..kkkkkkkkkkkk..',
    '................',
  ],
  /** 复核工位：夹板上的单子，角上一只放大镜 */
  'bin:review': [
    '................',
    '.....kkkkkk.....',
    '..kkkkddddkkkk..',
    '..kwwkkkkkkwwk..',
    '..kwwwwwwwwwwk..',
    '..kwddddddddwk..',
    '..kwwwwwwwwwwk..',
    '..kwddddddwwwk..',
    '..kwwwwwwwwwwk..',
    '..kwddddwwkkwk..',
    '..kwwwwwwkcckk..',
    '..kwwwwwwkcckk..',
    '..kwwwwwwwkkkkk.',
    '..kkkkkkkkkkkkkk',
    '..............kk',
    '................',
  ],

  /** 箱子上刷的记号：发货是对勾，报废是叉，复核是放大镜 */
  'mark:ship': [
    '..........kk',
    '.........kGk',
    '........kGGk',
    '.kk....kGGk.',
    'kGGk..kGGk..',
    'kGGGkkGGk...',
    '.kGGGGGk....',
    '..kGGGk.....',
    '...kGk......',
    '....k.......',
  ],
  'mark:scrap': [
    '.kk....kk.',
    'krrk..krrk',
    'krrrkkrrrk',
    '.krrrrrrk.',
    '..krrrrk..',
    '..krrrrk..',
    '.krrrrrrk.',
    'krrrkkrrrk',
    'krrk..krrk',
    '.kk....kk.',
  ],
  'mark:review': [
    '..kkkk....',
    '.kCCCCk...',
    'kCwCCCCk..',
    'kCCCCCCk..',
    'kCCCCCCk..',
    'kCCCCCCk..',
    '.kCCCCkk..',
    '..kkkkknk.',
    '.......knk',
    '........kk',
  ],

  /** 零件：一只轴承。好件是钢色的圈；坏件发红，圈上有一道裂口 */
  part: [
    '...kkkk...',
    '.kkggggkk.',
    '.kgwwgggk.',
    'kgwgkkgggk',
    'kggk..kgdk',
    'kggk..kgdk',
    'kgggkkgddk',
    '.kggggddk.',
    '.kkddddkk.',
    '...kkkk...',
  ],
  'part:bad': [
    '...kkkk...',
    '.kkoookkk.',
    '.kowokook.',
    'kowokkkork',
    'kook..kork',
    'kook..kork',
    'kookkkorrk',
    '.kookorrk.',
    '.kkkrrrkk.',
    '...kkkk...',
  ],
  /**
   * 托盘：从上往下看，是垫在轴承下面的一块板，比轴承大一圈。
   * 灰托盘是方的，蓝托盘切掉了四个角：两种托盘不只靠颜色区分。
   */
  'tray:灰': [
    'kkkkkkkkkkkk',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kaaaaaaaaaak',
    'kggggggggggk',
    'kkkkkkkkkkkk',
  ],
  'tray:蓝': [
    '..kkkkkkkk..',
    '.kcccccccck.',
    'kcccccccccck',
    'kcccccccccck',
    'kcccccccccck',
    'kcccccccccck',
    'kcccccccccck',
    'kcccccccccck',
    'kcccccccccck',
    'kbbbbbbbbbbk',
    '.kbbbbbbbbk.',
    '..kkkkkkkk..',
  ],

  /** 来料斗：零件从这里上传送带 */
  hopper: [
    'kkkkkkkkkkkkkkkkkk',
    'kwwggggggggggggddk',
    'kwggggggggggggggdk',
    '.kggggggggggggggk.',
    '.kwggggggggggggdk.',
    '..kggggggggggggk..',
    '..kwggggggggggdk..',
    '...kggggggggggk...',
    '...kkkkkkkkkkkk...',
    '...kddddddddddk...',
    '...kdyyyyyyyydk...',
    '...kdykkyykkydk...',
    '...kdyyyyyyyydk...',
    '...kddddddddddk...',
    '...kddddddddddk...',
    '...kdssssssssdk...',
    '...kdssssssssdk...',
    '...kddddddddddk...',
    '...kddddddddddk...',
    '...kkkkkkkkkkkk...',
  ],

  /** 墙根的杂物 */
  'prop:crates': [
    '....kkkkkkkkkkkk....',
    '....keeeeeeeeeek....',
    '....kettttttttek....',
    '....ketnttttntek....',
    '....kettnttnttek....',
    '....ketttnntttek....',
    '....kettnttnttek....',
    '....ketnttttntek....',
    '....keeeeeeeeeek....',
    'kkkkkkkkkkkkkkkkkkkk',
    'keeeeeeeekkeeeeeeeek',
    'kettttttekkettttttek',
    'kettttttekkettttttek',
    'kennnnnnekkennnnnnek',
    'kettttttekkettttttek',
    'kettttttekkettttttek',
    'keeeeeeeekkeeeeeeeek',
    'kkkkkkkkkkkkkkkkkkkk',
  ],
  'prop:barrel': [
    '..kkkkkkkk..',
    '.kbbbbbbbbk.',
    'kbccbbbbbbNk',
    'kkkkkkkkkkkk',
    'kbcbbbbbbbNk',
    'kbcbbbbbbbNk',
    'kbcbbyybbbNk',
    'kbcbbyybbbNk',
    'kbcbbbbbbbNk',
    'kkkkkkkkkkkk',
    'kbcbbbbbbbNk',
    'kbcbbbbbbbNk',
    'kbbbbbbbbbNk',
    'kkkkkkkkkkkk',
    '.kNNNNNNNNk.',
    '..kkkkkkkk..',
  ],
  'prop:ext': [
    '...kk...',
    '..kddkk.',
    '...kk.k.',
    '..kkkk..',
    '.krrrrk.',
    '.krwrrk.',
    '.krwrrk.',
    '.krrrrk.',
    '.kwwwwk.',
    '.krrrrk.',
    '.krrrrk.',
    '.krrrrk.',
    '.krrrrk.',
    '..kkkk..',
  ],

  /** 各车间的小图标，都是 16×16。质检线：一只轴承，角上一个对勾 */
  'ws:quality': [
    '................',
    '.....kkkkkk.....',
    '...kkggggggkk...',
    '..kgwwggggggdk..',
    '.kgwggkkkkggddk.',
    '.kgggk....kgddk.',
    '.kggk......kgdk.',
    '.kggk......kgdkk',
    '.kggk.....kkgkGk',
    '.kgggk...kGkkGGk',
    '.kgggkkkkGGkGGk.',
    '..kgggggkGGGGk..',
    '...kkddddkGGk...',
    '.....kkkkkkk....',
    '................',
    '................',
  ],
  /** 物流区：一辆驮着木箱的小车 */
  'ws:logistics': [
    '................',
    '................',
    '....kkkkkkkk....',
    '....keeeeeek....',
    '....kettttek....',
    '....ketnntek....',
    '....kettttek....',
    '.kkkkkkkkkkkkkk.',
    '.kooooooooooook.',
    '.koyooooooookok.',
    '.kooooooooooook.',
    '.kkkkkkkkkkkkkk.',
    '..kddk....kddk..',
    '..kddk....kddk..',
    '...kk......kk...',
    '................',
  ],
  /** 能源站：一道闪电 */
  'ws:energy': [
    '................',
    '........kkkkk...',
    '.......kyyyk....',
    '......kyyyk.....',
    '.....kyyyk......',
    '....kyyykkkk....',
    '...kyyyyyyyk....',
    '...kkkkyyyk.....',
    '......kyyk......',
    '.....kyyk.......',
    '.....kyk........',
    '....kyk.........',
    '....kk..........',
    '................',
    '................',
    '................',
  ],
  /** 维修站：一把扳手 */
  'ws:repair': [
    '................',
    '..........kkk...',
    '.........kggk...',
    '........kggk..k.',
    '........kggkkkgk',
    '........kggggggk',
    '.......kgggggdk.',
    '......kgggkkkk..',
    '.....kgggk......',
    '....kgggk.......',
    '...kgggk........',
    '..kgggk.........',
    '.kgdgk..........',
    '.kggk...........',
    '..kk............',
    '................',
  ],
  /** 视觉工位：一台相机 */
  'ws:vision': [
    '................',
    '................',
    '.....kkkk.......',
    '....kddddk......',
    '.kkkkkkkkkkkkkk.',
    '.kssssssssssysk.',
    '.kssskkkkkksssk.',
    '.ksskcCcccckssk.',
    '.ksskCcbbcckssk.',
    '.ksskccbbcckssk.',
    '.ksskcccccckssk.',
    '.kssskkkkkksssk.',
    '.kssssssssssssk.',
    '.kkkkkkkkkkkkkk.',
    '................',
    '................',
  ],
  /** 控制中心：一块屏幕，上面一条往上走的线 */
  'ws:control': [
    '................',
    '.kkkkkkkkkkkkkk.',
    '.kssssssssssysk.',
    '.ksssssssssyssk.',
    '.kssssssssysssk.',
    '.ksssysssyssssk.',
    '.kssysysysssssk.',
    '.ksysssyssssssk.',
    '.kssssssssssssk.',
    '.kkkkkkkkkkkkkk.',
    '......kddk......',
    '......kddk......',
    '....kkkkkkkk....',
    '....kggggggk....',
    '....kkkkkkkk....',
    '................',
  ],
  /** 拆机关：一只齿轮 */
  'ws:teardown': [
    '................',
    '......kkkk......',
    '..kk..kggk..kk..',
    '.kggkkkggkkkggk.',
    '.kgggggggggggdk.',
    '..kgggkkkkgggk..',
    '.kkggk....kgdkk.',
    'kggggk....kggddk',
    'kggggk....kggddk',
    '.kkggk....kgdkk.',
    '..kgggkkkkgddk..',
    '.kggggggggddddk.',
    '.kddkkkddkkkddk.',
    '..kk..kddk..kk..',
    '......kkkk......',
    '................',
  ],
  /** 拆机演示：一块放映的屏幕 */
  'ws:demos': [
    '................',
    '.kkkkkkkkkkkkkk.',
    '.kPPPPPPPPPPPPk.',
    '.kPPPwPPPPPPPPk.',
    '.kPPPwwwPPPPPPk.',
    '.kPPPwwwwwPPPPk.',
    '.kPPPwwwwwwwPPk.',
    '.kPPPwwwwwPPPPk.',
    '.kPPPwwwPPPPPPk.',
    '.kPPPwPPPPPPPPk.',
    '.kPPPPPPPPPPPPk.',
    '.kkkkkkkkkkkkkk.',
    '......kddk......',
    '....kkkkkkkk....',
    '................',
    '................',
  ],

  /** 按钮上的小图标，颜色跟着文字走 */
  'ui:check': ['.......#', '......##', '#....##.', '##..##..', '.####...', '..##....'],
  'ui:play': ['#......', '###....', '#####..', '#######', '#######', '#####..', '###....', '#......'],
  'ui:stamp': [
    '...####...',
    '..######..',
    '..######..',
    '...####...',
    '....##....',
    '....##....',
    '..######..',
    '.########.',
    '.########.',
    '##########',
  ],
  'ui:back': ['...#....', '..##....', '.#######', '########', '.#######', '..##....', '...#....'],
  'ui:lock': ['..####..', '.#....#.', '.#....#.', '########', '########', '###..###', '###..###', '########'],
  /** 一键校准：一个准星 */
  'ui:aim': [
    '....#....',
    '..#####..',
    '.#..#..#.',
    '.#..#..#.',
    '#########',
    '.#..#..#.',
    '.#..#..#.',
    '..#####..',
    '....#....',
  ],
};

export interface SpritePaths {
  w: number;
  h: number;
  paths: { fill: string; d: string }[];
}

/** 把一张图合成几条路径：一种颜色一条，横向相邻的像素连成一段 */
function compile(rows: string[]): SpritePaths {
  const byInk = new Map<string, string[]>();
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (INK[ch]) {
        if (!byInk.has(ch)) byInk.set(ch, []);
        byInk.get(ch)!.push(`M${x} ${y}h${end - x}v1h${x - end}z`);
      }
      x = end;
    }
  });
  return {
    w: rows[0]?.length ?? 0,
    h: rows.length,
    paths: [...byInk.entries()].map(([ch, list]) => ({ fill: INK[ch], d: list.join('') })),
  };
}

const CACHE = new Map<string, SpritePaths>();

export function spriteNames(): string[] {
  return Object.keys(ART);
}

/** 一张图的原始像素，供检查用 */
export function spriteRows(name: string): string[] {
  return ART[name] ?? [];
}

export function sprite(name: string): SpritePaths {
  let hit = CACHE.get(name);
  if (!hit) {
    hit = compile(ART[name] ?? ART.sensor);
    CACHE.set(name, hit);
  }
  return hit;
}

/** 元件对应哪张图 */
export function spriteOf(type: string, params: Record<string, unknown> = {}): string {
  const full = `${type}:${String(params.reading ?? params.sink ?? '')}`;
  return ART[full] ? full : ART[type] ? type : 'sensor';
}

/** 画在别的 SVG 里的像素图：一个像素是 scale 那么大 */
export function SpriteArt({
  name,
  scale = 2,
  x = 0,
  y = 0,
}: {
  name: string;
  scale?: number;
  x?: number;
  y?: number;
}): ReactNode {
  const { paths } = sprite(name);
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} shapeRendering="crispEdges">
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </g>
  );
}

/**
 * 单独使用的像素图。px 是一个像素在屏幕上有多大，单位是 rem 的十六分之一，
 * 所以投影模式下它和文字一起放大。
 */
export function Sprite({ name, px = 3, className = '' }: { name: string; px?: number; className?: string }) {
  const { w, h, paths } = sprite(name);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: `${(w * px) / 16}rem`, height: `${(h * px) / 16}rem` }}
      aria-hidden
      shapeRendering="crispEdges"
      className={`shrink-0 ${className}`}
      data-sprite={name}
    >
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}

const URLS = new Map<string, string>();

/** 把一张图写成 CSS 里能用的背景图地址，用来铺地面和墙 */
export function spriteUrl(name: string): string {
  let hit = URLS.get(name);
  if (!hit) {
    const { w, h, paths } = sprite(name);
    const body = paths.map((p) => `<path fill="${p.fill}" d="${p.d}"/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">${body}</svg>`;
    hit = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    URLS.set(name, hit);
  }
  return hit;
}

/** 几张图叠在一起当背景：写在前面的盖在上面。用来拼物流区的一格地面 */
export function spriteLayers(names: string[]): { backgroundImage: string } {
  return { backgroundImage: names.map(spriteUrl).join(', ') };
}

// ---------- 零件 ----------

/** 零件占的格子：轴承 10×10，垫在下面的托盘 12×12 */
export const PART_SIZE = 12;

/**
 * 画在别的 SVG 里的零件，原点在轴承的中心。
 * truth 为 null 表示还不知道好坏（零件还在传送带上），画成普通的钢圈。
 */
export function PartArt({
  truth,
  tray,
  scale = 2,
}: {
  truth: 0 | 1 | null;
  tray?: string | null;
  scale?: number;
}): ReactNode {
  const trayName = tray ? `tray:${tray}` : '';
  return (
    <>
      {ART[trayName] && <SpriteArt name={trayName} scale={scale} x={-6 * scale} y={-6 * scale} />}
      <SpriteArt name={truth === 1 ? 'part:bad' : 'part'} scale={scale} x={-5 * scale} y={-5 * scale} />
    </>
  );
}

/** 单独使用的零件 */
export function PixelPart({
  truth,
  tray,
  px = 3,
  className = '',
}: {
  truth: 0 | 1 | null;
  tray?: string | null;
  px?: number;
  className?: string;
}) {
  return (
    <svg
      viewBox={`-6 -6 ${PART_SIZE} ${PART_SIZE}`}
      style={{ width: `${(PART_SIZE * px) / 16}rem`, height: `${(PART_SIZE * px) / 16}rem` }}
      aria-hidden
      shapeRendering="crispEdges"
      className={`shrink-0 ${className}`}
    >
      <PartArt truth={truth} tray={tray} scale={1} />
    </svg>
  );
}

// ---------- 奖章和工牌 ----------

/**
 * 奖章：达标是铜、良好是银、优秀是金。三档不只靠颜色区分：章面上的横杠是一道、两道、三道，旁边还有文字。
 */
export function PixelMedal({
  grade,
  px = 2,
  className = '',
}: {
  grade: 'pass' | 'good' | 'excellent';
  px?: number;
  className?: string;
}) {
  const { w, h, paths } = sprite(`medal:${grade}`);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: `${(w * px) / 16}rem`, height: `${(h * px) / 16}rem` }}
      aria-hidden
      shapeRendering="crispEdges"
      className={`shrink-0 ${className}`}
      data-medal={grade}
    >
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}

// ---------- 师傅 ----------

/**
 * 师傅的头像。talking 时嘴一张一合；平时隔几秒眨一下眼。
 * 动画写在样式表里，关掉动画时自然停住。
 */
export function Portrait({
  talking = false,
  px = 3,
  className = '',
}: {
  talking?: boolean;
  px?: number;
  className?: string;
}) {
  const { paths } = sprite('master');
  return (
    <svg
      viewBox="0 0 32 32"
      style={{ width: `${(32 * px) / 16}rem`, height: `${(32 * px) / 16}rem` }}
      aria-hidden
      shapeRendering="crispEdges"
      className={`shrink-0 ${className}`}
      data-portrait={talking ? 'talking' : 'idle'}
    >
      <rect width={32} height={32} fill={INK.T} />
      <rect y={22} width={32} height={10} fill="#1f5f66" />
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
      {/* 眨眼：用肤色盖住眼睛的上半 */}
      <g className="px-blink">
        <rect x={11} y={14} width={2} height={1} fill={INK.p} />
        <rect x={19} y={14} width={2} height={1} fill={INK.p} />
      </g>
      {/* 说话：嘴张开 */}
      {talking && <rect className="px-mouth" x={15} y={20} width={2} height={1} fill={INK.r} />}
    </svg>
  );
}
