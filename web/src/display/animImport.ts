// Turns source pictures (already drawn on a 128x64 canvas, RGBA) into OLED frames, and picks which frames to keep.
import { rgbaToBitmap } from './bitmap';
import { pixelsToFrame } from './anim';

export interface ConvertOpts { threshold: number; dither: boolean; lightLit: boolean }
export const DEFAULT_CONVERT: ConvertOpts = { threshold: 128, dither: false, lightLit: true };

/** RGBA of a full 128x64 picture -> 1024-byte frame buffer. `lightLit`: bright parts of the picture become lit pixels (usual for animations on a black OLED). */
export function rgbaToFrame(rgba: ArrayLike<number>, o: ConvertOpts): Uint8Array {
  const bm = rgbaToBitmap(rgba, 128, 64, { threshold: o.threshold, dither: o.dither, invert: o.lightLit });
  return pixelsToFrame(bm.bits);
}

/** Keeps at most `max` frames, evenly spaced, always including the first. Returns indices. */
export function pickFrames(count: number, max: number): number[] {
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: max }, (_, i) => Math.floor((i * count) / max));
}
/** Frames per second that keeps a source's overall speed when frames were dropped. Clamped to what the board plays (1-20). */
export function fpsFor(durationsMs: number[], kept: number): number {
  const total = durationsMs.reduce((a, b) => a + b, 0);
  if (!total || kept < 1) return 10;
  return Math.max(1, Math.min(20, Math.round((kept * 1000) / total)));
}
/** How a picture of size sw x sh is placed on the 128x64 screen. contain = whole picture; cover = fills the screen, cropping. */
export function placeImage(sw: number, sh: number, fit: 'contain' | 'cover' | 'stretch'): { x: number; y: number; w: number; h: number } {
  if (fit === 'stretch') return { x: 0, y: 0, w: 128, h: 64 };
  const s = fit === 'contain' ? Math.min(128 / sw, 64 / sh) : Math.max(128 / sw, 64 / sh);
  const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  return { x: Math.round((128 - w) / 2), y: Math.round((64 - h) / 2), w, h };
}
