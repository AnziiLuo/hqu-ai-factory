import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import { convolve, EXTRAS, learnKernel, LEVELS, litBox, makePictures, MAP, normalize, overlap, peak, SIZE, TARGET_MEAN, windowAt, type Box, type Picture } from './image';
import { bestThresholdErrors, checkVisionContract, classOf, confusionOf, DEFECT_CLASSES, judgeVision, packPicture, parseVisionLevel, runVision, sweepThreshold, VISION, visionMetric, visionTasks, type VisionTask } from './level';

const VERTICAL = [-1, 2, -1, -1, 2, -1, -1, 2, -1];
const HORIZONTAL = [-1, -1, -1, 2, 2, 2, -1, -1, -1];

/** 一张底色全是 1 的图，按需要画上一道划痕 */
function flat(scratch?: { box: Box; value?: number }): number[] {
  const px = new Array<number>(SIZE * SIZE).fill(1);
  if (scratch) for (let y = scratch.box[1]; y <= scratch.box[3]; y++) for (let x = scratch.box[0]; x <= scratch.box[2]; x++) px[y * SIZE + x] = scratch.value ?? 4;
  return px;
}

const picture = (id: string, px: number[], scratch: 'v' | 'h' | null, box: Box | null): Picture => ({ id, px, scratch, box, spot: false, light: 'old' });

function taskOf(pictures: Picture[], extra: Partial<VisionTask> = {}): VisionTask {
  return {
    id: 'main',
    index: 0,
    last: true,
    order: [],
    intro: [],
    hints: [],
    pass: [],
    startPlan: null,
    mode: 'detect',
    data: { train: pictures, test: pictures },
    target: 'v',
    threshold: { min: 0, max: 60, step: 1 },
    canNormalize: false,
    learner: null,
    spark: { min: 1, max: 24, step: 1 },
    probes: { vertical: { name: '竖向探头', kernel: VERTICAL }, horizontal: { name: '横向探头', kernel: HORIZONTAL } },
    given: null,
    prices: null,
    kernelRange: { min: -2, max: 2 },
    ...extra,
  };
}

describe('卷积', () => {
  it('特征图是 14×14；九个数加起来是 0 的探头，在亮度均匀的图上处处是 0', () => {
    const map = convolve(flat(), VERTICAL);
    expect(map).toHaveLength(MAP * MAP);
    expect(new Set(map)).toEqual(new Set([0]));
  });

  it('竖向探头在竖划痕上的响应与手算一致：盖住三行是 18，两行是 12，一行是 6', () => {
    // 划痕在第 5 列，第 4 到第 9 行
    const map = convolve(flat({ box: [5, 4, 5, 9] }), VERTICAL);
    const at = (row: number, col: number) => map[(row - 1) * MAP + (col - 1)];
    expect(at(6, 5)).toBe(3 * (2 * 4 - 1 - 1));
    expect(at(4, 5)).toBe(12);
    expect(at(3, 5)).toBe(6);
    expect(at(2, 5)).toBe(0);
    // 探头的中心在划痕旁边一列：−1 那一列压在划痕上
    expect(at(6, 4)).toBe(3 * (-1 + 2 - 4));
    expect(peak(map).value).toBe(18);
  });

  it('竖向探头对横划痕没有反应（除了两头），横向探头反过来', () => {
    const horizontal = flat({ box: [4, 6, 10, 6] });
    expect(peak(convolve(horizontal, VERTICAL)).value).toBeLessThanOrEqual(3);
    expect(peak(convolve(horizontal, HORIZONTAL)).value).toBe(18);
  });

  it('像素亮几倍，特征图上的数就大几倍', () => {
    const px = flat({ box: [5, 4, 5, 9] });
    const bright = px.map((v) => v * 3);
    expect(convolve(bright, VERTICAL)).toEqual(convolve(px, VERTICAL).map((v) => v * 3));
  });
});

