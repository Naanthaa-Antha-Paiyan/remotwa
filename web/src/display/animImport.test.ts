import { describe, expect, it } from 'vitest';
import { fpsFor, pickFrames, placeImage, rgbaToFrame, DEFAULT_CONVERT } from './animImport';
import { unpackFramebuffer } from './capture';

describe('animation import', () => {
  it('bright pixels are lit by default and dark pixels lit when switched', () => {
    const rgba = new Uint8ClampedArray(128 * 64 * 4); for (let i = 0; i < 128 * 64; i++) rgba.set([0, 0, 0, 255], i * 4);
    rgba.set([255, 255, 255, 255], 0);                                             // one white pixel at (0,0)
    const lit = unpackFramebuffer(rgbaToFrame(rgba, DEFAULT_CONVERT)); expect(lit[0]).toBe(1); expect(lit.reduce((a, b) => a + b, 0)).toBe(1);
    const dark = unpackFramebuffer(rgbaToFrame(rgba, { ...DEFAULT_CONVERT, lightLit: false })); expect(dark[0]).toBe(0); expect(dark.reduce((a, b) => a + b, 0)).toBe(128 * 64 - 1);
  });
  it('picks evenly spaced frames and keeps the first', () => {
    expect(pickFrames(5, 10)).toEqual([0, 1, 2, 3, 4]);
    const p = pickFrames(1000, 100); expect(p.length).toBe(100); expect(p[0]).toBe(0); expect(p[99]).toBeLessThan(1000);
    expect(new Set(p).size).toBe(100);
  });
  it('fps keeps the original speed and stays within 1-20', () => {
    expect(fpsFor(Array(10).fill(100), 10)).toBe(10);
    expect(fpsFor(Array(100).fill(100), 50)).toBe(5);        // half the frames over the same time -> half the rate
    expect(fpsFor(Array(10).fill(10), 10)).toBe(20); expect(fpsFor(Array(2).fill(5000), 2)).toBe(1); expect(fpsFor([], 0)).toBe(10);
  });
  it('places pictures centred', () => {
    expect(placeImage(64, 64, 'contain')).toEqual({ x: 32, y: 0, w: 64, h: 64 });
    expect(placeImage(256, 128, 'contain')).toEqual({ x: 0, y: 0, w: 128, h: 64 });
    expect(placeImage(64, 64, 'cover')).toEqual({ x: 0, y: -32, w: 128, h: 128 });
    expect(placeImage(10, 10, 'stretch')).toEqual({ x: 0, y: 0, w: 128, h: 64 });
  });
});
