import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkContract,
  CONTROL,
  controlTasks,
  checkEnergyContract,
  checkExtensions,
  checkGridContract,
  checkNeuronContract,
  checkRepairContract,
  checkStationContract,
  describeEnergyResult,
  describeGridResult,
  describeNeuronResult,
  describeRepairResult,
  ENGINE_VERSION,
  energyTasks,
  gridTasks,
  judge,
  judgeEnergy,
  judgeGrid,
  judgeNeuron,
  initialRepairPlan,
  judgeRepair,
  judgeStation,
  levelBatches,
  neuronTasks,
  trainFrames,
  presetLine,
  relaxedRules,
  repairTasks,
  runEnergy,
  runLine,
  runNeuron,
  runPlan,
  runRepair,
  VISION,
  visionTasks,
  type StationDef,
  type StationLevel,
  type StationResult,
  type StationTask,
} from '../src/core';
import { loadDatasets, loadEnergyLevels, loadGlossary, loadGridLevels, loadLevels, loadNeuronLevels, loadRepairLevels, loadVisionLevels, loadControlLevels, loadLibrary, ROOT } from '../tools/lib';
import { FACTORY_NAME, SINGLE_NAME } from '../single-file';

/**
 * 内容测试：读取 src/content 下真实的关卡和数据集。
 * - 每个关卡的契约都要成立。
 * - 参考解的运行结果保存为快照。结果变了而关卡版本没有加一，测试失败。
 */

const levels = loadLevels();
const datasets = loadDatasets();

describe('工厂的名字', () => {
  it('网页标题、单文件版的文件名和程序里用的是同一个名字', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(/<title>(.*?)<\/title>/.exec(html)?.[1]).toBe(FACTORY_NAME);
    expect(SINGLE_NAME).toBe(`${FACTORY_NAME}.html`);
    expect(FACTORY_NAME.trim()).toBe(FACTORY_NAME);
    expect(FACTORY_NAME.length).toBeGreaterThan(0);
  });
});

describe('关卡内容', () => {
  it('有九个质检线关卡', () => {
    expect(levels.map((l) => l.id)).toEqual(['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09']);
  });

  for (const level of levels) {
    describe(`${level.id} ${level.title}`, () => {
      it('订单卡不超过三行', () => {
        expect(level.order.length).toBeLessThanOrEqual(3);
        for (const f of level.followUps) expect(f.order.length).toBeLessThanOrEqual(3);
      });

      if (level.kind !== 'line') return;

      it('契约成立', () => {
        const failed = [...checkContract(level, datasets), ...checkExtensions(level, datasets)].filter((o) => !o.ok);
        expect(failed).toEqual([]);
      });

      it('至少有一条“参考解达标”的契约', () => {
        expect(level.contract.some((c) => c.expect?.pass === true)).toBe(true);
      });

      it('事后信息在验收批里为空', () => {
        for (const batch of levelBatches(level, datasets).test) {
          for (const [key, spec] of Object.entries(batch.readings)) {
            if (!spec.postHoc) continue;
            expect(batch.items.every((item) => item.raw[key] === null)).toBe(true);
          }
        }
      });

      it('预置生产线的运行结果与快照一致', () => {
        const batches = levelBatches(level, datasets);
        const digest: Record<string, string> = {};
        for (const name of Object.keys(level.lines).sort()) {
          // 能训练的先训练；对照线和超出预算的起始线按不受限制的规则运行
          const rules = relaxedRules(level);
          const prepared = presetLine(level, batches, name, !!batches.train, rules);
          const root = prepared.root ?? level.lines[name];
          batches.test.forEach((batch, i) => {
            const result = runLine(rules, root, batch);
            const verdict = judge(level, result);
            const s = result.summary;
            digest[`${name}@test${i + 1}`] =
              result.status === 'halted'
                ? `停线:${result.halt?.code}`
                : `${verdict.status} 漏${s.fn} 错${s.fp} 复${s.reviewed} 成本${result.cost.total} 元件${result.size}`;
          });
        }
        expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
      });
    });
  }
});

// ---------- 能源站 ----------

const energyLevels = loadEnergyLevels();

