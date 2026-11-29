/**
 * 校验全部关卡：格式、数据引用、事后信息、契约、扩展、参考线可达。
 * 任何一项不通过，退出码为 1。
 *
 * 用法：
 *   npx tsx tools/validate-levels.ts            只列出不通过的项
 *   npx tsx tools/validate-levels.ts --verbose  列出每条契约的运行结果
 */
import {
  CONTROL,
  controlTasks,
  bestPlainErrors,
  bestSoftErrors,
  checkContract,
  checkExtensions,
  checkGridContract,
  composeChip,
  KNOB_SCORES,
  KNOB_TAKES,
  resolveChip,
  checkStationContract,
  datasetFilesOf,
  elementTypes,
  ENERGY,
  energyTasks,
  gridTasks,
  isKnownConstraint,
  isKnownGridConstraint,
  isKnownGridMetric,
  isKnownMetric,
  judge,
  judgeGrid,
  judgeStation,
  levelBatches,
  metricValue,
  NEURON,
  neuronTasks,
  presetFromNode,
  RATING_DIMS,
  REPAIR,
  repairTasks,
  runLine,
  runPlan,
  walk,
  withWalls,
  type DatasetMap,
  type EnergyLevel,
  type GridLevel,
  type GridTask,
  type Level,
  type NeuronLevel,
  type RepairLevel,
  type StationDef,
  type StationLevel,
  type StationResult,
  type StationTask,
  VISION,
  visionTasks,
  type VisionLevel,
  type VisionTask,
} from '../src/core';
import { hasFlag, loadBenchmarks, loadDatasets, loadEnergyLevels, loadGlossary, loadGridLevels, loadLevels, loadNeuronLevels, loadRepairLevels, loadVisionLevels, loadControlLevels, loadLibrary, type BenchmarkFile } from './lib';

const verbose = hasFlag('verbose');
let failures = 0;
const fail = (level: string, message: string) => {
  failures++;
  console.log(`  ✗ ${level}  ${message}`);
};
const pass = (level: string, message: string) => {
  if (verbose) console.log(`  ✓ ${level}  ${message}`);
};

function checkStructure(level: Level, datasets: DatasetMap): boolean {
  let ok = true;
  const bad = (message: string) => {
    ok = false;
    fail(level.id, message);
  };

  for (const file of datasetFilesOf(level)) {
    if (!datasets[file]) bad(`引用了不存在的数据集 ${file}`);
  }
  if (!ok) return false;

  const known = elementTypes();
  for (const entry of level.palette) {
    if (!known.includes(entry.type)) bad(`元件栏里有未知的元件 ${entry.type}`);
  }
  for (const [name, root] of Object.entries(level.lines)) {
    for (const { node } of walk(root)) {
      if (!known.includes(node.type)) bad(`预置生产线 ${name} 里有未知的元件 ${node.type}`);
    }
  }
  for (const c of level.pass) {
    if (!isKnownConstraint(c.type)) bad(`未知的约束 ${c.type}`);
  }
  for (const dim of Object.values(level.rating ?? {})) {
    if (dim && !isKnownMetric(dim.metric)) bad(`未知的指标 ${dim.metric}`);
  }
  if (level.bet && !isKnownMetric(level.bet.metric)) bad(`下注用了未知的指标 ${level.bet.metric}`);

  const lineNames = Object.keys(level.lines);
  const needLine = (name: string | undefined, where: string) => {
    if (name && !lineNames.includes(name)) bad(`${where} 引用了不存在的预置生产线 ${name}`);
  };
  needLine(level.start?.fallback, 'start.fallback');
  needLine(level.start?.preset, 'start.preset');
  for (const f of level.followUps) needLine(f.start?.preset, `后续任务 ${f.id}`);
  for (const b of level.baselines) needLine(b.line, `对照线“${b.label}”`);
  for (const c of level.contract) {
    needLine(c.line, `契约“${c.name}”`);
    needLine(c.compare?.a, `契约“${c.name}”`);
    needLine(c.compare?.b, `契约“${c.name}”`);
  }

  if (level.kind === 'line') {
    if (level.data.test.length === 0) bad('没有验收批');
    if (level.pass.length === 0) bad('没有通关约束');
    if (!level.contract.some((c) => c.expect?.pass === true)) bad('没有“参考解达标”的契约，无法证明这一关有解');
    if (level.hints.length !== 3) bad(`提示应当有三层，现在是 ${level.hints.length} 层`);
  }
  if (level.kind === 'manual' && !level.manual) bad('手动分拣关缺少 manual 配置');
  if (level.order.length > 3) bad('订单卡超过三行');
  return ok;
}

