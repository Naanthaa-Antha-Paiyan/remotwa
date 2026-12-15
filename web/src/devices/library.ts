// Predefined device library: what each appliance can do. Each command maps onto a firmware action type
// (the IR codes themselves live in the firmware, firmware/desk_controller/engine.h). Adding a NEW device
// (learned codes) is a later milestone and needs the IR receiver; the shape below leaves room for it.
import { ActionType, widgetName } from '../protocol/ids';
import type { Action } from '../protocol/codec';
import { DEFAULT_COMBO, MEDIA_LABELS, describeCombo } from './keyboard';

export interface ParamOption { value: number; label: string }
export interface LibCommand { id: string; label: string; type: ActionType; params?: ParamOption[]; defaultParam?: number; ui?: 'shortcut' | 'text' | 'widget'; /** The text is a password: never shown in the UI, logs, diffs or exported files. */ secret?: boolean }
export interface LibDevice { id: string; name: string; protocol: string; commands: LibCommand[] }

const range = (a: number, b: number, fmt: (n: number) => string): ParamOption[] =>
  Array.from({ length: b - a + 1 }, (_, i) => ({ value: a + i, label: fmt(a + i) }));

export const DEVICE_LIBRARY: LibDevice[] = [
  { id: 'fan', name: 'Fan (Atomberg)', protocol: 'NEC', commands: [
    { id: 'fan-power', label: 'Power on/off', type: ActionType.FanPower },
    { id: 'fan-speed', label: 'Set speed', type: ActionType.FanSpeed, params: range(1, 5, (n) => `speed ${n}`) },
    { id: 'fan-toggle', label: 'Press: speed on / press again: off', type: ActionType.FanToggle, defaultParam: 2, params: range(1, 5, (n) => `on at speed ${n}`) },
    { id: 'fan-boost', label: 'Boost', type: ActionType.FanBoost },
    { id: 'fan-off-if-on', label: 'Off (only if on)', type: ActionType.FanOffIfOn },
  ] },
  { id: 'ac', name: 'Air conditioner (Samsung)', protocol: 'Samsung AC', commands: [
    { id: 'ac-toggle', label: 'Power on/off (cool, default temp)', type: ActionType.AcToggle },
    { id: 'ac-on', label: 'Turn on (cool, default temp)', type: ActionType.AcOn, params: [{ value: 0, label: 'fan auto' }, { value: 1, label: 'fan low' }] },
    { id: 'ac-off', label: 'Turn off', type: ActionType.AcOff },
    { id: 'ac-swing', label: 'Vertical swing pulse', type: ActionType.AcSwingPulse },
  ] },
  { id: 'light', name: 'Light (slab light)', protocol: 'NEC', commands: [
    { id: 'light-power', label: 'Power on/off', type: ActionType.LightPower },
    { id: 'light-ct', label: 'Colour temperature', type: ActionType.LightCt },
  ] },
];
export const PC_DEVICE: LibDevice = { id: 'pc', name: 'PC (Bluetooth keyboard)', protocol: 'HID', commands: [
  { id: 'pc-shortcut', label: 'Keyboard shortcut', type: ActionType.KeyCombo, defaultParam: DEFAULT_COMBO, ui: 'shortcut' },
  { id: 'pc-media', label: 'Media key', type: ActionType.Media, params: MEDIA_LABELS.map(([value, label]) => ({ value, label })) },
  { id: 'pc-open', label: 'Open app (Start search)', type: ActionType.OpenApp, ui: 'text' },
  { id: 'pc-type', label: 'Type text', type: ActionType.TypeText, ui: 'text' },
  { id: 'pc-password', label: 'Type password (hidden)', type: ActionType.TypeSecret, ui: 'text', secret: true },
] };
export const SCREEN_DEVICE: LibDevice = { id: 'screen', name: 'Screen (OLED)', protocol: 'display', commands: [
  { id: 'show-message', label: 'Show message', type: ActionType.ShowMessage, defaultParam: 3 << 8, ui: 'text' },
  { id: 'play-animation', label: 'Play stored animation', type: ActionType.PlayAnimation, defaultParam: 10,
    params: [[0, 'until I press a key or turn the knob'], [5, 'for 5 s'], [10, 'for 10 s'], [30, 'for 30 s'], [60, 'for 60 s']].map(([value, label]) => ({ value: value as number, label: label as string })) },
] };
export const WIDGET_DEVICE: LibDevice = { id: 'widget', name: 'Widgets (OLED)', protocol: 'display', commands: [
  { id: 'show-widget', label: 'Show a widget', type: ActionType.ShowWidget, defaultParam: (10 << 8) | 1, ui: 'widget' },
  { id: 'cycle-widgets', label: 'Cycle my widgets', type: ActionType.CycleWidgets, defaultParam: 15, params: [[0, 'until I press something'], [5, '5 s each'], [10, '10 s each'], [15, '15 s each'], [30, '30 s each'], [60, '60 s each']].map(([value, label]) => ({ value: value as number, label: label as string })) },
  { id: 'countdown', label: 'Countdown timer', type: ActionType.Countdown, defaultParam: 5,
    params: [[0, 'reset it'], ...[1, 5, 10, 15, 20, 25, 30, 45, 60, 90, 120].map((m) => [m, `start / pause (${m} min)`])].map(([value, label]) => ({ value: value as number, label: label as string })) },
] };
export const KNOB_DEVICE: LibDevice = { id: 'knob', name: 'Knob target', protocol: 'knob', commands: [
  { id: 'set-target', label: 'Switch what the knob controls', type: ActionType.SetTarget, defaultParam: 0,
    params: [[0, 'next (fan, AC, light, fan ...)'], [1, 'the fan'], [2, 'the AC'], [3, 'the light']].map(([value, label]) => ({ value: value as number, label: label as string })) },
] };
export const MACRO_DEVICE: LibDevice = { id: 'macro', name: 'Macro', protocol: 'sequence', commands: [
  { id: 'macro', label: 'Run macro', type: ActionType.Macro, params: range(0, 3, (n) => `macro ${n}`) },
] };

