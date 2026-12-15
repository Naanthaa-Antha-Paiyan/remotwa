import { describe, expect, it } from 'vitest';
import { ANIM_LIMITS, AnimError, applyDelta, decodeAnimation, encodeAnimation, encodeDelta, FRAME_BYTES, pixelsToFrame } from './anim';
import { unpackFramebuffer } from './capture';
import { crc16 } from '../protocol/codec';

const blank = () => new Uint8Array(FRAME_BYTES);
const pattern = (seed: number) => Uint8Array.from({ length: FRAME_BYTES }, (_, i) => ((i * 31 + seed * 17) % 7 === 0 ? (i + seed) & 255 : 0));

describe('delta coding', () => {
  it('an unchanged frame is just zero runs (10 bytes), a fully changed one stays near 1 KB', () => {
    expect(encodeDelta(pattern(1), pattern(1)).length).toBe(10);
    const noise = Uint8Array.from({ length: FRAME_BYTES }, (_, i) => (i % 255) + 1);
    expect(encodeDelta(blank(), noise).length).toBe(FRAME_BYTES);
  });
  it('worst case (alternating changed and unchanged bytes) never exceeds 2 bytes per screen byte', () => {
    const alt = Uint8Array.from({ length: FRAME_BYTES }, (_, i) => (i % 2 ? 0 : 255));
    expect(encodeDelta(blank(), alt).length).toBeLessThanOrEqual(FRAME_BYTES * 1.5 + 2);
  });
  it('apply(encode(a, b), a) === b, including runs longer than 255', () => {
    for (const [a, b] of [[blank(), pattern(3)], [pattern(3), pattern(4)], [pattern(5), blank()], [blank(), blank()]]) {
      const buf = a.slice(); applyDelta(encodeDelta(a, b), buf); expect(buf).toEqual(b);
    }
  });
  it('rejects payloads that do not cover exactly one screen', () => {
    expect(() => applyDelta([0, 255], blank())).toThrow(AnimError);
    expect(() => applyDelta([0, 255, 0, 255, 0, 255, 0, 255, 0, 5], blank())).toThrow(/past the end/);
    expect(() => applyDelta([0, 0], blank())).toThrow(/bad run/);
    expect(() => applyDelta([0], blank())).toThrow();
  });
});

describe('animation file', () => {
  const frames = [pattern(1), pattern(2), pattern(2), blank(), pattern(9)];
  it('round trips frames and fps; later frames are stored as small deltas', () => {
    const file = encodeAnimation(frames, 12);
    const d = decodeAnimation(file); expect(d.fps).toBe(12); expect(d.frames).toEqual(frames);
    expect(file.length).toBeLessThan(5 * FRAME_BYTES);
  });
  it('a static animation of 100 identical frames is tiny', () => {
    const file = encodeAnimation(Array.from({ length: 100 }, () => pattern(1)), 10); expect(file.length).toBeLessThan(FRAME_BYTES + 100 * 12);
  });
  it('validates limits with plain messages', () => {
    expect(() => encodeAnimation([], 10)).toThrow(/1 to 600 frames/);
    expect(() => encodeAnimation([blank()], 0)).toThrow(/speed/); expect(() => encodeAnimation([blank()], 21)).toThrow(/speed/);
    expect(() => encodeAnimation([new Uint8Array(10)], 10)).toThrow(/1024/);
    const noisy = (i: number) => Uint8Array.from({ length: FRAME_BYTES }, (_, k) => ((k * 7 + i * 13) % 251) + 1);
    expect(() => encodeAnimation(Array.from({ length: 600 }, (_, i) => noisy(i)), 10)).toThrow(/too big/);
  });
  it('rejects damaged files', () => {
    const good = encodeAnimation(frames, 12);
    const fix = (b: Uint8Array) => { const c = crc16(b.subarray(0, b.length - 2)); b[b.length - 2] = c & 255; b[b.length - 1] = c >> 8; return b; };
    const flip = good.slice(); flip[20] ^= 1; expect(() => decodeAnimation(flip)).toThrow(/CRC/);
    const magic = good.slice(); magic[0] = 0; expect(() => decodeAnimation(fix(magic))).toThrow(/not an animation/);
    const zero = good.slice(); zero[2] = 0; zero[3] = 0; expect(() => decodeAnimation(fix(zero))).toThrow(/bad header/);
    const more = good.slice(); more[2] = 9; expect(() => decodeAnimation(fix(more))).toThrow(/cut short/);
    const fewer = good.slice(); fewer[2] = 2; expect(() => decodeAnimation(fix(fewer))).toThrow(/extra data/);
    expect(() => decodeAnimation(good.slice(0, 5))).toThrow(/size/);
    expect(ANIM_LIMITS.fileBytes).toBe(614400);
  });
  it('pixelsToFrame uses the framebuffer layout the capture decoder reads', () => {
    const px = new Uint8Array(128 * 64); px[0] = 1; px[63 * 128 + 127] = 1; px[9 * 128 + 5] = 1;
    const back = unpackFramebuffer(pixelsToFrame(px)); expect(back).toEqual(px);
  });
});