describe('能源站的关卡内容', () => {
  it('有七关', () => {
    expect(energyLevels.map((l) => l.id)).toEqual(['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07']);
    expect(energyLevels.every((l) => l.workshop === 'energy')).toBe(true);
  });

  for (const level of energyLevels) {
    describe(`${level.id} ${level.title}`, () => {
      const tasks = energyTasks(level);

      it('契约成立', () => {
        expect(checkEnergyContract(level).filter((o) => !o.ok)).toEqual([]);
      });

      it('每张订单都有一条“参考方案通过”的契约，都有三层提示，订单不超过三行', () => {
        for (const task of tasks) {
          expect(level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)).toBe(true);
          expect(task.hints).toHaveLength(3);
          expect(task.order.length).toBeLessThanOrEqual(3);
          expect(task.pass.length).toBeGreaterThan(0);
        }
      });

      it('引用的术语都在术语手册里', () => {
        for (const id of level.terms ?? []) expect(glossary[id]).toBeDefined();
      });

      it('送检的班次和历史班次不重复', () => {
        for (const task of tasks) {
          const ids = [...task.data.train, ...task.data.test, ...task.data.extra].map((s) => s.id);
          expect(new Set(ids).size).toBe(ids.length);
        }
      });

      it('预置方案的运行结果与快照一致', () => {
        const digest: Record<string, string> = {};
        for (const task of tasks) {
          for (const name of Object.keys(level.plans).sort()) {
            const result = runEnergy(task, level.plans[name]);
            const verdict = judgeEnergy(level, task, result);
            const rating = verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : '';
            digest[`${name}@${task.id}`] = `${verdict.status} ${describeEnergyResult(result)}${rating}`;
          }
        }
        expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
      });
    });
  }
});

const gridLevels = loadGridLevels();
const glossary = loadGlossary();

describe('物流区的关卡内容', () => {
  it('有六个搜索关和三个强化学习关', () => {
    expect(gridLevels.map((l) => l.id)).toEqual(['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09']);
    expect(gridLevels.every((l) => l.workshop === 'logistics')).toBe(true);
  });

  for (const level of gridLevels) {
    describe(`${level.id} ${level.title}`, () => {
      const tasks = gridTasks(level);

      it('契约成立', () => {
        expect(checkGridContract(level).filter((o) => !o.ok)).toEqual([]);
      });

      it('每个任务都有一条“参考方案通过”的契约，都有三层提示', () => {
        for (const task of tasks) {
          expect(level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)).toBe(true);
          expect(task.hints).toHaveLength(3);
          expect(task.order.length).toBeLessThanOrEqual(3);
        }
      });

      it('引用的术语都在术语手册里', () => {
        for (const id of level.terms ?? []) expect(glossary[id]).toBeDefined();
      });

      it('预置方案的运行结果与快照一致', () => {
        const digest: Record<string, string> = {};
        for (const task of tasks) {
          for (const name of Object.keys(level.plans).sort()) {
            const result = runPlan(task, level.plans[name]);
            const verdict = judgeGrid(level, task, result);
            const rating = verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : '';
            digest[`${name}@${task.id}`] = `${verdict.status} ${describeGridResult(result)}${rating}`;
          }
        }
        expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
      });
    });
  }
});

// ---------- 维修站 ----------

const repairLevels = loadRepairLevels();

