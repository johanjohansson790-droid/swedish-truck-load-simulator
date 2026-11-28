import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

export interface MenuItem {
  label: string;
  icon?: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  /** Rubrik/avdelare (ingen åtgärd) */
  heading?: boolean;
}

/** Knapp med rullgardinsmeny. Stängs med Esc, klick utanför eller efter val. Piltangenter flyttar fokus. */
export function MenuButton({ label, icon, items, title }: { label: ReactNode; icon?: string; items: MenuItem[]; title?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  const focusItem = (delta: number) => {
    const els = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not([disabled])') ?? [])];
    const k = els.indexOf(document.activeElement as HTMLButtonElement);
    els[(k + delta + els.length) % els.length]?.focus();
  };
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={`btn ${open ? 'sel' : ''}`} aria-haspopup="menu" aria-expanded={open} title={title} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} />}
        {label}
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div
          className="menu-pop"
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              focusItem(1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              focusItem(-1);
            }
          }}
        >
          {items.map((it, k) =>
            it.heading ? (
              <div key={k} className="menu-heading">
                {it.label}
              </div>
            ) : (
              <button
                key={k}
                role="menuitem"
                className={`menu-item ${it.danger ? 'danger' : ''}`}
                disabled={it.disabled}
                autoFocus={k === items.findIndex((x) => !x.heading && !x.disabled)}
                onClick={() => {
                  setOpen(false);
                  it.onSelect?.();
                }}
              >
                {it.icon ? <Icon name={it.icon} size={16} /> : <span style={{ width: 16 }} />}
                <span className="grow">{it.label}</span>
                {it.hint && <kbd>{it.hint}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
