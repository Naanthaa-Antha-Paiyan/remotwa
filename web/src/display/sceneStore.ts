// State of the display editor: one scene document (shared by the visual editor and the JSON editor), undo/redo, selection, scenario values.
import { create } from 'zustand';
import { FACTORY_SCENE } from './default';
import { alignWidgets, duplicateWidget, editableProblem, moveWidget, newPage, newWidget, type Align, type WidgetKind } from './model';
import { validateAndCompile, type Page, type Scene, type Widget } from './scene';
import type { VarValues } from './expr';

const KEY_SCENE = 'deckDisplayScene', KEY_SAVED = 'deckDisplaySaved';
const HISTORY_MAX = 100;
const clone = <T,>(v: T): T => structuredClone(v);
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
function load(key: string): Scene | null {
  try { const raw = storage()?.getItem(key); if (!raw) return null; const r = validateAndCompile(JSON.parse(raw)); return r.scene ?? null; } catch { return null; }
}
const persist = (key: string, s: Scene) => { try { storage()?.setItem(key, JSON.stringify(s)); } catch { /* storage full or blocked: editing still works */ } };

// ---------- scenario ("fake values" so the editor works with no board) ----------
export interface Scenario { fanOn: boolean; fanSpeed: number; acOn: boolean; acTemp: number; lightOn: boolean; target: number; battery: number; usb: boolean; banner: boolean; last: string; ble: boolean; pc: boolean }
export const DEFAULT_SCENARIO: Scenario = { fanOn: true, fanSpeed: 3, acOn: true, acTemp: 25, lightOn: false, target: 1, battery: 80, usb: false, banner: false, last: 'fan ON', ble: true, pc: false };
export const SCENARIO_PRESETS: Array<[string, Partial<Scenario>]> = [
  ['Everything on', { fanOn: true, acOn: true, lightOn: true, banner: false }],
  ['Everything off', { fanOn: false, acOn: false, lightOn: false, banner: false, target: 0, last: '' }],
  ['Low battery', { battery: 8, usb: false }],
  ['USB power', { usb: true }],
  ['Button just pressed', { banner: true, last: 'fan ON' }],
  ['Long message', { banner: true, last: 'Movie time starts now' }],
];
export function scenarioVars(s: Scenario): VarValues {
  const mv = s.usb ? 0 : Math.round(3300 + s.battery * 9);
  return {
    'fan.on': s.fanOn ? 1 : 0, 'fan.speed': s.fanSpeed, 'ac.on': s.acOn ? 1 : 0, 'ac.temp': s.acTemp, 'light.on': s.lightOn ? 1 : 0, target: s.target,
    target_name: ['nothing', 'fan', 'AC', 'light'][s.target] ?? 'nothing', 'battery.pct': s.usb ? 0 : s.battery, 'battery.mv': mv, 'battery.v': (mv / 1000).toFixed(2),
    ble: s.ble ? 1 : 0, pc: s.pc ? 1 : 0, last: s.last, since_action_ms: s.banner ? 100 : 999999, uptime_s: 125, banner: s.banner && s.last ? 1 : 0,
  };
}

interface Gesture { snapshot: Scene }
interface SceneStore {
  scene: Scene;
  saved: Scene;                       // last scene saved on the board (as known on this computer)
  past: Scene[]; future: Scene[];
  page: number;
  selection: number[];                // widget indexes on the current page
  clipboard: Widget[];
  scenario: Scenario;
  jsonText: string | null;            // non-null while the JSON editor holds text that is not (yet) a valid scene
  jsonError: string | null;
  gesture: Gesture | null;

  commit: (mutate: (s: Scene) => void) => void;
  beginGesture: () => void; endGesture: () => void;
  mutateLive: (mutate: (s: Scene) => void) => void;     // inside a gesture: no extra history entries
  undo: () => void; redo: () => void;
  setScene: (s: Scene, resetHistory?: boolean) => void;
  markSaved: () => void;
  revert: () => void;
  selectPage: (i: number) => void;
  select: (idx: number[], additive?: boolean) => void;
  addWidget: (k: WidgetKind) => void;
  addWidgetData: (w: Widget) => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  copySelected: () => void; paste: () => void;
  copyToPage: (target: number) => void;
  nudge: (dx: number, dy: number) => void;
  align: (how: Align, texts: string[]) => void;
  addPage: () => void; deletePage: (i: number) => void; movePage: (from: number, to: number) => void; renamePage: (i: number, id: string) => void;
  setScenario: (p: Partial<Scenario>) => void;
  editJson: (text: string) => void;
  clearJsonLock: () => void;
}

