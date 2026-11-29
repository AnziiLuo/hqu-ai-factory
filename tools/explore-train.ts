/**
 * 拆机关第 3 关“让它自己调”出题时的探查：各个起点在各档步长下，训练满上限之后试产批、验收批各判错几件。
 * 用法：npx tsx tools/explore-train.ts [数据种子] [轮数上限]
 */
import { createRng, evaluate, makeParts, randomChip, trainChip } from '../src/core';

const seed = Number(process.argv[2] ?? 1);
const epochs = Number(process.argv[3] ?? 3000);
const rng = createRng(`neuron-${seed}`).fork('D03');
const train = makeParts(rng.fork('train'), { n: 30, prefix: 'a', min: 2, max: 6, margin: 0.8 });
const test = makeParts(rng.fork('test'), { n: 24, prefix: 'b', min: 2, max: 6, margin: 0.8 });
const RATES = [0.1, 0.3, 1, 3, 10, 30];
console.log(`数据种子 ${seed}，${epochs} 轮；每格是 试产批判错/验收批判错（最后 5 次记录里损失的最大最小之差）`);
console.log(`起点\t${RATES.join('\t\t')}`);
for (let start = 1; start <= 16; start++) {
  const from = randomChip(createRng(`neuron-start-${start}`), 1);
  const cells = RATES.map((rate) => {
    const { params, curve } = trainChip(from, train, rate, epochs, 50);
    const tail = curve.slice(-5).map((c) => c.loss);
    return `${evaluate(params, train).errors}/${evaluate(params, test).errors} (${(Math.max(...tail) - Math.min(...tail)).toFixed(3)})`;
  });
  console.log(`${start}\t${cells.join('\t')}`);
}
