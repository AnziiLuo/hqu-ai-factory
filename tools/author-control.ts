/**
 * 生成控制中心三关（C01—C03）的关卡 JSON 和术语表。
 * 每个选项指向别的关卡里的一份预置方案；这里把契约跑一遍，任何一条不成立就不写出。
 * 所以别的车间重新出题之后，要重新运行本脚本。
 *
 * 用法：npx tsx tools/author-control.ts
 */
import { join } from 'node:path';
import { checkControlContract, parseControlLevel, type ControlLevelInput, type ControlPlan } from '../src/core';
import { glossaryClashes, LEVEL_DIR, loadLibrary, ROOT, saveJson, type Glossary } from './lib';

type Choices = ControlPlan['choices'];
const plan = (choices: Choices): ControlPlan => ({ choices });

const C01: ControlLevelInput = {
  id: 'C01',
  version: 1,
  kind: 'control',
  workshop: 'control',
  title: '换产品',
  intro: [
    '控制中心接的是综合订单：一张订单牵涉好几个车间。每个车间都有一张以前验收过的蓝图。',
    '对每个环节，你有三种做法：直接沿用旧蓝图；先用新数据把它重验一遍；或者从元件库重搭。越往后越贵。',
    '规矩只有一条：订单让哪个环节的条件变了，那个环节的旧蓝图就不能不经验证直接沿用。条件没变的，沿用就行。',
  ],
  order: ['新型号轴承投产：毛坯换了一家供应商，托盘也统一换了。', '用电和厂内运输路线都和原来一样。', '每个环节都要达标；条件变了的环节不能不经验证就沿用。'],
  hints: [
    '先读订单：三个环节里，哪一个的输入变了？没变的环节直接沿用，不用花钱。',
    '质检线的零件换了来源。先选“用新数据重验”，当场看旧蓝图在新零件上的结果。',
    '质检线旧蓝图靠托盘颜色判断，新托盘上不灵了：选“从元件库重搭”。能源站和物流区直接沿用。',
  ],
  debrief: [
    '一张蓝图验收通过，说的是“在当时那样的数据上通过”。数据的来源变了，这个结论就要重新验证。',
    '质检线的旧蓝图学到的是“灰托盘就是坏件”。换了托盘，这条规律不存在了。这种情况叫“分布变化”。',
    '没有变的环节不用动。分清哪些要重验、哪些可以沿用，本身就是工程判断：全部重搭最保险，也最贵。',
  ],
  terms: ['distribution-shift', 'revalidation'],
  tags: ['reuse', 'distribution-shift'],
  stages: [
    {
      id: 'quality',
      name: '质检线',
      brief: '毛坯换了供应商，托盘统一换成了新的。',
      changed: true,
      type: 'classification',
      blueprint: { label: '旧蓝图：三种传感器加学习机', level: 'Q05', plan: 'learner-all', fit: true },
      rebuild: [{ label: '只装裂纹仪和圆度仪，重新训练', level: 'Q05', plan: 'learner-two', fit: true }],
    },
    {
      id: 'energy',
      name: '能源站',
      brief: '设备和负载范围都没有变。',
      changed: false,
      type: 'regression',
      blueprint: { label: '旧蓝图：一键校准的预估器', level: 'E03', plan: 'auto' },
      rebuild: [{ label: '重新校准一条线', level: 'E03', plan: 'auto' }],
    },
    {
      id: 'logistics',
      name: '物流区',
      brief: '仓库到装配线的路没有变。',
      changed: false,
      type: 'search',
      blueprint: { label: '旧蓝图：“两头都算”芯片', level: 'L05', plan: 'astar' },
      rebuild: [{ label: '重新选一块芯片', level: 'L05', plan: 'astar' }],
    },
  ],
  plans: {
    'reuse-all': plan({ quality: { action: 'reuse' }, energy: { action: 'reuse' }, logistics: { action: 'reuse' } }),
    'check-quality': plan({ quality: { action: 'revalidate' }, energy: { action: 'reuse' }, logistics: { action: 'reuse' } }),
    reference: plan({ quality: { action: 'rebuild' }, energy: { action: 'reuse' }, logistics: { action: 'reuse' } }),
    'rebuild-all': plan({ quality: { action: 'rebuild' }, energy: { action: 'rebuild' }, logistics: { action: 'rebuild' } }),
  },
  references: [
    { plan: 'reference', label: '只重搭质检线' },
    { plan: 'rebuild-all', label: '全部重搭' },
  ],
  pass: [
    { type: 'maxFailed', value: 0 },
    { type: 'maxUnverified', value: 0 },
  ],
  rating: { cost: { metric: 'cost', good: 5, excellent: 3 } },
  ratingNames: { cost: '改造成本' },
  contract: [
    { name: '全部沿用：质检线不达标，而且没有验证', plan: 'reuse-all', expect: { pass: false, violates: ['maxFailed', 'maxUnverified'] } },
    { name: '重验质检线：验证过了，但它确实不达标', plan: 'check-quality', expect: { pass: false, violates: ['maxFailed'] }, expectMetric: { unverified: { max: 0 } } },
    { name: '只重搭质检线：通过，成本评为优秀', plan: 'reference', expect: { pass: true, rating: { cost: 'excellent' } } },
    { name: '全部重搭：也通过，但成本只是合格', plan: 'rebuild-all', expect: { pass: true, rating: { cost: 'pass' } }, expectMetric: { cost: { min: 9 } } },
  ],
};

