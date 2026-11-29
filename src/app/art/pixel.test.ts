import { describe, expect, it } from 'vitest';
import { INK, sprite, spriteNames, spriteOf, spriteRows } from './pixel';

/**
 * 像素图是一行一行手敲的字符，少敲一个字符整张图就歪了。
 * 这里检查每张图是整齐的矩形，用到的字符都在色板里。
 */
describe('像素图', () => {
  for (const name of spriteNames()) {
    it(`${name}：每一行一样长，字符都在色板里`, () => {
      const rows = spriteRows(name);
      expect(rows.length).toBeGreaterThan(0);
      const widths = new Set(rows.map((row) => row.length));
      expect([...widths], '每一行的长度').toHaveLength(1);
      const unknown = new Set(rows.join('').split('').filter((ch) => ch !== '.' && !INK[ch]));
      expect([...unknown], '色板里没有的字符').toEqual([]);
      const compiled = sprite(name);
      expect([compiled.w, compiled.h]).toEqual([rows[0].length, rows.length]);
    });
  }

  it('师傅的头像是 32×32，元件图标是 16×16', () => {
    expect([sprite('master').w, sprite('master').h]).toEqual([32, 32]);
    for (const name of spriteNames().filter((n) => /^(sensor|gate|band|learner|bin)/.test(n))) {
      expect([sprite(name).w, sprite(name).h], name).toEqual([16, 16]);
    }
  });

  it('能源站：四块仪表是 16×16；开关合着和跳闸两个样子一样大，画得不一样', () => {
    const meters = spriteNames().filter((n) => n.startsWith('meter:'));
    expect(meters.sort()).toEqual(['meter:crew', 'meter:load', 'meter:speed', 'meter:temp']);
    for (const name of meters) expect([sprite(name).w, sprite(name).h], name).toEqual([16, 16]);
    expect([sprite('breaker:on').w, sprite('breaker:on').h]).toEqual([sprite('breaker:off').w, sprite('breaker:off').h]);
    // 不只是换了颜色：把手柄和灯的颜色都抹成同一种，两张图还是不一样（手柄一个在上、一个在下）
    const shape = (name: string) => spriteRows(name).map((row) => row.replace(/[^.ks]/g, 'x')).join('\n');
    expect(shape('breaker:on')).not.toBe(shape('breaker:off'));
  });

  it('元件对应的图：有专门的用专门的，没有的传感器用通用表盘', () => {
    expect(spriteOf('sensor', { reading: 'crack' })).toBe('sensor:crack');
    expect(spriteOf('sensor', { reading: 'unknown' })).toBe('sensor');
    expect(spriteOf('bin', { sink: 'scrap' })).toBe('bin:scrap');
    expect(spriteOf('gate')).toBe('gate');
    expect(spriteOf('nothing')).toBe('sensor');
  });
});
