/**
 * 把关卡内容打印成便于通读的文字：订单、说明、提示、讲解、术语，以及元件栏、约束、预置生产线和契约。
 * 用途：请任课教师审定文字时导出一份；开发时快速核对一关的配置。
 *
 * 用法：
 *   npx tsx tools/describe-levels.ts            全部关卡
 *   npx tsx tools/describe-levels.ts Q05        只看一关
 *   npx tsx tools/describe-levels.ts --text     只列给学生看的文字
 *   npx tsx tools/describe-levels.ts --text M   只看一个车间（Q 质检线、L 物流区、E 能源站、M 维修站、V 视觉工位、D 拆机关、C 控制中心）
 */
import {
  CHIP_NAMES,
  CONTROL,
  CONTROL_MODE_NAMES,
  controlConstraintText,
  controlTasks,
  chipTitle,
  describeGridResult,
  ENERGY,
  ENERGY_MODE_NAMES,
  energyConstraintText,
  energyTasks,
  gridConstraintText,
  gridTasks,
  HEURISTIC_LABELS,
  judgeGrid,
  judgeStation,
  levelBatches,
  mapRows,
  NEURON,
  NEURON_MODE_NAMES,
  neuronConstraintText,
  neuronTasks,
  nodeTitle,
  portsOf,
  PORT_NAMES,
  REPAIR,
  REPAIR_MODE_NAMES,
  repairConstraintText,
  repairTasks,
  runPlan,
  STICKER_NAMES,
  stickerOptions,
  type Constraint,
  type GridLevel,
  type Level,
  type LineNode,
  type ReadingSpec,
  type StationDef,
  type StationLevel,
  type StationResult,
  type StationTask,
  VISION,
  VISION_MODE_NAMES,
  visionConstraintText,
  visionTasks,
} from '../src/core';
import { hasFlag, loadDatasets, loadEnergyLevels, loadGlossary, loadGridLevels, loadLevels, loadNeuronLevels, loadRepairLevels, loadVisionLevels, loadControlLevels, loadLibrary } from './lib';

const textOnly = hasFlag('text');
const only = process.argv.slice(2).find((a) => /^[A-Z](\d{2})?$/.test(a));
const wanted = (id: string) => !only || id === only || (only.length === 1 && id.startsWith(only));
const datasets = loadDatasets();
const glossary = loadGlossary();

function lineText(node: LineNode | null, specs: Record<string, ReadingSpec>): string {
  if (!node) return '（空槽位）';
  const title = node.type === 'learner' ? `学习机(精细度${String(node.params.maxDepth)})` : nodeTitle(node, specs);
  const ports = portsOf(node);
  if (ports.length === 0) return title;
  if (ports.length === 1) return `${title} → ${lineText(node.out[ports[0]] ?? null, specs)}`;
  return `${title} { ${ports.map((p) => `${PORT_NAMES[p] ?? p}: ${lineText(node.out[p] ?? null, specs)}`).join('；')} }`;
}

function list(title: string, lines: string[] | undefined): void {
  if (!lines || lines.length === 0) return;
  console.log(`【${title}】`);
  lines.forEach((line, i) => console.log(`  ${i + 1}. ${line}`));
}