describe('维修站的关卡内容', () => {
  it('有八关', () => {
    expect(repairLevels.map((l) => l.id)).toEqual(['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08']);
    expect(repairLevels.every((l) => l.workshop === 'repair')).toBe(true);
  });

  for (const level of repairLevels) {
    describe(`${level.id} ${level.title}`, () => {
      const tasks = repairTasks(level);

      it('契约成立', () => {
        expect(checkRepairContract(level).filter((o) => !o.ok)).toEqual([]);
      });

      it('每张订单都有一条“参考方案通过”的契约，都有三层提示，订单不超过三行', () => {
        for (const task of tasks) {
          expect(level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)).toBe(true);
          expect(task.hints).toHaveLength(3);
          expect(task.hints.every((h) => h.trim() !== '')).toBe(true);
          expect(task.order.length).toBeLessThanOrEqual(3);
          expect(task.order.every((line) => line.trim() !== '')).toBe(true);
          expect(task.pass.length).toBeGreaterThan(0);
        }
      });

      it('引用的术语都在术语手册里', () => {
        for (const id of level.terms ?? []) expect(glossary[id]).toBeDefined();
      });

      it('送检的体检卡和历史体检卡不重复', () => {
        for (const task of tasks) {
          const ids = [...task.data.train, ...task.data.test].map((c) => c.id);
          expect(new Set(ids).size).toBe(ids.length);
        }
      });

      it('送检的设备不带“之后”的温度', () => {
        for (const task of tasks) expect(task.data.test.every((c) => !c.future)).toBe(true);
      });

      it('预置方案的运行结果与快照一致', () => {
        const digest: Record<string, string> = {};
        for (const task of tasks) {
          for (const name of Object.keys(level.plans).sort()) {
            const result = runRepair(task, level.plans[name]);
            const verdict = judgeRepair(level, task, result);
            const rating = verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : '';
            digest[`${name}@${task.id}`] = `${verdict.status} ${describeRepairResult(result)}${rating}`;
          }
        }
        expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
      });
    });
  }

  const repairLevel = (id: string) => repairLevels.find((l) => l.id === id)!;

  it('M04：一台学习机换一把数据，树和成绩就变；台数够了之后再加也稳', () => {
    const level = repairLevel('M04');
    const task = repairTasks(level)[0];
    const limit = level.pass[0].value;
    const solo = Array.from({ length: 10 }, (_, grab) => runRepair(task, { grabs: [grab] }));
    expect(new Set(solo.map((r) => `${r.bag!.machines[0].reading}>${r.bag!.machines[0].threshold}`)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(solo.map((r) => r.bag!.machines[0].unseenErrors)).size).toBeGreaterThanOrEqual(3);
    // “稳不稳”量的是每台都换一把的十次，不随学生眼下抓的是哪一把变：换着抓刷不过去
    expect(new Set(solo.map((r) => r.bag!.worst)).size).toBe(1);
    const worst = task.ensemble!.sizes.map((size) => runRepair(task, { size }).bag!.worst);
    const enough = worst.findIndex((w) => w <= limit);
    expect(enough).toBeGreaterThanOrEqual(2);
    expect(worst.slice(enough).every((w) => w <= limit)).toBe(true);
    expect(level.rating!.cost!.excellent).toBe(enough + 1);
    // 进来时只有一台
    expect(initialRepairPlan(level, task)).toEqual({ size: 1 });
  });

  it('M05：接力每加一台，判错的台数大体往下走；投票加多少台都不动', () => {
    const level = repairLevel('M05');
    const task = repairTasks(level)[0];
    const max = task.boost!.maxRounds;
    const limit = level.pass[0].value;
    const relay = runRepair(task, { method: 'relay', rounds: max }).boost!.rounds;
    const test = relay.map((r) => r.testErrors);
    const train = relay.map((r) => r.trainErrors);
    expect(test[0]).toBeGreaterThan(test[2]);
    expect(test[2]).toBeGreaterThan(test[4]);
    expect(test.filter((e, i) => i > 0 && e < test[i - 1]).length).toBeGreaterThanOrEqual(2);
    // 加一台最多多错 1 台；上个月的卡上也是往下走的
    expect(Math.max(...test.map((e, i) => (i > 0 ? e - test[i - 1] : 0)))).toBeLessThanOrEqual(1);
    expect(train[0]).toBeGreaterThan(train[2]);
    expect(train[2]).toBeGreaterThan(train[4]);
    // 至少接到第三台才够；进来时只有一台，不是点一下就过
    const enough = test.findIndex((e) => e <= limit) + 1;
    expect(enough).toBeGreaterThanOrEqual(3);
    expect(level.plans['relay-enough'].rounds).toBe(enough);
    expect(initialRepairPlan(level, task)).toEqual({ method: 'relay', rounds: 1 });
    const vote = runRepair(task, { method: 'vote', rounds: max }).boost!.rounds.map((r) => r.testErrors);
    expect(Math.min(...vote)).toBeGreaterThanOrEqual(limit + 4);
  });

  it('M06：窗口从 2 到 12 小时每一档都能选；太短、太长都过不了，只有中间几档能过', () => {
    const level = repairLevel('M06');
    const task = repairTasks(level)[0];
    const limit = level.pass[0].value;
    expect(task.trend!.windows).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const ok = task.trend!.windows.filter((w) => runRepair(task, { probe: 'trend', window: w, align: 'past' }).test!.stats.errors <= limit);
    expect(ok.length).toBeGreaterThan(0);
    expect(ok.length).toBeLessThanOrEqual(6);
    expect(ok).not.toContain(2);
    expect(ok).not.toContain(12);
    // 能过的几档是连着的一段
    expect(ok[ok.length - 1] - ok[0]).toBe(ok.length - 1);
  });

  it('M07：两张订单都要先表态；进来时的方案，只动控制台上的选项怎么选都过不了', () => {
    const level = repairLevel('M07');
    for (const task of repairTasks(level)) {
      expect(task.pass.some((c) => c.type === 'maxUnstated')).toBe(true);
      const start = initialRepairPlan(level, task);
      for (const scrub of [false, true]) {
        for (const reader of task.text!.readers) {
          const result = runRepair(task, { ...start, scrub, reader });
          expect(judgeRepair(level, task, result).status, `${task.id} ${scrub} ${reader}`).toBe('fail');
        }
      }
    }
    // 样张上的隐私词正好是每张开头的姓名和工号；要配的三个新词，词向量探头换成的就是参考方案里配的
    const [main, night] = repairTasks(level);
    const marked = runRepair(main, level.plans.pair).text!.stated;
    expect(marked.marks.filter((m) => m.pii).map((m) => m.index)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(marked.errors).toBe(0);
    const paired = runRepair(night, level.plans.vector).text!.stated;
    expect(Object.fromEntries(paired.twins.map((t) => [t.word, t.actual]))).toEqual(level.plans.vector.twins);
    for (const { word, options } of night.text!.ask!) expect(options).toContain(level.plans.vector.twins![word]);
  });

  it('M08：检修的台数计入评级，撤销重查不是白来的', () => {
    const level = repairLevel('M08');
    expect(level.pass.some((c) => c.type === 'maxRepairs')).toBe(true);
    expect(level.rating!.cost).toEqual({ metric: 'repairs', good: 2, excellent: 1 });
  });
});

// ---------- 拆机关 ----------

const neuronLevels = loadNeuronLevels();

describe('拆机关的关卡内容', () => {
  it('有三关', () => {
    expect(neuronLevels.map((l) => l.id)).toEqual(['D01', 'D02', 'D03']);
    expect(neuronLevels.every((l) => l.workshop === 'teardown')).toBe(true);
  });

  for (const level of neuronLevels) {
    describe(`${level.id} ${level.title}`, () => {
      const tasks = neuronTasks(level);

      it('契约成立', () => {
        expect(checkNeuronContract(level).filter((o) => !o.ok)).toEqual([]);
      });

      it('每张订单都有一条“参考方案通过”的契约，都有三层提示，订单不超过三行', () => {
        for (const task of tasks) {
          expect(level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)).toBe(true);
          expect(task.hints).toHaveLength(3);
          expect(task.order.length).toBeLessThanOrEqual(3);
          expect(task.pass.length).toBeGreaterThan(0);
        }
      });

      it('引用的术语都在术语手册里', () => {
        for (const id of level.terms ?? []) expect(glossary[id]).toBeDefined();
      });

      it('预置方案的运行结果与快照一致', () => {
        const digest: Record<string, string> = {};
        for (const task of tasks) {
          for (const name of Object.keys(level.plans).sort()) {
            const result = runNeuron(task, level.plans[name]);
            const verdict = judgeNeuron(level, task, result);
            const rating = verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : '';
            digest[`${name}@${task.id}`] = `${verdict.status} ${describeNeuronResult(result)}${rating}`;
          }
        }
        expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
      });
    });
  }

  // 第 3 关“让它自己调”：说的是全部起点、全部步长的几条（方案文档第 4.6 节），写不成某一份预置方案的契约
  describe('D03 的起点和步长', () => {
    const level = neuronLevels.find((l) => l.id === 'D03')!;
    const [main, trap] = neuronTasks(level);
    const setup = main.train!;
    const big = Math.max(...setup.rates);
    const run = (rate: number, start: number) => trainFrames(main.data.train, setup, rate, start);
    const lastErrors = (rate: number, start: number) => run(rate, start).at(-1)!.errors;
    const jumps = (rate: number, start: number) => run(rate, start).filter((f, i, all) => i > 0 && f.loss > all[i - 1].loss + 0.0005).length;

    it('至少一个起点在所有步长下都卡住；至少一个起点用参考的步长学得会', () => {
      const stuck = setup.starts.filter((st) => setup.rates.every((rate) => lastErrors(rate, st.id) >= 5));
      expect(stuck.length).toBeGreaterThan(0);
      const ref = level.plans.reference;
      expect(lastErrors(ref.rate!, ref.start!)).toBe(0);
    });

    it('步长最大的一档：每个起点都学不会，损失来回跳；另外两档不乱跳', () => {
      for (const st of setup.starts) {
        expect(lastErrors(big, st.id), `起点 ${st.id}`).toBeGreaterThanOrEqual(5);
        expect(jumps(big, st.id), `起点 ${st.id}`).toBeGreaterThanOrEqual(20);
        for (const rate of setup.rates.filter((r) => r !== big)) expect(jumps(rate, st.id), `起点 ${st.id} 步长 ${rate}`).toBeLessThanOrEqual(2);
      }
    });

    it('出题的订单：步长定死在参考的那一档；每个起点要么学会、要么过了“卡住”的门槛，没有半吊子的', () => {
      const ref = level.plans.reference.rate!;
      expect(trap.train!.rates).toEqual([ref]);
      expect(trap.train!.starts).toEqual(setup.starts);
      const floor = trap.pass.find((c) => c.type === 'minTrainErrors')!.value;
      expect(trap.pass.find((c) => c.type === 'minEpochs')!.value).toBe(setup.maxEpochs);
      for (const st of setup.starts) {
        const errors = lastErrors(ref, st.id);
        expect(errors === 0 || errors >= floor, `起点 ${st.id} 判错 ${errors} 件`).toBe(true);
      }
    });
  });
});

