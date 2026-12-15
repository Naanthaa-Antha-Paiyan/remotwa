// Searchable, grouped chooser with full keyboard support (type to filter, Up/Down, Enter, Esc, Home/End). Replaces long native <select>s.
import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface Opt { value: number; label: string; hint?: string }
export interface Group { label: string; options: Opt[] }
interface Props { groups: Group[]; value: number; onChange: (v: number) => void; ariaLabel: string; placeholder?: string; allowEmpty?: { label: string } }

export function SearchSelect({ groups, value, onChange, ariaLabel, placeholder = 'Search…', allowEmpty }: Props) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [cursor, setCursor] = useState(0);
  const root = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null); const btn = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const [pos, setPos] = useState<React.CSSProperties>({});
  // The list is fixed-positioned from the button's rectangle so no card or page edge can clip it; it opens upward when there is more room above.
  const place = () => {
    const r = btn.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12; const up = below < 300 && above > below;
    const w = Math.min(Math.max(r.width, 340), window.innerWidth - 16); const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ left, width: w, maxHeight: Math.max(160, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  };
  const flat = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out: Array<{ group: string; o: Opt }> = [];
    if (allowEmpty && (!needle || allowEmpty.label.toLowerCase().includes(needle))) out.push({ group: '', o: { value: 0, label: allowEmpty.label } });
    for (const g of groups) for (const o of g.options) if (!needle || `${g.label} ${o.label} ${o.hint ?? ''}`.toLowerCase().includes(needle)) out.push({ group: g.label, o });
    return out;
  }, [groups, q, allowEmpty]);
  const current = (allowEmpty && value === 0 ? { label: allowEmpty.label } : null) ?? groups.flatMap((g) => g.options.map((o) => ({ ...o, group: g.label }))).find((o) => o.value === value) ?? { label: `(unknown ${value})`, group: '' };
  const shown = 'group' in current && current.group ? `${current.group}: ${current.label}` : current.label;

  useEffect(() => {
    if (!open) return;
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);
  useEffect(() => { if (open) { input.current?.focus(); const i = flat.findIndex((f) => f.o.value === value); setCursor(i < 0 ? 0 : i); } }, [open]);    // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCursor(0); }, [q]);
  useEffect(() => { if (open) document.getElementById(`${uid}-${cursor}`)?.scrollIntoView({ block: 'nearest' }); }, [cursor, open, uid]);

  const pick = (v: number) => { onChange(v); setOpen(false); setQ(''); btn.current?.focus(); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(flat.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setCursor(0); }
    else if (e.key === 'End') { e.preventDefault(); setCursor(flat.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[cursor]) pick(flat[cursor].o.value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };
  let lastGroup: string | null = null;
  return (
    <div className="ss" ref={root}>
      <button ref={btn} type="button" className="btn ss-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${ariaLabel}: ${shown}`} title={shown}
        onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}>
        <span className="ss-val">{shown}</span><span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="ss-pop" style={pos}>
          <input ref={input} type="search" className="ss-q" placeholder={placeholder} aria-label={`Search ${ariaLabel}`} role="combobox" aria-expanded="true" aria-controls={`${uid}-list`} aria-activedescendant={flat.length ? `${uid}-${cursor}` : undefined}
            value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} />
          <ul id={`${uid}-list`} role="listbox" aria-label={ariaLabel} className="ss-list">
            {flat.length === 0 && <li className="ss-empty" role="presentation">Nothing matches “{q}”.</li>}
            {flat.map((f, i) => {
              const head = f.group !== lastGroup ? f.group : null; lastGroup = f.group;
              return (
                <li key={`${f.group}-${f.o.value}-${i}`} role="presentation" className={head ? 'ss-sec' : undefined}>
                  {head ? <div className="ss-head" role="presentation">{head}</div> : null}
                  <div id={`${uid}-${i}`} role="option" aria-selected={f.o.value === value} className={`ss-opt${i === cursor ? ' cur' : ''}${f.o.value === value ? ' sel' : ''}`}
                    onMouseEnter={() => setCursor(i)} onMouseDown={(e) => { e.preventDefault(); pick(f.o.value); }}>{f.o.label}</div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