function describe(level: Level): void {
  const batches = levelBatches(level, datasets);
  const specs = (batches.train ?? batches.test[0] ?? Object.values(batches.extra)[0])?.readings ?? {};
  console.log(`\n==================== ${level.id} ${level.title}（版本 ${level.version}，${level.kind}） ====================`);
  list('进入时的说明', level.intro);
  list('订单', level.order);
  if (level.manual) list('师傅的标准卡', level.manual.standard);
  list('三层提示', level.hints);
  list('通关后的讲解', level.debrief);
  list(
    '术语',
    (level.terms ?? []).map((id) => (glossary[id] ? `${glossary[id].term}：${glossary[id].text}` : `（术语手册里没有 ${id}）`)),
  );
  for (const f of level.followUps) {
    console.log(`--- 后续任务 ${f.id}（${f.at === 'start' ? '进入时判断' : '通关后判断'}；条件 ${JSON.stringify(f.when)}） ---`);
    list('说明', f.intro);
    list('订单', f.order);
    list('三层提示', f.hints);
    if (!textOnly && f.start) console.log(`【起始】${JSON.stringify(f.start)}`);
  }
  if (textOnly) return;

  console.log('【元件栏】');
  for (const e of level.palette) {
    const extra = [
      e.cost ? `成本${e.cost}` : '',
      e.max !== undefined ? `最多${e.max}` : '',
      e.locked?.length ? `锁定${e.locked.join(',')}` : '',
    ].filter(Boolean);
    console.log(`  - ${e.type} ${JSON.stringify(e.params ?? {})} ${extra.join(' ')}`);
  }
  if (level.limits) console.log(`【限制】${JSON.stringify(level.limits)}`);
  console.log(`【数据】${JSON.stringify(level.data)}`);
  const sizes = [
    batches.train ? `试产${batches.train.items.length}` : '',
    batches.val ? `抽检${batches.val.items.length}` : '',
    ...Object.entries(batches.extra).map(([k, b]) => `${k}${b.items.length}`),
    ...batches.test.map((b, i) => `验收${i + 1}:${b.items.length}`),
  ].filter(Boolean);
  console.log(`【件数】${sizes.join('，')}`);
  if (level.charts.length) console.log(`【图表】${level.charts.join('、')}`);
  if (level.costs) console.log(`【成本单价】${JSON.stringify(level.costs)}`);
  console.log(`【通关约束】${level.pass.map((c) => `${c.type}≤${c.value}`).join('，')}`);
  if (level.rating) console.log(`【评级】${JSON.stringify(level.rating)}`);
  if (level.bet) console.log(`【下注】${JSON.stringify(level.bet)}`);
  if (level.start) console.log(`【起始】${JSON.stringify(level.start)}`);
  if (level.baselines.length) console.log(`【对照线】${JSON.stringify(level.baselines)}`);
  if (level.extensions.length) console.log(`【扩展】${level.extensions.join('、')}`);
  if (Object.keys(level.lines).length) {
    console.log('【预置生产线】');
    for (const [name, root] of Object.entries(level.lines)) console.log(`  ${name}: ${lineText(root, specs)}`);
  }
  if (level.contract.length) {
    console.log('【契约】');
    for (const c of level.contract) {
      const { name, ...rest } = c;
      console.log(`  - ${name}  ${JSON.stringify(rest)}`);
    }
  }
}

/** 物流区的关卡：一关是几张订单，每张订单有自己的地图、玩法和要求 */
function describeGrid(level: GridLevel): void {
  const tasks = gridTasks(level);
  const modeName = { drive: '手动驾驶', trace: '当一回芯片', plan: '选芯片', learn: '贴奖励贴纸，让学徒试跑' };
  console.log(`\n==================== ${level.id} ${level.title}（版本 ${level.version}，grid） ====================`);
  for (const task of tasks) {
    console.log(`--- 第 ${task.index + 1} 张订单${task.id === 'main' ? '' : `（${task.id}）`}：${modeName[task.mode]} ---`);
    list('进入时的说明', task.intro);
    list('订单', task.order);
    list('三层提示', task.hints);
    if (textOnly) continue;
    console.log('【地图】');
    for (const row of mapRows(task.map)) console.log(`  ${row}`);
    if (task.map.terrain.includes('oil')) console.log(`  （~ 是油污，开进去要花 ${task.map.oilCost} 份时间）`);
    if (task.chips.length > 0) {
      const chips = task.chips.map((c) => (c.heuristics ? `${CHIP_NAMES[c.type]}（${c.heuristics.map((h) => HEURISTIC_LABELS[h]).join('／')}）` : CHIP_NAMES[c.type]));
      console.log(`【可选的芯片】${chips.join('、')}`);
    }
    if (task.maxWalls > 0) console.log(`【障碍】最多 ${task.maxWalls} 个`);
    if (task.mode === 'learn' && task.learn) {
      const l = task.learn;
      console.log(`【打滑】${l.slick.length ? `格子 ${l.slick.join('、')}（学生事先看不到）；从这些格子出发时有 ${l.slipChance} 的可能滑向两侧` : '没有'}`);
      if (l.charger?.length) console.log(`【充电桩】格子 ${l.charger.join('、')}`);
      if (l.zone?.length) console.log(`【禁行区】格子 ${l.zone.join('、')}；这张订单${task.fence ? '可以' : '不能'}装护栏`);
      console.log(`【贴纸可选的分值】${stickerOptions(l).map((o) => `${STICKER_NAMES[o.key]} ${o.values.join('/')}`).join('；')}（只有一档的界面上不出现）`);
      console.log(`【学徒】alpha ${l.alpha}，gamma ${l.gamma}，epsilon ${l.epsilon}；每次试跑 ${l.batch} 趟，最多 ${l.maxEpisodes} 趟；试送 ${l.trips} 趟；种子 ${l.seed}`);
    }
    console.log(`【通关要求】送到装配线${task.pass.map((c) => `；${gridConstraintText(c)}`).join('')}`);
    if (task.startPlan) console.log(`【进入时先运行】${task.startPlan}`);
    console.log('【预置方案在这张订单上的结果】');
    for (const [name, plan] of Object.entries(level.plans)) {
      const result = runPlan(task, plan);
      // 别的订单的方案放到这张订单上可能根本不能运行；只有契约专门提到的才列出来
      const cited = level.contract.some((c) => (c.task ?? 'main') === task.id && [c.plan, c.compare?.a, c.compare?.b].includes(name));
      if (result.status === 'halted' && !cited) continue;
      const verdict = judgeGrid(level, task, result);
      const chip = plan.chip && result.search ? `${chipTitle(result.search.chip)}：` : '';
      const status = verdict.status === 'pass' ? '通过' : verdict.status === 'halted' ? '不能运行' : '不通过';
      console.log(`  ${name}: ${chip}${describeGridResult(result)} → ${status}${verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : ''}`);
    }
  }
  list('通关后的讲解', level.debrief);
  list(
    '术语',
    (level.terms ?? []).map((id) => (glossary[id] ? `${glossary[id].term}：${glossary[id].text}` : `（术语手册里没有 ${id}）`)),
  );
  if (textOnly) return;
  if (level.rating) console.log(`【评级】${JSON.stringify(level.rating)} ${JSON.stringify(level.ratingNames ?? {})}`);
  if (level.contract.length) {
    console.log('【契约】');
    for (const c of level.contract) {
      const { name, ...rest } = c;
      console.log(`  - ${name}  ${JSON.stringify(rest)}`);
    }
  }
}

