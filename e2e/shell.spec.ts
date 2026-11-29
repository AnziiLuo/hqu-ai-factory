import { expect, type Page } from '@playwright/test';
import { betHit, buildDemos, encodeBlueprint, ENGINE_VERSION, metricValue, type Level, type LineNode } from '../src/core';
import type { SaveFile } from '../src/app/store/progress';
import type { LogEvent } from '../src/app/store/db';
import { FACTORY_NAME } from '../single-file';
import {
  backToMap,
  closeSettings,
  continueAfterVerdict,
  courseHash,
  downloadJson,
  expectPhase,
  kernelRun,
  LEVEL_IDS,
  levelCard,
  loadAllGlossaries,
  loadLevel,
  nodes,
  openMap,
  openOnly,
  openSettings,
  otherBrowser,
  pasteBlueprint,
  place,
  setGateThreshold,
  setSetting,
  snap,
  start,
  submit,
  reloadSaved, tap,
  termsOf,
  test,
  train,
  verdictValue,
} from './helpers';

/**
 * 关卡之外的部分：存档、蓝图码、草稿、提示、教师模式、课程配置、显示设置。
 * 这些与输入方式无关，只在 mouse 项目里跑。
 */

const ALL = ['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09'];

const codeOf = (level: Level, root: LineNode, patch: { levelVersion?: number; engine?: number } = {}) =>
  encodeBlueprint({ kind: 'line', format: 1, engine: ENGINE_VERSION, levelId: level.id, levelVersion: level.version, root, ...patch });

/** 第 2 关的参考解：一台测裂仪，一道闸门 */
async function buildQ02(page: Page): Promise<void> {
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
}

async function passQ02(page: Page): Promise<void> {
  await buildQ02(page);
  expect(await submit(page)).toBe('pass');
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q02', 'rate');
}

async function pickFile(page: Page, content: string): Promise<void> {
  await page.getByLabel('选择存档文件').setInputFiles({ name: '存档.json', mimeType: 'application/json', buffer: Buffer.from(content, 'utf8') });
}

/** 页面有没有横向滚动条 */
async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}

/** 从关卡回到地图，打开或关掉投影模式 */
async function openMapAndToggleProjector(page: Page, on: boolean): Promise<void> {
  await backToMap(page);
  await openSettings(page);
  await setSetting(page, 'projector', on);
  await closeSettings(page);
  await expect(page.locator('html')).toHaveAttribute('data-projector', String(on));
}

// ---------- 存档 ----------

