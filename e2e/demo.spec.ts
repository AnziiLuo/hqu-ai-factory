import { expect, type Page } from '@playwright/test';
import { attentionView, buildDemos, tapeHourText, tapeRows, tapeVerdictText, tapeView, type Demo, type DemoLab } from '../src/core';
import { TAPE_TICKS, tapeAt } from '../src/app/demo/timeline';
import { attentionSlotFor, closeSettings, moveQuery, openMap, openSettings, recordKeep, reloadSaved, setKnob, setSetting, solveLab, tap, tapeKeepsFor, test } from './helpers';

/**
 * 三个拆机演示：一步一步看完，中间的“先猜再看”要选了才能往下走；
 * 记忆带和谁在看谁各有一步“你来动手”，板子上列的几件事都做到过才能往下走。
 * 问题的答案、旋钮该拧到哪、字该挪到哪，都由测试进程用同一份内核算出来。
 * mouse、keyboard 两个项目各跑一遍。
 */

const DEMOS = buildDemos();
const demoOf = (id: string): Demo => DEMOS.find((d) => d.id === id)!;
const labOf = <K extends DemoLab['kind']>(demo: Demo, kind: K): { index: number; lab: Extract<DemoLab, { kind: K }> } => {
  const index = demo.steps.findIndex((s) => s.lab?.kind === kind);
  return { index, lab: demo.steps[index].lab as Extract<DemoLab, { kind: K }> };
};

/** 从头走到尾。pick 决定每个问题选哪一个：正确的，或者故意选错 */
async function walk(page: Page, demo: Demo, pick: 'right' | 'wrong'): Promise<void> {
  for (const [i, step] of demo.steps.entries()) {
    await expect(page.locator('[data-demo]')).toHaveAttribute('data-step', String(i));
    await expect(page.locator('[data-step-title]')).toHaveText(step.title);
    if (step.question) {
      // 没选之前不能往下走
      await expect(page.locator('[data-action="next-step"]')).toBeDisabled();
      const choice = pick === 'right' ? step.question.answer : (step.question.answer + 1) % step.question.options.length;
      await tap(page.locator(`[data-option="${choice}"]`));
      await expect(page.locator('[data-explain]')).toHaveAttribute('data-correct', String(pick === 'right'));
      await expect(page.locator(`[data-option="${step.question.answer}"]`)).toHaveAttribute('data-right', 'true');
      // 选过之后不能改
      await expect(page.locator('[data-option="0"]')).toBeDisabled();
    }
    if (step.lab) {
      // 没动手之前不能往下走
      await expect(page.locator('[data-action="next-step"]')).toBeDisabled();
      await solveLab(page, step.lab);
    }
    if (step.table) await expect(page.locator('[data-demo-table] tbody tr')).toHaveCount(step.table.rows.length);
    if (step.figure) await expect(page.locator(`[data-figure="${step.figure.kind}"]`)).toBeVisible();
    if (i < demo.steps.length - 1) await tap(page.locator('[data-action="next-step"]'));
  }
  await expect(page.locator('[data-demo-end]')).toContainText('省略');
}

/** 一路点到第 index 步：问题选对的，动手的那一步做完 */
async function walkTo(page: Page, demo: Demo, index: number): Promise<void> {
  for (let i = 0; i < index; i++) {
    const step = demo.steps[i];
    if (step.question) await tap(page.locator(`[data-option="${step.question.answer}"]`));
    if (step.lab) await solveLab(page, step.lab);
    await tap(page.locator('[data-action="next-step"]'));
  }
  await expect(page.locator('[data-demo]')).toHaveAttribute('data-step', String(index));
}

test('工厂地图上有三个演示，随时可以看；看完之后记为看过', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('[data-demo-card]')).toHaveCount(3);
  await expect(page.locator('[data-demos]')).toContainText('看过 0/3 个');
  const demo = demoOf('demo-rnn');
  await tap(page.locator('[data-demo-card="demo-rnn"]'));
  await expect(page.locator('[data-demo="demo-rnn"]')).toContainText('演示，不计入评级');
  await walk(page, demo, 'right');
  await tap(page.locator('[data-action="finish-demo"]'));
  await expect(page.locator('[data-demo-card="demo-rnn"]')).toHaveAttribute('data-status', 'seen');
  await expect(page.locator('[data-demos]')).toContainText('看过 1/3 个');
  await reloadSaved(page);
  await expect(page.locator('[data-demo-card="demo-rnn"]')).toHaveAttribute('data-status', 'seen');
});

