// The board stores the text of Open app / Type text actions in a table of NUM_TEXTS text slots; an action points at a slot.
// The editor hides this: every text action gets its own slot automatically.
import type { Action, Config } from '../protocol/codec';
import { ActionType, KEY_NAMES, KNOB_CONTEXT_NAMES, NUM_TEXTS } from '../protocol/ids';

export const isTextAction = (t: number) => t === ActionType.OpenApp || t === ActionType.TypeText || t === ActionType.TypeSecret || t === ActionType.ShowMessage;

/** Every action in a config: keys, macro steps, knob push and the knob override actions. */
function allActions(c: Config): Action[] {
  return [
    ...c.keys.flatMap((k) => [k.press, k.hold]),
    ...c.macros.flatMap((m) => m.steps.slice(0, m.n)),
    ...c.knob.map((k) => k.push), c.knobCw, c.knobCcw, c.knobPush,
  ];
}
/** Text slots that hold a password (used by a "Type password" action). Their text is never shown in logs, diffs or exported files. */
export function secretSlots(c: Config): Set<number> { return new Set(allActions(c).filter((a) => a.type === ActionType.TypeSecret).map((a) => a.param)); }
/** The text table with every password blanked (for exports). */
export const textsWithoutSecrets = (c: Config): string[] => { const s = secretSlots(c); return c.texts.map((t, i) => (s.has(i) ? '' : t)); };
/** Slot an action points at. Show message packs (seconds << 8) | slot, the others use the whole param. */
export const slotOf = (a: { type: number; param: number }) => (a.type === ActionType.ShowMessage ? a.param & 0xff : a.param);
export const withSlot = (a: { type: number; param: number }, slot: number) => (a.type === ActionType.ShowMessage ? (a.param & 0xff00) | slot : slot);
const isText = isTextAction;

/** Every place that uses a text slot: [slot, where]. */
export function textSlotUses(c: Config): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  c.keys.forEach((k, i) => {
    if (isText(k.press.type)) out.push([slotOf(k.press), `${KEY_NAMES[i]} press`]);
    if (isText(k.hold.type)) out.push([slotOf(k.hold), `${KEY_NAMES[i]} hold`]);
  });
  c.macros.forEach((m, i) => m.steps.slice(0, m.n).forEach((s, j) => { if (isText(s.type)) out.push([slotOf(s), `Macro ${i} step ${j + 1}`]); }));
  c.knob.forEach((k, i) => { if (isText(k.push.type)) out.push([slotOf(k.push), `Knob (${KNOB_CONTEXT_NAMES[i]}) push`]); });
  return out;
}

/** First text slot nobody uses yet, or -1 when all are taken. */
export function freeTextSlot(c: Config): number {
  const used = new Set(textSlotUses(c).map(([s]) => s));
  for (let i = 0; i < NUM_TEXTS; i++) if (!used.has(i)) return i;
  return -1;
}

export const textSlotsUsed = (c: Config) => new Set(textSlotUses(c).map(([s]) => s)).size;
