import type { Action, Config } from '../protocol/codec';
import { PRAYER_NAMES, PRAYER_OFF, widgetName, KEY_NAMES, KNOB_CONTEXT_NAMES, KNOB_MODE_LABELS, KNOB_TURN_LABELS } from '../protocol/ids';
import { describeAction as describe } from '../devices/library';
import { secretSlots } from '../devices/textSlots';

const same = (a: Action, b: Action) => a.type === b.type && a.param === b.param;

/** Human-readable list of differences between two configs (empty = identical). */
export function diffConfigs(a: Config, b: Config): string[] {
  const out: string[] = [];
  const describeAction = (x: Action, cfg: Config) => describe(x, cfg.texts);
  const num = (name: string, x: number, y: number, unit = '') => { if (x !== y) out.push(`${name}: ${x}${unit} -> ${y}${unit}`); };
  num('Hold time', a.holdMs, b.holdMs, ' ms'); num('Swing time', a.swingMs, b.swingMs, ' ms');
  num('AC default temperature', a.acDefaultTemp, b.acDefaultTemp, ' C'); num('AC minimum temperature', a.acMinTemp, b.acMinTemp, ' C');
  num('AC maximum temperature', a.acMaxTemp, b.acMaxTemp, ' C'); num('Display timeout', a.sleepSec, b.sleepSec, ' s'); num('Screen brightness', a.contrast, b.contrast, ''); num('Rotate screen 180°', a.rotate180, b.rotate180, '');
  a.keys.forEach((k, i) => {
    if (!same(k.press, b.keys[i].press)) out.push(`${KEY_NAMES[i]} press: ${describeAction(k.press, a)} -> ${describeAction(b.keys[i].press, b)}`);
    if (!same(k.hold, b.keys[i].hold)) out.push(`${KEY_NAMES[i]} hold: ${describeAction(k.hold, a)} -> ${describeAction(b.keys[i].hold, b)}`);
  });
  a.macros.forEach((m, i) => {
    const bm = b.macros[i];
    const steps = (x: typeof m, cfg: Config) => x.steps.slice(0, x.n).map((s) => describeAction(s, cfg)).join(' then ') || 'empty';
    if (steps(m, a) !== steps(bm, b)) out.push(`Macro ${i}: ${steps(m, a)} -> ${steps(bm, b)}`);
  });
  a.knob.forEach((k, i) => {
    const bk = b.knob[i]; const n = KNOB_CONTEXT_NAMES[i];
    if (k.turn !== bk.turn) out.push(`Knob (${n}) turn: ${KNOB_TURN_LABELS[k.turn]} -> ${KNOB_TURN_LABELS[bk.turn]}`);
    if (k.step !== bk.step) out.push(`Knob (${n}) step: ${k.step} -> ${bk.step}`);
    if (!same(k.push, bk.push)) out.push(`Knob (${n}) push: ${describeAction(k.push, a)} -> ${describeAction(bk.push, b)}`);
  });
  a.widgets.forEach((w, i) => { if (w !== b.widgets[i]) out.push(`Widget slot ${i + 1}: ${widgetName(w)} -> ${widgetName(b.widgets[i])}`); });
  num('Clock 24 hour', a.clock24, b.clock24, ''); num('Clock shows seconds', a.clockSeconds, b.clockSeconds, '');
  const hm = (m: number) => (m === PRAYER_OFF ? 'off' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  a.prayers.forEach((p, i) => { if (p !== b.prayers[i]) out.push(`${PRAYER_NAMES[i]} time: ${hm(p)} -> ${hm(b.prayers[i])}`); });
  if (a.knobMode !== b.knobMode) out.push(`Knob mode: ${KNOB_MODE_LABELS[a.knobMode]} -> ${KNOB_MODE_LABELS[b.knobMode]}`);
  if (!same(a.knobCw, b.knobCw)) out.push(`Knob clockwise: ${describeAction(a.knobCw, a)} -> ${describeAction(b.knobCw, b)}`);
  if (!same(a.knobCcw, b.knobCcw)) out.push(`Knob counter-clockwise: ${describeAction(a.knobCcw, a)} -> ${describeAction(b.knobCcw, b)}`);
  if (!same(a.knobPush, b.knobPush)) out.push(`Knob push (fixed): ${describeAction(a.knobPush, a)} -> ${describeAction(b.knobPush, b)}`);
  const secret = new Set([...secretSlots(a), ...secretSlots(b)]);
  a.texts.forEach((t, i) => { if (t !== b.texts[i]) out.push(secret.has(i) ? `Text ${i + 1}: password changed` : `Text ${i + 1}: "${t}" -> "${b.texts[i]}"`); });
  return out;
}
