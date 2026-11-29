/**
 * 视觉工位出题时的探查：各种探头在各种图上的响应范围；学习机在不同参数下学得怎么样。
 * 用法：npx tsx tools/explore-vision.ts
 */
import { convolve, createRng, learnKernel, makePictures, normalize, peak, type Picture } from '../src/core';

const V = [-1, 2, -1, -1, 2, -1, -1, 2, -1];
const KINDS = [
  { scratch: 'v' as const, spot: false },
  { scratch: 'h' as const, spot: false },
  { scratch: null, spot: true },
  { scratch: null, spot: false },
  { scratch: 'v' as const, spot: true },
  { scratch: 'h' as const, spot: true },
];

const range = (values: number[]) => `${Math.min(...values)}..${Math.max(...values)}`;

// 1. 竖向探头在旧灯、新灯、归一化之后的响应
const responses: Record<string, number[]> = {};
for (let seed = 1; seed <= 40; seed++) {
  const rng = createRng(`explore-${seed}`);
  for (const light of ['old', 'new'] as const) {
    const pictures = makePictures(rng.fork(light), { n: 24, prefix: 'x', kinds: KINDS.map((k) => ({ ...k, light })) });
    for (const p of pictures) {
      const kind = `${p.scratch === 'v' ? '竖划痕' : p.spot ? '斑点' : p.scratch === 'h' ? '横划痕' : '干净'}`;
      (responses[`${light} 原图 ${kind}`] ??= []).push(peak(convolve(p.px, V)).value);
      (responses[`${light} 归一 ${kind}`] ??= []).push(peak(convolve(normalize(p.px), V)).value);
    }
  }
}
for (const key of Object.keys(responses).sort()) console.log(key.padEnd(18), range(responses[key]));

// 2. 学习机：混着两种灯的试产批
console.log('\n学习机（归一化 / 不归一化），各 20 个种子：判错张数（试产，验收）');
for (const rate of [0.01, 0.03, 0.1]) {
  for (const epochs of [200, 600]) {
    for (const norm of [true, false]) {
      let perfect = 0;
      let column = 0;
      const sample: string[] = [];
      for (let seed = 1; seed <= 20; seed++) {
        const rng = createRng(`explore-learn-${seed}`);
        const mixed = (prefix: string, n: number): Picture[] => makePictures(rng.fork(prefix), { n, prefix, kinds: KINDS.flatMap((k) => [{ ...k, light: 'old' as const }, { ...k, light: 'new' as const }]) });
        const train = mixed('a', 24);
        const test = mixed('b', 24);
        const see = (p: Picture) => (norm ? normalize(p.px) : p.px);
        const label = (p: Picture): 0 | 1 => (p.scratch === 'v' ? 1 : 0);
        const learned = learnKernel(train.map(see), train.map(label), { epochs, rate, seed }, createRng(`k-${seed}`));
        const errors = (batch: Picture[]) => batch.filter((p) => (peak(convolve(see(p), learned.kernel)).value >= learned.threshold ? 1 : 0) !== label(p)).length;
        const e = [errors(train), errors(test)];
        if (e[0] + e[1] === 0) perfect++;
        const col = (j: number) => learned.kernel[j] + learned.kernel[3 + j] + learned.kernel[6 + j];
        if (col(1) > col(0) && col(1) > col(2)) column++;
        if (seed <= 2) sample.push(`[${learned.kernel.join(' ')}] t=${learned.threshold} 错${e.join('/')}`);
      }
      console.log(`rate ${rate} epochs ${epochs} ${norm ? '归一' : '原图'}: 全对 ${perfect}/20，中间一列最大 ${column}/20   ${sample.join('   ')}`);
    }
  }
}
