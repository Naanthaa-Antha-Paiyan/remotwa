// One confirmation dialog for destructive actions (native <dialog>: focus is trapped, Esc cancels, screen readers announce it).
import { useEffect, useRef, useState } from 'react';

export interface ConfirmOpts { title: string; body: string; confirmLabel: string; danger?: boolean }
let show: ((o: ConfirmOpts) => Promise<boolean>) | null = null;

/** Resolves true when the user confirms. Falls back to window.confirm if the host is not mounted. */
export const askConfirm = (o: ConfirmOpts): Promise<boolean> => (show ? show(o) : Promise.resolve(window.confirm(`${o.title}\n\n${o.body}`)));

export function ConfirmHost() {
  const [o, setO] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    show = (opts) => new Promise<boolean>((res) => { resolver.current?.(false); resolver.current = res; setO(opts); });
    return () => { show = null; };
  }, []);
  useEffect(() => { if (o && dlg.current && !dlg.current.open) dlg.current.showModal(); }, [o]);
  const close = (v: boolean) => { dlg.current?.close(); resolver.current?.(v); resolver.current = null; setO(null); };
  return (
    <dialog ref={dlg} className="confirm" aria-labelledby="confirm-title" aria-describedby="confirm-body" onCancel={(e) => { e.preventDefault(); close(false); }}>
      {o && (
        <form method="dialog" onSubmit={(e) => { e.preventDefault(); close(true); }}>
          <h2 id="confirm-title">{o.title}</h2>
          <p id="confirm-body">{o.body}</p>
          <div className="confirm-actions">
            <button type="button" className="btn" autoFocus onClick={() => close(false)}>Cancel</button>
            <button type="submit" className={`btn ${o.danger ? 'danger solid' : 'primary'}`}>{o.confirmLabel}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
