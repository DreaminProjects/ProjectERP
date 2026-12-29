import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/* Shared overlay shell: centered card desktop, bottom sheet mobile.
   Header/footer stay fixed; only the body scrolls. */
export function ModalShell({ title, subtitle, icon, onClose, children, footer, onSubmit, noValidate, size = 'md', busy, ariaLabel, closeLabel = 'Close' }: {
  title: string; subtitle?: string; icon?: React.ReactNode; onClose: () => void;
  children: React.ReactNode; footer?: React.ReactNode;
  onSubmit?: (event: React.FormEvent<HTMLFormElement>) => void; noValidate?: boolean;
  size?: 'sm' | 'md' | 'lg'; busy?: boolean; ariaLabel?: string; closeLabel?: string;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [onClose, busy]);

  const content = <>
    <header className="modal-shell-head">
      {icon && <span className="modal-shell-icon" aria-hidden>{icon}</span>}
      <div className="modal-shell-titles"><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="modal-shell-close" aria-label={closeLabel} disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="modal-shell-body">{children}</div>
    {footer && <footer className="modal-shell-foot">{footer}</footer>}
  </>;
  const className = `modal-shell modal-shell-${size}`;
  return <div className="modal-shell-backdrop" onClick={() => !busy && onClose()}>
    {onSubmit
      ? <form className={className} role="dialog" aria-modal="true" aria-label={ariaLabel ?? title} noValidate={noValidate}
          onClick={(event) => event.stopPropagation()} onSubmit={onSubmit}>{content}</form>
      : <div className={className} role="dialog" aria-modal="true" aria-label={ariaLabel ?? title}
          onClick={(event) => event.stopPropagation()}>{content}</div>}
  </div>;
}

export function ModalSection({ title, hint, children }: {
  title: string; hint?: string; children: React.ReactNode;
}) {
  return <section className="modal-section" aria-label={title}>
    <div className="modal-section-head"><h3>{title}</h3>{hint && <span>{hint}</span>}</div>
    <div className="modal-form-grid">{children}</div>
  </section>;
}
