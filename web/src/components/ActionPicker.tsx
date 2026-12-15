import { useState } from 'react';
import type { Action } from '../protocol/codec';
import { ActionType, NUM_TEXTS, WIDGETS } from '../protocol/ids';
import { DEVICE_LIBRARY, MACRO_DEVICE, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE, defaultParam, findCommand } from '../devices/library';
import { KEY_GROUPS, MOD_LABELS, TEXT_MAX, comboKey, comboMod, comboParam, textProblem } from '../devices/keyboard';
import { useDeck } from '../store';
import { SearchSelect, type Group } from './SearchSelect';
import { freeTextSlot, isTextAction, slotOf, textSlotUses, textSlotsUsed, withSlot } from '../devices/textSlots';

interface Props { value: Action; onChange: (a: Action) => void; allowMacro?: boolean; label?: string; /** What this picker is for, read by screen readers (e.g. "Top 1 short press"). */ name?: string }

const KEY_SEARCH: Group[] = KEY_GROUPS.map(([g, keys]) => ({ label: g, options: keys.map((k) => ({ value: k.code, label: k.label })) }));

function Shortcut({ value, onChange }: { value: Action; onChange: (a: Action) => void }) {
  const mod = comboMod(value.param), key = comboKey(value.param);
  const set = (m: number, k: number) => onChange({ type: value.type, param: comboParam(m, k) });
  return (
    <span className="picker">
      {MOD_LABELS.map(([bit, name]) => (
        <label key={bit} className="chipcheck"><input type="checkbox" checked={(mod & bit) !== 0} onChange={(e) => set(e.target.checked ? mod | bit : mod & ~bit, key)} /> {name}</label>
      ))}
      <SearchSelect ariaLabel="Shortcut key" placeholder="Search keys (e.g. F5, Tab)…" groups={KEY_SEARCH} value={key} onChange={(k) => set(mod, k)} />
    </span>
  );
}

