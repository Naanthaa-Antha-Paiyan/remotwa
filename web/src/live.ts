// Live view state, derived from the device's `events` notifications. Pure functions so they are easy to test.
import type { DeckEvent } from './protocol/messages';
import { NUM_KEYS } from './protocol/ids';

export interface LiveState {
  down: number[];                 // key ids currently held (key 9 never appears: the knob push has no release event)
  holdFired: number[];            // held keys whose long-press has fired
  lastKey: { id: number; seq: number } | null;   // most recent key press (seq changes on every press)
  knobTotal: number;              // net clicks since connecting (+ clockwise)
  knobLast: { delta: number; at: number } | null;
  knobPushAt: number | null;
  lastIr: { label: string; at: number } | null;
}

export const emptyLive = (): LiveState => ({ down: [], holdFired: [], lastKey: null, knobTotal: 0, knobLast: null, knobPushAt: null, lastIr: null });

const validKey = (k: number) => Number.isInteger(k) && k >= 0 && k < NUM_KEYS;
const without = (a: number[], k: number) => a.filter((x) => x !== k);

export function applyLiveEvent(s: LiveState, e: DeckEvent, now: number): LiveState {
  switch (e.kind) {
    case 'keyDown':
      if (!validKey(e.key)) return s;
      return { ...s, down: [...without(s.down, e.key), e.key], holdFired: without(s.holdFired, e.key), lastKey: { id: e.key, seq: (s.lastKey?.seq ?? 0) + 1 } };
    case 'keyUp':
      if (!validKey(e.key)) return s;
      return { ...s, down: without(s.down, e.key), holdFired: without(s.holdFired, e.key) };
    case 'keyHold':
      if (!validKey(e.key)) return s;
      return { ...s, holdFired: [...without(s.holdFired, e.key), e.key] };
    case 'knob': return { ...s, knobTotal: s.knobTotal + e.delta, knobLast: { delta: e.delta, at: now } };
    case 'knobPush': return { ...s, knobPushAt: now };
    case 'irSent': return { ...s, lastIr: { label: e.label, at: now } };
    default: return s;
  }
}

export const isFresh = (at: number | null | undefined, now: number, ms: number) => at != null && now - at < ms;