const C02: ControlLevelInput = {
  id: 'C02',
  version: 1,
  kind: 'control',
  workshop: 'control',
  title: '扩产',
  intro: ['工厂要扩产。三个车间的旧蓝图都在，这一次变了的不止一个环节：有的旧蓝图重验之后还能用，有的不行。'],
  order: ['产量翻倍：上了一台新设备，负载超出了以往的范围。', 'AGV 多了，每辆车的车载电脑分到的算力少了：探查不超过 20 格。', '零件和验收标准没有变。每个环节都要达标，变了的要验证。'],
  hints: [
    '订单里提到了哪些车间的条件？零件和验收标准没变，质检线不用动。',
    '能源站和物流区的条件都变了，不能直接沿用。两个都先重验：一个还能用，一个不行。',
    '质检线直接沿用；物流区“用新数据重验”就够了；能源站的旧预估器在新设备上全跳闸，要重搭。',
  ],
  debrief: [
    '条件变了，不等于旧蓝图一定不行。物流区的芯片原来只探查 18 格，新的上限是 20 格，重验一遍就能放心接着用。',
    '能源站的预估器是在老设备的负载范围里校准的。新设备的负载超出了这个范围，这是“外推”，结果靠不住。',
    '重验比重搭便宜。先验证、再决定要不要重做，比一律重做省，也比一律沿用稳。',
  ],
  terms: ['trade-off'],
  tags: ['reuse', 'extrapolation'],
  stages: [
    {
      id: 'quality',
      name: '质检线',
      brief: '零件来源和验收标准都没有变，只是数量多了。',
      changed: false,
      type: 'classification',
      blueprint: { label: '旧蓝图：学习机加打分表', level: 'Q08', plan: 'band-ref', fit: true },
      rebuild: [{ label: '重新训练并设打分表', level: 'Q08', plan: 'band-ref', fit: true }],
    },
    {
      id: 'energy',
      name: '能源站',
      brief: '新设备的负载超出了以往的范围，电站要求一个班次也不能跳闸或大幅偏差。',
      changed: true,
      type: 'regression',
      blueprint: { label: '旧蓝图：按老设备校准的预估器', level: 'E07', plan: 'old-all' },
      rebuild: [{ label: '用新设备试运行的数据重新校准', level: 'E07', task: 'recalibrate', plan: 'new-all' }],
    },
    {
      id: 'logistics',
      name: '物流区',
      brief: '车载电脑的算力少了：探查不超过 20 格，步数仍要最少。',
      changed: true,
      type: 'search',
      blueprint: {
        label: '旧蓝图：“两头都算”芯片',
        level: 'L05',
        plan: 'astar',
        require: [
          { type: 'maxExpanded', value: 20 },
          { type: 'maxExtraSteps', value: 0 },
        ],
      },
      rebuild: [
        {
          label: '重新选一块芯片',
          level: 'L05',
          plan: 'astar',
          require: [
            { type: 'maxExpanded', value: 20 },
            { type: 'maxExtraSteps', value: 0 },
          ],
        },
      ],
    },
  ],
  plans: {
    'reuse-all': plan({ quality: { action: 'reuse' }, energy: { action: 'reuse' }, logistics: { action: 'reuse' } }),
    'check-both': plan({ quality: { action: 'reuse' }, energy: { action: 'revalidate' }, logistics: { action: 'revalidate' } }),
    reference: plan({ quality: { action: 'reuse' }, energy: { action: 'rebuild' }, logistics: { action: 'revalidate' } }),
    'rebuild-two': plan({ quality: { action: 'reuse' }, energy: { action: 'rebuild' }, logistics: { action: 'rebuild' } }),
    'rebuild-all': plan({ quality: { action: 'rebuild' }, energy: { action: 'rebuild' }, logistics: { action: 'rebuild' } }),
  },
  references: [
    { plan: 'reference', label: '能源站重搭，物流区重验' },
    { plan: 'rebuild-two', label: '变了的两个都重搭' },
    { plan: 'rebuild-all', label: '全部重搭' },
  ],
  pass: [
    { type: 'maxFailed', value: 0 },
    { type: 'maxUnverified', value: 0 },
  ],
  rating: { cost: { metric: 'cost', good: 6, excellent: 4 } },
  ratingNames: { cost: '改造成本' },
  contract: [
    { name: '全部沿用：能源站不达标，两个环节没有验证', plan: 'reuse-all', expect: { pass: false, violates: ['maxFailed', 'maxUnverified'] }, expectMetric: { unverified: { min: 2, max: 2 }, failed: { min: 1, max: 1 } } },
    { name: '两个都重验：能源站还是不达标', plan: 'check-both', expect: { pass: false, violates: ['maxFailed'] }, expectMetric: { unverified: { max: 0 } } },
    { name: '能源站重搭、物流区重验：通过，成本评为优秀', plan: 'reference', expect: { pass: true, rating: { cost: 'excellent' } } },
    { name: '变了的两个都重搭：通过，成本良好', plan: 'rebuild-two', expect: { pass: true, rating: { cost: 'good' } } },
    { name: '全部重搭：通过，成本合格', plan: 'rebuild-all', expect: { pass: true, rating: { cost: 'pass' } } },
  ],
};