// ---------- 视觉工位及以后的车间：同样的检查，写成一个函数 ----------

function stationSuite<T extends StationTask, P, R extends StationResult>(
  name: string,
  ids: string[],
  workshop: string,
  levels: (StationLevel<P> & { title: string; version: number; workshop: string; terms?: string[] })[],
  def: StationDef<T, P, R>,
  tasksOf: (index: number) => T[],
): void {
  describe(`${name}的关卡内容`, () => {
    it(`有 ${ids.length} 关`, () => {
      expect(levels.map((l) => l.id)).toEqual(ids);
      expect(levels.every((l) => l.workshop === workshop)).toBe(true);
    });

    levels.forEach((level, index) => {
      describe(`${level.id} ${level.title}`, () => {
        const tasks = tasksOf(index);
        const loose: StationDef<never, never, R> = def;

        it('契约成立', () => {
          expect(checkStationContract(def, level, tasks).filter((o) => !o.ok)).toEqual([]);
        });

        it('每张订单都有一条“参考方案通过”的契约，都有三层提示，订单不超过三行、没有空行', () => {
          for (const task of tasks) {
            expect(level.contract.some((c) => (c.task ?? 'main') === task.id && c.expect?.pass === true)).toBe(true);
            expect(task.hints).toHaveLength(3);
            expect(task.order.length).toBeLessThanOrEqual(3);
            expect(task.order.every((line) => line.trim() !== '')).toBe(true);
            expect(task.pass.length).toBeGreaterThan(0);
          }
        });

        it('引用的术语都在术语手册里', () => {
          for (const id of level.terms ?? []) expect(glossary[id]).toBeDefined();
        });

        it('预置方案的运行结果与快照一致', () => {
          const digest: Record<string, string> = {};
          for (const task of tasks) {
            for (const plan of Object.keys(level.plans).sort()) {
              const result = def.run(task, level.plans[plan]);
              const verdict = judgeStation(loose, level, task, result);
              const rating = verdict.rating ? ` ${JSON.stringify(verdict.rating)}` : '';
              digest[`${plan}@${task.id}`] = `${verdict.status} ${def.describe(result)}${rating}`;
            }
          }
          expect(digest).toMatchSnapshot(`${level.id}@v${level.version}@engine${ENGINE_VERSION}`);
        });
      });
    });
  });
}

