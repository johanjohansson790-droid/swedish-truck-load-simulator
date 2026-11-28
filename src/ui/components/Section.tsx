import { useState, type ReactNode } from 'react';

/** Utfällbar sektion. Öppet/stängt läge minns per webbläsare (bekvämlighet, inte nödvändigt). */
export function Section({ id, title, summary, defaultOpen = false, children }: {
  id: string;
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const key = `stls.section.${id}`;
  const [open, setOpen] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? defaultOpen : v === '1';
    } catch {
      return defaultOpen;
    }
  });
  return (
    <details
      className="section"
      open={open}
      onToggle={(e) => {
        const o = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(o);
        try {
          localStorage.setItem(key, o ? '1' : '0');
        } catch {
          /* lagring blockerad – ignoreras */
        }
      }}
    >
      <summary>
        <span className="sec-title">{title}</span>
        {summary && <span className="sec-sum small muted">{summary}</span>}
      </summary>
      <div className="sec-body">{open ? children : null}</div>
    </details>
  );
}
