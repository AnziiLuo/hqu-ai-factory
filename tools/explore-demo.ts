/**
 * 拆机演示“误差往回传”出题时的探查：哪些起点、多大的步长、多少轮，能让双层芯片在那批零件上学会“两刀夹住”。
 * 用法：npx tsx tools/explore-demo.ts
 */
import { createRng, makeParts } from '../src/core';
import { randomChip, trainChip } from '../src/core/neuron/backprop';

const parts = makeParts(createRng('demo-backprop').fork('parts'), { n: 24, prefix: 'p', min: 2, max: 6, margin: 0.8 });
console.log(`零件 ${parts.length} 个，合格 ${parts.filter((p) => p.ok).length} 个`);

for (const rate of [0.3, 1, 3]) {
  for (const epochs of [2000, 6000]) {
    const good: string[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const start = randomChip(createRng(`demo-backprop-${seed}`), 1);
      const { curve } = trainChip(start, parts, rate, epochs);
      const last = curve[curve.length - 1];
      if (last.errors === 0) good.push(`${seed}(${last.loss})`);
    }
    console.log(`步长 ${rate}，${epochs} 轮：30 个起点里有 ${good.length} 个学会了  ${good.slice(0, 8).join(' ')}`);
  }
}
