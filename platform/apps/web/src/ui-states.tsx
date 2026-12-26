import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Inbox, RotateCw, X } from 'lucide-react';

/**
 * Shared page states so every module answers three questions the same way:
 * "is it loading?", "is it empty, and what do I do next?", "did it fail, can I retry?"
 * (Doherty threshold: feedback inside 400ms; Peak-End: end on a clear next step.)
 */

export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="field-error" id={id} role="alert">
      <AlertCircle size={14} aria-hidden /> <span>{children}</span>
    </p>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ui-empty-state">
      <span className="ui-empty-icon"><Inbox size={20} aria-hidden /></span>
      <p className="ui-empty-title">{title}</p>
      {description && <p className="ui-empty-description">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({
  title = 'This could not be loaded',
  description,
  onRetry,
  retrying = false,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div className="ui-error-state" role="alert">
      <span className="ui-error-icon"><AlertCircle size={20} aria-hidden /></span>
      <p className="ui-empty-title">{title}</p>
      {description && <p className="ui-empty-description">{description}</p>}
      {onRetry && (
        <button className="secondary-action" type="button" onClick={onRetry} disabled={retrying}>
          <RotateCw size={15} aria-hidden /> {retrying ? 'Retrying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}

/** Placeholder bars that hold layout while data loads, instead of "—" or a blank card. */
export function Skeleton({ lines = 3, label = 'Loading' }: { lines?: number; label?: string }) {
  return (
    <div className="ui-skeleton" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="ui-skeleton-line" style={{ width: `${92 - index * 14}%` }} />
      ))}
    </div>
  );
}

/**
 * Two-step destructive action: first click arms it ("Confirm reject?"), second
 * click runs it. No modal, no window.confirm, and it disarms itself after a
 * few seconds or on blur so an armed button never lingers (Tesler: the system
 * absorbs the safety step; Hick: one extra choice only where it matters).
 */
export function ConfirmButton({
  children,
  confirmLabel,
  onConfirm,
  className = 'danger',
  disabled = false,
}: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function disarm(): void {
    window.clearTimeout(timer.current);
    setArmed(false);
  }

  if (!armed) {
    return (
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => {
          setArmed(true);
          timer.current = window.setTimeout(() => setArmed(false), 4000);
        }}
      >
        {children}
      </button>
    );
  }
  return (
    <span className="confirm-inline">
      <button
        type="button"
        className={`${className} confirm-armed`}
        disabled={disabled}
        autoFocus
        onClick={() => {
          disarm();
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="confirm-cancel" onClick={disarm}>
        Keep
      </button>
    </span>
  );
}

/**
 * Success toast (Peak-End): posting a sale/purchase ends with a clear,
 * auto-dismissing confirmation instead of a banner the owner must hunt for.
 * role="status" announces it without stealing focus.
 */
export function SuccessToast({
  message,
  onDismiss,
  durationMs = 4500,
}: {
  message: string;
  onDismiss: () => void;
  durationMs?: number;
}) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss, durationMs]);

  if (!message) return null;
  return (
    <div className="ui-toast" role="status">
      <CheckCircle2 size={18} aria-hidden />
      <span>{message}</span>
      <button type="button" className="ui-toast-close" aria-label="Dismiss confirmation" onClick={onDismiss}>
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}

/** Hint shown under a label BEFORE typing: what kind of data, with an example. */
export function FieldHint({ id, children }: { id: string; children: ReactNode }) {
  return <span className="field-hint" id={id}>{children}</span>;
}

export type ToastKind = 'success' | 'error';
export interface ToastMessage { kind: ToastKind; message: string }

const TOAST_EVENT = 'app-toast';

/** Fire a toast from anywhere (submit/post/save success AND failure). */
export function showToast(kind: ToastKind, message: string): void {
  window.dispatchEvent(new CustomEvent<ToastMessage>(TOAST_EVENT, { detail: { kind, message } }));
}

/** Single toast host mounted at the app root; listens for showToast events. */
export function ToastHost() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  useEffect(() => {
    function onToast(event: Event): void {
      setToast((event as CustomEvent<ToastMessage>).detail);
    }
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.kind === 'error' ? 7000 : 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);
  if (!toast) return null;
  return (
    <div className={`ui-toast ui-toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
      {toast.kind === 'error' ? <AlertCircle size={18} aria-hidden /> : <CheckCircle2 size={18} aria-hidden />}
      <span>{toast.message}</span>
      <button type="button" className="ui-toast-close" aria-label="Dismiss message" onClick={() => setToast(null)}>
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}

/**
 * Global guard: suppress the browser's native validation tooltip on every
 * form ("Please match the format requested") and replace it with a plain
 * toast + focus on the field. Forms with their own inline validation use
 * noValidate and never reach this; the rest get a clear message anyway.
 */
export function installFormValidationGuard(
  plainMessage: (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => string,
): void {
  document.addEventListener('invalid', (event) => {
    event.preventDefault();
    const field = event.target as HTMLInputElement;
    field.setAttribute('aria-invalid', 'true');
    showToast('error', plainMessage(field));
    field.focus();
    field.addEventListener('input', () => field.removeAttribute('aria-invalid'), { once: true });
  }, true);
}
