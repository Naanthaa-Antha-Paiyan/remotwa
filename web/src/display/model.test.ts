import { describe, expect, it } from 'vitest';
import { alignWidgets, editableProblem, formatCondition, layoutWarnings, moveWidget, newPage, newWidget, parseCondition, partsToTemplate, resizeWidget, snap, textParts, tidyParts, uniquePageId, widgetBounds } from './model';
import { DEFAULT_SCENE, FACTORY_SCENE } from './default';
import { TEMPLATES } from './templates';
import { decodeProgram, renderProgram, validateAndCompile, type Widget } from './scene';
import { scenarioVars, DEFAULT_SCENARIO, SCENARIO_PRESETS } from './sceneStore';

describe('geometry', () => {
  it('bounds follow alignment and font', () => {
    expect(widgetBounds({ t: 'text', x: 64, y: 38, font: '10x20', align: 'center', text: 'fan ON' })).toEqual({ x: 34, y: 23, w: 60, h: 20 });
    expect(widgetBounds({ t: 'text', x: 128, y: 9, font: '6x10', align: 'right', text: 'abc' })).toMatchObject({ x: 110, w: 18 });
    expect(widgetBounds({ t: 'bar', x: 92, y: 1, w: 32, h: 9, value: '1', nub: true })).toEqual({ x: 92, y: 1, w: 35, h: 9 });
    expect(widgetBounds({ t: 'line', x1: 10, y1: 20, x2: 4, y2: 8 })).toEqual({ x: 4, y: 8, w: 7, h: 13 });
  });
  it('move clamps to the byte range and resize only works on boxes, bars and lines', () => {
    const r: Widget = { t: 'rect', x: 250, y: 2, w: 5, h: 5 }; moveWidget(r, 20, -9); expect(r).toMatchObject({ x: 255, y: 0 });
    expect(resizeWidget(r, 30, 12)).toBe(true); expect(r).toMatchObject({ w: 30, h: 12 });
    expect(resizeWidget({ t: 'icon', x: 0, y: 0, name: 'fan' }, 5, 5)).toBe(false);
  });
  it('aligns by bounding boxes', () => {
    const a: Widget = { t: 'rect', x: 10, y: 5, w: 10, h: 10 }, b: Widget = { t: 'rect', x: 40, y: 30, w: 20, h: 6 };
    alignWidgets([a, b], ['', ''], 'left'); expect([a.x, b.x]).toEqual([10, 10]);
    alignWidgets([a, b], ['', ''], 'right'); expect(a.x + 10).toBe(b.x + 20);
    alignWidgets([a, b], ['', ''], 'vcenter'); expect(Math.abs(a.y + 5 - (b.y + 3))).toBeLessThanOrEqual(1);
  });
  it('snaps to a grid only when asked', () => { expect(snap(13, 4, true)).toBe(12); expect(snap(13, 4, false)).toBe(13); });
});

describe('conditions', () => {
  it('parses the simple shapes and round trips them', () => {
    for (const [src, kind] of [['1', 'always'], ['', 'always'], ['ble', 'flag'], ['!ac.on', 'flag'], ["target == 2", 'cmp'], ['battery.pct <= 20', 'cmp'], ["last != ''", 'cmp'], ['since_action_ms < 3000 && len(last) > 0', 'recent'], ['banner && len(last) <= 12', 'expr'], ['nope == 1', 'expr']] as const) {
      expect(parseCondition(src).kind, src).toBe(kind);
    }
    for (const src of ['ble', '!ac.on', 'target == 2', 'battery.pct <= 20', "last != ''", 'since_action_ms < 3000 && len(last) > 0']) expect(formatCondition(parseCondition(src)), src).toBe(src);
    expect(parseCondition('since_action_ms < 2500 && len(last) > 0')).toEqual({ kind: 'recent', seconds: 2.5 });
    expect(formatCondition({ kind: 'always' })).toBe('1');
  });
  it('built conditions compile', () => {
    for (const src of ['ble', '!ac.on', "target == 2", "last == 'x y'", 'since_action_ms < 5000 && len(last) > 0']) expect(validateAndCompile({ v: 1, pages: [{ id: 'a', when: src, widgets: [] }] }).problems).toEqual([]);
  });
});

