import { useMemo, useRef } from 'react';
import { validateAndCompile, decodeProgram, renderProgram, renderPageOps, type DrawOp } from '../../display/scene';
import { canvasRasterizer, renderPixels, type Rasterizer } from '../../display/preview';
import { layoutWarnings, type Warning } from '../../display/model';
import { scenarioVars, useScene } from '../../display/sceneStore';

let raster: Rasterizer | null = null;
const rasterizer: Rasterizer = (t, f) => (raster ??= canvasRasterizer())(t, f);

export interface Preview {
  ok: boolean;
  bytes: Uint8Array | null;
  problems: Array<{ path: string; message: string }>;
  budget: { bytes: number; pages: number; widgets: number; maxWidgetsInPage: number };
  /** Page the board would show with the sample values (-1 = none). */
  active: number;
  /** Draw ops of the page being edited, aligned with its widgets (null = hidden by "show when"). */
  ops: Array<DrawOp | null>;
  pixels: Uint8Array;                 // the page being edited; the last good picture while the scene has errors
  activePixels: Uint8Array;           // what the board would show now (for comparing with a capture)
  warnings: Warning[];
}

export function usePreview(): Preview {
  const scene = useScene((s) => s.scene);
  const scenario = useScene((s) => s.scenario);
  const page = useScene((s) => s.page);
  const last = useRef<Preview | null>(null);
  return useMemo(() => {
    const r = validateAndCompile(scene);
    if (!r.bytes) {
      const keep = last.current;
      return { ok: false, bytes: null, problems: r.problems, budget: r.budget, active: keep?.active ?? -1, ops: keep?.ops ?? [], pixels: keep?.pixels ?? new Uint8Array(128 * 64), activePixels: keep?.activePixels ?? new Uint8Array(128 * 64), warnings: [] };
    }
    const prog = decodeProgram(r.bytes); const vars = scenarioVars(scenario);
    const pi = Math.min(page, prog.pages.length - 1);
    const ops = renderPageOps(prog, pi, vars);
    const shown = renderProgram(prog, vars);
    const p: Preview = {
      ok: true, bytes: r.bytes, problems: [], budget: r.budget, active: shown.page, ops,
      pixels: renderPixels(ops.filter((o): o is DrawOp => o !== null), rasterizer), activePixels: renderPixels(shown.ops, rasterizer),
      warnings: layoutWarnings(scene.pages[pi], ops),
    };
    last.current = p; return p;
  }, [scene, scenario, page]);
}

/** Pixels of whichever page a scene shows with the given sample values (used for thumbnails). */
export function pixelsFor(scene: Parameters<typeof validateAndCompile>[0], vars: Parameters<typeof renderProgram>[1]): Uint8Array {
  const r = validateAndCompile(scene);
  if (!r.bytes) return new Uint8Array(128 * 64);
  return renderPixels(renderProgram(decodeProgram(r.bytes), vars).ops, rasterizer);
}
