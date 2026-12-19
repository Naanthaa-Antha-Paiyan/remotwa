import { describe, expect, it } from 'vitest';
import { renderPixels, type Rasterizer } from './preview';
import { packFramebuffer, unpackFramebuffer, pixelDiff } from './capture';
import { DEFAULT_SCENE } from './default';
import { decodeProgram, renderProgram, validateAndCompile } from './scene';
import { DEFAULT_SCENARIO, scenarioVars } from './sceneStore';

const block: Rasterizer = (text) => Array.from({ length: text.length * 3 }, (_, i) => [i, -1] as [number, number]);   // 1 row of lit pixels per char

const draw = (scene: object, vars = scenarioVars(DEFAULT_SCENARIO)) => renderPixels(renderProgram(decodeProgram(validateAndCompile(scene).bytes!), vars).ops, block);
const at = (px: Uint8Array, x: number, y: number) => px[y * 128 + x];

describe('preview renderer', () => {
  it('draws boxes, frames, lines and clips at the screen edge', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'rect', x: 2, y: 2, w: 4, h: 3 }, { t: 'rect', x: 10, y: 10, w: 3, h: 3, fill: true }, { t: 'line', x1: 20, y1: 20, x2: 24, y2: 20 }, { t: 'rect', x: 126, y: 62, w: 10, h: 10, fill: true }] }] });
    expect([at(px, 2, 2), at(px, 5, 4), at(px, 3, 3), at(px, 11, 11), at(px, 22, 20), at(px, 25, 20), at(px, 127, 63)]).toEqual([1, 1, 0, 1, 1, 0, 1]);
  });
  it('draws rounded frames and filled rounded boxes without sharp corners', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'rect', x: 0, y: 0, w: 12, h: 12, r: 3 }, { t: 'rect', x: 20, y: 0, w: 12, h: 12, r: 3, fill: true }] }] });
    expect([at(px, 0, 0), at(px, 3, 0), at(px, 0, 3), at(px, 20, 0), at(px, 23, 0), at(px, 25, 5)]).toEqual([0, 1, 1, 0, 1, 1]);
  });
  it('inverted widgets clear pixels', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'rect', x: 0, y: 0, w: 10, h: 10, fill: true }, { t: 'rect', x: 2, y: 2, w: 3, h: 3, fill: true, invert: true }] }] });
    expect([at(px, 1, 1), at(px, 3, 3)]).toEqual([1, 0]);
  });
  it('bars fill proportionally and draw the nub', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'bar', x: 0, y: 0, w: 32, h: 9, value: '50', nub: true }] }] });
    expect([at(px, 2, 4), at(px, 15, 4), at(px, 16, 4), at(px, 32, 4)]).toEqual([1, 1, 0, 1]);          // 28 * 50% = 14 px filled from x = 2
  });
  it('rounded bars clip corners and draw a minimal centered nub', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'bar', x: 0, y: 0, w: 19, h: 9, r: 2, value: '100', nub: true }] }] });
    expect([at(px, 0, 0), at(px, 2, 0), at(px, 19, 3), at(px, 19, 5), at(px, 19, 2), at(px, 21, 4)]).toEqual([0, 1, 1, 1, 0, 0]);
  });
  it('icons and bitmaps use the same bit layout as the board', () => {
    const data = btoa(String.fromCharCode(0x01, 0x80));
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'bitmap', x: 10, y: 10, w: 16, h: 1, data }, { t: 'icon', x: 50, y: 0, name: 'bolt' }] }] });
    expect([at(px, 10, 10), at(px, 11, 10), at(px, 25, 10)]).toEqual([1, 0, 1]);
    expect(px.slice(0, 128 * 16).some((v, i) => v && i % 128 >= 50 && i % 128 < 66)).toBe(true);
  });
  it('text is placed with the rasterizer, honouring centre alignment', () => {
    const px = draw({ v: 1, pages: [{ id: 'a', when: '1', widgets: [{ t: 'text', x: 64, y: 20, font: '6x10', align: 'center', text: 'abcd' }] }] });
    expect([at(px, 52, 19), at(px, 63, 19), at(px, 64, 19), at(px, 51, 19)]).toEqual([1, 1, 0, 0]);       // width 24 -> left 52, 12 lit pixels
  });
  it('the default scene draws something on the home page and survives a framebuffer round trip', () => {
    const px = draw(DEFAULT_SCENE); expect(px.some((v) => v === 1)).toBe(true);
    expect(pixelDiff(unpackFramebuffer(packFramebuffer(px)), px)).toBe(0);
  });
});
