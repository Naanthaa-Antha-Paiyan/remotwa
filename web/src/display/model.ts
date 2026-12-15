// Pure editing logic for the visual editor: widget geometry, alignment, conditions ("Show when"), text parts, warnings, page ids.
import { textLeft, textWidth, FONT_METRICS } from './fonts';
import { parseTemplate, type DrawOp, type Page, type Scene, type Widget } from './scene';
import { VARS } from './ops';
import { SCREEN_H, SCREEN_W } from './capture';

export interface Rect { x: number; y: number; w: number; h: number }

// ---------- friendly variable names ----------
export const VAR_LABELS: Record<string, string> = {
  'fan.on': 'Fan is on', 'fan.speed': 'Fan speed', 'ac.on': 'AC is on', 'ac.temp': 'AC temperature', 'light.on': 'Light is on',
  target: 'Knob target (0-3)', target_name: 'Knob target name', 'battery.pct': 'Battery %', 'battery.mv': 'Battery millivolts', 'battery.v': 'Battery volts',
  ble: 'Bluetooth connected', pc: 'PC keyboard connected', last: 'Last action text', since_action_ms: 'Milliseconds since last action', uptime_s: 'Uptime (seconds)', banner: 'Banner is showing',
};
export const varLabel = (name: string) => VAR_LABELS[name] ?? name;
export const varType = (name: string) => VARS.find((v) => v.name === name)?.type ?? 'int';

// ---------- geometry ----------
/** Bounding box of a widget. `text` is the rendered string (for text widgets), so the box follows the sample values. */
export function widgetBounds(w: Widget, text?: string): Rect {
  switch (w.t) {
    case 'text': {
      const m = FONT_METRICS[w.font]; const t = text ?? w.text; const width = Math.max(m.w, textWidth(w.font, t));
      return { x: textLeft(w.x, w.align ?? 'left', width), y: w.y - m.asc, w: width, h: m.asc + m.desc };
    }
    case 'bar': return { x: w.x, y: w.y, w: w.w + (w.nub ? 3 : 0), h: w.h };
    case 'rect': return { x: w.x, y: w.y, w: w.w, h: w.h };
    case 'line': return { x: Math.min(w.x1, w.x2), y: Math.min(w.y1, w.y2), w: Math.abs(w.x2 - w.x1) + 1, h: Math.abs(w.y2 - w.y1) + 1 };
    case 'icon': return { x: w.x, y: w.y, w: 16, h: 16 };
    case 'bitmap': return { x: w.x, y: w.y, w: w.w, h: w.h };
  }
}
const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
/** Moves a widget by dx, dy (coordinates stay in 0-255 because the program stores one byte per coordinate). */
export function moveWidget(w: Widget, dx: number, dy: number): void {
  if (w.t === 'line') { w.x1 = clamp255(w.x1 + dx); w.x2 = clamp255(w.x2 + dx); w.y1 = clamp255(w.y1 + dy); w.y2 = clamp255(w.y2 + dy); }
  else { w.x = clamp255(w.x + dx); w.y = clamp255(w.y + dy); }
}
export function resizeWidget(w: Widget, nw: number, nh: number): boolean {
  if (w.t === 'bar' || w.t === 'rect') { w.w = Math.max(1, Math.min(255, Math.round(nw))); w.h = Math.max(1, Math.min(255, Math.round(nh))); return true; }
  if (w.t === 'line') { w.x2 = clamp255(w.x1 + nw - 1); w.y2 = clamp255(w.y1 + nh - 1); return true; }
  return false;                                       // text, icons and bitmaps have a fixed size
}
export const canResize = (w: Widget) => w.t === 'bar' || w.t === 'rect' || w.t === 'line';