const C03: ControlLevelInput = {
  id: 'C03',
  version: 1,
  kind: 'control',
  workshop: 'control',
  title: '独立交付',
  intro: [
    '最后一张订单没有人替你拆好。三件事，各是哪一类问题、用哪张蓝图、要不要重做，都由你判断。',
    '这是一家新客户的新订单：三个环节的条件都和以前不一样。元件库里有的搭法用了交付时拿不到的信息，要自己排除。',
  ],
  order: ['出厂前，判断每个零件发货、报废还是复核。', '开工前，报出这个班次要订多少千瓦的电。', '油污区修好之前，给 AGV 定一条最省时的路。'],
  hints: [
    '先定类型：要的是一个类别、一个数，还是一条路？三个环节的条件都变了，没有一个能直接沿用。',
    '每个环节先重验旧蓝图。不行的再重搭；重搭时留意哪种搭法用了“事后才有”的信息，或者超出了预算。',
    '质检是分类：重搭，选不带复检单读取器的。订电是回归：旧蓝图重验就能用。路线是搜索：重搭，选“按平地估”。',
  ],
  debrief: [
    '拿到一个需求，先问它是哪一类问题：分到哪一类是“分类”，报一个数是“回归”，找一条路是“搜索”。类型定了，才知道该用哪一类工具、用什么指标验收。',
    '复检单是零件出厂以后才有的。用它训练出来的生产线，在历史数据上全对，上线那一刻却读不到数。能不能用一条信息，要看做判断的那一刻它存不存在。',
    '三个环节里只有一个的旧蓝图能接着用，而且是验证之后才知道的。沿用、重验、重搭没有哪个永远对，要看条件变了什么。',
  ],
  terms: ['problem-formulation'],
  tags: ['problem-type', 'post-hoc'],
  askType: true,
  record: true,
  stages: [
    {
      id: 'inspect',
      name: '出厂检验',
      brief: '最多漏放 1 件、错杀 1 件，复核不超过 28 件。',
      changed: true,
      type: 'classification',
      blueprint: { label: '隔壁线留下的蓝图：带复检单读取器', level: 'Q09', plan: 'band-recheck', fit: true },
      rebuild: [
        { label: '裂纹仪、圆度仪、复检单读取器，加学习机和打分表', note: '读数最全。', level: 'Q09', plan: 'band-recheck', fit: true },
        { label: '裂纹仪、圆度仪，加学习机和打分表', note: '只用出厂前量得到的读数。', level: 'Q09', plan: 'band-ref', fit: true },
      ],
    },
    {
      id: 'power',
      name: '预订电量',
      brief: '平均偏差不超过 12 千瓦，仪表预算 9。',
      changed: true,
      type: 'regression',
      blueprint: { label: '旧蓝图：负载表加转速表的预估器', level: 'E05', plan: 'load-speed' },
      rebuild: [
        { label: '四块仪表全装上', note: '读数最全。', level: 'E05', plan: 'all' },
        { label: '只装负载表', note: '最便宜。', level: 'E05', plan: 'load-only' },
        { label: '装负载表和转速表', note: '和旧蓝图装的一样，重新校准。', level: 'E05', plan: 'load-speed' },
      ],
    },
    {
      id: 'route',
      name: '运输路线',
      brief: '三号通道有油污，开过去要花 3 倍时间。要最省时，探查不超过 30 格。',
      changed: true,
      type: 'search',
      blueprint: { label: '旧蓝图：“铺开找”芯片', level: 'L06', plan: 'bfs' },
      rebuild: [
        { label: '“两头都算”，按油污估', note: '探查得最少。', level: 'L06', plan: 'astar-oil' },
        { label: '“两头都算”，按平地估', note: '估计不过头。', level: 'L06', plan: 'astar-flat' },
      ],
    },
  ],
  plans: {
    'reuse-all': plan({
      inspect: { action: 'reuse', type: 'classification' },
      power: { action: 'reuse', type: 'regression' },
      route: { action: 'reuse', type: 'search' },
    }),
    'wrong-types': plan({
      inspect: { action: 'rebuild', pick: 1, type: 'regression' },
      power: { action: 'revalidate', type: 'classification' },
      route: { action: 'rebuild', pick: 1, type: 'search' },
    }),
    'post-hoc': plan({
      inspect: { action: 'rebuild', pick: 0, type: 'classification' },
      power: { action: 'revalidate', type: 'regression' },
      route: { action: 'rebuild', pick: 1, type: 'search' },
    }),
    greedy: plan({
      inspect: { action: 'rebuild', pick: 1, type: 'classification' },
      power: { action: 'rebuild', pick: 0, type: 'regression' },
      route: { action: 'rebuild', pick: 0, type: 'search' },
    }),
    'rebuild-all': plan({
      inspect: { action: 'rebuild', pick: 1, type: 'classification' },
      power: { action: 'rebuild', pick: 2, type: 'regression' },
      route: { action: 'rebuild', pick: 1, type: 'search' },
    }),
    reference: plan({
      inspect: { action: 'rebuild', pick: 1, type: 'classification' },
      power: { action: 'revalidate', type: 'regression' },
      route: { action: 'rebuild', pick: 1, type: 'search' },
    }),
  },
  references: [
    { plan: 'reference', label: '检验和路线重搭，订电重验' },
    { plan: 'post-hoc', label: '检验用上了复检单' },
    { plan: 'greedy', label: '订电装满仪表，路线估得最狠' },
  ],
  pass: [
    { type: 'maxMistyped', value: 0 },
    { type: 'maxFailed', value: 0 },
    { type: 'maxUnverified', value: 0 },
  ],
  rating: { cost: { metric: 'cost', good: 8, excellent: 7 } },
  ratingNames: { cost: '改造成本' },
  contract: [
    { name: '全部沿用：三个环节都没有验证，两个不达标', plan: 'reuse-all', expect: { pass: false, violates: ['maxFailed', 'maxUnverified'] }, expectMetric: { unverified: { min: 3 }, failed: { min: 2, max: 2 } } },
    { name: '方案对了、类型判断错了：不通过', plan: 'wrong-types', expect: { pass: false, violates: ['maxMistyped'] }, expectMetric: { mistyped: { min: 2, max: 2 }, failed: { max: 0 } } },
    { name: '检验用了复检单：送检时停线', plan: 'post-hoc', expect: { pass: false, violates: ['maxFailed'] }, expectMetric: { failed: { min: 1, max: 1 } } },
    { name: '仪表装满超预算、路线估过头：两个环节不达标', plan: 'greedy', expect: { pass: false, violates: ['maxFailed'] }, expectMetric: { failed: { min: 2, max: 2 } } },
    { name: '三个环节都重搭、都选对：也通过，成本只是合格', plan: 'rebuild-all', expect: { pass: true, rating: { cost: 'pass' } } },
    { name: '参考方案：通过，成本评为优秀', plan: 'reference', expect: { pass: true, rating: { cost: 'excellent' } } },
  ],
};