describe('探头在一处的明细', () => {
  const pictures = makePictures(createRng('window'), { n: 6, prefix: 'w', kinds: [{ scratch: 'v', spot: true }, { scratch: 'h', spot: false, light: 'new' }, { scratch: null, spot: false }] });

  it('九个乘积的和等于特征图上这一格的数：整数的探头、带小数的探头、归一化之后的图，每一格都是', () => {
    const learnedLike = [-1.2, 0.43, -0.91, -1.23, 0.71, -0.88, -0.9, 0.8, -0.84];
    for (const p of pictures) {
      for (const px of [p.px, normalize(p.px)]) {
        for (const kernel of [VERTICAL, HORIZONTAL, learnedLike]) {
          const map = convolve(px, kernel);
          for (let at = 0; at < map.length; at++) expect(windowAt(px, kernel, at).sum).toBe(map[at]);
        }
      }
    }
  });

  it('九个像素是框盖住的那九个，九个乘积是像素乘上探头里对应的数', () => {
    const px = flat({ box: [5, 4, 5, 9] });
    // 特征图第 5 行第 4 列（从 0 数是第 4 行第 3 列）：框盖住像素的第 4—6 行、第 3—5 列，划痕在框的最右一列
    const d = windowAt(px, VERTICAL, 4 * MAP + 3);
    expect(d.pixels).toEqual([1, 1, 4, 1, 1, 4, 1, 1, 4]);
    expect(d.weights).toEqual(VERTICAL);
    expect(d.products).toEqual([-1, 2, -4, -1, 2, -4, -1, 2, -4]);
    expect(d.sum).toBe(-9);
    // 最亮的一格：框的中间一列压在划痕上
    const top = peak(convolve(px, VERTICAL));
    expect(windowAt(px, VERTICAL, top.at)).toMatchObject({ pixels: [1, 4, 1, 1, 4, 1, 1, 4, 1], sum: 18 });
  });
});

describe('亮度归一化', () => {
  it('归一化之后平均亮度是定好的那个数；亮 3 倍的图归一化之后和原来一样', () => {
    const px = flat({ box: [5, 4, 5, 9] });
    const a = normalize(px);
    const b = normalize(px.map((v) => v * LEVELS.gain));
    expect(a.reduce((s, v) => s + v, 0) / a.length).toBeCloseTo(TARGET_MEAN, 1);
    expect(b).toEqual(a);
  });

  it('全黑的图不出错', () => {
    expect(normalize(new Array<number>(SIZE * SIZE).fill(0)).every((v) => v === 0)).toBe(true);
  });
});

describe('定位', () => {
  it('够亮的格子框成一个矩形；位置是探头中心所在的像素', () => {
    const map = convolve(flat({ box: [5, 4, 5, 9] }), VERTICAL);
    // 两头只盖住两行的格子是 12：阈值 12 时正好框出整道划痕
    expect(litBox([map], 12)).toEqual([5, 4, 5, 9]);
    // 阈值调高，两头丢掉
    expect(litBox([map], 13)).toEqual([5, 5, 5, 8]);
    // 阈值调低，多出一头一尾
    expect(litBox([map], 6)).toEqual([5, 3, 5, 10]);
    expect(litBox([map], 19)).toBeNull();
  });

  it('重叠程度：完全重合是 1，不沾边是 0，框短了按比例', () => {
    expect(overlap([5, 4, 5, 9], [5, 4, 5, 9])).toBe(1);
    expect(overlap([5, 5, 5, 8], [5, 4, 5, 9])).toBe(0.667);
    expect(overlap([0, 0, 1, 1], [5, 4, 5, 9])).toBe(0);
    expect(overlap(null, [5, 4, 5, 9])).toBe(0);
  });

  it('只装竖向探头时，横划痕的图框不出来', () => {
    const pictures = [picture('a', flat({ box: [5, 4, 5, 9] }), 'v', [5, 4, 5, 9]), picture('b', flat({ box: [4, 6, 10, 6] }), 'h', [4, 6, 10, 6])];
    const task = taskOf(pictures, { mode: 'locate' });
    const one = runVision(task, { probes: ['vertical'], spark: 12 });
    expect(one.train.rows.map((r) => r.iou)).toEqual([1, 0]);
    expect(one.train.stats).toMatchObject({ unlocated: 1, meanIou: 0.5, worstIou: 0 });
    const both = runVision(task, { probes: ['vertical', 'horizontal'], spark: 12 });
    expect(both.train.stats).toMatchObject({ unlocated: 0, meanIou: 1 });
    expect(runVision(task, { probes: [], spark: 12 }).issues).toEqual(['noProbe']);
    expect(runVision(task, { probes: ['diagonal'], spark: 12 }).issues).toEqual(['badProbe']);
  });
});

