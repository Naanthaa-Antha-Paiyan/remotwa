import { beforeEach, describe, expect, it } from 'vitest';
import { useScene } from './sceneStore';
import { DEFAULT_SCENE } from './default';
import { TEMPLATES } from './templates';

const S = () => useScene.getState();
beforeEach(() => { S().setScene(DEFAULT_SCENE, true); S().select([]); useScene.setState({ clipboard: [], saved: structuredClone(DEFAULT_SCENE) }); S().selectPage(2); });

describe('scene store', () => {
  it('undo and redo walk through edits; a new edit clears redo', () => {
    const n0 = S().scene.pages[2].widgets.length;
    S().addWidget('rect'); S().addWidget('line');
    expect(S().scene.pages[2].widgets.length).toBe(n0 + 2);
    S().undo(); expect(S().scene.pages[2].widgets.length).toBe(n0 + 1);
    S().redo(); expect(S().scene.pages[2].widgets.length).toBe(n0 + 2);
    S().undo(); S().addWidget('icon'); expect(S().future.length).toBe(0);
  });
  it('a drag is one undo step however many moves it has', () => {
    S().addWidget('rect'); const idx = S().selection[0]; const before = S().past.length;
    S().beginGesture();
    for (let i = 0; i < 5; i++) S().mutateLive((s) => { const w = s.pages[2].widgets[idx]; if (w.t === 'rect') w.x += 1; });
    S().endGesture();
    expect(S().past.length).toBe(before + 1);
    S().undo(); const w = S().scene.pages[2].widgets[idx]; expect(w.t === 'rect' && w.x).toBe(4);
  });
  it('an empty gesture adds no history', () => { const n = S().past.length; S().beginGesture(); S().endGesture(); expect(S().past.length).toBe(n); });
  it('duplicate, copy/paste, nudge and delete work on the selection', () => {
    S().addWidget('rect'); const i = S().selection[0]; const n = S().scene.pages[2].widgets.length;
    S().duplicateSelected(); expect(S().scene.pages[2].widgets.length).toBe(n + 1); expect(S().selection).toEqual([n]);
    S().select([i]); S().copySelected(); S().paste(); expect(S().scene.pages[2].widgets.length).toBe(n + 2);
    S().select([i]); S().nudge(8, 0); const w = S().scene.pages[2].widgets[i]; expect(w.t === 'rect' && w.x).toBe(12);
    S().deleteSelected(); expect(S().scene.pages[2].widgets.length).toBe(n + 1); expect(S().selection).toEqual([]);
  });
  it('copies widgets to another page', () => {
    S().addWidget('icon'); S().copyToPage(0); expect(S().scene.pages[0].widgets.at(-1)?.t).toBe('icon');
  });
  it('page order: move, add, delete (never below one page)', () => {
    S().movePage(2, 0); expect(S().scene.pages.map((p) => p.id)).toEqual(['home', 'banner', 'banner-long']);
    S().addPage(); expect(S().scene.pages.length).toBe(4); expect(S().page).toBe(3);
    S().deletePage(3); S().deletePage(0); S().deletePage(0); S().deletePage(0); expect(S().scene.pages.length).toBe(1);
  });
  it('revert goes back to the last saved scene; markSaved moves the baseline', () => {
    S().addWidget('rect'); S().markSaved(); const saved = structuredClone(S().scene);
    S().addWidget('line'); expect(S().scene).not.toEqual(saved);
    S().revert(); expect(S().scene).toEqual(saved);
  });
  it('JSON editing: valid text replaces the scene, invalid text locks without losing the last valid scene', () => {
    const good = structuredClone(TEMPLATES[2].scene); S().editJson(JSON.stringify(good)); expect(S().scene.pages.length).toBe(good.pages.length); expect(S().jsonError).toBeNull();
    const keep = structuredClone(S().scene);
    S().editJson('{ "pages": [ '); expect(S().jsonError).toMatch(/JSON|Unexpected|end/i); expect(S().scene).toEqual(keep);
    S().editJson('{"v":1,"pages":[{"id":"a","widgets":5}]}'); expect(S().jsonError).toMatch(/widgets/); expect(S().scene).toEqual(keep);
    S().editJson(JSON.stringify(keep)); expect(S().jsonError).toBeNull(); expect(S().jsonText).toBeNull();
  });
  it('select with shift adds to the selection; changing page clears it', () => {
    S().select([0]); S().select([2], true); expect(S().selection).toEqual([0, 2]); S().selectPage(0); expect(S().selection).toEqual([]);
  });
});