export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
/** Aligns the given widgets (by their bounding boxes) to each other. Needs two or more. */
export function alignWidgets(ws: Widget[], texts: string[], how: Align): void {
  if (ws.length < 2) return;
  const bs = ws.map((w, i) => widgetBounds(w, texts[i]));
  const l = Math.min(...bs.map((b) => b.x)), r = Math.max(...bs.map((b) => b.x + b.w)), t = Math.min(...bs.map((b) => b.y)), bo = Math.max(...bs.map((b) => b.y + b.h));
  ws.forEach((w, i) => {
    const b = bs[i];
    if (how === 'left') moveWidget(w, l - b.x, 0); else if (how === 'right') moveWidget(w, r - (b.x + b.w), 0);
    else if (how === 'hcenter') moveWidget(w, Math.round((l + r) / 2 - (b.x + b.w / 2)), 0);
    else if (how === 'top') moveWidget(w, 0, t - b.y); else if (how === 'bottom') moveWidget(w, 0, bo - (b.y + b.h));
    else moveWidget(w, 0, Math.round((t + bo) / 2 - (b.y + b.h / 2)));
  });
}
export const snap = (n: number, grid: number, on: boolean) => (on ? Math.round(n / grid) * grid : Math.round(n));

// ---------- creating things ----------
export type WidgetKind = Widget['t'];
export function newWidget(kind: WidgetKind): Widget {
  switch (kind) {
    case 'text': return { t: 'text', x: 4, y: 20, font: '6x10', text: 'Text' };
    case 'bar': return { t: 'bar', x: 4, y: 28, w: 60, h: 9, value: 'battery.pct' };
    case 'rect': return { t: 'rect', x: 4, y: 4, w: 40, h: 20 };
    case 'line': return { t: 'line', x1: 4, y1: 32, x2: 60, y2: 32 };
    case 'icon': return { t: 'icon', x: 4, y: 4, name: 'fan' };
    case 'bitmap': return { t: 'bitmap', x: 4, y: 4, w: 16, h: 16, data: btoa(String.fromCharCode(...new Uint8Array(32))) };
  }
}
export function uniquePageId(scene: Scene, base = 'page'): string {
  const ids = new Set(scene.pages.map((p) => p.id));
  for (let i = 1; i < 100; i++) { const id = `${base}${i}`.slice(0, 16); if (!ids.has(id)) return id; }
  return `${base}x`.slice(0, 16);
}
export function newPage(scene: Scene): Page { return { id: uniquePageId(scene), when: '1', widgets: [] }; }
export function duplicateWidget(w: Widget): Widget { const c = structuredClone(w); moveWidget(c, 4, 4); return c; }

// ---------- conditions ("Show when") ----------
export type Cond =
  | { kind: 'always' }
  | { kind: 'flag'; v: string; negate: boolean }
  | { kind: 'cmp'; v: string; op: '==' | '!=' | '<' | '<=' | '>' | '>='; value: number | string }
  | { kind: 'recent'; seconds: number }
  | { kind: 'expr'; src: string };

export const CMP_OPS: Array<[Cond & { kind: 'cmp' } extends { op: infer O } ? O : never, string]> = [['==', 'is'], ['!=', 'is not'], ['<', 'is less than'], ['<=', 'is at most'], ['>', 'is more than'], ['>=', 'is at least']] as never;
const NAME = '[a-z_][a-z0-9_.]*';
export function parseCondition(src: string | undefined): Cond {
  const s = (src ?? '').trim();
  if (s === '' || s === '1') return { kind: 'always' };
  let m = /^since_action_ms\s*<\s*(\d+)\s*&&\s*len\(last\)\s*>\s*0$/.exec(s); if (m) return { kind: 'recent', seconds: Number(m[1]) / 1000 };
  m = new RegExp(`^(!?)\\s*(${NAME})$`).exec(s); if (m && VARS.some((v) => v.name === m![2])) return { kind: 'flag', v: m[2], negate: m[1] === '!' };
  m = new RegExp(`^(${NAME})\\s*(==|!=|<=|>=|<|>)\\s*(-?\\d+|'[^']*'|"[^"]*")$`).exec(s);
  if (m && VARS.some((v) => v.name === m![1])) return { kind: 'cmp', v: m[1], op: m[2] as never, value: /^-?\d/.test(m[3]) ? Number(m[3]) : m[3].slice(1, -1) };
  return { kind: 'expr', src: s };
}
export function formatCondition(c: Cond): string {
  switch (c.kind) {
    case 'always': return '1';
    case 'flag': return `${c.negate ? '!' : ''}${c.v}`;
    case 'cmp': return `${c.v} ${c.op} ${typeof c.value === 'number' ? c.value : `'${String(c.value).replace(/'/g, '')}'`}`;
    case 'recent': return `since_action_ms < ${Math.round(c.seconds * 1000)} && len(last) > 0`;
    case 'expr': return c.src;
  }
}

