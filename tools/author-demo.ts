/**
 * 把三个拆机演示打印出来通读（文字和数字都是现算的），并写出演示用的术语表。
 * 演示的脚本在 src/core/demo/script.ts 里，不是 JSON：要改文字和参数请改那里。
 *
 * 用法：npx tsx tools/author-demo.ts          写出术语表
 *       npx tsx tools/author-demo.ts --print  另外把三个演示逐步打印出来
 */
import { join } from 'node:path';
import { buildDemos, initialLabState, labTargets } from '../src/core';
import { glossaryClashes, hasFlag, ROOT, saveJson, type Glossary } from './lib';

const glossary: Glossary = {
  'forward-pass': { term: '前向计算', text: '从输入出发，一层一层算到输出。' },
  backpropagation: { term: '反向传播', text: '从输出的误差出发，顺着连线一层一层往回算，得到每个参数该往哪边调、调多少。它是训练神经网络时算梯度的办法。' },
  rnn: { term: '循环神经网络（RNN）', text: '处理序列的一类网络：带着一个状态一步一步往前走，每来一个新的输入，就用它和旧状态一起算出新状态。' },
  'hidden-state': { term: '隐状态', text: '循环神经网络随身带着的那组数，是它对“到现在为止看过的内容”的概括。游戏里的“记忆带”上只有一个数。' },
  'sequence-output': { term: '序列输出', text: '每个时刻都给出一个输出，而不是看完整段才给一个。' },
  attention: { term: '注意力', text: '让序列里的每个元素给别的元素打分，再按分数的高低决定从谁那里多取一些信息。' },
  'positional-info': { term: '位置信息', text: '一个词在句子里排第几。只数词不看位置，就分不清“不明显”和“不平稳”。' },
  transformer: { term: 'Transformer', text: '以注意力为主要部件的网络结构：很多组注意力并排（多头），再一层一层叠起来。现在的大语言模型大多是这种结构。' },
};

const clash = glossaryClashes(glossary, 'glossary-demo');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

const demos = buildDemos();
for (const demo of demos) {
  for (const term of demo.terms) if (!glossary[term]) throw new Error(`${demo.id} 引用了没有的术语 ${term}`);
  if (!hasFlag('print')) continue;
  console.log(`\n==================== ${demo.id} ${demo.title}（${demo.entry}） ====================`);
  demo.steps.forEach((step, i) => {
    console.log(`--- 第 ${i + 1} 步：${step.title} ---`);
    for (const line of step.lines) console.log(`  ${line}`);
    if (step.table) {
      console.log(`  【${step.table.caption}】${step.table.head.join(' | ')}`);
      for (const row of step.table.rows) console.log(`    ${row.join(' | ')}`);
    }
    if (step.figure) console.log(`  【图】${step.figure.summary}`);
    if (step.lab) {
      console.log('  【你来动手】要做到的几件事：');
      for (const target of labTargets(step.lab, initialLabState(step.lab))) console.log(`    □ ${target.text}`);
    }
    if (step.question) {
      console.log(`  【先猜再看】${step.question.prompt}`);
      step.question.options.forEach((o, k) => console.log(`    ${k === step.question!.answer ? '✓' : ' '} ${o}`));
      console.log(`    ${step.question.explain}`);
    }
  });
  console.log(`【省略了什么】${demo.omitted}`);
}
saveJson(join(ROOT, 'src/content/text/glossary-demo.json'), glossary);
console.log(`已写出 ${Object.keys(glossary).length} 条术语；演示 ${demos.length} 个。`);