/** 能源站、维修站的关卡：一关是几张订单，每张订单有自己的玩法和要求 */
function describeStation<T extends StationTask & { mode: string }, P, R extends StationResult>(
  level: StationLevel<P> & { title: string; version: number; kind: string; debrief?: string[]; terms?: string[]; ratingNames?: unknown; seed?: number },
  tasks: T[],
  def: StationDef<T, P, R>,
  modeNames: Record<string, string>,
  constraintText: (c: Constraint) => string,
): void {
  const loose: StationDef<never, never, R> = def;
  console.log(`\n==================== ${level.id} ${level.title}（版本 ${level.version}，${level.kind}） ====================`);
  for (const task of tasks) {
    console.log(`--- 第 ${task.index + 1} 张订单${task.id === 'main' ? '' : `（${task.id}）`}：${modeNames[task.mode] ?? task.mode} ---`);
    list('进入时的说明', task.intro);
    list('订单', task.order);
    list('三层提示', task.hints);
    if (textOnly) continue;
    console.log(`【通关要求】${task.pass.map((c) => constraintText(c)).join('；')}`);
    if (task.startPlan) console.log(`【进入时界面上的方案】${task.startPlan}`);
    console.log('【预置方案在这张订单上的结果】');
    for (const [name, plan] of Object.entries(level.plans)) {
      const result = def.run(task, plan);
      // 别的订单的方案放到这张订单上可能根本不能运行；只有契约专门提到的才列出来
      const cited = level.contract.some((c) => (c.task ?? 'main') === task.id && [c.plan, c.compare?.a, c.compare?.b].includes(name));
      if (result.status === 'halted' && !cited) continue;
      const verdict = judgeStation(loose, level, task, result);
      const status = verdict.status === 'pass' ? '通过' : verdict.status === 'halted' ? '不能运行' : '不通过';
      console.log(`  ${name}: ${def.describe(result)} → ${status}${verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : ''}`);
    }
  }
  list('通关后的讲解', level.debrief);
  list(
    '术语',
    (level.terms ?? []).map((id) => (glossary[id] ? `${glossary[id].term}：${glossary[id].text}` : `（术语手册里没有 ${id}）`)),
  );
  if (textOnly) return;
  if (level.seed !== undefined) console.log(`【数据的种子】${level.seed}`);
  if (level.rating) console.log(`【评级】${JSON.stringify(level.rating)} ${JSON.stringify(level.ratingNames ?? {})}`);
  if (level.contract.length) {
    console.log('【契约】');
    for (const c of level.contract) {
      const { name, ...rest } = c;
      console.log(`  - ${name}  ${JSON.stringify(rest)}`);
    }
  }
}

for (const level of loadLevels()) if (wanted(level.id)) describe(level);
for (const level of loadGridLevels()) if (wanted(level.id)) describeGrid(level);
for (const level of loadEnergyLevels()) if (wanted(level.id)) describeStation(level, energyTasks(level), ENERGY, ENERGY_MODE_NAMES, energyConstraintText);
for (const level of loadRepairLevels()) if (wanted(level.id)) describeStation(level, repairTasks(level), REPAIR, REPAIR_MODE_NAMES, repairConstraintText);
for (const level of loadNeuronLevels()) if (wanted(level.id)) describeStation(level, neuronTasks(level), NEURON, NEURON_MODE_NAMES, neuronConstraintText);
for (const level of loadVisionLevels()) if (wanted(level.id)) describeStation(level, visionTasks(level), VISION, VISION_MODE_NAMES, visionConstraintText);
for (const level of loadControlLevels()) if (wanted(level.id)) describeStation(level, controlTasks(level, loadLibrary()), CONTROL, CONTROL_MODE_NAMES, controlConstraintText);