export const useScene = create<SceneStore>((set, get) => {
  const initial = load(KEY_SCENE) ?? clone(FACTORY_SCENE);
  const apply = (next: Scene, extra: Partial<SceneStore> = {}) => {
    persist(KEY_SCENE, next);
    set({ scene: next, jsonText: null, jsonError: null, ...extra });
  };
  const withHistory = (mutate: (s: Scene) => void) => {
    const { scene, past } = get(); const next = clone(scene); mutate(next);
    apply(next, { past: [...past, scene].slice(-HISTORY_MAX), future: [] });
  };
  const clampPage = (s: Scene, p: number) => Math.max(0, Math.min(s.pages.length - 1, p));
  return {
    scene: initial, saved: load(KEY_SAVED) ?? clone(FACTORY_SCENE), past: [], future: [], page: 0, selection: [], clipboard: [], scenario: DEFAULT_SCENARIO,
    jsonText: null, jsonError: null, gesture: null,

    commit: (mutate) => withHistory(mutate),
    beginGesture: () => { if (!get().gesture) set({ gesture: { snapshot: clone(get().scene) } }); },
    endGesture: () => {
      const g = get().gesture; if (!g) return;
      const changed = JSON.stringify(g.snapshot) !== JSON.stringify(get().scene);
      set({ gesture: null, past: changed ? [...get().past, g.snapshot].slice(-HISTORY_MAX) : get().past, future: changed ? [] : get().future });
    },
    mutateLive: (mutate) => { const next = clone(get().scene); mutate(next); apply(next); },
    undo: () => { const { past, future, scene } = get(); if (!past.length) return; const prev = past[past.length - 1]; apply(prev, { past: past.slice(0, -1), future: [scene, ...future], page: clampPage(prev, get().page), selection: [] }); },
    redo: () => { const { past, future, scene } = get(); if (!future.length) return; const nxt = future[0]; apply(nxt, { past: [...past, scene], future: future.slice(1), page: clampPage(nxt, get().page), selection: [] }); },
    setScene: (s, reset) => { const { scene, past } = get(); apply(clone(s), reset ? { past: [], future: [], page: 0, selection: [] } : { past: [...past, scene].slice(-HISTORY_MAX), future: [], page: clampPage(s, get().page), selection: [] }); },
    markSaved: () => { const s = clone(get().scene); persist(KEY_SAVED, s); set({ saved: s }); },
    revert: () => { get().setScene(get().saved); },
    selectPage: (i) => set({ page: clampPage(get().scene, i), selection: [] }),
    select: (idx, additive) => set({ selection: additive ? Array.from(new Set([...get().selection, ...idx])) : idx }),
    addWidget: (k) => { get().addWidgetData(newWidget(k)); },
    addWidgetData: (w) => {
      const { page } = get(); const n = get().scene.pages[page]?.widgets.length ?? 0;
      withHistory((s) => { s.pages[page].widgets.push(w); }); set({ selection: [n] });
    },
    deleteSelected: () => { const { page, selection } = get(); if (!selection.length) return; withHistory((s) => { s.pages[page].widgets = s.pages[page].widgets.filter((_, i) => !selection.includes(i)); }); set({ selection: [] }); },
    duplicateSelected: () => {
      const { page, selection, scene } = get(); if (!selection.length) return; const base = scene.pages[page].widgets.length;
      withHistory((s) => { for (const i of selection) s.pages[page].widgets.push(duplicateWidget(scene.pages[page].widgets[i])); });
      set({ selection: selection.map((_, k) => base + k) });
    },
    copySelected: () => { const { page, selection, scene } = get(); set({ clipboard: selection.map((i) => clone(scene.pages[page].widgets[i])) }); },
    paste: () => {
      const { page, clipboard, scene } = get(); if (!clipboard.length) return; const base = scene.pages[page].widgets.length;
      withHistory((s) => { for (const w of clipboard) { const c = clone(w); moveWidget(c, 4, 4); s.pages[page].widgets.push(c); } });
      set({ selection: clipboard.map((_, k) => base + k) });
    },
    copyToPage: (target) => {
      const { page, selection, scene } = get(); if (target === page || !selection.length || !scene.pages[target]) return;
      withHistory((s) => { for (const i of selection) s.pages[target].widgets.push(clone(scene.pages[page].widgets[i])); });
    },
    nudge: (dx, dy) => { const { page, selection } = get(); if (!selection.length) return; withHistory((s) => { for (const i of selection) { const w = s.pages[page].widgets[i]; if (w) moveWidget(w, dx, dy); } }); },
    align: (how, texts) => { const { page, selection } = get(); if (selection.length < 2) return; withHistory((s) => { alignWidgets(selection.map((i) => s.pages[page].widgets[i]), selection.map((i) => texts[i]), how); }); },
    addPage: () => { withHistory((s) => { s.pages.push(newPage(s)); }); set({ page: get().scene.pages.length - 1, selection: [] }); },
    deletePage: (i) => { if (get().scene.pages.length <= 1) return; withHistory((s) => { s.pages.splice(i, 1); }); set({ page: clampPage(get().scene, get().page), selection: [] }); },
    movePage: (from, to) => {
      const n = get().scene.pages.length; if (from === to || from < 0 || to < 0 || from >= n || to >= n) return;
      withHistory((s) => { const [p] = s.pages.splice(from, 1); s.pages.splice(to, 0, p as Page); }); set({ page: to, selection: [] });
    },
    renamePage: (i, id) => withHistory((s) => { if (s.pages[i]) s.pages[i].id = id; }),
    setScenario: (p) => set({ scenario: { ...get().scenario, ...p } }),
    editJson: (text) => {
      try {
        const raw = JSON.parse(text);
        const why = editableProblem(raw); if (why) throw new Error(why);
        const { scene, past } = get();
        if (JSON.stringify(raw) === JSON.stringify(scene)) { set({ jsonText: null, jsonError: null }); return; }
        apply(raw as Scene, { past: [...past, scene].slice(-HISTORY_MAX), future: [], page: clampPage(raw as Scene, get().page), selection: [] });
        set({ jsonText: text });
      } catch (e) { set({ jsonText: text, jsonError: (e as Error).message }); }
    },
    clearJsonLock: () => set({ jsonText: null, jsonError: null }),
  };
});