describe('有没有划痕', () => {
  const pictures = [picture('v', flat({ box: [5, 4, 5, 9] }), 'v', [5, 4, 5, 9]), picture('h', flat({ box: [4, 6, 10, 6] }), 'h', [4, 6, 10, 6]), picture('c', flat(), null, null)];

  it('最亮的一格不低于阈值就报有；漏报和误报分开数', () => {
    const task = taskOf(pictures);
    expect(runVision(task, { source: 'hand', kernel: VERTICAL, threshold: 13 }).train.stats).toMatchObject({ errors: 0, missed: 0, falseAlarm: 0 });
    expect(runVision(task, { source: 'hand', kernel: VERTICAL, threshold: 19 }).train.stats).toMatchObject({ errors: 1, missed: 1, falseAlarm: 0 });
    expect(runVision(task, { source: 'hand', kernel: VERTICAL, threshold: 0 }).train.stats).toMatchObject({ errors: 2, missed: 0, falseAlarm: 2 });
  });

  it('要找横划痕时，标签跟着变', () => {
    const r = runVision(taskOf(pictures, { target: 'h' }), { source: 'hand', kernel: HORIZONTAL, threshold: 13 });
    expect(r.train.rows.map((row) => row.truth)).toEqual([0, 1, 0]);
    expect(r.train.stats.errors).toBe(0);
  });

  it('探头里的数不是 −2 到 2 的整数、订单上没有的元件，都不能运行', () => {
    const task = taskOf(pictures);
    expect(runVision(task, { source: 'hand', kernel: [3, 0, 0, 0, 0, 0, 0, 0, 0], threshold: 5 }).issues).toEqual(['badKnob']);
    expect(runVision(task, { source: 'hand', kernel: VERTICAL, threshold: 5, normalize: true }).issues).toEqual(['normalizeNotAllowed']);
    expect(runVision(task, { source: 'learned' }).issues).toEqual(['learnerNotAllowed']);
    expect(runVision(task, { source: 'hand' }).issues).toEqual(['incomplete']);
  });

  it('两种灯混在一起：不归一化时没有合适的阈值，归一化之后有', () => {
    const lit = (p: Picture): Picture => ({ ...p, id: `${p.id}n`, px: p.px.map((v) => v * LEVELS.gain), light: 'new' });
    // 斑点在新灯下的响应（3×3 的一块 3）盖过旧灯下划痕的响应
    const spotPx = flat({ box: [8, 8, 10, 10], value: 4 });
    const spot = picture('s', spotPx, null, null);
    const mixed = [...pictures, spot, ...[...pictures, spot].map(lit)];
    const task = taskOf(mixed, { canNormalize: true });
    expect(bestThresholdErrors(task, VERTICAL, false).errors).toBeGreaterThan(0);
    expect(bestThresholdErrors(task, VERTICAL, true).errors).toBe(0);
  });
});