/** 事后信息在所有验收批里必须为空 */
function checkPostHoc(level: Level, datasets: DatasetMap): void {
  const batches = levelBatches(level, datasets);
  for (const batch of batches.test) {
    for (const [key, spec] of Object.entries(batch.readings)) {
      if (!spec.postHoc) continue;
      const leaked = batch.items.filter((item) => item.raw[key] !== null && item.raw[key] !== undefined).length;
      if (leaked > 0) fail(level.id, `验收批 ${batch.ref} 里有 ${leaked} 件带着事后信息“${spec.name}”`);
    }
  }
}

function checkBenchmarks(level: Level, datasets: DatasetMap, file: BenchmarkFile | null): void {
  if (!level.rating) return;
  const entry = file?.[level.id];
  if (!entry) {
    fail(level.id, '有评级参考线，但 benchmarks.json 里没有它的见证生产线。请运行 npm run levels:solve -- --write');
    return;
  }
  const batches = levelBatches(level, datasets);
  for (const dim of RATING_DIMS) {
    const target = level.rating[dim];
    if (!target) continue;
    const witness = entry.witnesses[dim];
    if (!witness) {
      fail(level.id, `${dim} 有参考线，但没有见证生产线`);
      continue;
    }
    const root = presetFromNode(level, batches, witness.line, witness.fit);
    if (root.error) {
      fail(level.id, `${dim} 的见证生产线无法训练：${root.error}`);
      continue;
    }
    // 在每一个验收批上都要通关，并且都达到“优秀”
    const results = batches.test.map((batch) => runLine(level, root.root, batch));
    const worst = Math.max(...results.map((r) => metricValue(target.metric, r)));
    if (!results.every((r) => judge(level, r).status === 'pass')) fail(level.id, `${dim} 的见证生产线没有在所有验收批上通关`);
    else if (!(worst <= target.excellent)) fail(level.id, `${dim} 的“优秀”参考线是 ${target.excellent}，见证生产线最差只做到 ${worst}`);
    else pass(level.id, `${dim}：“优秀”参考线 ${target.excellent} 在每个验收批上都可以达到（见证生产线最差为 ${worst}）`);
  }
}

// ---------- 网格关卡（物流区） ----------

