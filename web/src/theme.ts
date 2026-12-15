// Light / dark / follow-the-system, remembered in this browser. The attribute is set before React renders, so there is no flash.
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'remotwa.theme';
export const getTheme = (): Theme => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; } };
export function applyTheme(t: Theme) {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(KEY, t); } catch { /* private mode: the choice just is not remembered */ }
}
export const nextTheme = (t: Theme): Theme => (t === 'auto' ? 'light' : t === 'light' ? 'dark' : 'auto');
