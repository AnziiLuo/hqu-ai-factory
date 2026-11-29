import { expect, test as base, type Browser, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import LZString from 'lz-string';
import {
  attentionView,
  fitLine,
  initialLabState,
  labTargets,
  levelBatches,
  levelRng,
  parseLevel,
  runLine,
  tapeKeeps,
  tapeView,
  type Dataset,
  type DatasetMap,
  type DemoLab,
  type Level,
  type LineNode,
  type RunResult,
} from '../src/core';

/** 端到端测试的公共部分：定位元素、走完一次送检，以及用内核直接算出“应该是多少” */

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, '..');
const SHOTS = join(ROOT, 'test-results', 'shots');

/** 记下一个页面抛出的异常和控制台报错 */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // 资源加载失败的报错里没有地址，从出错位置补上
    if (m.type() === 'error') errors.push(`console: ${m.text()}（${m.location().url}）`);
  });
  return errors;
}

/** 每个测试都检查：页面没有抛出异常，控制台没有报错 */
/** 第一次打开会先到标题页和开场。测试默认当作“看过了”，直接进厂区；要测开场的用 test.use({ introSeen: false }) */
const INTRO_KEY = 'reboot-factory:intro-seen';
function markIntroSeen(key: string): void {
  window.localStorage.setItem(key, '1');
}