test('误差往回传：猜错了也给出说明；可以回到上一步，选过的答案还在', async ({ page }) => {
  const demo = demoOf('demo-backprop');
  await page.goto('./#/demo/demo-backprop');
  await walk(page, demo, 'wrong');
  // 最后一步有训练曲线
  await expect(page.locator('[data-figure="curve"] polyline')).toHaveCount(1);
  const asked = demo.steps.findIndex((s) => s.question);
  for (let i = demo.steps.length - 1; i > asked; i--) await tap(page.locator('[data-action="prev-step"]'));
  await expect(page.locator('[data-explain]')).toHaveAttribute('data-correct', 'false');
  await expect(page.locator('[data-action="next-step"]')).toBeEnabled();
});

test('记忆带：自己拧“记住多少”，光拧不算、记下来才算；太小被毛刺骗、太大报晚了、中间才合用；灯、算式和表跟内核一致', async ({ page }) => {
  const demo = demoOf('demo-rnn');
  const { index, lab } = labOf(demo, 'tape');
  const keeps = tapeKeepsFor(lab);
  await page.goto('./#/demo/demo-rnn');
  await walkTo(page, demo, index);

  const body = page.locator('[data-lab="tape"]');
  const next = page.locator('[data-action="next-step"]');
  const record = page.locator('[data-action="tape-record"]');
  const target = (id: string) => page.locator(`[data-target="${id}"]`);
  const lamps = async (keep: number) => {
    const view = tapeView(lab, keep);
    for (const [t, alarm] of view.alarms.entries()) await expect(page.locator(`[data-hour="${t + 1}"]`)).toHaveAttribute('data-alarm', alarm ? 'yes' : 'no');
    await expect(page.locator('[data-lab-verdict]')).toHaveText(tapeVerdictText(lab, view));
    return view;
  };

  // 进来时旋钮在“不记”上：毛刺那个小时就报了。可是还什么都没记，三件事一件也没做到
  await expect(body).toHaveAttribute('data-keep', String(lab.start));
  expect((await lamps(lab.start)).fooled).toBe(true);
  await expect(page.locator('[data-tried="0"]')).toBeVisible();
  for (const id of ['fooled', 'late', 'fit']) await expect(target(id)).toHaveAttribute('data-met', 'no');
  await expect(next).toBeDisabled();

  // 把旋钮一路拧到合用的一档、再拧到太牢的一档：图和灯跟着变，但光拧不算数
  await setKnob(page, 'keep', keeps.fit);
  const fit = await lamps(keeps.fit);
  await expect(body).toHaveAttribute('data-ok', 'yes');
  await expect(body).toHaveAttribute('data-rise', String(fit.rise));
  await setKnob(page, 'keep', keeps.late);
  const late = await lamps(keeps.late);
  await expect(body).toHaveAttribute('data-rise', String(late.rise ?? 'none'));
  for (const id of ['fooled', 'late', 'fit']) await expect(target(id)).toHaveAttribute('data-met', 'no');
  await expect(next).toBeDisabled();

  // 记下太牢的这一档：表里多一行，这一件做到了；同一档不能记两次
  await tap(record);
  await expect(page.locator(`[data-tried-keep="${keeps.late}"]`)).toHaveAttribute('data-tried-kind', 'late');
  await expect(target('late')).toHaveAttribute('data-met', 'yes');
  await expect(record).toBeDisabled();
  await expect(next).toBeDisabled();

  // 再记下被骗的一档和合用的一档：三件都做到了，可以往下走
  await recordKeep(page, keeps.fooled);
  await expect(target('fooled')).toHaveAttribute('data-met', 'yes');
  await expect(next).toBeDisabled();
  await recordKeep(page, keeps.fit);
  await expect(target('fit')).toHaveAttribute('data-met', 'yes');
  await expect(next).toBeEnabled();

  // 表里的三行按记的先后排，数和内核算的一样
  const state = { kind: 'tape' as const, keep: keeps.fit, tried: [keeps.late, keeps.fooled, keeps.fit] };
  const rows = tapeRows(lab, state);
  await expect(page.locator('[data-tried-keep]')).toHaveCount(rows.length);
  for (const [i, row] of rows.entries()) {
    const line = page.locator('[data-tried-keep]').nth(i);
    await expect(line).toHaveAttribute('data-tried-keep', String(row.keep));
    await expect(line).toHaveAttribute('data-tried-kind', row.kind);
    await expect(line).toContainText(row.rise);
    await expect(line).toContainText(row.verdict);
  }

  // 点一个小时的灯：下面写出这个小时的状态是怎么算的
  await tap(page.locator(`[data-hour="${fit.rise}"]`));
  await expect(page.locator('[data-hour-text]')).toHaveText(tapeHourText(lab, fit, fit.rise! - 1));

  // 做到过的事不收回：再拧回被骗的一档，三件还是做到的；回到上一步再回来，旋钮、表和做到的事都还在
  await setKnob(page, 'keep', keeps.fooled);
  await expect(body).toHaveAttribute('data-fooled', 'yes');
  await expect(target('fit')).toHaveAttribute('data-met', 'yes');
  await tap(page.locator('[data-action="prev-step"]'));
  await tap(next);
  await expect(body).toHaveAttribute('data-keep', String(keeps.fooled));
  await expect(page.locator('[data-tried-keep]')).toHaveCount(rows.length);
  await expect(page.locator('[data-lab-step]')).toHaveAttribute('data-lab-open', '0');
});

