// Scene model (what the editors edit) + validation + compiler to the binary display program + reference decoder/renderer.
import { compileExpr, ExprError, makePool, runBytecode, asText, asNumber, isTruthy, type VarValues } from './expr';
import { Flag, VARS, FONTS, FORMAT, ICON_NAMES, LIMITS, MAGIC, WidgetType, type FontName, type IconName } from './ops';
import { crc16 } from '../protocol/codec';

export interface Problem { path: string; message: string }
interface Common { show?: string; invert?: boolean }
export type Widget =
  | (Common & { t: 'text'; x: number; y: number; font: FontName; align?: 'left' | 'center' | 'right'; text: string })
  | (Common & { t: 'bar'; x: number; y: number; w: number; h: number; value: string; nub?: boolean; r?: number })
  | (Common & { t: 'rect'; x: number; y: number; w: number; h: number; fill?: boolean; r?: number })
  | (Common & { t: 'line'; x1: number; y1: number; x2: number; y2: number })
  | (Common & { t: 'icon'; x: number; y: number; name: IconName })
  | (Common & { t: 'bitmap'; x: number; y: number; w: number; h: number; data: string });
export interface Page { id: string; when: string; widgets: Widget[] }
export interface Scene { v: 1; pages: Page[] }
export interface Budget { bytes: number; pages: number; widgets: number; maxWidgetsInPage: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------- text templates: literal text with {expression} parts; {{ and }} are literal braces ----------
export type TemplatePart = { lit: string } | { expr: string };
export function parseTemplate(s: string): TemplatePart[] {
  const parts: TemplatePart[] = []; let lit = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{' && s[i + 1] === '{') { lit += '{'; i++; }
    else if (c === '}' && s[i + 1] === '}') { lit += '}'; i++; }
    else if (c === '{') {
      let depth = 0, j = i + 1, inQ = '';
      for (; j < s.length; j++) {                       // find the closing brace (braces inside quotes do not count)
        const d = s[j];
        if (inQ) { if (d === inQ) inQ = ''; continue; }
        if (d === "'" || d === '"') { inQ = d; continue; }
        if (d === '}') break;
        if (d === '{') depth++;
      }
      if (j >= s.length || depth) throw new ExprError('a "{" is never closed with "}" (use {{ for a literal brace)', i);
      if (lit) { parts.push({ lit }); lit = ''; }
      parts.push({ expr: s.slice(i + 1, j) }); i = j;
    } else if (c === '}') throw new ExprError('a "}" has no matching "{" (use }} for a literal brace)', i);
    else lit += c;
  }
  if (lit) parts.push({ lit });
  return parts;
}
export function templateLiteralChars(parts: TemplatePart[]): number { return parts.reduce((n, p) => n + ('lit' in p ? p.lit.length : 0), 0); }

// ---------- validation + compile ----------
export function validateAndCompile(raw: unknown): { scene?: Scene; bytes?: Uint8Array; problems: Problem[]; budget: Budget } {
  const problems: Problem[] = [];
  const bad = (path: string, message: string) => { problems.push({ path, message }); };
  const budget: Budget = { bytes: 0, pages: 0, widgets: 0, maxWidgetsInPage: 0 };
  if (!isObj(raw)) { bad('', 'the scene must be a JSON object'); return { problems, budget }; }
  if (raw.v !== 1) bad('v', 'only scene format 1 is supported ("v": 1)');
  if (!Array.isArray(raw.pages) || raw.pages.length < 1) { bad('pages', 'there must be at least one page'); return { problems, budget }; }
  if (raw.pages.length > LIMITS.pages) bad('pages', `too many pages (${raw.pages.length}, max ${LIMITS.pages})`);
  budget.pages = raw.pages.length;

  const pool = makePool(); const pageBytes: number[][] = []; const ids = new Set<string>(); const scenePages: Page[] = [];
  const poolAdd = (s: string, path: string): number => { const i = pool.add(s); if (i >= LIMITS.strings) bad(path, 'too many different texts in the scene'); if (s.length > LIMITS.stringLen) bad(path, `text "${s.slice(0, 12)}…" is too long (max ${LIMITS.stringLen})`); return i; };
  const expr = (src: unknown, path: string, required: boolean): number[] | null => {
    if (src === undefined || src === null || src === '') { if (required) bad(path, 'this expression is empty'); return null; }
    if (typeof src !== 'string') { bad(path, 'must be text'); return null; }
    try { return compileExpr(src, { add: (s) => poolAdd(s, path) }); } catch (e) { bad(path, e instanceof ExprError ? `${e.message}${e.col ? ` (at character ${e.col + 1})` : ''}` : String(e)); return null; }
  };
  const num = (o: Record<string, unknown>, k: string, path: string, lo: number, hi: number): number => {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isInteger(v)) { bad(`${path}.${k}`, 'must be a whole number'); return 0; }
    if (v < lo || v > hi) { bad(`${path}.${k}`, `must be ${lo} to ${hi}`); return 0; }
    return v;
  };

  raw.pages.forEach((p: unknown, pi: number) => {
    const pp = `pages[${pi}]`;
    if (!isObj(p)) { bad(pp, 'a page must be an object'); return; }
    const id = typeof p.id === 'string' ? p.id : '';
    if (!id || id.length > 16) bad(`${pp}.id`, 'a page needs an id of 1 to 16 characters');
    else if (ids.has(id)) bad(`${pp}.id`, `the page id "${id}" is used twice`);
    ids.add(id);
    const when = p.when === undefined ? '1' : p.when;
    const whenCode = expr(when, `${pp}.when`, true);
    if (!Array.isArray(p.widgets)) { bad(`${pp}.widgets`, 'must be a list'); return; }
    if (p.widgets.length > LIMITS.widgetsPerPage) bad(`${pp}.widgets`, `too many widgets on this page (${p.widgets.length}, max ${LIMITS.widgetsPerPage})`);
    budget.widgets += p.widgets.length; budget.maxWidgetsInPage = Math.max(budget.maxWidgetsInPage, p.widgets.length);
    const out: number[] = [p.widgets.length & 0xff, ...(whenCode ? [whenCode.length, ...whenCode] : [0])];
    const widgets: Widget[] = [];
    p.widgets.forEach((w: unknown, wi: number) => {
      const wp = `${pp}.widgets[${wi}]`;
      if (!isObj(w) || typeof w.t !== 'string') { bad(wp, 'a widget needs a "t" (text, bar, rect, line, icon or bitmap)'); return; }
      let flags = w.invert === true ? Flag.Invert : 0;
      const showCode = expr(w.show, `${wp}.show`, false);
      const head = (type: number) => [type, 0 /* flags patched below */, ...(showCode ? [showCode.length, ...showCode] : [0])];
      let b: number[] = [];
      switch (w.t) {
        case 'text': {
          if (typeof w.text !== 'string') { bad(`${wp}.text`, 'must be text'); return; }
          const x = num(w, 'x', wp, 0, 255), y = num(w, 'y', wp, 0, 255);
          const font = FONTS.indexOf(w.font as FontName); if (font < 0) bad(`${wp}.font`, `unknown font "${String(w.font)}" (use ${FONTS.join(', ')})`);
          if (w.align === 'center') flags |= Flag.AlignCenter; else if (w.align === 'right') flags |= Flag.AlignRight; else if (w.align !== undefined && w.align !== 'left') bad(`${wp}.align`, 'use left, center or right');
          let parts: TemplatePart[] = [];
          try { parts = parseTemplate(w.text); } catch (e) { bad(`${wp}.text`, e instanceof ExprError ? e.message : String(e)); return; }
          if (templateLiteralChars(parts) > LIMITS.textChars) bad(`${wp}.text`, `the fixed text is ${templateLiteralChars(parts) - LIMITS.textChars} characters too long (max ${LIMITS.textChars})`);
          if (parts.length > 15) bad(`${wp}.text`, 'too many {values} in one text');
          b = [...head(WidgetType.Text), x, y, Math.max(0, font), parts.length];
          for (const part of parts) {
            if ('lit' in part) b.push(0, poolAdd(part.lit, `${wp}.text`));
            else { const c = expr(part.expr, `${wp}.text`, true); if (c) b.push(1, c.length, ...c); }
          }
          break;
        }
        case 'bar': {
          const x = num(w, 'x', wp, 0, 255), y = num(w, 'y', wp, 0, 255), ww = num(w, 'w', wp, 1, 255), h = num(w, 'h', wp, 1, 255);
          const r = w.r === undefined ? 0 : num(w, 'r', wp, 0, 63);
          if (w.nub === true) flags |= Flag.Nub;
          if (r > 0) flags |= Flag.Round;
          const c = expr(w.value, `${wp}.value`, true);
          b = [...head(WidgetType.Bar), x, y, ww, h, ...(r > 0 ? [r] : []), ...(c ? [c.length, ...c] : [0])];
          break;
        }
        case 'rect': {
          const x = num(w, 'x', wp, 0, 255), y = num(w, 'y', wp, 0, 255), ww = num(w, 'w', wp, 1, 255), h = num(w, 'h', wp, 1, 255);
          const r = w.r === undefined ? 0 : num(w, 'r', wp, 0, 63);
          if (w.fill === true) flags |= Flag.Fill;
          if (r > 0) flags |= Flag.Round;
          b = [...head(WidgetType.Rect), x, y, ww, h, ...(r > 0 ? [r] : [])]; break;
        }
        case 'line': b = [...head(WidgetType.Line), num(w, 'x1', wp, 0, 255), num(w, 'y1', wp, 0, 255), num(w, 'x2', wp, 0, 255), num(w, 'y2', wp, 0, 255)]; break;
        case 'icon': {
          const icon = ICON_NAMES.indexOf(w.name as IconName); if (icon < 0) bad(`${wp}.name`, `unknown icon "${String(w.name)}" (use ${ICON_NAMES.join(', ')})`);
          b = [...head(WidgetType.Icon), num(w, 'x', wp, 0, 255), num(w, 'y', wp, 0, 255), Math.max(0, icon)]; break;
        }
        case 'bitmap': {
          const x = num(w, 'x', wp, 0, 255), y = num(w, 'y', wp, 0, 255), ww = num(w, 'w', wp, 1, 128), h = num(w, 'h', wp, 1, 64);
          let data: number[] = [];
          try { data = Array.from(atob(String(w.data ?? '')), (c) => c.charCodeAt(0)); } catch { bad(`${wp}.data`, 'the image data is not valid base64'); }
          const want = Math.ceil(ww / 8) * h;
          if (data.length !== want) bad(`${wp}.data`, `image data is ${data.length} bytes but ${ww}x${h} needs ${want}`);
          b = [...head(WidgetType.Bitmap), x, y, ww, h, ...data]; break;
        }
        default: bad(`${wp}.t`, `unknown widget type "${w.t}"`); return;
      }
      b[1] = flags & 0xff; out.push(...b); widgets.push(w as unknown as Widget);
    });
    pageBytes.push(out);
    scenePages.push({ id, when: String(when), widgets });
  });

  if (problems.length) return { problems, budget };
  const body: number[] = [MAGIC, FORMAT, pageBytes.length, pool.items.length];
  for (const s of pool.items) { const enc = Array.from(s, (c) => c.charCodeAt(0) & 0xff); body.push(enc.length, ...enc); }
  for (const pg of pageBytes) body.push(...pg);
  const bytes = new Uint8Array(body.length + 2); bytes.set(body);
  const c = crc16(bytes.subarray(0, body.length)); bytes[body.length] = c & 0xff; bytes[body.length + 1] = c >> 8;
  budget.bytes = bytes.length;
  if (bytes.length > LIMITS.bytes) { bad('', `the scene is ${bytes.length - LIMITS.bytes} bytes too big (${bytes.length} of ${LIMITS.bytes})`); return { problems, budget }; }
  return { scene: { v: 1, pages: scenePages }, bytes, problems, budget };
}

// ---------- reference decoder + renderer (mirrors the firmware validator/renderer; used by tests and the editor preview) ----------
export class ProgramError extends Error { constructor(public code: number, message: string) { super(message); } }
export interface DecodedWidget { type: number; flags: number; show: number[] | null; [k: string]: unknown }
export interface Program { strings: string[]; pages: Array<{ when: number[]; widgets: DecodedWidget[] }> }

export function decodeProgram(b: Uint8Array): Program {
  if (b.length < 6 || b.length > LIMITS.bytes) throw new ProgramError(b.length > LIMITS.bytes ? 3 : 6, 'wrong length');
  if (crc16(b.subarray(0, b.length - 2)) !== (b[b.length - 2] | (b[b.length - 1] << 8))) throw new ProgramError(1, 'CRC mismatch');
  if (b[0] !== MAGIC || b[1] !== FORMAT) throw new ProgramError(5, 'not a display program of this format');
  const end = b.length - 2; let i = 4;
  const need = (n: number) => { if (i + n > end) throw new ProgramError(4, 'program is cut short'); };
  const u8 = () => { need(1); return b[i++]; };
  const nPages = b[2], nStr = b[3];
  if (nPages < 1 || nPages > LIMITS.pages || nStr > LIMITS.strings) throw new ProgramError(4, 'too many pages or texts');
  const strings: string[] = [];
  for (let s = 0; s < nStr; s++) { const n = u8(); need(n); strings.push(String.fromCharCode(...b.subarray(i, i + n))); i += n; }
  const code = (): number[] => { const n = u8(); need(n); const c = Array.from(b.subarray(i, i + n)); i += n; try { if (stackDepth(c, strings.length) > LIMITS.stack) throw new ExprError('expression is too deeply nested'); } catch (e) { throw new ProgramError(4, (e as Error).message); } return c; };
  const pages: Program['pages'] = [];
  for (let p = 0; p < nPages; p++) {
    const nW = u8(); if (nW > LIMITS.widgetsPerPage) throw new ProgramError(4, 'too many widgets');
    const whenLen = b[i]; const when = whenLen ? code() : (u8(), [0x01, 1, 0]);
    const widgets: DecodedWidget[] = [];
    for (let w = 0; w < nW; w++) {
      const type = u8(), flags = u8(); const sl = b[i]; const show = sl ? code() : (u8(), null);
      const d: DecodedWidget = { type, flags, show };
      switch (type) {
        case WidgetType.Text: {
          d.x = u8(); d.y = u8(); d.font = u8(); const np = u8(); if (d.font as number >= FONTS.length || np > 15) throw new ProgramError(4, 'bad text widget');
          d.parts = [] as Array<{ lit: number } | { code: number[] }>;
          for (let k = 0; k < np; k++) { const kind = u8(); if (kind === 0) { const si = u8(); if (si >= nStr) throw new ProgramError(4, 'bad text index'); (d.parts as unknown[]).push({ lit: si }); } else if (kind === 1) (d.parts as unknown[]).push({ code: code() }); else throw new ProgramError(4, 'bad text part'); }
          break;
        }
        case WidgetType.Bar: d.x = u8(); d.y = u8(); d.w = u8(); d.h = u8(); if (flags & Flag.Round) d.r = u8(); d.value = code(); break;
        case WidgetType.Rect: d.x = u8(); d.y = u8(); d.w = u8(); d.h = u8(); if (flags & Flag.Round) d.r = u8(); break;
        case WidgetType.Line: d.x1 = u8(); d.y1 = u8(); d.x2 = u8(); d.y2 = u8(); break;
        case WidgetType.Icon: d.x = u8(); d.y = u8(); d.icon = u8(); if ((d.icon as number) >= ICON_NAMES.length) throw new ProgramError(4, 'bad icon'); break;
        case WidgetType.Bitmap: {
          d.x = u8(); d.y = u8(); d.w = u8(); d.h = u8();
          if ((d.w as number) < 1 || (d.w as number) > 128 || (d.h as number) < 1 || (d.h as number) > 64) throw new ProgramError(4, 'bad bitmap size');
          const n = Math.ceil((d.w as number) / 8) * (d.h as number); need(n); d.data = Array.from(b.subarray(i, i + n)); i += n; break;
        }
        default: throw new ProgramError(4, `unknown widget type ${type}`);
      }
      widgets.push(d);
    }
    pages.push({ when, widgets });
  }
  if (i !== end) throw new ProgramError(6, 'extra bytes after the last page');
  return { strings, pages };
}
import { stackDepth as stackDepthRaw } from './expr';
function stackDepth(c: number[], nStr: number): number {
  const depth = stackDepthRaw(c);
  for (let i = 0; i < c.length;) { const op = c[i]; if (op === 0x01) i += 3; else if (op === 0x02) { if (c[i + 1] >= nStr) throw new ExprError('bad text index'); i += 2; } else if (op === 0x03) { if (c[i + 1] >= VARS.length) throw new ExprError('bad variable'); i += 2; } else i++; }
  return depth;
}

export type DrawOp =
  | { op: 'text'; x: number; y: number; font: FontName; align: 'left' | 'center' | 'right'; invert: boolean; text: string }
  | { op: 'bar'; x: number; y: number; w: number; h: number; r?: number; pct: number; nub: boolean; invert: boolean }
  | { op: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill: boolean; invert: boolean }
  | { op: 'line'; x1: number; y1: number; x2: number; y2: number; invert: boolean }
  | { op: 'icon'; x: number; y: number; name: IconName; invert: boolean }
  | { op: 'bitmap'; x: number; y: number; w: number; h: number; data: number[]; invert: boolean };

/** Draw ops for one page, aligned with its widgets (null where a widget is hidden by its `show` condition). Ignores the page's own `when`. */
export function renderPageOps(p: Program, pi: number, vars: VarValues): Array<DrawOp | null> {
  const code = (c: number[]) => runBytecode(c, p.strings, vars);
  const out: Array<DrawOp | null> = [];
  for (const w of p.pages[pi].widgets) {
    if (w.show && !isTruthy(code(w.show))) { out.push(null); continue; }
    const invert = (w.flags & Flag.Invert) !== 0;
    switch (w.type) {
      case WidgetType.Text: {
        let text = '';
        for (const part of w.parts as Array<{ lit: number } | { code: number[] }>) text += 'lit' in part ? p.strings[part.lit] : asText(code(part.code));
        const a = w.flags & Flag.AlignMask;
        text = text.slice(0, 255);
        out.push({ op: 'text', x: w.x as number, y: w.y as number, font: FONTS[w.font as number], align: a === Flag.AlignCenter ? 'center' : a === Flag.AlignRight ? 'right' : 'left', invert, text });
        break;
      }
      case WidgetType.Bar: out.push({ op: 'bar', x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, ...(w.r ? { r: w.r as number } : {}), pct: Math.max(0, Math.min(100, asNumber(code(w.value as number[])))), nub: (w.flags & Flag.Nub) !== 0, invert }); break;
      case WidgetType.Rect: out.push({ op: 'rect', x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, ...(w.r ? { r: w.r as number } : {}), fill: (w.flags & Flag.Fill) !== 0, invert }); break;
      case WidgetType.Line: out.push({ op: 'line', x1: w.x1 as number, y1: w.y1 as number, x2: w.x2 as number, y2: w.y2 as number, invert }); break;
      case WidgetType.Icon: out.push({ op: 'icon', x: w.x as number, y: w.y as number, name: ICON_NAMES[w.icon as number], invert }); break;
      case WidgetType.Bitmap: out.push({ op: 'bitmap', x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, data: w.data as number[], invert }); break;
    }
  }
  return out;
}

/** Which page is shown, and its draw list, for the given variable values (first page whose `when` is true wins). */
export function renderProgram(p: Program, vars: VarValues): { page: number; ops: DrawOp[] } {
  const pi = p.pages.findIndex((pg) => isTruthy(runBytecode(pg.when, p.strings, vars)));
  if (pi < 0) return { page: -1, ops: [] };
  return { page: pi, ops: renderPageOps(p, pi, vars).filter((o): o is DrawOp => o !== null) };
}
