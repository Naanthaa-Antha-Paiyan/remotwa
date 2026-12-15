import { describe, expect, it } from 'vitest';
import { packFramebuffer, pixelDiff, unpackFramebuffer } from './capture';

describe('framebuffer', () => {
  it('maps bit 0 of page 0 to the top-left pixel and bit 7 of page 7 to the bottom row', () => {
    const buf = new Uint8Array(1024); buf[0] = 1; buf[7 * 128 + 5] = 0x80;
    const px = unpackFramebuffer(buf);
    expect(px[0]).toBe(1); expect(px[63 * 128 + 5]).toBe(1); expect(px.reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('pack(unpack(x)) is the identity', () => {
    const buf = Uint8Array.from({ length: 1024 }, (_, i) => (i * 37) & 255);
    expect(packFramebuffer(unpackFramebuffer(buf))).toEqual(buf);
  });
  it('rejects a wrong size and counts differences', () => {
    expect(() => unpackFramebuffer(new Uint8Array(10))).toThrow(/1024/);
    expect(pixelDiff(Uint8Array.from([1, 0, 1]), Uint8Array.from([1, 1, 0]))).toBe(2);
  });
});
