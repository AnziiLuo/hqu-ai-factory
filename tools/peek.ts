/**
 * 看一眼关卡 JSON 里的几个字段，出题时核对用。
 * 用法：npx tsx tools/peek.ts D01 followUps.0.order rating plans.smooth-ref
 */
import { join } from 'node:path';
import { LEVEL_DIR, readJson } from './lib';

const [id, ...paths] = process.argv.slice(2);
const level = readJson(join(LEVEL_DIR, `${id}.json`));
for (const path of paths) {
  let value: unknown = level;
  for (const key of path.split('.')) value = (value as Record<string, unknown> | undefined)?.[key];
  console.log(`${path}: ${JSON.stringify(value)}`);
}