function WidgetField({ value, onChange }: { value: Action; onChange: (a: Action) => void }) {
  const id = value.param & 0xff, sec = (value.param >> 8) & 0xff;
  const set = (i: number, s: number) => onChange({ type: value.type, param: (s << 8) | i });
  return (
    <span className="picker">
      <select aria-label="Widget" value={id} onChange={(e) => set(Number(e.target.value), sec)}>{WIDGETS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <select aria-label="How long to show it" value={sec} onChange={(e) => set(id, Number(e.target.value))}>
        {[[0, 'until I press something'], [5, 'for 5 s'], [10, 'for 10 s'], [15, 'for 15 s'], [30, 'for 30 s'], [60, 'for 60 s']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </span>
  );
}

function TextField({ value, onChange }: { value: Action; onChange: (a: Action) => void }) {
  const slot = slotOf(value);
  const open = value.type === ActionType.OpenApp;
  const message = value.type === ActionType.ShowMessage;
  const secret = value.type === ActionType.TypeSecret;
  const [reveal, setReveal] = useState(false);          // a password is hidden until the eye button is pressed
  const seconds = (value.param >> 8) & 0xff;
  const text = useDeck((s) => s.draft?.texts[slot] ?? '');
  const draft = useDeck((s) => s.draft);
  const edit = useDeck((s) => s.edit);
  const problem = textProblem(text);
  const sharedWith = draft ? textSlotUses(draft).filter(([s]) => s === slot).map(([, where]) => where) : [];
  const free = draft ? freeTextSlot(draft) : -1;
  return (
    <span className="picker">
      <input type={secret && !reveal ? 'password' : 'text'} aria-label={open ? 'app name' : message ? 'message' : secret ? 'password to type' : 'text to type'} className={problem ? 'invalid' : ''} value={text} maxLength={TEXT_MAX + 8}
        autoComplete={secret ? 'new-password' : undefined} spellCheck={secret ? false : undefined} data-1p-ignore={secret ? true : undefined}
        placeholder={open ? 'App name, e.g. Spotify' : message ? 'Message, e.g. Movie time' : secret ? 'Password to type' : 'Text to type'} onChange={(e) => edit((d) => { d.texts[slot] = e.target.value; })} />
      {secret && <button type="button" className="btn ghost" aria-pressed={reveal} onClick={() => setReveal((r) => !r)}>{reveal ? 'Hide' : 'Show'}</button>}
      <span className={problem ? 'small danger-text' : 'small muted'}>{problem ?? (open ? 'Presses Win, types this, presses Enter' : secret ? `${text.length}/${TEXT_MAX} · hidden here; stored on the board` : `${text.length}/${TEXT_MAX}`)}</span>
      {message && (
        <select aria-label="seconds" value={seconds} onChange={(e) => onChange({ type: value.type, param: (Number(e.target.value) << 8) | slot })}>
          {[1, 2, 3, 5, 10, 15, 30].map((n) => <option key={n} value={n}>for {n} s</option>)}
        </select>
      )}
      {sharedWith.length > 1 && (
        <span className="small warn-text">
          Same {secret ? 'password' : 'text'} as {sharedWith.length - 1} other action{sharedWith.length > 2 ? 's' : ''} ({sharedWith.filter((w) => w).slice(0, 3).join(', ')}).{' '}
          {free >= 0
            ? <button className="btn ghost" onClick={() => { edit((d) => { d.texts[free] = text; }); onChange({ type: value.type, param: withSlot(value, free) }); }}>Make this one separate</button>
            : 'All text slots are in use.'}
        </span>
      )}
    </span>
  );
}

export function ActionPicker({ value, onChange, allowMacro = true, label, name }: Props) {
  const found = findCommand(value.type);
  const devices = allowMacro ? [...DEVICE_LIBRARY, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE, MACRO_DEVICE] : [...DEVICE_LIBRARY, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE];
  const groups: Group[] = devices.map((d) => ({ label: d.name, options: d.commands.map((c) => ({ value: c.type, label: c.label, hint: `${d.protocol} ${(c.params ?? []).map((p) => p.label).join(' ')}` })) }));
  const change = (typeStr: string) => {
    const type = Number(typeStr);
    const isText = isTextAction(type);
    const draft = useDeck.getState().draft;
    let param = type === ActionType.None ? 0 : defaultParam(type);
    // A password must not be left behind in the board's text table: leaving "Type password" blanks its slot (unless another action shares it),
    // and turning a plain text action into a password keeps the text in the same slot instead of leaving a readable copy in an unused one.
    const prevSlot = slotOf(value), prevIsText = isTextAction(value.type);
    const prevShared = !!draft && prevIsText && textSlotUses(draft).filter(([s]) => s === prevSlot).length > 1;
    if (value.type === ActionType.TypeSecret && type !== ActionType.TypeSecret && !prevShared) useDeck.getState().edit((d) => { d.texts[prevSlot] = ''; });
    if (isText && draft) {
      const carry = type === ActionType.TypeSecret && prevIsText && value.type !== ActionType.TypeSecret && value.type !== ActionType.ShowMessage && !prevShared;
      const free = carry ? prevSlot : (value.type === ActionType.TypeSecret && !prevShared ? prevSlot : freeTextSlot(draft));
      if (free < 0) { useDeck.setState({ error: `All ${NUM_TEXTS} text slots are used (${textSlotsUsed(draft)} text actions). Remove an Open app or Type text action first.` }); return; }
      param = type === ActionType.ShowMessage ? (defaultParam(type) & 0xff00) | free : free;
    }
    onChange({ type, param });
  };
  return (
    <span className="picker">
      {label && <span className="muted">{label} </span>}
      <SearchSelect ariaLabel={name ?? label ?? 'Action'} placeholder="Search actions (e.g. fan, volume, timer)…" allowEmpty={{ label: 'None' }} groups={groups} value={value.type} onChange={(t) => change(String(t))} />
      {found?.cmd.ui === 'shortcut' && <Shortcut value={value} onChange={onChange} />}
      {found?.cmd.ui === 'widget' && <WidgetField value={value} onChange={onChange} />}
      {found?.cmd.params && (
        <select aria-label={`${name ?? 'Action'} option`} value={value.param} onChange={(e) => onChange({ type: value.type, param: Number(e.target.value) })}>
          {found.cmd.params.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      )}
      {found?.cmd.ui === 'text' && <TextField value={value} onChange={onChange} />}
    </span>
  );
}