export const test = base.extend<{ introSeen: boolean; noPageErrors: void }>({
  introSeen: [true, { option: true }],
  noPageErrors: [
    async ({ page, introSeen }, use) => {
      if (introSeen) await page.addInitScript(markIntroSeen, INTRO_KEY);
      const errors = watchErrors(page);
      await use();
      expect(errors, '页面不应该报错').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * 另一个浏览器：存储是全新的，相当于换了一台电脑。
 * 用完后调用 close，它会顺带检查这个页面有没有报错。
 */
export async function otherBrowser(browser: Browser): Promise<{ page: Page; close(): Promise<void> }> {
  const use = base.info().project.use;
  const context = await browser.newContext({
    baseURL: use.baseURL,
    locale: use.locale,
    viewport: use.viewport,
    reducedMotion: use.reducedMotion,
  });
  await context.addInitScript(markIntroSeen, INTRO_KEY);
  const page = await context.newPage();
  const errors = watchErrors(page);
  return {
    page,
    async close() {
      await context.close();
      expect(errors, '另一个浏览器里的页面不应该报错').toEqual([]);
    },
  };
}

/**
 * 同一套流程跑两遍：mouse 项目用鼠标点，keyboard 项目只用键盘（聚焦后按回车或空格）。
 * 这样“每个操作都有键盘路径”由测试保证，不靠人工逐个去试。
 */
export function keyboardOnly(): boolean {
  return base.info().project.name === 'keyboard';
}

/** 激活一个按钮：鼠标点击，或者聚焦后按回车 */
export async function tap(target: Locator): Promise<void> {
  if (!keyboardOnly()) {
    await target.click();
    return;
  }
  await target.focus();
  await expect(target).toBeFocused();
  await target.page().keyboard.press('Enter');
}

// ---------- 内容：测试进程里直接读关卡和数据集，用同一份内核算预期结果 ----------

export function loadLevel(id: string): Level {
  return parseLevel(JSON.parse(readFileSync(join(ROOT, 'src/content/levels', `${id}.json`), 'utf8')));
}

export function loadDataset(id: string): Dataset {
  return JSON.parse(readFileSync(join(ROOT, 'src/content/datasets', `${id}.json`), 'utf8')) as Dataset;
}

export function datasetsFor(level: Level): DatasetMap {
  const refs = [level.data.train, level.data.val, ...Object.values(level.data.extra ?? {}), ...level.data.test].filter(
    (r): r is string => !!r,
  );
  const map: DatasetMap = {};
  for (const file of new Set(refs.map((r) => r.split('#')[0]))) map[file] = loadDataset(file);
  return map;
}

/** 用内核算出一条生产线在某个批次上的结果；fit 为 true 时先用试产批训练 */
export function kernelRun(level: Level, line: LineNode, batchKey: string, fit = false): RunResult {
  const batches = levelBatches(level, datasetsFor(level));
  const root = fit ? fitLine(level, line, batches.train!, levelRng(level)).root : line;
  const numbered = /^test(\d+)$/.exec(batchKey);
  const batch =
    batchKey === 'train'
      ? batches.train
      : batchKey === 'val'
        ? batches.val
        : numbered
          ? batches.test[Number(numbered[1]) - 1]
          : batches.extra[batchKey];
  if (!batch) throw new Error(`关卡 ${level.id} 没有批次 ${batchKey}`);
  return runLine(level, root, batch);
}

// ---------- 进入 ----------

/** 带课程码的链接：只开放指定的关卡，这样不必从第 1 关打起。null 表示全部开放。 */
export function courseHash(open: string[] | null, name = ''): string {
  const code = LZString.compressToEncodedURIComponent(JSON.stringify({ version: 1, name, open }));
  return `#/?course=${code}`;
}

export function levelCard(page: Page, id: string): Locator {
  return page.locator(`[data-level-card="${id}"]`);
}

/** 只开放一关，直接进入它，停在订单卡上 */
export async function openOnly(page: Page, id: string): Promise<void> {
  await page.goto(courseHash([id]));
  await tap(levelCard(page, id));
  await expect(page.locator(`[data-level="${id}"]`)).toBeVisible();
}

export async function expectPhase(page: Page, id: string, phase: string): Promise<void> {
  await expect(page.locator(`[data-level="${id}"]`)).toHaveAttribute('data-phase', phase);
}

export async function start(page: Page): Promise<void> {
  await tap(page.locator('[data-action="start"]'));
  // 等订单收起来再往下走：紧接着扫描页面的测试，不该撞上它的遮罩还盖着的那一帧
  await expect(page.locator('[data-action="start"]')).toBeHidden();
}

// ---------- 搭建 ----------

/** 点元件栏里的一项，它会放进当前高亮的位置 */
export async function place(page: Page, ...entries: string[]): Promise<void> {
  for (const entry of entries) await tap(page.locator(`[data-entry="${entry}"]`));
}

export function nodes(page: Page, type: string): Locator {
  return page.locator(`[data-node][data-type="${type}"]`);
}

/** 选中生产线上的一个元件，打开它的设置面板 */
export async function openNode(page: Page, node: Locator): Promise<void> {
  if ((await node.getAttribute('aria-pressed')) !== 'true') await tap(node);
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-inspector]')).toBeVisible();
}

/** 把第 n 道闸门的阈值设为 value */
export async function setGateThreshold(page: Page, nth: number, value: number): Promise<void> {
  await openNode(page, nodes(page, 'gate').nth(nth));
  await page.getByLabel('阈值', { exact: true }).fill(String(value));
}

export async function removeNode(page: Page, node: Locator): Promise<void> {
  await openNode(page, node);
  await tap(page.locator('[data-inspector]').getByRole('button', { name: /^拆掉/ }));
}

/** 精细度滑块：一律用键盘调（Home 回到 1 层，再按右方向键） */
export async function setDepth(page: Page, depth: number): Promise<void> {
  await openNode(page, nodes(page, 'learner').first());
  const slider = page.locator('[data-inspector="learner"] input[type="range"]');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 1; i < depth; i++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue(String(depth));
}

export async function train(page: Page): Promise<void> {
  await tap(page.locator('[data-action="train"]'));
  await expect(nodes(page, 'learner').first()).toContainText('学到');
}

// ---------- 运行与送检 ----------

export async function motionOn(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.dataset.motion !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
}

/** 在指定的批次上运行，等结果出来 */
export async function run(page: Page, view?: string): Promise<void> {
  if (view) await tap(page.locator(`[data-view="${view}"]`));
  await tap(page.locator('[data-action="run"]'));
  if (await motionOn(page)) await tap(page.locator('[data-action="skip"]'));
  await expect(page.locator('[data-summary]')).toBeVisible();
}

/** 下注：选第几个区间。单选框本身不可见：鼠标点它的标签，键盘聚焦后按空格。 */
export async function pickBet(page: Page, choice: number): Promise<void> {
  const radio = page.locator(`[data-bet="${choice}"]`);
  if (keyboardOnly()) {
    await radio.focus();
    await page.keyboard.press('Space');
  } else {
    await page.locator('label', { has: radio }).click();
  }
  await expect(radio).toBeChecked();
}

/** 送检：需要下注的关卡给出选第几个区间。返回验收结果。 */
export async function submit(page: Page, bet?: number): Promise<'pass' | 'fail' | 'halted'> {
  await tap(page.locator('[data-action="submit"]'));
  if (bet !== undefined) await pickBet(page, bet);
  await tap(page.locator('[data-action="confirm-submit"]'));
  const verdict = page.locator('[data-verdict]');
  // 有动画时先放验收批的回放；停线的那一次可能没有可跳过的回放
  if (await motionOn(page)) {
    const skip = page.locator('[data-action="skip"]');
    await expect(skip.or(verdict).first()).toBeVisible();
    if (await skip.isVisible()) await skip.click().catch(() => {});
  }
  await expect(verdict).toBeVisible();
  return (await verdict.getAttribute('data-verdict')) as 'pass' | 'fail' | 'halted';
}

export async function continueAfterVerdict(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
}

/** 验收结果对话框里某一项约束的实际值 */
export async function verdictValue(page: Page, name: string): Promise<number> {
  const row = page.locator('[data-verdict] [data-constraints] li').filter({ hasText: name });
  const text = await row.locator('.tabular').first().innerText();
  return Number(/-?\d+(\.\d+)?/.exec(text)![0]);
}

export async function attemptsLeft(page: Page): Promise<number> {
  return Number(await page.locator('[data-attempts]').getAttribute('data-attempts'));
}

// ---------- 设置 ----------

export async function openSettings(page: Page): Promise<void> {
  await tap(page.locator('[data-action="settings"]'));
  await expect(page.locator('[data-settings]')).toBeVisible();
}

export async function closeSettings(page: Page): Promise<void> {
  await tap(page.getByRole('button', { name: '完成', exact: true }));
  await expect(page.locator('[data-settings]')).toBeHidden();
}

export async function setSetting(page: Page, name: string, on: boolean): Promise<void> {
  await page.locator(`[data-setting="${name}"]`).setChecked(on);
}

/** 打开工厂地图（不带课程码），等它显示出来 */
export async function openMap(page: Page, hash = ''): Promise<void> {
  await page.goto(`./${hash}`);
  await expect(page.locator('[data-page="map"]')).toBeVisible();
}

/**
 * 刷新页面。进度是异步写进浏览器数据库的：刚做完一步就刷新，可能抢在写完之前。
 * 页面把“还有没写完的”标在根元素的 data-saving 上，这里等它写完再刷新。
 */
export async function reloadSaved(page: Page): Promise<void> {
  await expect(page.locator('html')).not.toHaveAttribute('data-saving', 'true');
  await page.reload();
}

export async function backToMap(page: Page): Promise<void> {
  await tap(page.getByRole('button', { name: '← 工厂地图' }));
  await expect(page.locator('[data-page="map"]')).toBeVisible();
}

/** 点一个会下载文件的按钮，返回文件名和里面的 JSON */
export async function downloadJson(page: Page, action: string): Promise<{ name: string; json: unknown }> {
  const [download] = await Promise.all([page.waitForEvent('download'), tap(page.locator(`[data-action="${action}"]`))]);
  return { name: download.suggestedFilename(), json: JSON.parse(readFileSync(await download.path(), 'utf8')) };
}

/** 在关卡里粘贴一段蓝图码并点“载入”。载入成功时对话框会关掉。 */
export async function pasteBlueprint(page: Page, code: string): Promise<void> {
  if (!(await page.locator('#bp-code').isVisible())) await tap(page.locator('[data-action="import"]'));
  await page.locator('#bp-code').fill(code);
  await tap(page.locator('[data-action="load-blueprint"]'));
}

// ---------- 内容的清单：关卡数和术语表随车间增加而变，测试里不写死 ----------

const readJsonFile = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;

/** 全部关卡的编号 */
export const LEVEL_IDS: string[] = readdirSync(join(ROOT, 'src/content/levels'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .sort();

/** 一关引入的术语编号 */
export function termsOf(id: string): string[] {
  return (readJsonFile(join(ROOT, 'src/content/levels', `${id}.json`)) as { terms?: string[] }).terms ?? [];
}

/** 各车间的术语表合在一起 */
export function loadAllGlossaries(): Record<string, { term: string; text: string }> {
  const dir = join(ROOT, 'src/content/text');
  return Object.assign({}, ...readdirSync(dir).filter((f) => /^glossary.*\.json$/.test(f)).map((f) => readJsonFile(join(dir, f))));
}

// ---------- “工位”关卡（能源站、维修站、拆机关等）共用的几步 ----------

/** 调一个旋钮：鼠标直接填数；键盘聚焦到滑块上，用方向键一格一格挪 */
export async function setKnob(page: Page, name: string, value: number): Promise<void> {
  const input = page.locator(`[data-knob-input="${name}"]`);
  if (keyboardOnly()) {
    const slider = page.locator(`[data-knob="${name}"]`);
    await slider.focus();
    const step = Number(await slider.getAttribute('step'));
    for (let guard = 0; guard < 400; guard++) {
      const now = Number(await slider.inputValue());
      if (Math.abs(now - value) < step / 2) break;
      await page.keyboard.press(now < value ? 'ArrowRight' : 'ArrowLeft');
    }
  } else {
    await input.fill(String(value));
  }
  await expect(input).toHaveValue(String(value));
}

/** 几个选项里选一个 */
export async function choose(page: Page, name: string, value: string | number | boolean): Promise<void> {
  const button = page.locator(`[data-choice="${name}"][data-value="${value}"]`);
  await tap(button);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** 送检，返回验收结果 */
export async function send(page: Page): Promise<'pass' | 'fail' | 'halted'> {
  await tap(page.locator('[data-action="submit"]'));
  const verdict = page.locator('[data-verdict]');
  await expect(verdict).toBeVisible();
  return (await verdict.getAttribute('data-verdict')) as 'pass' | 'fail' | 'halted';
}

/** 看完验收结果，接着走 */
export async function goOn(page: Page): Promise<void> {
  await tap(page.locator('[data-action="continue"]'));
  await expect(page.locator('[data-verdict]')).toHaveCount(0);
}

/** 结果区里的一个数 */
export async function stat(page: Page, name: string): Promise<number> {
  return Number(await page.locator(`[data-summary] [data-stat="${name}"]`).getAttribute('data-value'));
}

// ---------- 拆机演示里“你来动手”的一步 ----------

/** 记忆带的旋钮该拧到哪：被毛刺骗到的一档、报晚了的一档、合用的一档。由内核逐档算出来，不写死 */
export function tapeKeepsFor(lab: Extract<DemoLab, { kind: 'tape' }>): { fooled: number; late: number; fit: number } {
  const views = tapeKeeps(lab).map((keep) => tapeView(lab, keep));
  const pick = (ok: (v: (typeof views)[number]) => boolean): number => {
    const found = views.find(ok);
    if (!found) throw new Error('旋钮上没有这样的一档');
    return found.keep;
  };
  return { fooled: pick((v) => v.fooled), late: pick((v) => v.late), fit: pick((v) => v.ok) };
}

/** “不”字插在第几个空里，才最关注要它关注的那个词 */
export function attentionSlotFor(lab: Extract<DemoLab, { kind: 'attention' }>): number {
  const slot = lab.words.map((_, i) => i).concat(lab.words.length).find((s) => attentionView(lab, s, true).top === lab.target);
  if (slot === undefined) throw new Error('没有哪个位置能让它最关注这个词');
  return slot;
}

/** 把“不”字挪到第 slot 个空里 */
export async function moveQuery(page: Page, slot: number): Promise<void> {
  const body = page.locator('[data-lab="attention"]');
  for (let guard = 0; guard < 12; guard++) {
    const now = Number(await body.getAttribute('data-slot'));
    if (now === slot) return;
    await tap(page.locator(now < slot ? '[data-action="move-right"]' : '[data-action="move-left"]'));
    await expect(body).toHaveAttribute('data-slot', String(now < slot ? now + 1 : now - 1));
  }
  throw new Error('挪不到那个位置');
}

/** 记忆带：把旋钮拧到这一档，记下来 */
export async function recordKeep(page: Page, keep: number): Promise<void> {
  await setKnob(page, 'keep', keep);
  await expect(page.locator('[data-lab="tape"]')).toHaveAttribute('data-keep', String(keep));
  await tap(page.locator('[data-action="tape-record"]'));
  await expect(page.locator(`[data-tried-keep="${keep}"]`)).toHaveCount(1);
}

/** 把动手的那一步做完：板子上列的几件事逐件做到，做完“下一步”才能按 */
export async function solveLab(page: Page, lab: DemoLab): Promise<void> {
  const next = page.locator('[data-action="next-step"]');
  const box = page.locator('[data-lab-step]');
  const count = labTargets(lab, initialLabState(lab)).length;
  await expect(box.locator('[data-target]')).toHaveCount(count);
  if (lab.kind === 'tape') {
    const keeps = tapeKeepsFor(lab);
    for (const id of ['late', 'fooled', 'fit'] as const) {
      await recordKeep(page, keeps[id]);
      await expect(box.locator(`[data-target="${id}"]`)).toHaveAttribute('data-met', 'yes');
    }
  } else {
    await moveQuery(page, attentionSlotFor(lab));
    await expect(box.locator('[data-target="aim"]')).toHaveAttribute('data-met', 'yes');
    await expect(next).toBeDisabled();
    await tap(page.locator('[data-position-opt="off"]'));
    const slot = Number(await page.locator('[data-lab="attention"]').getAttribute('data-slot'));
    await moveQuery(page, slot > 0 ? slot - 1 : slot + 1);
    await expect(box.locator('[data-target="blind"]')).toHaveAttribute('data-met', 'yes');
  }
  await expect(box).toHaveAttribute('data-lab-open', '0');
  await expect(next).toBeEnabled();
}

// ---------- 截图：供人工查看界面，设置环境变量 SHOTS=1 时才保存 ----------

export async function snap(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS || keyboardOnly()) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}
