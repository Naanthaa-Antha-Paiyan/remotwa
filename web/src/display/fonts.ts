// Approximate font metrics for the preview (the real glyphs live in the firmware's U8g2 fonts). The preview is NOT pixel-exact:
// use "Capture device screen" to compare with the real screen.
import type { FontName } from './ops';

export interface FontMetric { w: number; asc: number; desc: number; bold?: boolean }
export const FONT_METRICS: Record<FontName, FontMetric> = {
  '5x7': { w: 5, asc: 6, desc: 1 },
  '6x10': { w: 6, asc: 8, desc: 2 },
  '6x13': { w: 6, asc: 10, desc: 3 },
  '7x13b': { w: 7, asc: 10, desc: 3, bold: true },
  '9x15': { w: 9, asc: 12, desc: 3 },
  '10x20': { w: 10, asc: 15, desc: 5 },
  'logisoso20': { w: 12, asc: 20, desc: 0 },
  'logisoso32': { w: 19, asc: 32, desc: 0 },
};
export const textWidth = (font: FontName, text: string): number => text.length * FONT_METRICS[font].w;
/** Left edge of a text widget given its anchor x and alignment (matches the firmware: center/right clamp at 0). */
export function textLeft(x: number, align: 'left' | 'center' | 'right', width: number): number {
  if (align === 'center') return Math.max(0, Math.trunc((2 * x - width) / 2));
  if (align === 'right') return Math.max(0, x - width);
  return x;
}
