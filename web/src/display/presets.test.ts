import { describe, expect, it } from 'vitest';
import { PRESETS, buildPreset, fitChars } from './presets';
import { decodeProgram, renderProgram, validateAndCompile } from './scene';
import { DEFAULT_SCENARIO, SCENARIO_PRESETS, scenarioVars } from './sceneStore';
import { layoutWarnings } from './model';
import { renderPageOps } from './scene';
import { BENTO_SCENE, DEFAULT_SCENE, FACTORY_SCENE } from './default';

const stub = (s: object) => validateAndCompile(s);

describe('looks', () => {
  it('every preset builds a scene that compiles, fits the budget and renders in every sample scenario', () => {
    for (const p of PRESETS) {
      const r = stub(buildPreset(p.id, {})); expect(r.problems, p.id).toEqual([]); expect(r.budget.bytes, p.id).toBeLessThan(1200);
      const prog = decodeProgram(r.bytes!);
      for (const [name, patch] of [['normal', {}], ...SCENARIO_PRESETS]) {
        const vars = scenarioVars({ ...DEFAULT_SCENARIO, ...(patch as object) }); const shown = renderProgram(prog, vars);
        expect(shown.page, `${p.id}/${name}`).toBeGreaterThanOrEqual(0); expect(shown.ops.length, `${p.id}/${name}`).toBeGreaterThan(0);
      }
    }
  });
  it('the factory look with everything on is exactly the factory scene (no banner pages: that option is off by default)', () => {
    expect(buildPreset('default', {})).toEqual(FACTORY_SCENE);
    expect(buildPreset('default', { banner: true })).toEqual(DEFAULT_SCENE);        // turning the banner on adds the two banner pages in front
  });
  it('the "show a message when a key is pressed" option is off by default in every look', () => {
    for (const p of PRESETS) { expect(p.defaults.banner, p.id).toBe(false); expect(buildPreset(p.id, {}).pages.some((pg) => pg.id.startsWith('banner')), p.id).toBe(false); }
  });
  it('classic options: no banner pages, hidden rows close up, last-action line and battery can go', () => {
    const f = (o: Record<string, boolean>) => buildPreset('classic', o);
    expect(f({ banner: false }).pages.map((p) => p.id)).toEqual(['home']);
    const home = f({ banner: false, ac: false, last: false, battery: false }).pages[0].widgets;
    expect(home.map((w) => (w.t === 'text' ? w.y : -1))).toEqual([12, 24]);
    const texts = (o: Record<string, boolean>) => { const prog = decodeProgram(stub(f({ banner: false, ...o })).bytes!); return renderProgram(prog, scenarioVars(DEFAULT_SCENARIO)).ops.filter((x) => x.op === 'text').map((x) => (x as { text: string }).text); };
    expect(texts({ fan: false, ac: false, light: false, battery: false, last: false })).toEqual(['Nothing selected']);
    expect(texts({ last: false, battery: false }).length).toBe(3);
  });
  it('every toggle and choice combination still compiles', () => {
    for (const p of PRESETS) {
      const combos: Array<Record<string, boolean | string>> = [{}];
      for (const o of p.options) {
        const vals = o.type === 'toggle' ? [true, false] : o.type === 'choice' ? o.choices!.map((c) => c[0]) : [];
        if (vals.length) combos.splice(0, combos.length, ...combos.flatMap((c) => vals.map((v) => ({ ...c, [o.id]: v }))));
      }
      for (const c of combos) { const r = stub(buildPreset(p.id, c)); expect(r.problems, `${p.id} ${JSON.stringify(c)}`).toEqual([]); }
    }
  });
  it('banner option adds or removes the two banner pages', () => {
    expect(buildPreset('overview', { banner: true }).pages.length).toBe(buildPreset('overview', { banner: false }).pages.length + 2);
    expect(buildPreset('overview', { banner: true }).pages[0].id).toBe('banner');
  });
  it('overview shows only the chosen rows', () => {
    const texts = (o: object) => { const prog = decodeProgram(stub(buildPreset('overview', { banner: false, ...o })).bytes!); return renderProgram(prog, scenarioVars(DEFAULT_SCENARIO)).ops.filter((x) => x.op === 'text').map((x) => (x as { text: string }).text); };
    expect(texts({ fan: false, ac: false, light: true, battery: false, icons: false })).toEqual(['Light off']);
    expect(texts({ icons: true }).some((t) => t.startsWith('Fan speed 3'))).toBe(true);
  });
  it('name tag clamps text to the width of the screen, strips braces, and survives empty text', () => {
    const prog = (o: object) => decodeProgram(stub(buildPreset('nametag', { banner: false, ...o })).bytes!);
    const t = renderProgram(prog({ size: 'huge', line1: 'This is far too long {x}' }), scenarioVars(DEFAULT_SCENARIO)).ops[0] as { text: string };
    expect(t.text.length).toBeLessThanOrEqual(fitChars('logisoso20')); expect(t.text).not.toMatch(/[{}]/);
    expect(stub(buildPreset('nametag', { line1: '' })).problems).toEqual([]);
  });
  it('factory look is Bento and shows bold crossed-out Bluetooth icon when disconnected', () => {
    expect(PRESETS[0].id).toBe('default');
    expect(buildPreset('default', {})).toEqual(FACTORY_SCENE);
    expect(buildPreset('default', {})).toEqual(BENTO_SCENE);
    const prog = decodeProgram(stub(FACTORY_SCENE).bytes!);
    const ops = (patch: Record<string, unknown>) =>
      renderProgram(prog, scenarioVars({ ...DEFAULT_SCENARIO, ...patch })).ops;
    const texts = (patch: Record<string, unknown>) =>
      ops(patch).filter((x) => x.op === 'text').map((x) => (x as { text: string }).text);
    expect(texts({ fanOn: true, fanSpeed: 3, acOn: false, lightOn: false, battery: 91, usb: false, ble: true, last: '' }))
      .toEqual(['F', '3', 'AC', 'off', 'LT', 'off', '91%', 'Ready']);
    expect(ops({ ble: true }).some((x) => x.op === 'icon')).toBe(true);
    expect(ops({ ble: true }).some((x) => x.op === 'bitmap')).toBe(false);
    expect(texts({ fanOn: false, acOn: true, acTemp: 24, lightOn: true, usb: true, ble: false, last: 'AC ON' }))
      .toEqual(['F', 'off', 'AC', '24C', 'LT', 'on', 'USB', 'AC ON']);
    expect(ops({ ble: false }).some((x) => x.op === 'icon')).toBe(false);
    expect(ops({ ble: false }).some((x) => x.op === 'bitmap')).toBe(true);
  });
  it('no preset puts anything off the screen with its default options', () => {
    for (const p of PRESETS) {
      const scene = buildPreset(p.id, {}); const prog = decodeProgram(stub(scene).bytes!);
      scene.pages.forEach((pg, i) => { if (pg.id.startsWith('banner')) return; const w = layoutWarnings(pg, renderPageOps(prog, i, scenarioVars({ ...DEFAULT_SCENARIO, last: 'fan ON' }))); expect(w, `${p.id}/${pg.id}`).toEqual([]); });
    }
  });
});