// ---------- text parts (chips) ----------
export type TextPart = { lit: string } | { expr: string };
export function textParts(template: string): TextPart[] | null {
  try { return parseTemplate(template); } catch { return null; }
}
export function partsToTemplate(parts: TextPart[]): string {
  return parts.map((p) => ('lit' in p ? p.lit.replace(/\{/g, '{{').replace(/\}/g, '}}') : `{${p.expr}}`)).join('');
}
/** Merges neighbouring literals and drops empty ones, so editing stays tidy. */
export function tidyParts(parts: TextPart[]): TextPart[] {
  const out: TextPart[] = [];
  for (const p of parts) {
    if ('lit' in p) { if (!p.lit) continue; const last = out[out.length - 1]; if (last && 'lit' in last) { last.lit += p.lit; continue; } }
    out.push({ ...p });
  }
  return out;
}

// ---------- warnings ----------
export interface Warning { widget: number; message: string }
/** Plain-language warnings about widgets that spill off the screen, based on what the preview draws with the current sample values. */
export function layoutWarnings(page: Page, ops: Array<DrawOp | null>): Warning[] {
  const out: Warning[] = [];
  page.widgets.forEach((w, i) => {
    const op = ops[i]; if (!op) return;                                 // hidden by its "show when": nothing to warn about
    const b = widgetBounds(w, op.op === 'text' ? op.text : undefined);
    const name = w.t === 'text' ? 'Text' : w.t === 'bar' ? 'Bar' : w.t === 'rect' ? 'Box' : w.t === 'line' ? 'Line' : w.t === 'icon' ? 'Icon' : 'Image';
    const right = b.x + b.w - SCREEN_W, bottom = b.y + b.h - SCREEN_H;
    if (right > 0) out.push({ widget: i, message: `${name} is about ${right} px wider than the screen (it is cut off on the right)` });
    if (bottom > 0) out.push({ widget: i, message: `${name} goes about ${bottom} px past the bottom edge` });
    if (b.y < 0) out.push({ widget: i, message: `${name} starts ${-b.y} px above the top edge` });
    if (b.x < 0) out.push({ widget: i, message: `${name} starts ${-b.x} px left of the screen` });
  });
  return out;
}

// ---------- structural check used before the visual editor accepts hand-edited JSON ----------
const KINDS = ['text', 'bar', 'rect', 'line', 'icon', 'bitmap'];
/** Returns null if the visual editor can safely show this document, or a plain-language reason it can't. (Value errors such as an unknown font are fine: the compiler reports those.) */
export function editableProblem(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'the scene must be an object';
  const pages = (raw as { pages?: unknown }).pages;
  if (!Array.isArray(pages) || pages.length === 0) return 'the scene needs a "pages" list with at least one page';
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i] as { id?: unknown; when?: unknown; widgets?: unknown };
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return `page ${i + 1} must be an object`;
    if (typeof p.id !== 'string') return `page ${i + 1} needs an "id" text`;
    if (p.when !== undefined && typeof p.when !== 'string') return `page ${i + 1}: "when" must be text`;
    if (!Array.isArray(p.widgets)) return `page ${i + 1} needs a "widgets" list`;
    for (let j = 0; j < p.widgets.length; j++) {
      const w = p.widgets[j] as { t?: unknown; show?: unknown };
      if (typeof w !== 'object' || w === null || typeof w.t !== 'string' || !KINDS.includes(w.t)) return `page ${i + 1}, widget ${j + 1}: "t" must be one of ${KINDS.join(', ')}`;
      if (w.show !== undefined && typeof w.show !== 'string') return `page ${i + 1}, widget ${j + 1}: "show" must be text`;
    }
  }
  return null;
}