test('谁在看谁：要猜的词猜完才画出来；两句话里“不”字关注的词不同；自己挪“不”字，关掉位置之后挪到哪权重都一样', async ({ page }) => {
  const demo = demoOf('demo-attention');
  const { index, lab } = labOf(demo, 'attention');
  const hidden = '杂音';
  await page.goto('./#/demo/demo-attention');
  await expect(page.locator(`[data-word="${hidden}"]`)).toHaveCount(0);
  await expect(page.locator('[data-word="异响"]')).toHaveCount(1);
  await tap(page.locator(`[data-option="${demo.steps[0].question!.answer}"]`));
  await expect(page.locator(`[data-word="${hidden}"]`)).toHaveAttribute('data-on', 'true');
  await tap(page.locator('[data-action="next-step"]'));
  // 第一句：权重和脚本算的一样
  const figure = demo.steps[1].figure!;
  if (figure.kind !== 'weights') throw new Error('第二步应该是注意力权重');
  for (const item of figure.items.filter((it) => !it.self)) await expect(page.locator(`[data-weight-of="${item.text}"]`)).toHaveAttribute('data-weight', String(item.weight));
  await tap(page.locator('[data-action="next-step"]'));
  await tap(page.locator(`[data-option="${demo.steps[2].question!.answer}"]`));
  await expect(page.locator('[data-explain]')).toContainText('意思正好相反');
  await tap(page.locator('[data-action="next-step"]'));

  // 你来挪
  await expect(page.locator('[data-demo]')).toHaveAttribute('data-step', String(index));
  const body = page.locator('[data-lab="attention"]');
  const next = page.locator('[data-action="next-step"]');
  const weights = async (slot: number, position: boolean) => {
    const view = attentionView(lab, slot, position);
    await expect(body).toHaveAttribute('data-sentence', view.sentence.join(' '));
    await expect(body).toHaveAttribute('data-top', view.top);
    for (const [j, w] of view.weights.entries()) if (j !== view.at) await expect(body.locator(`[data-weight-of="${w.text}"]`)).toHaveAttribute('data-weight', String(w.weight));
    return view;
  };
  await expect(next).toBeDisabled();
  await weights(lab.start, true);
  // 挪到句首：前面没有格子了，“往前挪”按不动
  await moveQuery(page, 0);
  await expect(page.locator('[data-action="move-left"]')).toBeDisabled();
  await weights(0, true);
  // 挪到它最关注“明显”的地方
  const aim = attentionSlotFor(lab);
  await moveQuery(page, aim);
  expect((await weights(aim, true)).top).toBe(lab.target);
  await expect(page.locator('[data-target="aim"]')).toHaveAttribute('data-met', 'yes');
  await expect(next).toBeDisabled();
  // 关掉“看位置”：光关掉还不算，要再挪一格；挪了之后权重和挪之前一模一样
  await tap(page.locator('[data-position-opt="off"]'));
  await expect(body).toHaveAttribute('data-position', 'off');
  await expect(page.locator('[data-target="blind"]')).toHaveAttribute('data-met', 'no');
  const before = await weights(aim, false);
  await moveQuery(page, aim + 1);
  const after = await weights(aim + 1, false);
  expect(after.top).toBe(before.top);
  expect(after.topWeight).toBe(before.topWeight);
  await expect(page.locator('[data-target="blind"]')).toHaveAttribute('data-met', 'yes');
  await expect(next).toBeEnabled();

  await tap(next);
  await expect(page.locator('[data-demo-end]')).toContainText('Transformer');
});

