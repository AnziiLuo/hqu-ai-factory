/**
 * 视觉工位出题时的探查：学习机在不同的试产批大小、轮数、起点个数下，学到的探头在验收批上判错几张。
 * 用法：npx tsx tools/explore-vision2.ts
 */
import { convolve, createRng, learnKernel, makePictures, normalize, peak, type Picture } from '../src/core';

const KINDS = [
  { scratch: 'v' as const, spot: false },
  { scratch: 'h' as const, spot: false },
  { scratch: null, spot: true },
  { scratch: null, spot: false },
  { scratch: 'v' as const, spot: true },
  { scratch: 'h' as const, spot: true },
];
const MIXED = KINDS.flatMap((k) => [{ ...k, light: 'old' as const }, { ...k, light: 'new' as const }]);
const SEEDS = 30;

for (const n of [24]) {
  for (const [epochs, restarts, rate, spread] of [
    [200, 24, 0.1, 0.1],
    [200, 24, 0.1, 0.5],
    [200, 24, 0.1, 1],
    [120, 48, 0.1, 0.5],
    [120, 48, 0.1, 1],
    [200, 48, 0.1, 1],
  ] as const) {
    let perfect = 0;
    let shaped = 0;
    const started = Date.now();
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rng = createRng(`vision-${seed}`).fork('V02');
      const train = makePictures(rng.fork('train'), { n, prefix: 'a', kinds: MIXED });
      const test = makePictures(rng.fork('test'), { n: 24, prefix: 'b', kinds: MIXED });
      const see = (p: Picture) => normalize(p.px);
      const label = (p: Picture): 0 | 1 => (p.scratch === 'v' ? 1 : 0);
      const learned = learnKernel(train.map(see), train.map(label), { epochs, rate, restarts, seed, spread }, createRng(`vision-learner-${seed}`));
      const errors = (batch: Picture[]) => batch.filter((p) => (peak(convolve(see(p), learned.kernel)).value >= learned.threshold ? 1 : 0) !== label(p)).length;
      const col = (j: number) => learned.kernel[j] + learned.kernel[3 + j] + learned.kernel[6 + j];
      const ok = errors(train) + errors(test) === 0;
      if (ok) perfect++;
      if (ok && col(1) - (col(0) + col(2)) / 2 >= 0.5) shaped++;
    }
    console.log(`试产批 ${n} 张，${epochs} 轮，${restarts} 个起点，步长 ${rate}，起点范围 ${spread}：两批全对 ${perfect}/${SEEDS}，其中中间一列明显高 ${shaped}/${SEEDS}，每次训练约 ${Math.round((Date.now() - started) / SEEDS)} 毫秒`);
  }
}
