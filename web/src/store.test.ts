import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client, draftDiff, useDeck } from './store';
import { decodeConfig, fromHex } from './protocol/codec';
import { exportConfigJson } from './config/json';
import { ActionType } from './protocol/ids';

const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';
const cfg = () => decodeConfig(fromHex(GOLDEN));

beforeEach(() => {
  vi.restoreAllMocks();
  useDeck.setState({ baseline: cfg(), draft: cfg(), error: null, notice: null, busy: false, log: [] });
});

describe('editing', () => {
  it('edits the draft without touching the baseline', () => {
    useDeck.getState().edit((d) => { d.keys[0].press = { type: ActionType.FanPower, param: 0 }; });
    const s = useDeck.getState();
    expect(s.draft!.keys[0].press.type).toBe(ActionType.FanPower);
    expect(s.baseline!.keys[0].press.type).toBe(ActionType.None);
    expect(draftDiff(s.baseline, s.draft)).toHaveLength(1);
  });
  it('revert restores the baseline', () => {
    useDeck.getState().edit((d) => { d.holdMs = 1500; });
    useDeck.getState().revertDraft();
    expect(useDeck.getState().draft).toEqual(useDeck.getState().baseline);
  });
});

describe('apply', () => {
  it('writes, saves, bumps the version and updates the baseline', async () => {
    const write = vi.spyOn(client, 'writeConfig').mockResolvedValue(0);
    const cmd = vi.spyOn(client, 'command').mockResolvedValue(0);
    useDeck.getState().edit((d) => { d.holdMs = 1000; });
    await useDeck.getState().apply();
    const s = useDeck.getState();
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0]).toMatchObject({ holdMs: 1000, version: 2 });
    expect(cmd).toHaveBeenCalledWith(1);
    expect(s.baseline!.holdMs).toBe(1000); expect(s.baseline!.version).toBe(2);
    expect(s.error).toBeNull(); expect(s.notice).toMatch(/saved/); expect(s.busy).toBe(false);
  });
  it('keeps the draft and shows the reason when the device rejects the config', async () => {
    vi.spyOn(client, 'writeConfig').mockResolvedValue(4);
    const cmd = vi.spyOn(client, 'command').mockResolvedValue(0);
    useDeck.getState().edit((d) => { d.holdMs = 1000; });
    await useDeck.getState().apply();
    const s = useDeck.getState();
    expect(cmd).not.toHaveBeenCalled();
    expect(s.error).toMatch(/invalid value/);
    expect(s.draft!.holdMs).toBe(1000); expect(s.baseline!.holdMs).toBe(800); expect(s.busy).toBe(false);
  });
  it('reports a failed flash save and does not claim success', async () => {
    vi.spyOn(client, 'writeConfig').mockResolvedValue(0);
    vi.spyOn(client, 'command').mockResolvedValue(1);
    useDeck.getState().edit((d) => { d.holdMs = 1000; });
    await useDeck.getState().apply();
    const s = useDeck.getState();
    expect(s.error).toMatch(/saving to flash failed/); expect(s.notice).toBeNull(); expect(s.baseline!.holdMs).toBe(800);
  });
  it('does not send an invalid draft', async () => {
    const write = vi.spyOn(client, 'writeConfig').mockResolvedValue(0);
    useDeck.getState().edit((d) => { d.holdMs = 5; });
    await useDeck.getState().apply();
    expect(write).not.toHaveBeenCalled();
    expect(useDeck.getState().error).toMatch(/hold/);
  });
  it('surfaces a timeout from the device', async () => {
    vi.spyOn(client, 'writeConfig').mockRejectedValue(new Error('timed out waiting for the device'));
    useDeck.getState().edit((d) => { d.holdMs = 1000; });
    await useDeck.getState().apply();
    expect(useDeck.getState().error).toMatch(/timed out/); expect(useDeck.getState().busy).toBe(false);
  });
});

describe('import/export', () => {
  it('export then import restores an edited draft', () => {
    useDeck.getState().edit((d) => { d.sleepSec = 90; });
    const json = useDeck.getState().exportJson()!;
    useDeck.getState().revertDraft();
    useDeck.getState().importJson(json);
    expect(useDeck.getState().draft!.sleepSec).toBe(90);
    expect(useDeck.getState().baseline!.sleepSec).toBe(30);   // import never touches the device baseline
  });
  it('a bad file leaves the draft untouched and shows an error', () => {
    useDeck.getState().importJson('{"nope":1}');
    expect(useDeck.getState().error).toMatch(/remotwa/);
    expect(useDeck.getState().draft).toEqual(cfg());
  });
  it('importing a config file with an invalid value is refused', () => {
    const o = JSON.parse(exportConfigJson(cfg())); o.config.acMaxTemp = 40;
    useDeck.getState().importJson(JSON.stringify(o));
    expect(useDeck.getState().error).toMatch(/temperature/);
  });
});

describe('live events', () => {
  it('lights keys from device events and clears them when the link drops', async () => {
    const { client: c } = await import('./store');
    const emit = (e: any) => (c as any).eventListeners.forEach((f: any) => f(e));
    useDeck.getState().resetLive();
    emit({ kind: 'keyDown', key: 5 });
    expect(useDeck.getState().live.down).toEqual([5]);
    emit({ kind: 'knob', delta: -1 });
    expect(useDeck.getState().live.knobTotal).toBe(-1);
    (c as any).statusListeners.forEach((f: any) => f('disconnected'));
    expect(useDeck.getState().live.down).toEqual([]);
    expect(useDeck.getState().live.knobTotal).toBe(0);
  });
  it('does not flood the log with key down/up events', async () => {
    const { client: c } = await import('./store');
    useDeck.setState({ log: [] });
    const emit = (e: any) => (c as any).eventListeners.forEach((f: any) => f(e));
    emit({ kind: 'keyDown', key: 1 }); emit({ kind: 'keyUp', key: 1 }); emit({ kind: 'irSent', label: 'fan ON' });
    expect(useDeck.getState().log).toHaveLength(1);
  });
});
