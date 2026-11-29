/**
 * 第二版样品的截图：标题页、开场、厂区、第 1 关、第 2 关。
 * 用法：先 npm run build 并 npm run serve，再 npx tsx tools/shots-v2.ts
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { ROOT } from './lib';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = join(ROOT, 'test-results', 'v2');
mkdirSync(OUT, { recursive: true });

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (name: string, full = false) => {
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
    console.log('shot', name);
  };
  const click = (sel: string) => page.locator(sel).first().click();

  await page.goto(BASE);
  await page.waitForSelector('[data-page="title"]');
  await shot('01-title');
  await click('[data-action="title-start"]');
  await shot('02-opening-1');
  await click('[data-action="title-next"]');
  await click('[data-action="title-next"]');
  await shot('03-opening-3');
  await click('[data-action="title-next"]');
  await page.waitForSelector('[data-page="map"]');
  await shot('04-map');

  await click('[data-action="take-order"]');
  await page.waitForSelector('[data-action="start"]');
  await shot('05-q01-intro');
  await click('[data-action="start"]');
  const parts = page.locator('[data-part]');
  const n = await parts.count();
  for (let i = 0; i < n; i++) await parts.nth(i).locator(`[data-choice="${i % 3 === 0 ? 'scrap' : 'ship'}"]`).click();
  await shot('06-q01-sorted', true);
  await click('[data-action="check"]');
  await shot('07-q01-checked', true);
  await click('[data-action="finish"]');
  await shot('08-q01-done', true);
  await click('[data-action="next-level"]');
  await click('[data-action="start"]');
  await shot('09-q02-empty');
  for (const e of ['sensor:crack', 'gate', 'bin:scrap', 'bin:ship']) await click(`[data-entry="${e}"]`);
  await shot('10-q02-built');
  await click('[data-action="run"]');
  await page.waitForSelector('[data-summary]');
  await shot('11-q02-ran', true);
  await page.goto(BASE);
  await page.waitForSelector('[data-page="map"]');
  await shot('12-map-after');
  console.log(errors.length ? `页面报错：\n${errors.join('\n')}` : '页面没有报错。');
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
