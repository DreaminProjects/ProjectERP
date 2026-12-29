import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Inbox, Info, RotateCw, X } from 'lucide-react';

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
  // Compact banner only: page-load failures must never take a whole screen.
  // Action/validation failures go through showToast instead.
  return (
    <div className="ui-error-banner" role="alert">
      <span className="ui-error-banner-icon"><AlertCircle size={17} aria-hidden /></span>
      <p><strong>{title}.</strong>{description ? <> {description}</> : null}</p>
      {onRetry && (
        <button className="ui-error-banner-retry" type="button" onClick={onRetry} disabled={retrying}>
          <RotateCw size={14} aria-hidden /> {retrying ? 'Retrying…' : 'Try again'}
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
    <div className="toast-stack toast-stack-single">
      <div className="toast toast-success" role="status">
        <span className="toast-icon"><CheckCircle2 size={18} aria-hidden /></span>
        <span className="toast-copy"><strong>Done</strong><span>{message}</span></span>
        <button type="button" className="toast-close" aria-label="Dismiss confirmation" onClick={onDismiss}>
          <X size={15} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Hint shown under a label BEFORE typing: what kind of data, with an example. */
export function FieldHint({ id, children }: { id: string; children: ReactNode }) {
  return <span className="field-hint" id={id}>{children}</span>;
}

export type ToastKind = 'success' | 'error' | 'warning' | 'info';
export interface ToastOptions {
  title?: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}
export interface ToastMessage extends ToastOptions { kind: ToastKind; message: string }

const TOAST_EVENT = 'app-toast';
const TOAST_TITLES: Record<ToastKind, string> = {
  success: 'Done', error: 'Something went wrong', warning: 'Please check', info: 'Note',
};
const TOAST_DURATIONS: Record<ToastKind, number> = {
  success: 4000, info: 4000, warning: 6000, error: 8000,
};

/** Fire a toast from anywhere (submit/post/save success AND failure). */
export function showToast(kind: ToastKind, message: string, options: ToastOptions = {}): void {
  window.dispatchEvent(new CustomEvent<ToastMessage>(TOAST_EVENT, { detail: { kind, message, ...options } }));
}

interface ActiveToast extends ToastMessage { id: number; durationMs: number }

function ToastItem({ toast, onDismiss }: { toast: ActiveToast; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.durationMs);
  const startedAt = useRef(Date.now());
  useEffect(() => {
    if (paused) { remaining.current -= Date.now() - startedAt.current; return; }
    startedAt.current = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), Math.max(remaining.current, 0));
    return () => window.clearTimeout(timer);
  }, [paused, toast.id, onDismiss]);
  const Icon = toast.kind === 'success' ? CheckCircle2
    : toast.kind === 'error' ? AlertCircle
    : toast.kind === 'warning' ? AlertTriangle : Info;
  return (
    <div
      className={`toast toast-${toast.kind}`}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    >
      <span className="toast-icon"><Icon size={18} aria-hidden /></span>
      <span className="toast-copy">
        <strong>{toast.title ?? TOAST_TITLES[toast.kind]}</strong>
        <span>{toast.message}</span>
        {toast.actionLabel && toast.onAction && (
          <button type="button" className="toast-action" onClick={() => { toast.onAction?.(); onDismiss(toast.id); }}>
            {toast.actionLabel}
          </button>
        )}
      </span>
      <button type="button" className="toast-close" aria-label="Dismiss message" onClick={() => onDismiss(toast.id)}>
        <X size={15} aria-hidden />
      </button>
      <span className="toast-progress" style={{ animationDuration: `${toast.durationMs}ms`, animationPlayState: paused ? 'paused' : 'running' }} aria-hidden />
    </div>
  );
}

/** Single toast host mounted at the app root; stacks at most three, dedupes repeats. */
export function ToastHost() {
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((t) => t.id !== id)), []);
  useEffect(() => {
    function onToast(event: Event): void {
      const detail = (event as CustomEvent<ToastMessage>).detail;
      setToasts((current) => {
        const withoutDuplicate = current.filter((t) => !(t.kind === detail.kind && t.message === detail.message));
        return [...withoutDuplicate, { ...detail, id: nextId.current++, durationMs: detail.durationMs ?? TOAST_DURATIONS[detail.kind] }].slice(-3);
      });
    }
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" aria-label="Notifications">
      {toasts.map((toast) => <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />)}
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
