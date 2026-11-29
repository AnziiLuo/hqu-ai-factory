import { expect, type Page } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EMBEDDED_COURSE_ID, SINGLE_DIR, SINGLE_NAME } from '../single-file';
import type { SaveFile } from '../src/app/store/progress';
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
  loadLevel,
  openOnly,
  openSettings,
  otherBrowser,
  place,
  ROOT,
  setGateThreshold,
  setSetting,
  start,
  submit,
  reloadSaved, tap,
  test,
  verdictValue,
} from './helpers';

/**
 * 单文件版（dist-single 里的那一个 HTML）：不经过服务器，浏览器直接打开文件。
 * 这里只测与“直接打开本地文件”有关的事：页面能不能用、进度存不存得住、课程配置怎么给。
 * 各关的玩法与普通版本是同一份代码，由 quality.spec.ts 覆盖，这里只完整走一关。
 */

const FILE = join(ROOT, SINGLE_DIR, SINGLE_NAME);
const FILE_URL = pathToFileURL(FILE).href;
/** 测试里另外造出来的文件（换了位置的、带课程配置的）放在这里 */
const WORK = join(ROOT, 'test-results', 'single-files');

const map = (page: Page) => page.locator('[data-page="map"]');

async function openFile(page: Page, url = FILE_URL): Promise<void> {
  await page.goto(url);
  await expect(map(page)).toBeVisible();
}

const COURSE_ELEMENT = new RegExp(`(<script[^>]*id="${EMBEDDED_COURSE_ID}"[^>]*>)([^<]*)(</script>)`);

/** 造一份并了别的课程配置的单文件版，相当于改了 public/course.json 之后重新构建。返回它的地址。 */
function fileWithCourse(name: string, course: unknown): string {
  const html = readFileSync(FILE, 'utf8');
  expect(COURSE_ELEMENT.test(html), '构建出来的文件里应该并有课程配置').toBe(true);
  mkdirSync(WORK, { recursive: true });
  const path = join(WORK, name);
  writeFileSync(path, html.replace(COURSE_ELEMENT, (_, open: string, __, close: string) => `${open}${JSON.stringify(course)}${close}`));
  return pathToFileURL(path).href;
}

test('直接打开文件：页面能用，除了这个文件本身什么都不请求', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await openFile(page);
  expect(page.url().startsWith('file:///')).toBe(true);

  // 质检线九关、物流区九关都在，第 1 关可以进；版本号后面标着“单文件版”
  await expect(page.locator('[data-workshop="quality"] [data-level-card]')).toHaveCount(9);
  await expect(page.locator('[data-workshop="logistics"] [data-level-card]')).toHaveCount(9);
  await expect(map(page).locator('footer')).toContainText('（单文件版）');
  await tap(levelCard(page, 'Q01'));
  await expect(page.locator('[data-level="Q01"]')).toBeVisible();
  await start(page);
  await backToMap(page);
  await tap(page.getByRole('button', { name: '术语手册' }));
  await expect(page).toHaveURL(/#\/glossary$/);
  await page.goBack();
  await openSettings(page);
  await expect(page.locator('[data-settings]')).toContainText('（单文件版）');
  await closeSettings(page);

  // 脚本、样式、图标、数据都在这一个文件里（内嵌的 data: 地址不算请求）
  expect(requests.filter((url) => !url.startsWith('data:') && !url.startsWith('blob:'))).toEqual([FILE_URL]);

  // public/course.json 的内容在构建时并进了页面
  const embedded = COURSE_ELEMENT.exec(readFileSync(FILE, 'utf8'));
  expect(JSON.parse(embedded![2])).toEqual(JSON.parse(readFileSync(join(ROOT, 'public/course.json'), 'utf8')));
});