describe('学一个探头', () => {
  const rng = createRng('vision-test');
  const kinds = [
    { scratch: 'v' as const, spot: false },
    { scratch: 'h' as const, spot: false },
    { scratch: null, spot: true },
    { scratch: null, spot: false },
  ];
  const train = makePictures(rng.fork('train'), { n: 16, prefix: 'a', kinds });
  const labels = train.map((p): 0 | 1 => (p.scratch === 'v' ? 1 : 0));
  const config = { epochs: 120, rate: 0.1, seed: 1, restarts: 6, spread: 0.5 };

  it('同样的种子学到同样的探头', () => {
    const a = learnKernel(train.map((p) => p.px), labels, config, createRng('k'));
    const b = learnKernel(train.map((p) => p.px), labels, config, createRng('k'));
    expect(b).toEqual(a);
    expect(a.kernel).toHaveLength(9);
    expect(a.restarts).toBe(6);
  });

  it('损失是降下去的；留下的那个起点，试产批上判错不比别的起点多', () => {
    const images = train.map((p) => p.px);
    const best = learnKernel(images, labels, config, createRng('k'));
    expect(best.curve[best.curve.length - 1].loss).toBeLessThan(best.curve[0].loss);
    const single = learnKernel(images, labels, { ...config, restarts: 1 }, createRng('k'));
    expect(best.curve[best.curve.length - 1].errors).toBeLessThanOrEqual(single.curve[single.curve.length - 1].errors);
  });

  it('每个记录点都留着当时的探头和阈值：和曲线一行对一行，最后一行就是学成的那一组', () => {
    const images = train.map((p) => p.px);
    const learned = learnKernel(images, labels, config, createRng('k'));
    expect(learned.steps).toHaveLength(learned.curve.length);
    expect(learned.steps.every((s) => s.kernel.length === 9)).toBe(true);
    expect(learned.steps[learned.steps.length - 1]).toEqual({ kernel: learned.kernel, threshold: learned.threshold });
    // 起点是随便取的小数，阈值从 0 开始；学的过程中探头确实在变
    expect(learned.steps[0].threshold).toBe(0);
    expect(learned.steps[0].kernel).not.toEqual(learned.kernel);
    expect(learned.steps[0].kernel.every((v) => Math.abs(v) <= config.spread)).toBe(true);
  });

  it('记下的最后一行，是按取整之后的探头量出来的', () => {
    const images = train.map((p) => p.px);
    const learned = learnKernel(images, labels, config, createRng('k'));
    const errors = images.filter((px, i) => (peak(convolve(px, learned.kernel)).value >= learned.threshold ? 1 : 0) !== labels[i]).length;
    expect(learned.curve[learned.curve.length - 1].errors).toBe(errors);
  });
});

describe('图的生成与关卡格式', () => {
  it('同一个种子生成同样的图；划痕离边至少两格；新灯下每个像素是 3 倍', () => {
    const spec = { n: 12, prefix: 'p', kinds: [{ scratch: 'v' as const, spot: true }, { scratch: 'h' as const, spot: false, light: 'new' as const }] };
    const a = makePictures(createRng('g'), spec);
    expect(makePictures(createRng('g'), spec)).toEqual(a);
    for (const p of a) {
      expect(p.px).toHaveLength(SIZE * SIZE);
      const [x0, y0, x1, y1] = p.box!;
      expect(Math.min(x0, y0)).toBeGreaterThanOrEqual(2);
      expect(Math.max(x1, y1)).toBeLessThanOrEqual(SIZE - 3);
      expect(p.scratch === 'v' ? x0 === x1 : y0 === y1).toBe(true);
      if (p.light === 'new') expect(p.px.every((v) => v % LEVELS.gain === 0)).toBe(true);
    }
  });

  it('图写进关卡文件再读出来，像素不变', () => {
    const pictures = makePictures(createRng('f'), { n: 4, prefix: 'p', kinds: [{ scratch: 'v', spot: false }, { scratch: null, spot: true }] });
    const level = parseVisionLevel({
      id: 'V99',
      version: 1,
      kind: 'vision',
      workshop: 'vision',
      title: '测试',
      order: ['测试'],
      mode: 'detect',
      data: { train: pictures.map(packPicture), test: pictures.map(packPicture) },
    });
    expect(visionTasks(level)[0].data.train).toEqual(pictures);
  });
});

