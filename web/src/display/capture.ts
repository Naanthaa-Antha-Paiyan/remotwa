// Frame buffer helpers for "Capture device screen" (1024 bytes from the board: 8 pages x 128 columns, bit 0 = top pixel of a page).
export const SCREEN_W = 128, SCREEN_H = 64;

export function unpackFramebuffer(buf: Uint8Array): Uint8Array {
  if (buf.length !== 1024) throw new Error(`screen capture must be 1024 bytes, got ${buf.length}`);
  const px = new Uint8Array(SCREEN_W * SCREEN_H);
  for (let page = 0; page < 8; page++) for (let x = 0; x < SCREEN_W; x++) {
    const b = buf[page * SCREEN_W + x];
    for (let bit = 0; bit < 8; bit++) px[(page * 8 + bit) * SCREEN_W + x] = (b >> bit) & 1;
  }
  return px;
}
export function packFramebuffer(px: Uint8Array): Uint8Array {
  const out = new Uint8Array(1024);
  for (let y = 0; y < SCREEN_H; y++) for (let x = 0; x < SCREEN_W; x++) if (px[y * SCREEN_W + x]) out[(y >> 3) * SCREEN_W + x] |= 1 << (y & 7);
  return out;
}
/** Number of pixels that differ (used to compare the preview with the real screen). */
export function pixelDiff(a: Uint8Array, b: Uint8Array): number { let n = 0; for (let i = 0; i < a.length; i++) if (!!a[i] !== !!b[i]) n++; return n; }