test('做完一关：进度留在浏览器里，结果与内核一致；文件换了位置和名字，进度还在', async ({ page }) => {
  const level = loadLevel('Q02');
  // 相对地址落在单文件上：file:///…/华大数智工厂.html#/?course=…
  await openOnly(page, 'Q02');
  await expect(page).not.toHaveURL(/course=/);
  await start(page);
  await place(page, 'sensor:crack', 'gate', 'bin:scrap', 'bin:ship');
  await setGateThreshold(page, 0, 0.8);
  expect(await submit(page)).toBe('pass');
  const expected = kernelRun(level, level.lines['crack-gate'], 'test1');
  expect(await verdictValue(page, '漏放')).toBe(expected.summary.fn);
  expect(await verdictValue(page, '错杀')).toBe(expected.summary.fp);
  await continueAfterVerdict(page);
  await expectPhase(page, 'Q02', 'rate');
  await backToMap(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');

  // 关掉再打开：进度是从浏览器存储里读回来的，没有“不允许保存数据”的提示
  await reloadSaved(page);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');
  await expect(map(page).getByRole('alert')).toHaveCount(0);

  // 导出存档照样能用
  await openSettings(page);
  const save = (await downloadJson(page, 'export-save')).json as SaveFile;
  expect(save.levels.map((l) => [l.id, l.status])).toEqual([['Q02', 'passed']]);
  expect(save.blueprints).toHaveLength(1);
  await closeSettings(page);

  // 同一台电脑、同一个浏览器里，文件挪到别的文件夹、改了名字，进度和课程设置都还在
  const moved = join(WORK, '换了位置', '第三周.html');
  mkdirSync(join(WORK, '换了位置'), { recursive: true });
  copyFileSync(FILE, moved);
  await openFile(page, pathToFileURL(moved).href);
  await expect(levelCard(page, 'Q02')).toHaveAttribute('data-status', 'passed');
  await expect(levelCard(page, 'Q03')).toHaveAttribute('data-access', 'closed');
});

test('并在页面里的课程配置生效；带课程码的地址盖过它，可以改回去', async ({ page }) => {
  const url = fileWithCourse('带课程配置.html', { version: 1, name: '离线机房', open: ['Q01-Q05'] });
  await openFile(page, url);
  await expect(map(page)).toContainText('离线机房');
  await expect(levelCard(page, 'Q05')).toHaveAttribute('data-access', 'locked');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');

  // 直接输入关卡地址也进不去
  await page.goto(`${url}#/level/Q06`);
  await expect(page.locator('[data-page="notice"]')).toContainText('还没有开放');

  // 文件地址后面接课程码也可以（同一台电脑上才用得上）
  await page.goto(`${url}${courseHash(['Q01', 'Q06'], '链接课程')}`);
  await expect(map(page)).toContainText('链接课程');
  await expect(levelCard(page, 'Q05')).toHaveAttribute('data-access', 'closed');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'locked');
  await expect(page).not.toHaveURL(/course=/);

  await openSettings(page);
  await expect(page.locator('[data-course]')).toHaveAttribute('data-course', 'saved');
  await tap(page.locator('[data-action="clear-course"]'));
  await expect(page.locator('[data-course]')).toHaveAttribute('data-course', 'default');
  await closeSettings(page);
  // 不用重新打开，并在页面里的那一份就重新生效
  await expect(map(page)).toContainText('离线机房');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');
  await reloadSaved(page);
  await expect(map(page)).toContainText('离线机房');
  await expect(levelCard(page, 'Q06')).toHaveAttribute('data-access', 'closed');
});

test('老师生成的是课程码（不是链接），学生粘贴到设置里就按它开放关卡', async ({ page, browser }) => {
  await openFile(page);
  await openSettings(page);
  await setSetting(page, 'teacher', true);
  await page.getByLabel('课程名称（选填）').fill('周三下午班');
  for (const id of ['Q07', 'Q08', 'Q09']) await page.locator(`[data-open-level="${id}"]`).click();

  // 文件在每台电脑上的位置不一样，所以给的是课程码本身，里面没有文件地址
  const shared = page.locator('[data-course-link]');
  await expect(shared).toHaveAttribute('data-kind', 'code');
  await expect(page.locator('[data-settings]')).toContainText('把生成的课程码发给学生');
  const code = (await shared.innerText()).trim();
  expect(code).toMatch(/^[A-Za-z0-9+$-]+$/);

  // “复制”在直接打开的文件里能用：复制后粘贴出来的就是这段课程码
  await tap(page.locator('[data-settings]').getByRole('button', { name: '复制', exact: true }));
  await expect(page.locator('[data-settings]').getByRole('button', { name: '已复制' })).toBeVisible();
  await page.locator('#course-code').focus();
  await page.keyboard.press('Control+V');
  await expect(page.locator('#course-code')).toHaveValue(code);

  // 学生的电脑：另一个浏览器，打开同一个文件
  const student = await otherBrowser(browser);
  await openFile(student.page);
  await expect(levelCard(student.page, 'Q07')).toHaveAttribute('data-access', 'locked');
  await openSettings(student.page);
  const settings = student.page.locator('[data-course]');
  await expect(settings).toHaveAttribute('data-course', 'default');

  // 贴错了：说清楚，什么都不改
  await student.page.locator('#course-code').fill('这不是课程码');
  await tap(student.page.locator('[data-action="apply-course"]'));
  await expect(student.page.locator('[data-course-result]')).toHaveAttribute('data-course-result', 'false');
  await expect(settings).toHaveAttribute('data-course', 'default');

  // 连着聊天软件里的前后文一起贴进来也认得
  await student.page.locator('#course-code').fill(`课程码：${code} `);
  await tap(student.page.locator('[data-action="apply-course"]'));
  await expect(student.page.locator('[data-course-result]')).toHaveAttribute('data-course-result', 'true');
  await expect(settings).toHaveAttribute('data-course', 'saved');
  await expect(settings).toContainText(`老师发来的课程设置“周三下午班”：开放 ${LEVEL_IDS.length - 3} 关`);
  await closeSettings(student.page);

  await expect(map(student.page)).toContainText('周三下午班');
  await expect(levelCard(student.page, 'Q01')).toHaveAttribute('data-access', 'open');
  await expect(levelCard(student.page, 'Q06')).toHaveAttribute('data-access', 'locked');
  for (const id of ['Q07', 'Q08', 'Q09']) await expect(levelCard(student.page, id)).toHaveAttribute('data-access', 'closed');
  await reloadSaved(student.page);
  await expect(map(student.page)).toContainText('周三下午班');
  await expect(levelCard(student.page, 'Q07')).toHaveAttribute('data-access', 'closed');
  await student.close();
});
