import { describe, expect, it } from 'vitest';
import { bitmapFromBase64, bitmapToBase64, emptyBitmap, fitSize, packBitmap, rgbaToBitmap, unpackBitmap } from './bitmap';
import { validateAndCompile } from './scene';

describe('bitmaps', () => {
  it('pack: least significant bit is the leftmost pixel; rows are padded to bytes', () => {
    const b = emptyBitmap(10, 2); b.bits[0] = 1; b.bits[9] = 1; b.bits[10 + 3] = 1;
    expect(Array.from(packBitmap(b))).toEqual([0x01, 0x02, 0x08, 0x00]);
    expect(unpackBitmap(packBitmap(b), 10, 2)).toEqual(b);
    expect(bitmapFromBase64(bitmapToBase64(b), 10, 2)).toEqual(b);
  });
  it('a packed bitmap is accepted by the scene compiler', () => {
    const b = emptyBitmap(12, 5); b.bits[7] = 1;
    expect(validateAndCompile({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'bitmap', x: 0, y: 0, w: 12, h: 5, data: bitmapToBase64(b) }] }] }).problems).toEqual([]);
  });
  const px = (...v: number[]) => v.flatMap((g) => [g, g, g, 255]);
  it('threshold: dark pixels become lit, invert flips, transparency counts as white', () => {
    expect(Array.from(rgbaToBitmap(px(0, 255, 100, 200), 4, 1, { threshold: 128, dither: false, invert: false }).bits)).toEqual([1, 0, 1, 0]);
    expect(Array.from(rgbaToBitmap(px(0, 255, 100, 200), 4, 1, { threshold: 128, dither: false, invert: true }).bits)).toEqual([0, 1, 0, 1]);
    expect(Array.from(rgbaToBitmap([0, 0, 0, 0], 1, 1, { threshold: 128, dither: false, invert: false }).bits)).toEqual([0]);
  });
  it('dither keeps roughly the average brightness of a mid-grey area', () => {
    const grey = rgbaToBitmap(px(...Array(100).fill(128)), 10, 10, { threshold: 128, dither: true, invert: false });
    const lit = grey.bits.reduce((a, c) => a + c, 0); expect(lit).toBeGreaterThan(35); expect(lit).toBeLessThan(65);
  });
  it('fits an image to the screen without enlarging it', () => {
    expect(fitSize(256, 128)).toEqual({ w: 128, h: 64 }); expect(fitSize(64, 64)).toEqual({ w: 64, h: 64 }); expect(fitSize(1000, 10)).toEqual({ w: 128, h: 1 });
  });
});