describe('浅划痕、反光和麻点', () => {
  it('没有写这几项的图，和加这几项之前生成的一模一样（随机数一个也不多用）', () => {
    // 老三关的图是按种子生成的：这里钉住一张，生成器改了它就会变
    const [p] = makePictures(createRng('vision-1').fork('V01').fork('train'), { n: 1, prefix: 'a', kinds: [{ scratch: 'v', spot: false, light: 'old' }] });
    const level = parseVisionLevel(JSON.parse(readFileSync(join(__dirname, '../../content/levels/V01.json'), 'utf8')));
    expect(packPicture(p)).toEqual(level.data.train[0]);
    expect(Object.keys(packPicture(p))).toEqual(['id', 'rows', 'scratch', 'box', 'spot', 'light']);
  });

  it('浅划痕比正常的划痕暗；反光是两格长的一小段、不算划痕；麻点是孤零零的一个亮点', () => {
    const pictures = makePictures(createRng('extras'), {
      n: 30,
      prefix: 'x',
      kinds: [
        { scratch: 'v', spot: false, faint: true },
        { scratch: null, spot: false, glare: 'v' },
        { scratch: null, spot: false, dot: true },
      ],
    });
    for (const p of pictures) {
      if (p.faint !== undefined) {
        expect(EXTRAS.faint).toContain(p.faint);
        expect(p.faint).toBeLessThan(LEVELS.scratch);
        const [x0, y0, x1, y1] = p.box!;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) expect(p.px[y * SIZE + x]).toBe(p.faint);
      }
      if (p.glare) {
        expect(p.scratch).toBeNull();
        expect(p.box).toBeNull();
        expect(p.glare[3] - p.glare[1] + 1).toBe(EXTRAS.glareLength);
        expect(EXTRAS.glare).toContain(p.px[p.glare[1] * SIZE + p.glare[0]]);
      }
      if (p.dot) {
        const [x, y] = p.dot;
        expect(p.px[y * SIZE + x]).toBe(EXTRAS.dot);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) expect(p.px[(y + dy) * SIZE + x + dx]).toBe(LEVELS.base);
        expect(classOf(p)).toBe('spot');
      }
    }
    expect(pictures.filter((p) => p.faint !== undefined)).toHaveLength(10);
    expect(pictures.filter((p) => p.glare)).toHaveLength(10);
    expect(pictures.filter((p) => p.dot)).toHaveLength(10);
  });

  it('这三项写进关卡文件再读出来不变', () => {
    const pictures = makePictures(createRng('pack'), { n: 3, prefix: 'p', kinds: [{ scratch: 'v', spot: false, faint: true }, { scratch: null, spot: false, glare: 'v' }, { scratch: null, spot: false, dot: true }] });
    const level = parseVisionLevel({ id: 'V99', version: 1, kind: 'vision', workshop: 'vision', title: '测试', order: ['测试'], mode: 'detect', data: { train: pictures.map(packPicture), test: pictures.map(packPicture) } });
    expect(visionTasks(level)[0].data.train).toEqual(pictures);
  });
});