const visionLevels = loadVisionLevels();
stationSuite('视觉工位', ['V01', 'V02', 'V03', 'V04', 'V05'], 'vision', visionLevels, VISION, (i) => visionTasks(visionLevels[i]));

describe('视觉工位的图', () => {
  it('验收批和试产批的图不重复；每张图是 16×16', () => {
    for (const level of visionLevels) {
      for (const task of visionTasks(level)) {
        const all = [...task.data.train, ...task.data.test];
        expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
        expect(all.every((p) => p.px.length === 256)).toBe(true);
      }
    }
  });
});

const controlLevels = loadControlLevels();
const library = loadLibrary();
stationSuite('控制中心', ['C01', 'C02', 'C03'], 'control', controlLevels, CONTROL, (i) => controlTasks(controlLevels[i], library));

describe('控制中心引用的方案', () => {
  it('每个环节：重搭的选项里至少有一个达标；条件没变的环节，旧蓝图本身达标', () => {
    for (const level of controlLevels) {
      for (const stage of controlTasks(level, library)[0].stages) {
        expect(stage.rebuild.some((o) => o.outcome.status === 'pass'), `${level.id} ${stage.id}`).toBe(true);
        if (!stage.changed) expect(stage.blueprint.outcome.status, `${level.id} ${stage.id}`).toBe('pass');
      }
    }
  });

  it('最后一关：三种问题类型各有一个环节；每个环节都有一种搭法不达标', () => {
    const stages = controlTasks(controlLevels[2], library)[0].stages;
    expect(stages.map((s) => s.type).sort()).toEqual(['classification', 'regression', 'search']);
    for (const stage of stages) expect(stage.rebuild.some((o) => o.outcome.status !== 'pass')).toBe(true);
  });
});