function checkGridLevel(level: GridLevel): void {
  const bad = (message: string) => fail(level.id, message);
  let tasks: GridTask[];
  try {
    tasks = gridTasks(level);
  } catch (err) {
    bad(`地图写得不对：${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  const planNames = Object.keys(level.plans);
  const needPlan = (name: string | null | undefined, where: string) => {
    if (name && !planNames.includes(name)) bad(`${where} 引用了不存在的预置方案 ${name}`);
  };
  const taskIds = new Set<string>();
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    if (taskIds.has(task.id)) bad(`任务编号 ${task.id} 重复`);
    taskIds.add(task.id);
    for (const c of task.pass) if (!isKnownGridConstraint(c.type)) bad(`${where} 用了未知的约束 ${c.type}`);
    if (task.hints.length !== 3) bad(`${where} 的提示应当有三层，现在是 ${task.hints.length} 层`);
    if (task.mode === 'plan' && task.chips.length === 0) bad(`${where} 没有可选的芯片`);
    if (task.mode !== 'plan' && task.maxWalls > 0) bad(`${where} 不是选芯片的玩法，不能让学生摆障碍`);
    if (task.mode !== 'plan' && task.maxOils > 0) bad(`${where} 不是选芯片的玩法，不能让学生倒油污`);
    // 自己拼芯片：两个旋钮拼得出的每一种芯片，这张订单都得提供
    if (task.mode === 'plan' && task.compose) {
      for (const take of KNOB_TAKES) {
        for (const score of KNOB_SCORES) {
          const chip = composeChip(take, score);
          if (!chip || !resolveChip(task, chip)) bad(`${where} 是自己拼芯片的玩法，但旋钮 ${take}/${score} 拼出来的芯片不在可选的芯片里`);
        }
      }
    }
    if (task.mode === 'learn') {
      if (!task.learn) bad(`${where} 是学徒试跑的玩法，但关卡没有 learn 设定`);
      else {
        const l = task.learn;
        for (const cell of l.slick) {
          if (cell >= task.map.terrain.length || task.map.terrain[cell] === 'wall' || cell === task.map.goal) bad(`${where} 打滑的格子 ${cell} 不在能走的地面上`);
        }
        if (l.maxEpisodes % l.batch !== 0 || l.batch % l.frameEvery !== 0) bad(`${where} 的试跑趟数设定不成整批`);
        for (const key of ['goal', 'step', 'bump', 'charge', 'zone'] as const) {
          const values = l.stickers[key];
          if (values && !values.includes(0)) bad(`${where} 的 ${key} 贴纸没有“不贴”这一档`);
        }
        const floor = (cell: number) => cell < task.map.terrain.length && task.map.terrain[cell] !== 'wall' && cell !== task.map.goal && cell !== task.map.start;
        for (const cell of [...(l.charger ?? []), ...(l.zone ?? [])]) if (!floor(cell)) bad(`${where} 的充电桩或禁行区格子 ${cell} 不在能走的地面上`);
        if (l.stickers.charge && !(l.charger ?? []).length) bad(`${where} 有充电桩贴纸，地图上却没有充电桩`);
        if (l.stickers.zone && !(l.zone ?? []).length) bad(`${where} 有禁行区贴纸，地图上却没有禁行区`);
        if (task.fence && !(l.zone ?? []).length) bad(`${where} 允许装护栏，地图上却没有禁行区`);
        // 装上护栏之后还得走得通
        if (task.fence && runPlan({ ...task, mode: 'drive', map: withWalls(task.map, l.zone ?? []) }, {}).shortestSteps === null) bad(`${where} 装上护栏之后，起点到不了终点`);
      }
    }
    needPlan(task.startPlan, where);
    // 起点和终点之间必须走得通
    const reachable = runPlan({ ...task, mode: 'drive' }, {}).shortestSteps !== null;
    if (!reachable) bad(`${where} 的地图上，起点到不了终点`);
    if (!level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)) {
      bad(`${where} 没有“参考方案通过”的契约，无法证明它有解`);
    }
  }
  for (const c of level.contract) {
    needPlan(c.plan, `契约“${c.name}”`);
    needPlan(c.compare?.a, `契约“${c.name}”`);
    needPlan(c.compare?.b, `契约“${c.name}”`);
    if (c.task && !taskIds.has(c.task)) bad(`契约“${c.name}”引用了不存在的任务 ${c.task}`);
    for (const metric of [...Object.keys(c.expectMetric ?? {}), ...(c.compare ? [c.compare.metric] : [])]) {
      if (!isKnownGridMetric(metric)) bad(`契约“${c.name}”用了未知的指标 ${metric}`);
    }
  }
  for (const id of level.terms ?? []) if (!glossary[id]) bad(`引用了术语手册里没有的术语 ${id}`);

  // 评级：每一项的“优秀”都要有一份预置方案在最后一个任务上达到
  const last = tasks[tasks.length - 1];
  for (const dim of RATING_DIMS) {
    const target = level.rating?.[dim];
    if (!target) continue;
    if (!isKnownGridMetric(target.metric)) {
      bad(`评级用了未知的指标 ${target.metric}`);
      continue;
    }
    if (!(target.excellent <= target.good)) bad(`${dim} 的参考线写反了：优秀 ${target.excellent}，良好 ${target.good}`);
    const witness = planNames.find((name) => judgeGrid(level, last, runPlan(last, level.plans[name])).rating?.[dim] === 'excellent');
    if (!witness) bad(`${dim} 的“优秀”参考线是 ${target.excellent}，没有一份预置方案能达到`);
    else pass(level.id, `${dim}：“优秀”参考线 ${target.excellent} 可以达到（预置方案 ${witness}）`);
  }

  for (const outcome of checkGridContract(level)) {
    if (outcome.ok) pass(level.id, `${outcome.name}${outcome.detail ? `（${outcome.detail}）` : ''}`);
    else fail(level.id, `契约不成立：${outcome.name}——${outcome.detail}`);
  }
}

// ---------- 能源站、维修站 ----------

/** 两个车间共用的检查：订单、提示、预置方案的引用、契约、评级参考线可达 */
function checkStation<T extends StationTask, P, R extends StationResult>(
  level: StationLevel<P> & { terms?: string[] },
  tasks: T[],
  def: StationDef<T, P, R>,
): void {
  const bad = (message: string) => fail(level.id, message);
  const loose: StationDef<never, never, R> = def;
  const planNames = Object.keys(level.plans);
  const needPlan = (name: string | null | undefined, where: string) => {
    if (name && !planNames.includes(name)) bad(`${where} 引用了不存在的预置方案 ${name}`);
  };
  const taskIds = new Set<string>();
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    if (taskIds.has(task.id)) bad(`任务编号 ${task.id} 重复`);
    taskIds.add(task.id);
    for (const c of task.pass) if (!(c.type in def.constraints)) bad(`${where} 用了未知的约束 ${c.type}`);
    if (task.pass.length === 0) bad(`${where} 没有通关约束`);
    if (task.hints.length !== 3) bad(`${where} 的提示应当有三层，现在是 ${task.hints.length} 层`);
    if (task.order.some((line) => line.trim() === '')) bad(`${where} 的订单里有空行`);
    needPlan(task.startPlan, where);
    if (!level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)) bad(`${where} 没有“参考方案通过”的契约，无法证明它有解`);
  }
  for (const c of level.contract) {
    needPlan(c.plan, `契约“${c.name}”`);
    needPlan(c.compare?.a, `契约“${c.name}”`);
    needPlan(c.compare?.b, `契约“${c.name}”`);
    if (c.task && !taskIds.has(c.task)) bad(`契约“${c.name}”引用了不存在的任务 ${c.task}`);
    for (const metric of [...Object.keys(c.expectMetric ?? {}), ...(c.compare ? [c.compare.metric] : [])]) {
      if (!(metric in def.metrics)) bad(`契约“${c.name}”用了未知的指标 ${metric}`);
    }
  }
  for (const id of level.terms ?? []) if (!glossary[id]) bad(`引用了术语手册里没有的术语 ${id}`);

  // 评级：每一项的“优秀”都要有一份预置方案在最后一张订单上达到
  const last = tasks[tasks.length - 1];
  for (const dim of RATING_DIMS) {
    const target = level.rating?.[dim];
    if (!target) continue;
    if (!(target.metric in def.metrics)) {
      bad(`评级用了未知的指标 ${target.metric}`);
      continue;
    }
    if (!(target.excellent <= target.good)) bad(`${dim} 的参考线写反了：优秀 ${target.excellent}，良好 ${target.good}`);
    const witness = planNames.find((name) => judgeStation(loose, level, last, def.run(last, level.plans[name])).rating?.[dim] === 'excellent');
    if (!witness) bad(`${dim} 的“优秀”参考线是 ${target.excellent}，没有一份预置方案能达到`);
    else pass(level.id, `${dim}：“优秀”参考线 ${target.excellent} 可以达到（预置方案 ${witness}）`);
  }

  for (const outcome of checkStationContract(def, level, tasks)) {
    if (outcome.ok) pass(level.id, `${outcome.name}${outcome.detail ? `（${outcome.detail}）` : ''}`);
    else fail(level.id, `契约不成立：${outcome.name}——${outcome.detail}`);
  }
}

function checkEnergyLevel(level: EnergyLevel): void {
  const bad = (message: string) => fail(level.id, message);
  const tasks = energyTasks(level);
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    const all = [...task.data.train, ...task.data.test, ...task.data.extra];
    if (new Set(all.map((s) => s.id)).size !== all.length) bad(`${where} 的班次编号有重复`);
    const used = new Set([task.feature, ...task.meters.map((m) => m.key), ...task.fixedMeters]);
    for (const key of used) {
      if (!level.readings[key]) bad(`${where} 用到的读数 ${key} 没有写名称`);
      if (all.some((s) => typeof s.x[key] !== 'number')) bad(`${where} 有班次缺少读数 ${key}`);
    }
    if (task.mode === 'constant' && !task.sliders.value) bad(`${where} 缺少预订值的旋钮`);
    if (task.mode === 'line' && (!task.sliders.slope || !task.sliders.intercept)) bad(`${where} 缺少斜率或截距的旋钮`);
    if (task.mode === 'descent' && !task.descent) bad(`${where} 缺少一步一步校准的设定`);
    if (task.mode === 'meters' && task.meters.length === 0) bad(`${where} 没有可装的仪表`);
    if (task.mode === 'transfer') {
      if (task.nameplate === null) bad(`${where} 没有写铭牌功率`);
      if (task.sources.some((s) => s !== 'old') && task.data.extra.length === 0) bad(`${where} 可以用新设备的数据，却没有给这批数据`);
      if (task.nameplate !== null && all.some((s) => s.power > task.nameplate!)) bad(`${where} 有班次的实际功率超过了铭牌功率`);
    }
    if (task.mode === 'clean' && !task.data.train.some((s) => s.tags?.includes('outlier'))) bad(`${where} 的历史班次里没有标出异常班次`);
  }
  checkStation(level, tasks, ENERGY);
}

function checkRepairLevel(level: RepairLevel): void {
  const bad = (message: string) => fail(level.id, message);
  const tasks = repairTasks(level);
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    const all = [...task.data.train, ...task.data.test];
    if (new Set(all.map((c) => c.id)).size !== all.length) bad(`${where} 的体检卡编号有重复`);
    if (task.mode !== 'trace' && (task.data.train.length === 0 || task.data.test.length === 0)) bad(`${where} 没有体检卡`);
    const needs: Record<string, unknown> = { rule: task.gates, guess: task.learner, ensemble: task.ensemble && task.learner, boost: task.boost && task.learner, trend: task.trend, text: task.text, trace: task.trace };
    if (!needs[task.mode]) bad(`${where} 缺少 ${task.mode} 玩法需要的设定`);
    for (const key of [...(task.gates?.readings ?? []), ...(task.learner?.readings ?? [])]) {
      if (!level.readings[key]) bad(`${where} 用到的读数 ${key} 没有写名称和范围`);
      if (all.some((c) => typeof c.x[key] !== 'number')) bad(`${where} 有体检卡缺少读数 ${key}`);
    }
    if (task.mode === 'trend') {
      if (all.some((c) => !c.series || c.series.length === 0)) bad(`${where} 有设备没有温度记录`);
      // 送检的是今天的设备：之后的温度还没有发生
      if (task.data.test.some((c) => c.future)) bad(`${where} 送检的设备里带着“之后”的温度`);
      for (const id of task.trend?.spotlight ?? []) if (!task.data.train.some((c) => c.id === id)) bad(`${where} 图上要重点画的设备 ${id} 不在历史记录里`);
    }
    if (task.mode === 'text' && all.some((c) => !c.tokens || c.tokens.length === 0)) bad(`${where} 有工单是空的`);
    if (task.mode === 'trace' && task.trace) {
      const ids = task.trace.stages.flatMap((s) => s.machines.map((m) => m.id));
      if (!ids.includes(task.trace.culprit)) bad(`${where} 的源头设备不在路线上`);
      for (const clue of task.trace.clues) if (!ids.includes(clue.machine)) bad(`${where} 的线索提到了不在路线上的设备 ${clue.machine}`);
    }
  }
  checkStation(level, tasks, REPAIR);
}

function checkNeuronLevel(level: NeuronLevel): void {
  const bad = (message: string) => fail(level.id, message);
  const tasks = neuronTasks(level);
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    const all = [...task.data.train, ...task.data.test];
    if (new Set(all.map((p) => p.id)).size !== all.length) bad(`${where} 的零件编号有重复`);
    if (all.some((p) => p.hole < 0 || p.hole > 10 || p.shaft < 0 || p.shaft > 10)) bad(`${where} 有零件的读数超出了 0 到 10`);
    if (task.mode === 'cut' && task.units.includes('plain')) {
      // 方案文档第 4.6 节：只用普通闸门达不到订单要求
      const best = bestPlainErrors(task);
      if (best === 0) bad(`${where} 只用普通闸门就能全部判对，软闸门就没有必要了`);
      else pass(level.id, `${where}：普通闸门所有档位里最少判错 ${best} 件`);
    }
    if (task.mode === 'chip') {
      // 只用一个软闸门达不到订单要求
      const best = bestSoftErrors(task);
      if (best === 0) bad(`${where} 只用一个软闸门就能全部判对，双层芯片就没有必要了`);
      else pass(level.id, `${where}：单个软闸门所有档位里最少判错 ${best} 件`);
    }
    if (task.mode === 'train') {
      // 让芯片自己调：要有步长和起点可选，起点的编号不重复
      if (!task.train) bad(`${where} 缺少训练的设置（train）`);
      else if (new Set(task.train.starts.map((s) => s.id)).size !== task.train.starts.length) bad(`${where} 的起点编号有重复`);
      else pass(level.id, `${where}：步长 ${task.train.rates.join('、')}，起点 ${task.train.starts.length} 个，最多训练 ${task.train.maxEpochs} 轮`);
    }
  }
  checkStation(level, tasks, NEURON);
}

function checkVisionLevel(level: VisionLevel): void {
  const bad = (message: string) => fail(level.id, message);
  let tasks: VisionTask[];
  try {
    tasks = visionTasks(level);
  } catch (err) {
    bad(`图写得不对：${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  for (const task of tasks) {
    const where = task.id === 'main' ? '主任务' : `后续任务 ${task.id}`;
    const all = [...task.data.train, ...task.data.test];
    if (new Set(all.map((p) => p.id)).size !== all.length) bad(`${where} 的图编号有重复`);
    if (all.some((p) => (p.scratch === null) !== (p.box === null))) bad(`${where} 有图的划痕和它的区域对不上`);
    if (task.mode === 'detect') {
      const targets = all.filter((p) => p.scratch === task.target).length;
      if (targets === 0 || targets === all.length) bad(`${where} 的图里要找的划痕全有或者全没有，判不出好坏`);
    }
    if (task.mode === 'locate') {
      if (all.some((p) => !p.box)) bad(`${where} 是定位的玩法，却有图上没有划痕`);
      if (Object.keys(task.probes).length === 0) bad(`${where} 没有可装的探头`);
    }
    if (task.mode === 'classify') {
      // 分类的玩法：竖、横两个现成的探头都要有；四种照片（竖划痕、横划痕、斑点、合格）每一批里都要有；一张图上只有一种缺陷
      for (const key of ['vertical', 'horizontal']) if (!task.probes[key]) bad(`${where} 是分类的玩法，却没有现成的探头 ${key}`);
      for (const [name, batch] of [['试产批', task.data.train], ['验收批', task.data.test]] as const) {
        const kinds = new Set(batch.map((p) => p.scratch ?? (p.spot || p.dot ? 'spot' : 'ok')));
        if (kinds.size < 4) bad(`${where} 的${name}里四种照片没有凑齐`);
      }
      if (all.some((p) => p.scratch && (p.spot || p.dot))) bad(`${where} 是分类的玩法，却有图上同时有划痕和斑点`);
    }
    if (task.prices) {
      if (task.mode !== 'detect') bad(`${where} 写了漏检、误检的价钱，却不是“有没有划痕”的玩法`);
      if (!task.pass.some((c) => c.type === 'maxCost')) bad(`${where} 写了漏检、误检的价钱，通关条件里却没有代价的上限`);
    } else if (task.pass.some((c) => c.type === 'maxCost')) bad(`${where} 的通关条件里有代价的上限，却没有写漏检、误检的价钱`);
    if (task.given && task.mode !== 'detect') bad(`${where} 给定了探头，却不是“有没有划痕”的玩法`);
  }
  checkStation(level, tasks, VISION);
}

// ---------- 主流程 ----------

const levels = loadLevels();
const gridLevels = loadGridLevels();
const energyLevels = loadEnergyLevels();
const repairLevels = loadRepairLevels();
const neuronLevels = loadNeuronLevels();
const visionLevels = loadVisionLevels();
const controlLevels = loadControlLevels();
const datasets = loadDatasets();
const benchmarks = loadBenchmarks();
const glossary = loadGlossary();

/** 各车间的关卡数，开头那一行报告用。以后加车间，在这里加一项 */
const counts: [string, number][] = [
  ['质检线', levels.length],
  ['物流区', gridLevels.length],
  ['能源站', energyLevels.length],
  ['维修站', repairLevels.length],
  ['视觉工位', visionLevels.length],
  ['拆机关', neuronLevels.length],
  ['控制中心', controlLevels.length],
];
console.log(`校验 ${counts.reduce((sum, [, n]) => sum + n, 0)} 个关卡（${counts.map(([name, n]) => `${name} ${n} 个`).join('，')}），${Object.keys(datasets).length} 个数据集。`);
const ids = new Set<string>();
for (const level of controlLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  // 每个选项背后的方案都在这里真实运行；引用了不存在的关卡或方案会抛异常
  try {
    checkStation(level, controlTasks(level, loadLibrary()), CONTROL);
  } catch (err) {
    fail(level.id, err instanceof Error ? err.message : String(err));
  }
}
for (const level of visionLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  checkVisionLevel(level);
}
for (const level of neuronLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  checkNeuronLevel(level);
}
for (const level of repairLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  checkRepairLevel(level);
}
for (const level of energyLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  checkEnergyLevel(level);
}
for (const level of gridLevels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  checkGridLevel(level);
}
for (const level of levels) {
  if (ids.has(level.id)) fail(level.id, '关卡编号重复');
  ids.add(level.id);
  if (!checkStructure(level, datasets)) continue;
  checkPostHoc(level, datasets);
  for (const outcome of [...checkContract(level, datasets), ...checkExtensions(level, datasets)]) {
    if (outcome.ok) pass(level.id, `${outcome.name}${outcome.detail ? `（${outcome.detail}）` : ''}`);
    else fail(level.id, `契约不成立：${outcome.name}——${outcome.detail}`);
  }
  checkBenchmarks(level, datasets, benchmarks);
}

if (failures > 0) {
  console.log(`\n${failures} 项不通过。`);
  process.exit(1);
}
console.log('全部通过。');