test('教师模式：动手的那一步可以直接过', async ({ page }) => {
  const demo = demoOf('demo-rnn');
  const { index } = labOf(demo, 'tape');
  await openMap(page);
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await closeSettings(page);
  await tap(page.locator('[data-demo-card="demo-rnn"]'));
  for (let i = 0; i < index; i++) {
    const step = demo.steps[i];
    if (step.question) await tap(page.locator(`[data-option="${step.question.answer}"]`));
    await tap(page.locator('[data-action="next-step"]'));
  }
  await expect(page.locator('[data-lab-step]')).toBeVisible();
  await expect(page.locator('[data-action="next-step"]')).toBeEnabled();
});

test('没有的演示编号给出提示', async ({ page }) => {
  await page.goto('./#/demo/demo-nothing');
  await expect(page.locator('[data-page="notice"]')).toContainText('没有这个演示');
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('记忆带从头走一遍：读数、状态、灯一个小时一个小时地亮；可以暂停、单步、跳到结尾', async ({ page }) => {
    const demo = demoOf('demo-rnn');
    const { index, lab } = labOf(demo, 'tape');
    const hours = lab.series.length;
    const view = tapeView(lab, lab.start);
    await page.goto('./#/demo/demo-rnn');
    await walkTo(page, demo, index);

    const body = page.locator('[data-lab="tape"]');
    const bar = page.locator('[data-replay]');
    await tap(page.locator('[data-action="tape-walk"]'));
    await expect(body).toHaveAttribute('data-walking', 'yes');
    await tap(bar.getByRole('button', { name: '暂停' }));
    // 走的时候旋钮拧不动
    await expect(page.locator('[data-knob="keep"]')).toBeDisabled();

    const check = async () => {
      const pos = Number(await bar.getAttribute('data-pos'));
      const at = tapeAt(pos, hours);
      await expect(page.locator('[data-figure="series"] [data-line="0"]')).toHaveAttribute('data-shown', String(at.readings));
      await expect(page.locator('[data-figure="series"] [data-line="1"]')).toHaveAttribute('data-shown', String(at.states));
      await expect(page.locator('[data-hour][data-alarm="pending"]')).toHaveCount(hours - at.lamps);
      for (let t = 0; t < at.lamps; t++) await expect(page.locator(`[data-hour="${t + 1}"]`)).toHaveAttribute('data-alarm', view.alarms[t] ? 'yes' : 'no');
      return pos;
    };
    const first = await check();
    expect(first).toBeLessThan(hours * TAPE_TICKS);
    await tap(bar.getByRole('button', { name: '单步' }));
    await expect(bar).toHaveAttribute('data-pos', String(first + 1));
    await check();
    await tap(bar.getByRole('button', { name: '单步' }));
    await tap(bar.getByRole('button', { name: '单步' }));
    await expect(bar).toHaveAttribute('data-pos', String(first + 3));
    await check();

    await tap(page.locator('[data-action="skip"]'));
    await expect(body).toHaveAttribute('data-walking', 'no');
    await expect(page.locator('[data-hour][data-alarm="pending"]')).toHaveCount(0);
    await expect(page.locator('[data-lab-verdict]')).toHaveText(tapeVerdictText(lab, view));
    await expect(page.locator('[data-knob="keep"]')).toBeEnabled();
  });
});
