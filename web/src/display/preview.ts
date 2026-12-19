// Draws a render list (DrawOp[]) into a 128x64 1-bit pixel array. Text goes through an injectable rasterizer so the logic is testable without a DOM.
import { ICON_ART } from './icons';
import { FONT_METRICS, textLeft, textWidth } from './fonts';
import type { DrawOp } from './scene';
import type { FontName } from './ops';
import { SCREEN_H, SCREEN_W } from './capture';

/** Returns lit pixels of `text` relative to (left, baselineY). */
export type Rasterizer = (text: string, font: FontName) => Array<[number, number]>;

/** Browser rasterizer: draws monospace text on a canvas and thresholds it to 1 bit. */
export function canvasRasterizer(): Rasterizer {
  const cache = new Map<string, Array<[number, number]>>();
  return (text, font) => {
    const key = font + '|' + text; const hit = cache.get(key); if (hit) return hit;
    const m = FONT_METRICS[font];
    const w = Math.max(1, text.length * m.w + 4), h = m.asc + m.desc + 4;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#000'; g.font = `${m.bold ? 'bold ' : ''}${(m.w / 0.6).toFixed(1)}px monospace`; g.textBaseline = 'alphabetic';
    for (let i = 0; i < text.length; i++) g.fillText(text[i], 2 + i * m.w, 2 + m.asc);    // one glyph per cell keeps the monospace grid
    const data = g.getImageData(0, 0, w, h).data; const out: Array<[number, number]> = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 110) out.push([x - 2, y - 2 - m.asc]);
    cache.set(key, out); return out;
  };
}

export function renderPixels(ops: DrawOp[], raster: Rasterizer): Uint8Array {
  const px = new Uint8Array(SCREEN_W * SCREEN_H);
  for (const o of ops) {
    const v = o.invert ? 0 : 1;
    const set = (x: number, y: number) => { if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) px[y * SCREEN_W + x] = v; };
    const box = (x: number, y: number, w: number, h: number) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j); };
    const hline = (x: number, y: number, w: number) => { for (let i = 0; i < w; i++) set(x + i, y); };
    const vline = (x: number, y: number, h: number) => { for (let j = 0; j < h; j++) set(x, y + j); };
    const frame = (x: number, y: number, w: number, h: number) => { hline(x, y, w); hline(x, y + h - 1, w); vline(x, y, h); vline(x + w - 1, y, h); };
    const circlePts = (r: number) => {
      const pts: Array<[number, number]> = [[0, r]];
      let f = 1 - r, ddFx = 1, ddFy = -2 * r, cx = 0, cy = r;
      while (cx < cy) {
        if (f >= 0) { cy--; ddFy += 2; f += ddFy; }
        cx++; ddFx += 2; f += ddFx;
        pts.push([cx, cy]);
      }
      return pts;
    };
    const rFrame = (x: number, y: number, w: number, h: number, r: number) => {
      const xl = x + r, yu = y + r, xr = x + w - r - 1, yl = y + h - r - 1;
      for (const [cx, cy] of circlePts(r)) {
        set(xl - cx, yu - cy); set(xl - cy, yu - cx);
        set(xr + cx, yu - cy); set(xr + cy, yu - cx);
        set(xl - cx, yl + cy); set(xl - cy, yl + cx);
        set(xr + cx, yl + cy); set(xr + cy, yl + cx);
      }
      hline(xl, y, Math.max(0, w - 2 * r)); hline(xl, y + h - 1, Math.max(0, w - 2 * r));
      vline(x, yu, Math.max(0, h - 2 * r)); vline(x + w - 1, yu, Math.max(0, h - 2 * r));
    };
    const rBox = (x: number, y: number, w: number, h: number, r: number) => {
      const xl = x + r, yu = y + r, xr = x + w - r - 1, yl = y + h - r - 1;
      for (const [cx, cy] of circlePts(r)) {
        hline(xl - cx, yu - cy, 2 * cx + xr - xl + 1); hline(xl - cy, yu - cx, 2 * cy + xr - xl + 1);
        hline(xl - cx, yl + cy, 2 * cx + xr - xl + 1); hline(xl - cy, yl + cx, 2 * cy + xr - xl + 1);
      }
      box(x, yu, w, Math.max(0, h - 2 * r));
    };
    switch (o.op) {
      case 'text': {
        const left = textLeft(o.x, o.align, textWidth(o.font, o.text));
        for (const [dx, dy] of raster(o.text, o.font)) set(left + dx, o.y + dy);
        break;
      }
      case 'rect': {
        const r = Math.min(o.r ?? 0, Math.floor(Math.min(o.w, o.h) / 2));
        if (r > 0) { if (o.fill) rBox(o.x, o.y, o.w, o.h, r); else rFrame(o.x, o.y, o.w, o.h, r); }
        else { if (o.fill) box(o.x, o.y, o.w, o.h); else frame(o.x, o.y, o.w, o.h); }
        break;
      }
      case 'bar': {
        const r = Math.min(o.r ?? 0, Math.floor(Math.min(o.w, o.h) / 2));
        if (r > 0) {
          rFrame(o.x, o.y, o.w, o.h, r);
          if (o.w > 4 && o.h > 4) {
            const fw = Math.trunc(((o.w - 4) * o.pct) / 100), fh = o.h - 4, fr = Math.max(0, r - 1);
            if (fw >= 2 * (fr + 1) && fh >= 2 * (fr + 1) && fr > 0) rBox(o.x + 2, o.y + 2, fw, fh, fr);
            else if (fw > 0) box(o.x + 2, o.y + 2, fw, fh);
          }
          if (o.nub && o.h > 4) {
            const nh = o.h >= 8 ? o.h - 6 : o.h - 4;
            box(o.x + o.w, o.y + Math.trunc((o.h - nh) / 2), 2, nh);
          }
        } else {
          frame(o.x, o.y, o.w, o.h);
          if (o.w > 4 && o.h > 4) box(o.x + 2, o.y + 2, Math.trunc(((o.w - 4) * o.pct) / 100), o.h - 4);
          if (o.nub && o.h > 4) box(o.x + o.w, o.y + 2, 3, o.h - 4);
        }
        break;
      }
      case 'line': {                                   // Bresenham
        let x = o.x1, y = o.y1; const dx = Math.abs(o.x2 - x), dy = -Math.abs(o.y2 - y), sx = x < o.x2 ? 1 : -1, sy = y < o.y2 ? 1 : -1; let err = dx + dy;
        for (;;) { set(x, y); if (x === o.x2 && y === o.y2) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x += sx; } if (e2 <= dx) { err += dx; y += sy; } }
        break;
      }
      case 'icon': ICON_ART[o.name].forEach((row, j) => { for (let i = 0; i < 16; i++) if (row[i] === '#') set(o.x + i, o.y + j); }); break;
      case 'bitmap': { const bpr = Math.ceil(o.w / 8); for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) if ((o.data[j * bpr + (i >> 3)] >> (i & 7)) & 1) set(o.x + i, o.y + j); break; }
    }
  }
  return px;
}