const ALL = [...DEVICE_LIBRARY, KNOB_DEVICE, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE, MACRO_DEVICE];

export function findCommand(type: number): { device: LibDevice; cmd: LibCommand } | null {
  for (const device of ALL) for (const cmd of device.commands) if (cmd.type === type) return { device, cmd };
  return null;
}

export function describeAction(a: Action, texts?: string[]): string {
  if (a.type === ActionType.None) return 'none';
  const f = findCommand(a.type);
  if (!f) return `unknown (${a.type})`;
  if (a.type === ActionType.KeyCombo) return `PC: shortcut ${describeCombo(a.param)}`;
  if (a.type === ActionType.ShowMessage) return `Screen: show "${texts?.[a.param & 0xff] ?? ''}" for ${(a.param >> 8) & 0xff} s`;
  if (a.type === ActionType.ShowWidget) return `Widgets: show ${widgetName(a.param & 0xff)}${((a.param >> 8) & 0xff) ? ` for ${(a.param >> 8) & 0xff} s` : ' until I press something'}`;
  if (a.type === ActionType.Countdown) return a.param === 0 ? 'Widgets: reset the countdown timer' : `Widgets: countdown timer ${a.param} min (start / pause)`;
  if (a.type === ActionType.TypeSecret) return 'PC: type password';          // never the password itself
  if (a.type === ActionType.OpenApp || a.type === ActionType.TypeText) return `PC: ${a.type === ActionType.OpenApp ? 'open' : 'type'} "${texts?.[a.param] ?? ''}"`;
  const p = f.cmd.params?.find((o) => o.value === a.param);
  return `${f.device.name.split(' (')[0]}: ${f.cmd.label}${p ? ` - ${p.label}` : ''}`;
}

/** Short label for key buttons. */
export function shortAction(a: Action, texts?: string[]): string {
  if (a.type === ActionType.None) return '-';
  const f = findCommand(a.type);
  if (!f) return '?';
  if (a.type === ActionType.KeyCombo) return describeCombo(a.param);
  if (a.type === ActionType.Media) return f.cmd.params?.find((o) => o.value === a.param)?.label.toLowerCase() ?? 'media';
  if (a.type === ActionType.ShowMessage) return `show ${texts?.[a.param & 0xff] || '(empty)'}`;
  if (a.type === ActionType.ShowWidget) return widgetName(a.param & 0xff).toLowerCase();
  if (a.type === ActionType.CycleWidgets) return 'cycle widgets';
  if (a.type === ActionType.FanToggle) return `fan ${a.param} / off`;
  if (a.type === ActionType.SetTarget) return a.param === 0 ? 'knob: next' : `knob: ${['', 'fan', 'AC', 'light'][a.param]}`;
  if (a.type === ActionType.Countdown) return a.param === 0 ? 'timer reset' : `timer ${a.param} min`;
  if (a.type === ActionType.OpenApp) return `open ${texts?.[a.param] || '(empty)'}`;
  if (a.type === ActionType.TypeText) return `type ${texts?.[a.param] || '(empty)'}`;
  if (a.type === ActionType.TypeSecret) return texts?.[a.param] ? 'type password' : 'password (empty)';
  const p = f.cmd.params?.find((o) => o.value === a.param);
  if (a.type === ActionType.Macro) return `macro ${a.param}`;
  return `${f.device.id} ${f.cmd.id.replace(/^[a-z]+-/, '')}${p ? ` ${p.value}` : ''}`;
}

/** Default param for a freshly chosen command. */
export function defaultParam(type: number): number { const c = findCommand(type)?.cmd; return c?.defaultParam ?? c?.params?.[0].value ?? 0; }