describe('误检和漏检的代价', () => {
  // 四张图：正常的划痕（18）、浅划痕（亮度 3，最亮 12）、两格长的反光（亮度 4，最亮 12）、干净的（0）
  const pictures = [
    picture('s', flat({ box: [5, 4, 5, 9] }), 'v', [5, 4, 5, 9]),
    picture('f', flat({ box: [5, 4, 5, 9], value: 3 }), 'v', [5, 4, 5, 9]),
    picture('g', flat({ box: [8, 6, 8, 7] }), null, null),
    picture('c', flat(), null, null),
  ];
  const prices = { missed: 500, falseAlarm: 50 };
  const task = taskOf(pictures, { given: VERTICAL, prices, threshold: { min: 4, max: 20, step: 1 }, pass: [{ type: 'maxCost', value: 50 }] });

  it('探头是给定的：方案里只写阈值；方案里另写的探头不算数；这张订单上没有学习机', () => {
    const r = runVision(task, { source: 'hand', threshold: 13 });
    expect(r).toMatchObject({ status: 'done', kernel: VERTICAL, priced: true });
    expect(runVision(task, { source: 'hand', kernel: HORIZONTAL, threshold: 13 }).train).toEqual(r.train);
    expect(runVision(task, { source: 'hand' }).issues).toEqual(['incomplete']);
    expect(runVision(task, { source: 'hand', threshold: 3 }).issues).toEqual(['badKnob']);
    expect(runVision(task, { source: 'learned' }).issues).toEqual(['learnerNotAllowed']);
  });

  it('代价 = 漏检数 × 价钱 + 误检数 × 价钱；浅划痕和反光一样亮，阈值切在哪都要错一张', () => {
    const low = runVision(task, { source: 'hand', threshold: 12 });
    expect(low.train.stats).toMatchObject({ missed: 0, falseAlarm: 1, cost: 50 });
    const high = runVision(task, { source: 'hand', threshold: 13 });
    expect(high.train.stats).toMatchObject({ missed: 1, falseAlarm: 0, cost: 500 });
    expect(visionMetric('cost', high)).toBe(500);
    expect(visionMetric('trainCost', low)).toBe(50);
    const level = { id: 'V99', plans: {}, contract: [] };
    expect(judgeVision(level as never, task, low).status).toBe('pass');
    expect(judgeVision(level as never, task, high)).toMatchObject({ status: 'fail', violations: [{ type: 'maxCost', value: 500, limit: 50 }] });
    expect(VISION.describe(high)).toContain('代价 500');
  });

  it('没有写价钱的订单，代价是 0，写成一句话时也不提', () => {
    const r = runVision(taskOf(pictures), { source: 'hand', kernel: VERTICAL, threshold: 13 });
    expect(r.priced).toBe(false);
    expect(r.train.stats.cost).toBe(0);
    expect(VISION.describe(r)).not.toContain('代价');
  });

  it('把阈值从头拧到尾：误检只减不增，漏检只增不减；价钱反过来，最省钱的阈值跟着变', () => {
    const sweep = sweepThreshold(task, { source: 'hand' });
    expect(sweep.map((p) => p.threshold)).toEqual(Array.from({ length: 17 }, (_, i) => 4 + i));
    for (let i = 1; i < sweep.length; i++) {
      expect(sweep[i].train.falseAlarm).toBeLessThanOrEqual(sweep[i - 1].train.falseAlarm);
      expect(sweep[i].train.missed).toBeGreaterThanOrEqual(sweep[i - 1].train.missed);
    }
    const cheapest = (points: typeof sweep) => points.reduce((a, b) => (b.train.cost < a.train.cost ? b : a)).threshold;
    const other = sweepThreshold({ ...task, prices: { missed: 50, falseAlarm: 500 } }, { source: 'hand' });
    expect(cheapest(sweep)).toBeLessThanOrEqual(12);
    expect(cheapest(other)).toBeGreaterThanOrEqual(13);
  });
});

