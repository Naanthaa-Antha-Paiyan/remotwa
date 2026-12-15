import { describe, expect, it } from 'vitest';
import { HeaderError, invertFrame, parseAnimationSource } from './animHeader';
import { unpackFramebuffer } from './capture';
import { decodeAnimation, encodeAnimation } from './anim';

const rowsFrame = (fn: (x: number, y: number) => boolean) => {
  const b: number[] = [];
  for (let y = 0; y < 64; y++) for (let bx = 0; bx < 16; bx++) { let v = 0; for (let k = 0; k < 8; k++) if (fn(bx * 8 + k, y)) v |= 0x80 >> k; b.push(v); }
  return b;
};
const hex = (b: number[]) => b.map((v) => '0x' + v.toString(16).padStart(2, '0')).join(', ');
const header = (frames: number[][], delays: number[]) => `#ifndef X_H
#define X_FRAME_COUNT ${frames.length}
#define X_WIDTH 128
#define X_HEIGHT 64
// a comment with 0xAA bytes, ignored
const uint16_t X_delays[X_FRAME_COUNT] = {${delays.join(', ')}};
PROGMEM const uint8_t X_frames[X_FRAME_COUNT][1024] = {
${frames.map((f) => `  {\n    ${hex(f)}\n  }`).join(',\n')}
};
#endif`;

describe('parseAnimationSource', () => {
  it('reads frames, size and delays from an AnimatedGIF style header', () => {
    const a = rowsFrame((x, y) => x === 3 && y === 0), b = rowsFrame((x, y) => x === 127 && y === 63);
    const r = parseAnimationSource(header([a, b], [100, 200]));
    expect(r.frames).toHaveLength(2); expect(r.ms).toEqual([100, 200]); expect([r.width, r.height]).toEqual([128, 64]);
    const p0 = unpackFramebuffer(r.frames[0]), p1 = unpackFramebuffer(r.frames[1]);
    expect(p0[3]).toBe(1); expect(p0.reduce((s, v) => s + v, 0)).toBe(1);
    expect(p1[63 * 128 + 127]).toBe(1); expect(p1.reduce((s, v) => s + v, 0)).toBe(1);
  });
  it('reads the page (vertical) layout', () => {
    const f = new Array(1024).fill(0); f[2 * 128 + 5] = 0x04; // page 2, column 5, bit 2 -> y = 18
    const r = parseAnimationSource(header([f], [50]), 'pages'); const p = unpackFramebuffer(r.frames[0]);
    expect(p[18 * 128 + 5]).toBe(1); expect(p.reduce((s, v) => s + v, 0)).toBe(1);
  });
  it('accepts separate 1-D arrays and a missing delay table', () => {
    const t = `#define W_WIDTH 128\n#define W_HEIGHT 64\nconst unsigned char f0[] PROGMEM = {${hex(rowsFrame(() => true))}};\nconst unsigned char f1[] PROGMEM = {${hex(rowsFrame(() => false))}};`;
    const r = parseAnimationSource(t); expect(r.frames).toHaveLength(2); expect(r.ms).toEqual([100, 100]);
  });
  it('centres smaller pictures', () => {
    const t = `#define S_WIDTH 8\n#define S_HEIGHT 8\nconst unsigned char s[] = {0xff,0xff,0xff,0xff,0xff,0xff,0xff,0xff};`;
    const p = unpackFramebuffer(parseAnimationSource(t).frames[0]);
    expect(p.reduce((s, v) => s + v, 0)).toBe(64); expect(p[28 * 128 + 60]).toBe(1); expect(p[0]).toBe(0);
  });
  it('explains problems', () => {
    expect(() => parseAnimationSource('int x = 5;')).toThrow(HeaderError);
    expect(() => parseAnimationSource('const unsigned char a[] = {0x01,0x02,0x03,0x04,0x05,0x06,0x07,0x08,0x09};')).toThrow(/whole number/);
  });
  it('produces frames the board file format accepts, and invert flips them', () => {
    const r = parseAnimationSource(header([rowsFrame((x) => x < 64), rowsFrame((x) => x >= 64)], [100, 100]));
    const file = encodeAnimation(r.frames, 10); expect(decodeAnimation(file).frames).toHaveLength(2);
    expect(invertFrame(r.frames[0])[0]).toBe(r.frames[0][0] ^ 0xff);
  });
});
