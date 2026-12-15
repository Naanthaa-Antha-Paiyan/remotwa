import { describe, expect, it } from 'vitest';
import { MAX_IMAGE, checkImage, compareVersions, crc32 } from './image';

const image = (size = 2000, version = '0.8.0', chip = 9, magic = 0xe9) => {
  const b = new Uint8Array(size); b[0] = magic; b[12] = chip; b[13] = 0;
  const m = new TextEncoder().encode(`REMOTWA-FW:${version}\0`); b.set(m, 400); return b;
};

describe('firmware image checks', () => {
  it('crc32 matches the standard check value (same as the board)', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926); expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it('accepts a remotwa image and reads its version', () => {
    expect(checkImage(image())).toEqual({ ok: true, size: 2000, version: '0.8.0' }); expect(checkImage(image(5000, '1.12.3')).version).toBe('1.12.3');
  });
  it('rejects wrong files with a reason', () => {
    expect(checkImage(new Uint8Array(10)).problem).toMatch(/too small/);
    expect(checkImage(image(MAX_IMAGE + 1)).problem).toMatch(/merged/);
    expect(checkImage(image(2000, '0.8.0', 9, 0x00)).problem).toMatch(/not an ESP32/);
    expect(checkImage(image(2000, '0.8.0', 5)).problem).toMatch(/different chip/);
    const noMarker = image(); noMarker.fill(0, 400, 430); expect(checkImage(noMarker).problem).toMatch(/remotwa firmware/);
  });
  it('compares versions numerically', () => {
    expect(compareVersions('0.8.0', '0.8.0')).toBe(0); expect(compareVersions('0.10.0', '0.9.5')).toBe(1); expect(compareVersions('0.7.1', '0.8.0')).toBe(-1);
  });
});
