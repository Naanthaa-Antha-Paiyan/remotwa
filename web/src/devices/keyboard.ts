// PC keyboard actions sent over Bluetooth HID. Key codes are USB HID usages (page 7); the PC is assumed to use a US layout.
export const MOD = { ctrl: 1, shift: 2, alt: 4, win: 8 } as const;
export const MOD_LABELS: Array<[number, string]> = [[MOD.ctrl, 'Ctrl'], [MOD.shift, 'Shift'], [MOD.alt, 'Alt'], [MOD.win, 'Win']];

export interface KeyOption { code: number; label: string }
const letters: KeyOption[] = Array.from({ length: 26 }, (_, i) => ({ code: 0x04 + i, label: String.fromCharCode(65 + i) }));
const digits: KeyOption[] = [...Array.from({ length: 9 }, (_, i) => ({ code: 0x1e + i, label: String(i + 1) })), { code: 0x27, label: '0' }];
const fkeys: KeyOption[] = Array.from({ length: 12 }, (_, i) => ({ code: 0x3a + i, label: `F${i + 1}` }));
const special: KeyOption[] = [
  { code: 0x28, label: 'Enter' }, { code: 0x29, label: 'Esc' }, { code: 0x2a, label: 'Backspace' }, { code: 0x2b, label: 'Tab' }, { code: 0x2c, label: 'Space' },
  { code: 0x2d, label: '-' }, { code: 0x2e, label: '=' }, { code: 0x46, label: 'Print Screen' }, { code: 0x49, label: 'Insert' }, { code: 0x4c, label: 'Delete' },
  { code: 0x4a, label: 'Home' }, { code: 0x4d, label: 'End' }, { code: 0x4b, label: 'Page Up' }, { code: 0x4e, label: 'Page Down' },
  { code: 0x52, label: 'Up' }, { code: 0x51, label: 'Down' }, { code: 0x50, label: 'Left' }, { code: 0x4f, label: 'Right' },
];
export const KEY_GROUPS: Array<[string, KeyOption[]]> = [['Letters', letters], ['Numbers', digits], ['Function', fkeys], ['Other', special]];
const ALL_KEYS = KEY_GROUPS.flatMap(([, k]) => k);

export const comboParam = (mod: number, key: number) => ((mod & 0x0f) << 8) | (key & 0xff);
export const comboMod = (param: number) => (param >> 8) & 0xff;
export const comboKey = (param: number) => param & 0xff;
export const DEFAULT_COMBO = comboParam(MOD.ctrl, 0x06);        // Ctrl+C: a harmless valid default

export function describeCombo(param: number): string {
  const mods = MOD_LABELS.filter(([bit]) => comboMod(param) & bit).map(([, l]) => l);
  const key = ALL_KEYS.find((k) => k.code === comboKey(param))?.label ?? `key 0x${comboKey(param).toString(16)}`;
  return [...mods, key].join('+');
}

export const MEDIA_LABELS: Array<[number, string]> = [[1, 'Play / pause'], [2, 'Next track'], [3, 'Previous track'], [4, 'Stop'], [5, 'Volume up'], [6, 'Volume down'], [7, 'Mute']];

export { NUM_TEXTS } from '../protocol/ids';
export const TEXT_MAX = 24;
/** Printable ASCII only (what the firmware can type). Returns an error message or null. */
export function textProblem(s: string): string | null {
  if (s.length > TEXT_MAX) return `text is ${s.length - TEXT_MAX} characters too long (max ${TEXT_MAX})`;
  for (const ch of s) if (ch < ' ' || ch > '~') return `"${ch}" can't be typed (printable US keyboard characters only)`;
  return null;
}
