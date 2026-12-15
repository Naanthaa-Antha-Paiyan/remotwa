import { describe, expect, it } from 'vitest';
import { applyLiveEvent, emptyLive, isFresh } from './live';

describe('live state', () => {
  it('tracks key down, hold and up', () => {
    let s = emptyLive();
    s = applyLiveEvent(s, { kind: 'keyDown', key: 4 }, 1);
    expect(s.down).toEqual([4]); expect(s.lastKey).toEqual({ id: 4, seq: 1 });
    s = applyLiveEvent(s, { kind: 'keyHold', key: 4 }, 2);
    expect(s.holdFired).toEqual([4]);
    s = applyLiveEvent(s, { kind: 'keyUp', key: 4 }, 3);
    expect(s.down).toEqual([]); expect(s.holdFired).toEqual([]);
  });
  it('supports several keys held at once and a repeated press of the same key', () => {
    let s = emptyLive();
    s = applyLiveEvent(s, { kind: 'keyDown', key: 0 }, 1);
    s = applyLiveEvent(s, { kind: 'keyDown', key: 8 }, 2);
    expect(s.down.sort()).toEqual([0, 8]);
    s = applyLiveEvent(s, { kind: 'keyDown', key: 8 }, 3);            // duplicate down (lost up event)
    expect(s.down.filter((k) => k === 8)).toHaveLength(1); expect(s.lastKey!.seq).toBe(3);
  });
  it('ignores out-of-range keys and a key-up for a key never pressed', () => {
    let s = emptyLive();
    expect(applyLiveEvent(s, { kind: 'keyDown', key: 99 }, 1)).toBe(s);
    expect(applyLiveEvent(s, { kind: 'keyDown', key: -1 }, 1)).toBe(s);
    s = applyLiveEvent(s, { kind: 'keyUp', key: 3 }, 1);
    expect(s.down).toEqual([]);
  });
  it('accumulates knob clicks in both directions and records pushes and IR', () => {
    let s = emptyLive();
    s = applyLiveEvent(s, { kind: 'knob', delta: 1 }, 10);
    s = applyLiveEvent(s, { kind: 'knob', delta: 1 }, 11);
    s = applyLiveEvent(s, { kind: 'knob', delta: -1 }, 12);
    expect(s.knobTotal).toBe(1); expect(s.knobLast).toEqual({ delta: -1, at: 12 });
    s = applyLiveEvent(s, { kind: 'knobPush' }, 20);
    expect(s.knobPushAt).toBe(20);
    s = applyLiveEvent(s, { kind: 'irSent', label: 'fan ON' }, 30);
    expect(s.lastIr).toEqual({ label: 'fan ON', at: 30 });
  });
  it('ignores events it does not use and never mutates the old state', () => {
    const s = emptyLive(); const before = JSON.stringify(s);
    expect(applyLiveEvent(s, { kind: 'version', text: '0.2.0' }, 1)).toBe(s);
    applyLiveEvent(s, { kind: 'keyDown', key: 1 }, 1);
    expect(JSON.stringify(s)).toBe(before);
  });
  it('freshness window', () => {
    expect(isFresh(100, 150, 100)).toBe(true); expect(isFresh(100, 250, 100)).toBe(false);
    expect(isFresh(null, 0, 100)).toBe(false); expect(isFresh(undefined, 0, 100)).toBe(false);
  });
});
