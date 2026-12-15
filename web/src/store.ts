import { create } from 'zustand';
import { DeckClient, type ConnectionStatus } from './ble/DeckClient';
import { diffConfigs } from './config/diff';
import { exportConfigJson, importConfigJson } from './config/json';
import { validateConfig, type Config } from './protocol/codec';
import { Command, RESULT_LABELS } from './protocol/ids';
import type { DeckEvent, DeviceState } from './protocol/messages';
import { applyLiveEvent, emptyLive, type LiveState } from './live';

export const client = new DeckClient();
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __remotwa?: DeckClient }).__remotwa = client;      // handle for debugging and the desktop-side checks
const HISTORY_MAX = 100, COALESCE_MS = 700;      // quick edits of one field (typing a number) become one undo step
let lastEditAt = 0;

interface DeckStore {
  status: ConnectionStatus;
  statusDetail?: string;
  baseline: Config | null;     // what the device has (last read or applied)
  draft: Config | null;        // what the user is editing
  state: DeviceState | null;
  live: LiveState;
  firmware: string | null;
  log: string[];
  error: string | null;
  notice: string | null;
  busy: boolean;
  past: Config[];             // undo history of the draft (key/macro/settings edits)
  future: Config[];
  undo: () => void;
  redo: () => void;
  resetLive: () => void;
  dismiss: () => void;
  connect: () => Promise<void>;
  autoConnect: () => Promise<void>;
  disconnect: () => void;
  refreshConfig: () => Promise<void>;
  edit: (mutate: (c: Config) => void) => void;
  revertDraft: () => void;
  apply: () => Promise<void>;
  resetDevice: () => Promise<void>;
  exportJson: () => string | null;
  importJson: (text: string) => void;
  getVersion: () => Promise<void>;
}

const stamp = () => new Date().toLocaleTimeString();
const describe = (e: DeckEvent): string => {
  switch (e.kind) {
    case 'keyDown': case 'keyUp': case 'keyHold': return `${e.kind} key ${e.key}`;
    case 'knob': return `knob ${e.delta > 0 ? '+' : ''}${e.delta}`;
    case 'knobPush': return 'knob push';
    case 'irSent': return `IR sent: ${e.label}`;
    case 'configResult': return `config write result: ${RESULT_LABELS[e.code] ?? e.code} (version ${e.version})`;
    case 'commandAck': return `command ${e.op} ack status ${e.status}`;
    case 'version': return `firmware ${e.text}`;
    case 'displayResult': return `display write result: ${RESULT_LABELS[e.code] ?? e.code}`;
    case 'capture': return `screen capture part ${e.index + 1}/${e.total}`;
    default: return `unknown event ${e.bytes.join(' ')}`;
  }
};

