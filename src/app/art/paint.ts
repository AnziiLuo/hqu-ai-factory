/**
 * 一块可以往上画的像素画布。大块的图（厂区的楼、地面）用程序画：先在格子上填颜色，
 * 后画的盖住先画的，最后合成几条路径——一种颜色一条，横向相邻的像素连成一段。
 * 格子里放的直接是颜色值，不经过色板的字符，所以每栋楼可以有自己的颜色。
 */

export interface PathSet {
  w: number;
  h: number;
  paths: { fill: string; d: string }[];
}

export class Canvas {
  private cells: (string | null)[];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cells = new Array<string | null>(w * h).fill(null);
  }

  get(x: number, y: number): string | null {
    return x >= 0 && x < this.w && y >= 0 && y < this.h ? this.cells[y * this.w + x] : null;
  }

  set(x: number, y: number, fill: string | null): this {
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.cells[y * this.w + x] = fill;
    return this;
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, fill);
    return this;
  }

  /** 带一圈描边的矩形 */
  box(x: number, y: number, w: number, h: number, edge: string, fill: string): this {
    return this.rect(x, y, w, h, edge).rect(x + 1, y + 1, w - 2, h - 2, fill);
  }

  /** 一行一行地画：每一行从 x0 画到 x1（含两头）。spans 返回 null 的行跳过 */
  rows(y0: number, y1: number, span: (y: number) => [number, number] | null, fill: string): this {
    for (let y = y0; y <= y1; y++) {
      const s = span(y);
      if (s) this.rect(s[0], y, s[1] - s[0] + 1, 1, fill);
    }
    return this;
  }

  /** 实心的像素圆。r 可以带半格：直径是偶数格时圆心落在格线上 */
  disc(cx: number, cy: number, r: number, fill: string): this {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r * r) this.set(x, y, fill);
      }
    }
    return this;
  }

  /** 一条一格宽的线 */
  line(x0: number, y0: number, x1: number, y1: number, fill: string): this {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, fill);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
    return this;
  }

  /** 把一张字符画盖上来：一个字符一个像素，颜色查 ink；ink 里没有的字符是透明的 */
  stamp(rows: string[], x: number, y: number, ink: Record<string, string>): this {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const fill = ink[row[i]];
        if (fill) this.set(x + i, y + j, fill);
      }
    });
    return this;
  }

  /** 给已经画上的部分描一圈边：凡是挨着有颜色的格子的空格子，填成 edge */
  outline(edge: string): this {
    const hits: [number, number][] = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y) !== null) continue;
        if (this.get(x - 1, y) ?? this.get(x + 1, y) ?? this.get(x, y - 1) ?? this.get(x, y + 1)) hits.push([x, y]);
      }
    }
    for (const [x, y] of hits) this.set(x, y, edge);
    return this;
  }

  /** 有几个格子画上了颜色 */
  count(): number {
    return this.cells.reduce((n, cell) => n + (cell === null ? 0 : 1), 0);
  }

  toPaths(): PathSet {
    const byFill = new Map<string, string[]>();
    for (let y = 0; y < this.h; y++) {
      let x = 0;
      while (x < this.w) {
        const fill = this.cells[y * this.w + x];
        let end = x + 1;
        while (end < this.w && this.cells[y * this.w + end] === fill) end++;
        if (fill !== null) {
          let list = byFill.get(fill);
          if (!list) byFill.set(fill, (list = []));
          list.push(`M${x} ${y}h${end - x}v1h${x - end}z`);
        }
        x = end;
      }
    }
    return {
      w: this.w,
      h: this.h,
      paths: [...byFill.entries()].map(([fill, list]) => ({ fill, d: list.join('') })),
    };
  }
}