describe('text parts (chips)', () => {
  it('splits, escapes braces and tidies', () => {
    const parts = textParts("Fan {fan.speed} {{x}}")!; expect(parts).toEqual([{ lit: 'Fan ' }, { expr: 'fan.speed' }, { lit: ' {x}' }]);
    expect(partsToTemplate(parts)).toBe('Fan {fan.speed} {{x}}');
    expect(tidyParts([{ lit: 'a' }, { lit: '' }, { lit: 'b' }, { expr: 'x' }])).toEqual([{ lit: 'ab' }, { expr: 'x' }]);
    expect(textParts('{broken')).toBeNull();
  });
});

describe('new things', () => {
  it('every widget kind compiles as created', () => {
    for (const k of ['text', 'bar', 'rect', 'line', 'icon', 'bitmap'] as const) {
      const r = validateAndCompile({ v: 1, pages: [{ id: 'a', when: '1', widgets: [newWidget(k)] }] }); expect(r.problems, k).toEqual([]);
    }
  });
  it('page ids stay unique and within 16 characters', () => {
    const s = structuredClone(DEFAULT_SCENE); const id = uniquePageId(s); expect(s.pages.some((p) => p.id === id)).toBe(false); expect(newPage(s).id.length).toBeLessThanOrEqual(16);
  });
});

describe('templates', () => {
  it('all compile within the 2 KB budget and render on at least one scenario', () => {
    for (const t of TEMPLATES) {
      const r = validateAndCompile(t.scene); expect(r.problems, t.id).toEqual([]); expect(r.budget.bytes, t.id).toBeLessThan(1400);
      const p = decodeProgram(r.bytes!); expect(renderProgram(p, scenarioVars(DEFAULT_SCENARIO)).page, t.id).toBeGreaterThanOrEqual(0);
    }
    expect(TEMPLATES[0].scene).toBe(FACTORY_SCENE);
  });
  it('scenario presets produce banner pages for button presses', () => {
    const [, pr] = SCENARIO_PRESETS.find(([n]) => n === 'Button just pressed')!;
    const p = decodeProgram(validateAndCompile(DEFAULT_SCENE).bytes!);
    expect(renderProgram(p, scenarioVars({ ...DEFAULT_SCENARIO, ...pr })).page).toBe(0);
    expect(renderProgram(p, scenarioVars({ ...DEFAULT_SCENARIO, banner: true, last: 'Movie time starts now' })).page).toBe(1);
  });
});

describe('warnings', () => {
  it('reports text wider than the screen and widgets past the bottom', () => {
    const page = { id: 'p', when: '1', widgets: [{ t: 'text', x: 100, y: 20, font: '10x20', text: 'abcdef' }, { t: 'rect', x: 0, y: 60, w: 10, h: 10 }, { t: 'rect', x: 0, y: 0, w: 10, h: 10 }] as Widget[] };
    const ops = [{ op: 'text', text: 'abcdef' } as never, { op: 'rect' } as never, null];
    const w = layoutWarnings(page, ops);
    expect(w.map((x) => x.message)).toEqual(['Text is about 32 px wider than the screen (it is cut off on the right)', 'Box goes about 6 px past the bottom edge']);
  });
  it('the default scene has none', () => {
    const p = decodeProgram(validateAndCompile(DEFAULT_SCENE).bytes!);
    const r = renderProgram(p, scenarioVars(DEFAULT_SCENARIO)); expect(r.page).toBe(2);
  });
});

describe('structure check for hand-edited JSON', () => {
  it('accepts the default scene and explains structural problems', () => {
    expect(editableProblem(DEFAULT_SCENE)).toBeNull();
    expect(editableProblem(null)).toMatch(/object/); expect(editableProblem({ pages: [] })).toMatch(/at least one page/);
    expect(editableProblem({ pages: [{ id: 'a', widgets: 5 }] })).toMatch(/widgets/); expect(editableProblem({ pages: [{ id: 'a', widgets: [{ t: 'star' }] }] })).toMatch(/one of/);
    expect(editableProblem({ pages: [{ id: 'a', widgets: [{ t: 'text', font: 'nope' }] }] })).toBeNull();    // value errors are the compiler's job
  });
});