const glossary: Glossary = {
  'distribution-shift': { term: '分布变化', text: '模型上线后遇到的数据，和训练、验收时的数据不是一个来源。原来成立的规律可能不再成立，原来的验收结论也要重新验证。' },
  revalidation: { term: '重新验证', text: '条件变了之后，用新条件下的数据把已有的模型再评估一遍，再决定沿用还是重做。' },
  'trade-off': { term: '权衡', text: '几个目标不能同时做到最好时的取舍，例如稳妥和成本。工程上通常没有唯一正确的答案，只有在给定约束下更合适的方案。' },
  'problem-formulation': { term: '问题表示', text: '把一个实际需求说成一个明确的问题：输入是什么、要输出什么（一个类别、一个数，还是一条路径）、用什么指标衡量、有哪些约束。' },
};

const clash = glossaryClashes(glossary, 'glossary-control');
if (clash.length > 0) throw new Error(`术语编号与别的车间的术语表重复：${clash.join('、')}`);

const library = loadLibrary();
console.log('控制中心：');
for (const input of [C01, C02, C03]) {
  const level = parseControlLevel(input);
  const broken = checkControlContract(level, library).filter((o) => !o.ok);
  if (broken.length > 0) throw new Error(`${input.id} 的契约不成立：${broken.map((o) => `${o.name}——${o.detail}`).join('；')}`);
  for (const term of level.terms ?? []) if (!glossary[term]) throw new Error(`${input.id} 引用了没有的术语 ${term}`);
  saveJson(join(LEVEL_DIR, `${input.id}.json`), input);
  console.log(`  ${input.id}：${level.contract.length} 条契约全部成立`);
}
saveJson(join(ROOT, 'src/content/text/glossary-control.json'), glossary);
console.log(`已写出 3 个关卡和 ${Object.keys(glossary).length} 条术语。`);