describe('是哪种缺陷', () => {
  const dot = (id: string, x: number, y: number): Picture => {
    const px = flat();
    px[y * SIZE + x] = EXTRAS.dot;
    return { ...picture(id, px, null, null), dot: [x, y] };
  };
  const pictures = [picture('v', flat({ box: [5, 4, 5, 9] }), 'v', [5, 4, 5, 9]), picture('h', flat({ box: [4, 6, 10, 6] }), 'h', [4, 6, 10, 6]), dot('d', 8, 8), picture('c', flat(), null, null)];
  const task = taskOf(pictures, { mode: 'classify', kernelRange: { min: -4, max: 4 }, threshold: { min: 0, max: 30, step: 1 } });
  const SPOT = [0, -1, 0, -1, 4, -1, 0, -1, 0];

  it('哪个探头最亮就判成哪一种，都低于阈值是合格；每张图留着三个探头各自最亮的值', () => {
    const r = runVision(task, { kernel: SPOT, threshold: 10 });
    expect(r.mode).toBe('classify');
    expect(r.train.rows).toEqual([]);
    expect(r.train.classRows.map((row) => [row.truth, row.pred])).toEqual([['v', 'v'], ['h', 'h'], ['spot', 'spot'], ['ok', 'ok']]);
    // 亮点上：竖向、横向探头都是 2×5−1−1 = 8，斑点探头是 4×5−4 = 16
    expect(r.train.classRows[2].scores).toEqual({ v: 8, h: 8, spot: 16 });
    for (const row of r.train.classRows) {
      const p = pictures.find((x) => x.id === row.id)!;
      expect(row.scores.spot).toBe(peak(convolve(p.px, SPOT)).value);
      expect(row.scores.v).toBe(convolve(p.px, VERTICAL)[row.at.v]);
    }
    expect(r.train.stats).toMatchObject({ n: 4, errors: 0 });
  });

  it('混淆矩阵：行是实际的、列是判成的，四行四列，加起来是总张数', () => {
    const blank = runVision(task, { kernel: [0, 0, 0, 0, 0, 0, 0, 0, 0], threshold: 10 });
    // 斑点探头空着：亮点上三个探头都不到 10，判成合格
    expect(blank.train.confusion).toEqual([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1], [0, 0, 0, 1]]);
    expect(blank.train.stats).toMatchObject({ errors: 1, missed: 1, falseAlarm: 0 });
    expect(confusionOf(blank.train.classRows).flat().reduce((a, b) => a + b, 0)).toBe(4);
    expect(DEFECT_CLASSES).toEqual(['v', 'h', 'spot', 'ok']);
    // 照搬竖向探头、阈值调到 8：一样亮时取前面的，亮点被判成竖划痕
    const copy = runVision(task, { kernel: VERTICAL, threshold: 8 });
    expect(copy.train.confusion![2]).toEqual([1, 0, 0, 0]);
    // 阈值太低：干净的图也有探头“最亮”，被判成有缺陷
    const low = runVision(task, { kernel: SPOT, threshold: 0 });
    expect(low.train.stats.falseAlarm).toBe(1);
  });

  it('探头里的数超出这一关的范围、缺现成的探头、没填完，都不能运行', () => {
    expect(runVision(task, { kernel: [0, 0, 0, 0, 5, 0, 0, 0, 0], threshold: 10 }).issues).toEqual(['badKnob']);
    expect(runVision(task, { kernel: SPOT }).issues).toEqual(['incomplete']);
    expect(runVision({ ...task, probes: {} }, { kernel: SPOT, threshold: 10 }).issues).toEqual(['badProbe']);
    // 别的关还是 −2 到 2
    expect(runVision(taskOf(pictures), { source: 'hand', kernel: SPOT, threshold: 10 }).issues).toEqual(['badKnob']);
  });
});

describe('新加的两关', () => {
  const load = (id: string) => parseVisionLevel(JSON.parse(readFileSync(join(__dirname, '../../content/levels', `${id}.json`), 'utf8')));

  it('第 4 关：两张订单是同一批照片、同一个探头；各自能过的阈值一个也不重合', () => {
    const level = load('V04');
    const [a, b] = visionTasks(level);
    expect(b.data).toBe(a.data);
    expect(b.given).toEqual(a.given);
    expect(a.prices!.missed).toBeGreaterThan(a.prices!.falseAlarm);
    expect(b.prices!.falseAlarm).toBeGreaterThan(b.prices!.missed);
    const passing = [a, b].map((task) => sweepThreshold(task, { source: 'hand' }).filter((p) => p.test.cost <= task.pass[0].value).map((p) => p.threshold));
    expect(passing[0].length).toBeGreaterThan(0);
    expect(passing[1].length).toBeGreaterThan(0);
    expect(passing[0].filter((t) => passing[1].includes(t))).toEqual([]);
    expect(Math.max(...passing[0])).toBeLessThan(Math.min(...passing[1]));
    expect(checkVisionContract(level).filter((o) => !o.ok)).toEqual([]);
  });

  it('第 5 关：四种照片每批各 6 张；参考的斑点探头把混淆矩阵做成对角的', () => {
    const level = load('V05');
    const [task] = visionTasks(level);
    for (const batch of [task.data.train, task.data.test]) for (const c of DEFECT_CLASSES) expect(batch.filter((p) => classOf(p) === c)).toHaveLength(6);
    const r = runVision(task, level.plans.reference);
    expect(r.test.confusion).toEqual([[6, 0, 0, 0], [0, 6, 0, 0], [0, 0, 6, 0], [0, 0, 0, 6]]);
    expect(checkVisionContract(level).filter((o) => !o.ok)).toEqual([]);
  });
});