test('存档：导出，重置，再导入，进度与原来一致', async ({ page }) => {
  await openOnly(page, 'Q02');
  await passQ02(page);
  await page.getByLabel('交接说明（选填）').fill('只用裂纹长度，阈值 0.8。');
  await backToMap(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');

  // 重新打开页面：进度和交接说明都是从浏览器存储里读回来的
  await reloadSaved(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');
  await openSettings(page);
  const exported = await downloadJson(page, 'export-save');
  expect(exported.name).toMatch(new RegExp(`^${FACTORY_NAME}-存档-\\d{8}-\\d{4}\\.json$`));
  const save = exported.json as SaveFile;
  expect(save.app).toBe('reboot-factory');
  expect(save.levels.map((l) => [l.id, l.status])).toEqual([['Q02', 'passed']]);
  expect(save.blueprints).toHaveLength(1);
  expect(save.blueprints[0].levelId).toBe('Q02');
  expect(save.blueprints[0].note).toBe('只用裂纹长度，阈值 0.8。');

  // 重置要先确认
  await tap(page.locator('[data-action="reset"]'));
  await tap(page.locator('[data-action="confirm-reset"]'));
  await expect(page.locator('[data-settings]')).toContainText('进度已经重置');
  await closeSettings(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'new');
  await reloadSaved(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'new');

  await openSettings(page);
  await pickFile(page, JSON.stringify(save));
  await tap(page.locator('[data-action="confirm-import"]'));
  await expect(page.locator('[data-settings]')).toContainText('存档已经导入');
  const again = (await downloadJson(page, 'export-save')).json as SaveFile;
  expect(again.levels).toEqual(save.levels);
  expect(again.blueprints).toEqual(save.blueprints);
  expect(again.credibility).toBe(save.credibility);
  await closeSettings(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');
  await reloadSaved(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');
});

test('存档：不合格的文件整份拒绝，现有进度不动', async ({ page }) => {
  await openOnly(page, 'Q02');
  await passQ02(page);
  await backToMap(page);
  await openSettings(page);
  const save = (await downloadJson(page, 'export-save')).json as SaveFile;
  const message = page.locator('[data-settings] [role="status"]');

  await pickFile(page, '这不是 JSON');
  await expect(message).toContainText('读不懂这个文件');

  await pickFile(page, JSON.stringify({ app: 'something-else' }));
  await tap(page.locator('[data-action="confirm-import"]'));
  await expect(message).toContainText('不是一份有效的存档文件');

  // 只有一处不对，也不部分导入
  const broken = { ...save, levels: [...save.levels, { ...save.levels[0], id: 'Q03', status: 'finished' }] };
  await pickFile(page, JSON.stringify(broken));
  await tap(page.locator('[data-action="confirm-import"]'));
  await expect(message).toContainText('不是一份有效的存档文件');

  const after = (await downloadJson(page, 'export-save')).json as SaveFile;
  expect(after.levels).toEqual(save.levels);
  expect(after.blueprints).toEqual(save.blueprints);
});

test('操作日志：记下进入、放置、送检和通关，可以导出', async ({ page }) => {
  await openOnly(page, 'Q02');
  await passQ02(page);
  await backToMap(page);
  await openSettings(page);
  const exported = await downloadJson(page, 'export-log');
  expect(exported.name).toMatch(new RegExp(`^${FACTORY_NAME}-操作日志-\\d{8}-\\d{4}\\.json$`));
  const events = exported.json as LogEvent[];
  const types = events.map((e) => e.type);
  for (const type of ['enter', 'begin', 'place', 'submit', 'pass']) expect(types).toContain(type);
  expect(types.filter((t) => t === 'place')).toHaveLength(4);
  expect(events.every((e) => e.levelId === 'Q02' && typeof e.at === 'number')).toBe(true);
  expect(events.find((e) => e.type === 'submit')!.data).toMatchObject({ status: 'pass' });
});

// ---------- 蓝图码 ----------

// 这两个测试都要用系统的剪贴板，排成一前一后，免得互相覆盖
test.describe('复制', () => {
  test.describe.configure({ mode: 'serial' });

  test('浏览器不开放剪贴板接口时（用 http://IP 访问就是这样），复制按钮照样能用', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
    await openOnly(page, 'Q02');
    await passQ02(page);
    expect(await page.evaluate(() => navigator.clipboard)).toBeUndefined();
    const code = (await page.locator('[data-blueprint-code]').innerText()).trim();
    await tap(page.locator('[data-debrief]').getByRole('button', { name: '复制' }));
    await expect(page.locator('[data-debrief]').getByRole('button', { name: '已复制' })).toBeVisible();

    // 重做这一关，把刚才复制的蓝图码粘贴回来
    await tap(page.locator('[data-debrief]').getByRole('button', { name: '重做这一关' }));
    await start(page);
    await tap(page.locator('[data-action="import"]'));
    await page.locator('#bp-code').focus();
    await page.keyboard.press('Control+V');
    await expect(page.locator('#bp-code')).toHaveValue(code);
    await tap(page.locator('[data-action="load-blueprint"]'));
    await expect(nodes(page, 'gate').first()).toContainText('裂纹长度 > 0.80');
  });

  test('蓝图码：复制后在另一个浏览器里载入，验收结果完全一致', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const level = loadLevel('Q03');
  await openOnly(page, 'Q03');
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'sensor:round', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
  await setGateThreshold(page, 1, 0.05);
  expect(await submit(page)).toBe('pass');
  const mine = { missed: await verdictValue(page, '漏放'), falseAlarm: await verdictValue(page, '错杀') };
  await continueAfterVerdict(page);

  const code = (await page.locator('[data-blueprint-code]').innerText()).trim();
  await tap(page.locator('[data-debrief]').getByRole('button', { name: '复制' }));
  await expect(page.locator('[data-debrief]').getByRole('button', { name: '已复制' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);

  const other = await otherBrowser(browser);
  await openOnly(other.page, 'Q03');
  await start(other.page);
  await pasteBlueprint(other.page, code);
  await expect(nodes(other.page, 'gate')).toHaveCount(2);
  await expect(nodes(other.page, 'gate').first()).toContainText('裂纹长度 > 0.80');
  expect(await submit(other.page)).toBe('pass');
  const theirs = { missed: await verdictValue(other.page, '漏放'), falseAlarm: await verdictValue(other.page, '错杀') };
  expect(theirs).toEqual(mine);
  const expected = kernelRun(level, level.lines['two-gates'], 'test1');
  expect(theirs).toEqual({ missed: expected.summary.fn, falseAlarm: expected.summary.fp });
  await other.close();
  });
});

test('蓝图码：带学习机的蓝图载入后自动重新训练，结果与内核一致', async ({ page }) => {
  const level = loadLevel('Q04');
  const expected = kernelRun(level, level.lines['learner-all'], 'test1', true);
  await openOnly(page, 'Q04');
  await start(page);
  // 蓝图码里不带学到的模型
  await pasteBlueprint(page, codeOf(level, level.lines['learner-all']));
  await expect(nodes(page, 'sensor')).toHaveCount(3);
  await expect(nodes(page, 'learner').first()).toContainText('学到');
  const bet = level.bet!.ranges.findIndex((_, i) => betHit(level, i, metricValue(level.bet!.metric, expected)));
  expect(await submit(page, bet)).toBe('pass');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
});

test('蓝图码：读不懂、不完整、别的关卡、用了这一关没有的元件，都不载入', async ({ page }) => {
  const q02 = loadLevel('Q02');
  const q03 = loadLevel('Q03');
  const good = codeOf(q02, q02.lines['crack-gate']);
  await openOnly(page, 'Q02');
  await start(page);
  const alert = page.locator('dialog [role="alert"]');

  await pasteBlueprint(page, '随便一段文字');
  await expect(alert).toContainText('这不是一段蓝图码');

  await pasteBlueprint(page, good.slice(0, 20) + good.slice(24));
  await expect(alert).toContainText('蓝图码不完整');

  await pasteBlueprint(page, codeOf(q03, q03.lines['two-gates']));
  await expect(alert).toContainText('这张蓝图是第 3 关的');

  // 第 2 关的元件栏里没有颜色仪
  await pasteBlueprint(page, codeOf(q02, q03.lines['tray-only']));
  await expect(alert).toContainText('这一关不能用的元件');

  await tap(page.getByRole('button', { name: '取消' }));
  await expect(nodes(page, 'sensor')).toHaveCount(0);

  // 正确的蓝图码可以载入；载入可以撤销
  await pasteBlueprint(page, good);
  await expect(page.locator('#bp-code')).toBeHidden();
  await expect(nodes(page, 'gate')).toHaveCount(1);
  await tap(page.getByRole('button', { name: '撤销', exact: true }));
  await expect(nodes(page, 'gate')).toHaveCount(0);
});

test('蓝图码：关卡或程序版本不一致时先提示，确认后才载入', async ({ page }) => {
  const level = loadLevel('Q02');
  await openOnly(page, 'Q02');
  await start(page);

  await pasteBlueprint(page, codeOf(level, level.lines['crack-gate'], { levelVersion: level.version + 1 }));
  await expect(page.locator('[data-stale]')).toContainText('重新送检');
  await expect(nodes(page, 'gate')).toHaveCount(0);
  await expect(page.locator('[data-action="load-blueprint"]')).toHaveText('仍然载入');
  await tap(page.locator('[data-action="load-blueprint"]'));
  await expect(page.locator('#bp-code')).toBeHidden();
  await expect(nodes(page, 'gate')).toHaveCount(1);

  // 程序版本不一致也一样；换了一段蓝图码要重新提示
  await tap(page.locator('[data-action="import"]'));
  await page.locator('#bp-code').fill(codeOf(level, level.lines['round-gate'], { engine: ENGINE_VERSION + 1 }));
  await tap(page.locator('[data-action="load-blueprint"]'));
  await expect(page.locator('[data-stale]')).toBeVisible();
  await page.locator('#bp-code').fill(codeOf(level, level.lines['round-gate']));
  await expect(page.locator('[data-stale]')).toHaveCount(0);
  await tap(page.locator('[data-action="load-blueprint"]'));
  await expect(page.locator('#bp-code')).toBeHidden();
  await expect(nodes(page, 'gate').first()).toContainText('圆度');
});

// ---------- 草稿、撤销、提示 ----------

test('草稿：搭到一半重新打开页面，回到离开时的样子', async ({ page }) => {
  const level = loadLevel('Q03');
  await openOnly(page, 'Q03');
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap');
  await setGateThreshold(page, 0, 0.8);
  // 调参数的存档会等手停下来再写（0.4 秒）
  await page.waitForTimeout(800);

  await reloadSaved(page);
  // 直接回到搭建，不再弹订单
  await expectPhase(page, 'Q03', 'build');
  await expect(nodes(page, 'sensor')).toHaveCount(1);
  await expect(nodes(page, 'bin')).toHaveCount(1);
  await expect(nodes(page, 'gate').first()).toContainText('裂纹长度 > 0.80');

  // 接着搭完，结果和一口气搭完的一样
  await place(page, 'sensor:round', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 1, 0.05);
  expect(await submit(page)).toBe('pass');
  const expected = kernelRun(level, level.lines['two-gates'], 'test1');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q03', 'rate');

  // 通关后草稿清掉：再进来是从订单开始
  await backToMap(page);
  await tap(levelCard(page, 'Q03'));
  await expectPhase(page, 'Q03', 'intro');
});

test('撤销与重做；“重做这一关”回到开头', async ({ page }) => {
  await openOnly(page, 'Q03');
  await start(page);
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  const redo = page.getByRole('button', { name: '重做', exact: true });
  await expect(undo).toBeDisabled();

  await place(page, 'sensor:crack', 'gate');
  await expect(redo).toBeDisabled();
  // 生产线上的元件是 SVG 节点，取 textContent
  const original = await nodes(page, 'gate').first().textContent();
  await setGateThreshold(page, 0, 0.8);
  await expect(nodes(page, 'gate').first()).toContainText('裂纹长度 > 0.80');

  // 撤销一步：阈值回到原来的
  await tap(undo);
  await expect(nodes(page, 'gate').first()).not.toContainText('0.80');
  expect(await nodes(page, 'gate').first().textContent()).toBe(original);
  await tap(undo);
  await expect(nodes(page, 'gate')).toHaveCount(0);
  await tap(undo);
  await expect(nodes(page, 'sensor')).toHaveCount(0);
  await expect(undo).toBeDisabled();

  await tap(redo);
  await tap(redo);
  await tap(redo);
  await expect(redo).toBeDisabled();
  await expect(nodes(page, 'gate').first()).toContainText('裂纹长度 > 0.80');

  // 撤销之后做了新的改动，重做的记录就作废
  await tap(undo);
  await place(page, 'bin:scrap');
  await expect(redo).toBeDisabled();

  await tap(page.locator('[data-action="restart"]'));
  await tap(page.locator('[data-action="confirm-restart"]'));
  await expectPhase(page, 'Q03', 'intro');
  await start(page);
  await expect(page.locator('[data-node]')).toHaveCount(0);
});

test('提示：一层一层看，看到第几层会记住', async ({ page }) => {
  const level = loadLevel('Q03');
  await openOnly(page, 'Q03');
  await start(page);
  const button = page.locator('[data-action="hints"]');
  await tap(button);
  const dialog = page.locator('dialog', { hasText: '提示一共' });
  await expect(dialog).toContainText('还没有看过提示');
  await expect(dialog.locator('ol li')).toHaveCount(0);

  for (let shown = 1; shown <= level.hints.length; shown++) {
    await tap(page.locator('[data-action="more-hint"]'));
    await expect(dialog.locator('ol li')).toHaveCount(shown);
    await expect(dialog.locator('ol li').nth(shown - 1)).toContainText(level.hints[shown - 1]);
  }
  // 三层都看完了，不再有“再给一点提示”
  await expect(page.locator('[data-action="more-hint"]')).toHaveCount(0);
  await tap(dialog.getByRole('button', { name: '知道了' }));
  await expect(button).toHaveText(`提示（${level.hints.length}/${level.hints.length}）`);

  await reloadSaved(page);
  await expectPhase(page, 'Q03', 'build');
  await expect(button).toHaveText(`提示（${level.hints.length}/${level.hints.length}）`);
});

// ---------- 教师模式 ----------

test('教师模式：可以进入任意关卡，通关不记入进度，也不写存档', async ({ page }) => {
  await openMap(page);
  await expect(levelCard(page, 'Q01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'Q02')).toBeDisabled();

  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await closeSettings(page);
  for (const id of ALL) await expect(levelCard(page, id)).toHaveAttribute('data-access', 'open');

  await tap(levelCard(page, 'Q02'));
  await expect(page.locator('[data-level="Q02"]')).toContainText('教师模式：不记入进度');
  await passQ02(page);
  await backToMap(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'new');
  await expect(page.locator('[data-workshop="quality"] [data-passed]')).toHaveAttribute('data-passed', '0');

  // 开关本身会记住；学生的存档里什么都没有多出来
  await reloadSaved(page);
  await expect(page.locator('[data-page="map"]')).toContainText('教师模式');
  await openSettings(page);
  const save = (await downloadJson(page, 'export-save')).json as SaveFile;
  expect(save.levels).toEqual([]);
  expect(save.blueprints).toEqual([]);
  expect(save.credibility).toBe(0);

  await setSetting(page, 'teacher', false);
  await closeSettings(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-access', 'locked');
});

test('教师模式：运行和送检的结果先不显示，点“揭晓”才显示', async ({ page }) => {
  await openMap(page);
  await openSettings(page);
  // 没开教师模式时这个开关不能用
  await expect(page.locator('[data-setting="hideResults"]')).toBeDisabled();
  await setSetting(page, 'teacher', true);
  await setSetting(page, 'hideResults', true);
  await closeSettings(page);

  await tap(levelCard(page, 'Q02'));
  await buildQ02(page);
  await tap(page.locator('[data-action="run"]'));
  const reveal = page.getByRole('button', { name: '揭晓并播放' });
  await expect(reveal).toBeVisible();
  await expect(page.locator('[data-summary]')).toHaveCount(0);
  await expect(page.locator('[data-item]')).toHaveCount(0);
  await tap(reveal);
  await expect(page.locator('[data-summary]')).toBeVisible();

  await tap(page.locator('[data-action="submit"]'));
  await tap(page.locator('[data-action="confirm-submit"]'));
  await expect(page.locator('dialog', { hasText: '先请大家猜一猜' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
  await tap(page.getByRole('button', { name: '揭晓结果' }));
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'pass');
});

// ---------- 课程配置 ----------

test('课程码：只开放链接里指定的关卡，浏览器会记住', async ({ page }) => {
  await page.goto(courseHash(['Q01', 'Q02', 'Q03'], '智造 2401 班'));
  await expect(page.locator('[data-page="map"]')).toContainText('智造 2401 班');
  await expect(levelCard(page, 'Q01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'Q04')).toHaveAttribute('data-access', 'closed');
  await expect(levelCard(page, 'Q04')).toContainText('老师还没有开放');
  // 课程码用过之后从地址里去掉
  await expect(page).not.toHaveURL(/course=/);

  await reloadSaved(page);
  await expect(page.locator('[data-page="map"]')).toContainText('智造 2401 班');
  await expect(levelCard(page, 'Q04')).toHaveAttribute('data-access', 'closed');

  // 直接输入关卡地址也进不去
  await page.goto('./#/level/Q04');
  await expect(page.locator('[data-page="notice"]')).toContainText('还没有开放');
  await page.goto('./#/level/Q02');
  await expect(page.locator('[data-page="notice"]')).toContainText('还没有解锁');
  await page.goto('./#/level/Q99');
  await expect(page.locator('[data-page="notice"]')).toContainText('没有这一关');
  await tap(page.getByRole('button', { name: '回到工厂地图' }));
  await expect(page.locator('[data-page="map"]')).toBeVisible();
});

test('课程配置的先后：链接里的课程码盖过站点的 course.json，可以改回去', async ({ page }) => {
  await page.route('**/course.json', (route) => route.fulfill({ json: { version: 1, name: '站点课程', open: ['Q01-Q05'] } }));
  await openMap(page);
  await expect(page.locator('[data-page="map"]')).toContainText('站点课程');
  await expect(levelCard(page, 'Q05')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');

  // 页面已经开着，再粘贴一个带课程码的链接：地址只有 # 后面变了
  await page.goto(courseHash(['Q01', 'Q06'], '链接课程'));
  await expect(page.locator('[data-page="map"]')).toContainText('链接课程');
  await expect(levelCard(page, 'Q05')).toHaveAttribute('data-access', 'closed');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'locked');
  await expect(page).not.toHaveURL(/course=/);

  await openSettings(page);
  await expect(page.locator('[data-course]')).toHaveAttribute('data-course', 'saved');
  await expect(page.locator('[data-course]')).toContainText('老师发来的课程设置“链接课程”：开放 2 关');
  await tap(page.locator('[data-action="clear-course"]'));
  await expect(page.locator('[data-course]')).toHaveAttribute('data-course', 'default');
  await expect(page.locator('[data-course]')).toContainText('默认的课程设置“站点课程”：开放 5 关');
  await closeSettings(page);
  // 不用重新打开页面，站点的设置就重新生效
  await expect(page.locator('[data-page="map"]')).toContainText('站点课程');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');
  await reloadSaved(page);
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');
});

test('教师生成课程链接，学生的浏览器打开后按它开放关卡', async ({ page, browser }) => {
  await openMap(page);
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await page.getByLabel('课程名称（选填）').fill('周三下午班');
  for (const id of ['Q07', 'Q08', 'Q09']) await page.locator(`[data-open-level="${id}"]`).click();
  const link = (await page.locator('[data-course-link]').innerText()).trim();
  await expect(page.locator('[data-course-link]')).toHaveAttribute('data-kind', 'link');
  expect(link).toContain('#/?course=');

  const student = await otherBrowser(browser);
  await student.page.goto(link);
  await expect(student.page.locator('[data-page="map"]')).toContainText('周三下午班');
  await expect(levelCard(student.page, 'Q01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(student.page, 'Q06')).toHaveAttribute('data-access', 'locked');
  for (const id of ['Q07', 'Q08', 'Q09']) await expect(levelCard(student.page, id)).toHaveAttribute('data-access', 'closed');
  await student.close();
});

test('学生把老师发来的链接粘贴到设置里，效果与打开链接一样；贴错了什么都不改', async ({ page, browser }) => {
  await openMap(page);
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await page.getByLabel('课程名称（选填）').fill('周五上午班');
  // 质检线只留前三关，物流区只留前两关；能源站七关和维修站八关没有动，照常开放
  for (const id of ['Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09']) await page.locator(`[data-open-level="${id}"]`).click();
  const link = (await page.locator('[data-course-link]').innerText()).trim();

  const student = await otherBrowser(browser);
  await openMap(student.page);
  await openSettings(student.page);
  const settings = student.page.locator('[data-course]');
  const result = student.page.locator('[data-course-result]');
  await expect(settings).toHaveAttribute('data-course', 'default');
  // 没填东西时不能点
  await expect(student.page.locator('[data-action="apply-course"]')).toBeDisabled();

  await student.page.locator('#course-code').fill('https://example.com/#/?course=不对');
  await tap(student.page.locator('[data-action="apply-course"]'));
  await expect(result).toHaveAttribute('data-course-result', 'false');
  await expect(result).toContainText('课程设置没有改动');
  await expect(settings).toHaveAttribute('data-course', 'default');

  // 整条链接，前面还带着一句话
  await student.page.locator('#course-code').fill(`今天的课程链接：${link}`);
  await tap(student.page.locator('[data-action="apply-course"]'));
  await expect(result).toHaveAttribute('data-course-result', 'true');
  // 关掉了 13 关；别的车间没有动，照常开放
  await expect(settings).toContainText(`老师发来的课程设置“周五上午班”：开放 ${LEVEL_IDS.length - 13} 关`);
  await expect(student.page.locator('#course-code')).toHaveValue('');
  await closeSettings(student.page);
  await expect(student.page.locator('[data-page="map"]')).toContainText('周五上午班');
  await expect(levelCard(student.page, 'Q03')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(student.page, 'Q04')).toHaveAttribute('data-access', 'closed');
  await expect(levelCard(student.page, 'L01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(student.page, 'L02')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(student.page, 'L03')).toHaveAttribute('data-access', 'closed');
  await reloadSaved(student.page);
  await expect(levelCard(student.page, 'Q04')).toHaveAttribute('data-access', 'closed');
  await student.close();
});

// ---------- 术语手册 ----------

test('术语手册：列出每一关引入的术语', async ({ page }) => {
  const glossary = loadAllGlossaries();
  await openMap(page);
  await tap(page.getByRole('button', { name: '术语手册' }));
  const book = page.locator('[data-page="glossary"]');
  await expect(book).toBeVisible();
  let count = 0;
  for (const id of LEVEL_IDS) {
    for (const term of termsOf(id)) {
      expect(glossary[term], `术语 ${term} 在术语表里要有解释`).toBeTruthy();
      await expect(book.locator('dt', { hasText: glossary[term].term }).first()).toBeVisible();
      count++;
    }
  }
  // 三个拆机演示的术语排在关卡后面
  for (const demo of buildDemos()) {
    for (const term of demo.terms) {
      await expect(book.locator('dt', { hasText: glossary[term].term }).first()).toBeVisible();
      count++;
    }
  }
  expect(count).toBeGreaterThan(0);
  await expect(book.locator('dt')).toHaveCount(count);
  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await expect(page.locator('[data-page="map"]')).toBeVisible();
});

// ---------- 显示设置 ----------

test('投影模式：整个界面放大，页面不出现横向滚动，设置会记住', async ({ page }) => {
  await page.goto(courseHash(['Q03']));
  await expect(page.locator('[data-page="map"]')).toBeVisible();
  const fontSize = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  expect(await fontSize()).toBeCloseTo(16, 1);

  await openSettings(page);
  await setSetting(page, 'projector', true);
  await closeSettings(page);
  await expect(page.locator('html')).toHaveAttribute('data-projector', 'true');
  expect(await fontSize()).toBeCloseTo(20.8, 1);
  expect(await overflowsSideways(page)).toBe(false);
  await snap(page, 'projector-map');

  await reloadSaved(page);
  await expect(page.locator('html')).toHaveAttribute('data-projector', 'true');

  await tap(levelCard(page, 'Q03'));
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'sensor:round', 'gate', 'bin:scrap', 'bin:ship');
  await tap(page.locator('[data-action="run"]'));
  await expect(page.locator('[data-summary]')).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
  await snap(page, 'projector-q03');

  // 生产线本身也要变大，而且整条都看得见，不用横向滚动
  const lineScale = () =>
    page.locator('svg[aria-label="生产线"]').evaluate((svg: SVGSVGElement) => {
      const box = svg.parentElement!;
      return {
        // 图里的一个单位在屏幕上是几个像素：普通模式下最多是 1
        scale: svg.getBoundingClientRect().width / svg.viewBox.baseVal.width,
        clipped: box.scrollWidth > box.clientWidth + 1,
      };
    });
  const projected = await lineScale();
  expect(projected.clipped).toBe(false);
  await openMapAndToggleProjector(page, false);
  await tap(levelCard(page, 'Q03'));
  await expectPhase(page, 'Q03', 'build');
  const normal = await lineScale();
  expect(normal.clipped).toBe(false);
  expect(projected.scale).toBeGreaterThan(normal.scale * 1.05);
});

test.describe('系统没有要求减少动态效果时', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('回放可以暂停、单步、跳到结尾；在设置里关掉动画后直接出结果', async ({ page }) => {
    await openOnly(page, 'Q02');
    await buildQ02(page);
    await tap(page.locator('[data-action="run"]'));
    const replay = page.locator('[data-replay]');
    await expect(replay).toBeVisible();
    // 回放没有结束时不显示汇总
    await expect(page.locator('[data-summary]')).toHaveCount(0);

    await replay.getByRole('button', { name: '暂停' }).click();
    await expect(replay.getByRole('button', { name: '播放' })).toBeVisible();
    const landed = page.locator('[data-bin] [data-item]');
    const before = await landed.count();
    await replay.getByRole('button', { name: '单步' }).click();
    await expect(landed).toHaveCount(before + 1);
    await replay.getByRole('button', { name: '单步' }).click();
    await expect(landed).toHaveCount(before + 2);

    await replay.getByRole('button', { name: '2×' }).click();
    await expect(replay.getByRole('button', { name: '2×' })).toHaveAttribute('aria-pressed', 'true');
    await tap(page.locator('[data-action="skip"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    await expect(replay).toHaveCount(0);
    const total = await landed.count();

    await backToMap(page);
    await openSettings(page);
    await setSetting(page, 'motion', false);
    await closeSettings(page);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');

    // 回到这一关（草稿还在），再运行：没有回放，结果直接出来
    await tap(levelCard(page, 'Q02'));
    await expectPhase(page, 'Q02', 'build');
    await tap(page.locator('[data-action="run"]'));
    await expect(page.locator('[data-summary]')).toBeVisible();
    await expect(replay).toHaveCount(0);
    await expect(landed).toHaveCount(total);
  });
});

test('学习机训练后再改生产线，学到的闸门作废，要重新训练', async ({ page }) => {
  await openOnly(page, 'Q04');
  await start(page);
  await place(page, 'sensor:crack', 'sensor:round', 'sensor:tray', 'learner');
  await train(page);
  // 拆掉一台传感器：模型是按三个读数学的，不能再用
  await tap(page.locator('[data-node][data-type="sensor"]', { hasText: '颜色仪' }));
  await tap(page.locator('[data-inspector]').getByRole('button', { name: /^拆掉/ }));
  await expect(nodes(page, 'learner').first()).not.toContainText('学到');
  await tap(page.locator('[data-action="submit"]'));
  await expect(page.locator('[data-status="warn"]')).toBeVisible();
  await expectPhase(page, 'Q04', 'build');
  await train(page);
  await expect(nodes(page, 'learner').first()).toContainText('学到');
});

test.describe('第一次打开', () => {
  test.use({ introSeen: false });

  test('先到标题页，看完三幕开场进厂区；再打开直接进厂区，厂区里可以重看', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('[data-page="title"]')).toHaveAttribute('data-scene', '-1');
    await tap(page.locator('[data-action="title-start"]'));
    for (const scene of ['0', '1', '2']) {
      await expect(page.locator('[data-page="title"]')).toHaveAttribute('data-scene', scene);
      await expect(page.locator('[data-opening]')).toBeVisible();
      await tap(page.locator('[data-action="title-next"]'));
    }
    await expect(page.locator('[data-page="map"]')).toBeVisible();

    await page.goto('./');
    await page.reload();
    await expect(page.locator('[data-page="map"]')).toBeVisible();
    await tap(page.locator('[data-action="replay-intro"]'));
    await expect(page.locator('[data-page="title"]')).toBeVisible();
  });

  test('可以跳过开场；带着关卡地址或课程码来的不经过标题页', async ({ page }) => {
    await page.goto('./#/level/Q01');
    await expect(page.locator('[data-page="title"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '← 工厂地图' })).toBeVisible();

    await page.goto('./');
    await page.reload();
    await expect(page.locator('[data-page="title"]')).toBeVisible();
    await tap(page.locator('[data-action="title-skip"]'));
    await expect(page.locator('[data-page="map"]')).toBeVisible();
  });
});
