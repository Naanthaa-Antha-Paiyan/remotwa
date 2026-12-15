// 1-bit bitmaps: rows of ceil(w/8) bytes, least significant bit = leftmost pixel (like XBM and the firmware's drawXBM).
export interface Bitmap { w: number; h: number; bits: Uint8Array }          // bits: one byte (0/1) per pixel, row-major

export const emptyBitmap = (w: number, h: number): Bitmap => ({ w, h, bits: new Uint8Array(w * h) });

export function packBitmap(b: Bitmap): Uint8Array {
  const bpr = Math.ceil(b.w / 8); const out = new Uint8Array(bpr * b.h);
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.bits[y * b.w + x]) out[y * bpr + (x >> 3)] |= 1 << (x & 7);
  return out;
}
export function unpackBitmap(data: Uint8Array, w: number, h: number): Bitmap {
  const bpr = Math.ceil(w / 8); const bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bits[y * w + x] = (data[y * bpr + (x >> 3)] >> (x & 7)) & 1;
  return { w, h, bits };
}
export const bitmapToBase64 = (b: Bitmap): string => btoa(String.fromCharCode(...packBitmap(b)));
export function bitmapFromBase64(s: string, w: number, h: number): Bitmap { return unpackBitmap(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), w, h); }

/** Converts RGBA pixels to 1 bit. Dark pixels become lit (the OLED shows light on dark), unless `invert` is set. Transparent pixels count as dark-on-light = unlit. */
export function rgbaToBitmap(rgba: ArrayLike<number>, w: number, h: number, opts: { threshold: number; dither: boolean; invert: boolean }): Bitmap {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const lum = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    gray[i] = lum * a + 255 * (1 - a);                    // flatten transparency onto white
  }
  const bits = new Uint8Array(w * h);
  const lit = (isDark: boolean) => (isDark !== opts.invert ? 1 : 0);
  if (opts.dither) {                                       // Floyd-Steinberg
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; const old = gray[i]; const nw = old < opts.threshold ? 0 : 255; const err = old - nw;
      bits[i] = lit(nw === 0);
      if (x + 1 < w) gray[i + 1] += (err * 7) / 16;
      if (y + 1 < h) { if (x > 0) gray[i + w - 1] += (err * 3) / 16; gray[i + w] += (err * 5) / 16; if (x + 1 < w) gray[i + w + 1] += err / 16; }
    }
  } else for (let i = 0; i < w * h; i++) bits[i] = lit(gray[i] < opts.threshold);
  return { w, h, bits };
}
/** Size that fits inside maxW x maxH keeping the aspect ratio. */
export function fitSize(w: number, h: number, maxW = 128, maxH = 64): { w: number; h: number } {
  const s = Math.min(1, maxW / w, maxH / h); return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}