export const useDeck = create<DeckStore>((set, get) => {
  const addLog = (line: string) => set((s) => ({ log: [`${stamp()}  ${line}`, ...s.log].slice(0, 80) }));
  const fail = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); set({ error: m, notice: null }); addLog(`error: ${m}`); };

  client.onStatus((status, detail) => {
    set({ status, statusDetail: detail });
    if (status === 'connected') {
      void get().refreshConfig();
      // Straight after connecting: ask for the version, then send this computer's time. One after the other (not both at once) so neither is lost.
      void (async () => {
        await client.command(Command.Version).catch(() => undefined);
        for (let attempt = 0; attempt < 2 && get().status === 'connected'; attempt++) {
          try { const s = await client.setClock(); addLog(s === 0 ? 'clock set from this computer' : s === 0xff ? 'clock not set (older firmware)' : `clock not set (status ${s})`); return; }
          catch { if (attempt === 1) addLog('clock not set (no answer)'); }
        }
      })();
    }
    if (status !== 'connected') set({ live: emptyLive() });     // a key held while the link dropped must not stay lit
    if (status === 'disconnected') set({ state: null, firmware: null });
  });
  client.onState((state) => set({ state }));
  client.onEvent((e) => {
    if (e.kind !== 'keyUp' && e.kind !== 'keyDown') addLog(describe(e));   // key down/up are shown live instead of flooding the log
    if (e.kind === 'version') set({ firmware: e.text });
    set((s) => ({ live: applyLiveEvent(s.live, e, Date.now()) }));
  });

  return {
    status: 'disconnected', baseline: null, draft: null, state: null, live: emptyLive(), firmware: null, log: [], error: null, notice: null, busy: false, past: [], future: [],
    undo: () => set((s) => { if (!s.draft || !s.past.length) return s; lastEditAt = 0; return { draft: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [...s.future, s.draft], notice: null }; }),
    redo: () => set((s) => { if (!s.draft || !s.future.length) return s; lastEditAt = 0; return { draft: s.future[s.future.length - 1], future: s.future.slice(0, -1), past: [...s.past, s.draft], notice: null }; }),
    resetLive: () => set({ live: emptyLive() }),
    dismiss: () => set({ error: null, notice: null }),
    connect: async () => { set({ error: null }); try { await client.connect(); } catch (e) { fail(e); } },
    autoConnect: async () => {
      if (!(await client.autoConnect()) && client.autoConnectNote) { addLog('auto-connect: ' + client.autoConnectNote); set({ statusDetail: 'Automatic reconnect: ' + client.autoConnectNote }); }
    },
    disconnect: () => client.disconnect(),
    refreshConfig: async () => {
      try {
        const cfg = await client.readConfig();
        set({ baseline: cfg, draft: structuredClone(cfg), past: [], future: [], state: await client.readState(), error: null });
        addLog('config read OK');
      } catch (e) { fail(e); }
    },
    edit: (mutate) => set((s) => {
      if (!s.draft) return s; const d = structuredClone(s.draft); mutate(d);
      const now = Date.now(); const merge = now - lastEditAt < COALESCE_MS && s.past.length > 0; lastEditAt = now;
      return { draft: d, notice: null, future: [], past: merge ? s.past : [...s.past, s.draft].slice(-HISTORY_MAX) };
    }),
    revertDraft: () => set((s) => ({ draft: s.baseline ? structuredClone(s.baseline) : null, past: s.draft && s.baseline ? [...s.past, s.draft].slice(-HISTORY_MAX) : s.past, future: [], notice: 'Changes discarded. Undo brings them back.', error: null })),
    // Apply = write the draft (device uses it immediately) and then save it so it survives power-off.
    apply: async () => {
      const { draft, baseline } = get();
      if (!draft || !baseline) return;
      const problem = validateConfig(draft);
      if (problem) { fail(new Error(problem)); return; }
      set({ busy: true, error: null, notice: null });
      try {
        const next: Config = { ...structuredClone(draft), version: (baseline.version + 1) & 0xff };
        const code = await client.writeConfig(next);
        if (code !== 0) throw new Error(`device rejected the config: ${RESULT_LABELS[code] ?? code}`);
        const status = await client.command(Command.Save);
        if (status !== 0) throw new Error('config applied but saving to flash failed');
        set({ baseline: next, draft: structuredClone(next), past: [], future: [], notice: 'Applied and saved on the device' });
        addLog('applied + saved');
      } catch (e) { fail(e); }
      finally { set({ busy: false }); }
    },
    resetDevice: async () => {
      set({ busy: true, error: null, notice: null });
      try {
        const status = await client.command(Command.ResetDefaults);
        if (status !== 0) throw new Error('reset failed');
        await get().refreshConfig();
        set({ notice: 'Device reset to default configuration' });
      } catch (e) { fail(e); }
      finally { set({ busy: false }); }
    },
    exportJson: () => { const d = get().draft; return d ? exportConfigJson(d) : null; },
    importJson: (text) => {
      try { const cfg = importConfigJson(text); set((s) => ({ past: s.draft ? [...s.past, s.draft].slice(-HISTORY_MAX) : s.past, future: [] })); set({ draft: cfg, error: null, notice: 'Imported into the editor. Review the changes, then apply.' }); }
      catch (e) { fail(e); }
    },
    getVersion: async () => { try { await client.command(Command.Version); } catch (e) { fail(e); } },
  };
});

export const draftDiff = (baseline: Config | null, draft: Config | null): string[] => (baseline && draft ? diffConfigs(baseline, draft) : []);
