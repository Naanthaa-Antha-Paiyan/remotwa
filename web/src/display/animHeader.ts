// Reads an animation out of pasted Arduino/C source (a ".h" file made by tools such as image2cpp, LCD Assistant or GIF converters)
// and turns it into our 1024-byte OLED frames. Nothing is compiled or run: the text is only searched for byte tables.
import { pixelsToFrame } from './anim';

/** How bytes map to pixels. rows = each byte is 8 pixels along a row, top-left first (most common, image2cpp "horizontal").
 *  pages = SSD1306 native: each byte is 8 pixels down a column, top at bit 0 (image2cpp "vertical"). */
export type ByteLayout = 'rows' | 'pages';
export interface HeaderAnim { frames: Uint8Array[]; ms: number[]; width: number; height: number; layout: ByteLayout }
export class HeaderError extends Error {}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
const bytesPerFrame = (w: number, h: number, layout: ByteLayout) => (layout === 'rows' ? Math.ceil(w / 8) * h : w * Math.ceil(h / 8));

/** One source picture (w x h, packed in `layout`) -> a 128x64 OLED frame, centred, cropped when larger, no scaling. */
export function bytesToFrame(b: ArrayLike<number>, w: number, h: number, layout: ByteLayout, invert: boolean): Uint8Array {
  const px = new Uint8Array(128 * 64); const ox = Math.floor((128 - w) / 2), oy = Math.floor((64 - h) / 2); const bpr = Math.ceil(w / 8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = layout === 'rows' ? (b[y * bpr + (x >> 3)] >> (7 - (x & 7))) & 1 : (b[(y >> 3) * w + x] >> (y & 7)) & 1;
    const X = x + ox, Y = y + oy; if (X < 0 || X >= 128 || Y < 0 || Y >= 64) continue;
    px[Y * 128 + X] = (v ^ (invert ? 1 : 0)) as 0 | 1;
  }
  return pixelsToFrame(px);
}

export function parseAnimationSource(text: string, layout: ByteLayout = 'rows'): HeaderAnim {
  const src = stripComments(text);
  const num = (re: RegExp) => { const m = re.exec(src); return m ? Number(m[1]) : 0; };
  const width = num(/#define\s+\w*WIDTH\w*\s+(\d+)/i) || 128, height = num(/#define\s+\w*HEIGHT\w*\s+(\d+)/i) || 64;
  if (width < 1 || height < 1 || width > 512 || height > 512) throw new HeaderError(`the picture size ${width}x${height} is not usable`);
  const bpf = bytesPerFrame(width, height, layout);

  // every innermost {...} group that holds hex bytes is one table; the frame delays are plain decimals so they never match
  const groups: number[][] = [];
  for (const m of src.matchAll(/\{([^{}]*)\}/g)) {
    const hex = m[1].match(/0[xX][0-9a-fA-F]{1,2}\b/g); if (!hex || hex.length < 8) continue;
    groups.push(hex.map((h) => parseInt(h, 16)));
  }
  if (!groups.length) throw new HeaderError('no byte tables found (expected values like 0xff, 0x00 inside { } braces)');
  const all = groups.flat();
  if (all.length % bpf) throw new HeaderError(`found ${all.length} bytes, which is not a whole number of ${width}x${height} frames (${bpf} bytes each). Check the picture size${layout === 'rows' ? ' or try the other byte layout' : ''}.`);
  const count = all.length / bpf;
  if (count < 1) throw new HeaderError('no frames found');

  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i++) frames.push(bytesToFrame(all.slice(i * bpf, (i + 1) * bpf), width, height, layout, false));
  // delays: a table named like *delay*; when it is missing or the wrong length, use its first value (or 100 ms)
  let ms: number[] = [];
  const d = /delays?\w*\s*(?:\[[^\]]*\])?\s*=\s*\{([^{}]*)\}/i.exec(src);
  if (d) ms = d[1].split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
  if (ms.length !== count) ms = Array.from({ length: count }, (_, i) => ms[i] ?? ms[0] ?? 100);
  return { frames, ms, width, height, layout };
}

/** Flips lit and unlit pixels of a finished frame. */
export const invertFrame = (f: Uint8Array): Uint8Array => f.map((b) => b ^ 0xff);
