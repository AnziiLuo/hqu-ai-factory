import LZString from 'lz-string';
import { z } from 'zod';
import { LineNodeSchema } from '../level/schema';
import { mapTree } from '../line/ops';
import { getElement } from '../line/registry';
import type { LineBlueprint, LineNode } from '../line/types';

/**
 * 蓝图码：RF1.<正文>.<校验>
 * - 正文是蓝图 JSON 经 lz-string 压缩后的文本。
 * - 校验是正文的 CRC32 的前 6 位十六进制，用来发现粘贴不完整。
 * 学习机学到的模型不写进蓝图码：导入后用同一份试产批重新训练，结果是确定的。
 */

const PREFIX = 'RF1';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(text: string): number {
  let c = 0xffffffff;
  for (let i = 0; i < text.length; i++) {
    c = CRC_TABLE[(c ^ text.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function checksum(body: string): string {
  return crc32(body).toString(16).padStart(8, '0').slice(0, 6);
}

const BlueprintSchema = z.object({
  kind: z.literal('line'),
  format: z.literal(1),
  engine: z.number().int(),
  levelId: z.string(),
  levelVersion: z.number().int(),
  root: LineNodeSchema.nullable(),
});

/** 清掉所有训练结果 */
export function stripModels(root: LineNode | null): LineNode | null {
  return mapTree(root, (n) => {
    const def = getElement(n.type);
    if (!def?.reset) return n;
    const parsed = def.params.safeParse(n.params);
    return parsed.success ? { ...n, params: def.reset(parsed.data) } : n;
  });
}

export type DecodeError = 'format' | 'checksum' | 'corrupt' | 'schema';

/** 把一份 JSON 封成蓝图码。生产线的蓝图和物流区的方案共用这一层。 */
export function sealCode(json: unknown): string {
  const body = LZString.compressToEncodedURIComponent(JSON.stringify(json));
  return `${PREFIX}.${body}.${checksum(body)}`;
}

/** 拆开蓝图码，取出里面的 JSON。只解析数据，不执行任何内容。 */
export function openCode(code: string): { ok: true; json: unknown } | { ok: false; error: Exclude<DecodeError, 'schema'> } {
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, error: 'format' };
  const [, body, check] = parts;
  if (checksum(body) !== check) return { ok: false, error: 'checksum' };
  try {
    const text = LZString.decompressFromEncodedURIComponent(body);
    if (!text) return { ok: false, error: 'corrupt' };
    return { ok: true, json: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'corrupt' };
  }
}

export function encodeBlueprint(bp: LineBlueprint): string {
  const slim: LineBlueprint = { ...bp, root: stripModels(bp.root) };
  return sealCode(slim);
}

export type DecodeResult = { ok: true; blueprint: LineBlueprint } | { ok: false; error: DecodeError };

export function decodeBlueprint(code: string): DecodeResult {
  const opened = openCode(code);
  if (!opened.ok) return opened;
  const parsed = BlueprintSchema.safeParse(opened.json);
  if (!parsed.success) return { ok: false, error: 'schema' };
  return { ok: true, blueprint: parsed.data as LineBlueprint };
}

/** 通用的文本压缩，课程码也用它 */
export function packText(text: string): string {
  return LZString.compressToEncodedURIComponent(text);
}

export function unpackText(packed: string): string | null {
  try {
    return LZString.decompressFromEncodedURIComponent(packed) || null;
  } catch {
    return null;
  }
}
