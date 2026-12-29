import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';

/* Custom design-system controls replacing native <select> and input[type=date].
   CustomSelect accepts <option> children exactly like a native select so existing
   forms keep working: name is submitted via a hidden input, onChange receives a
   synthetic event with target.value. */

type Option = { value: string; label: string; disabled?: boolean };

function readOptions(children: React.ReactNode): Option[] {
  const options: Option[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === 'option') {
      const props = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode };
      const label = flattenText(props.children);
      options.push({ value: String(props.value ?? label), label, disabled: props.disabled });
    } else if ((child.props as { children?: React.ReactNode })?.children) {
      options.push(...readOptions((child.props as { children?: React.ReactNode }).children));
    }
  });
  return options;
}
function flattenText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join('');
  if (React.isValidElement(node)) return flattenText((node.props as { children?: React.ReactNode }).children);
  return '';
}

function useFormValue(rootRef: React.RefObject<HTMLSpanElement | null>, name: string | undefined, value: string) {
  useEffect(() => {
    if (!name || !rootRef.current) return;
    const form = rootRef.current.closest('form');
    if (!form) return;
    // Hidden input lives directly under the form (not inside the <label>) so
    // label association stays with the visible combobox/calendar button.
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
    return () => { input.remove(); };
  }, [rootRef, name, value]);
}

export type CustomSelectProps = {
  value?: string;
  defaultValue?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  id?: string;
  placeholder?: string;
  searchable?: boolean;
  onChange?: (event: { target: { value: string; name?: string }; currentTarget: { value: string; name?: string } }) => void;
  children?: React.ReactNode;
};

export function CustomSelect(props: CustomSelectProps) {
  const options = useMemo(() => readOptions(props.children), [props.children]);
  const controlled = props.value !== undefined;
  const [internal, setInternal] = useState(props.defaultValue ?? options.find((o) => !o.disabled)?.value ?? '');
  const value = controlled ? String(props.value) : internal;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useFormValue(rootRef, props.name, value);
  const selected = options.find((o) => o.value === value);
  const searchable = props.searchable ?? options.length > 8;
  const visible = searchable && query
    ? options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
    : options;

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    if (searchable) searchRef.current?.focus();
    return () => document.removeEventListener('mousedown', close);
  }, [open, searchable]);

  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    const handler = () => {
      const next = (button as unknown as { value?: string }).value ?? '';
      const option = options.find((o) => o.value === next);
      if (option && option.value !== value) chooseRef.current(option);
      else if (!option && next && next !== value) {
        // Options may still be loading; honour the requested value.
        if (!controlled) setInternal(next);
        props.onChange?.({ target: { value: next, name: props.name }, currentTarget: { value: next, name: props.name } });
      }
    };
    button.addEventListener('change', handler);
    return () => button.removeEventListener('change', handler);
  });
  const chooseRef = useRef<(option: Option) => void>(() => undefined);
  const choose = (option: Option) => {
    if (option.disabled) return;
    if (!controlled) setInternal(option.value);
    setOpen(false);
    setQuery('');
    props.onChange?.({ target: { value: option.value, name: props.name }, currentTarget: { value: option.value, name: props.name } });
  };
  chooseRef.current = choose;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (props.disabled) return;
    if (!open && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      setHighlight(Math.max(0, visible.findIndex((o) => o.value === value)));
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === 'Escape') { setOpen(false); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setHighlight((h) => Math.min(visible.length - 1, h + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setHighlight((h) => Math.max(0, h - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); if (visible[highlight]) choose(visible[highlight]); }
  };

  return (
    <span ref={rootRef} className={`custom-select ${props.className ?? ''}`}>
      <button
        ref={buttonRef}
        id={props.id}
        type="button"
        role="combobox"
        aria-invalid={props['aria-invalid'] || undefined}
        aria-describedby={props['aria-describedby']}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={props['aria-label']}
        aria-required={props.required || undefined}
        disabled={props.disabled}
        className="custom-select-button"
        onClick={() => { setHighlight(Math.max(0, visible.findIndex((o) => o.value === value))); setOpen((o) => !o); }}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          const next = (event.target as unknown as { value?: string }).value;
          const option = options.find((o) => o.value === next);
          if (option) choose(option);
        }}
      >
        <span className={selected ? '' : 'custom-select-placeholder'}>{selected?.label ?? props.placeholder ?? 'Select'}</span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <span className="custom-select-popover" role="listbox" aria-label={props['aria-label'] ? `${props['aria-label']} options` : 'Options'}>
          {searchable && (
            <span className="custom-select-search">
              <Search size={14} aria-hidden />
              <input
                ref={searchRef}
                value={query}
                placeholder="Search…"
                aria-label="Search options"
                onChange={(event) => { setQuery(event.target.value); setHighlight(0); }}
                onKeyDown={onKeyDown}
              />
            </span>
          )}
          <span className="custom-select-options">
            {visible.map((option, index) => (
              <button
                key={`${option.value}-${index}`}
                type="button"
                role="option"
                aria-selected={option.value === value}
                disabled={option.disabled}
                className={`custom-select-option ${index === highlight ? 'highlighted' : ''} ${option.value === value ? 'selected' : ''}`}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => choose(option)}
              >
                <span>{option.label}</span>
                {option.value === value && <Check size={15} aria-hidden />}
              </button>
            ))}
            {!visible.length && <span className="custom-select-empty">No matches</span>}
          </span>
        </span>
      )}
    </span>
  );
}

/* ---------- Date field with custom calendar ---------- */

export function todayIso(timeZone = 'Asia/Katmandu'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function addDaysIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function formatDateLabel(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${iso}T00:00:00Z`));
}

export type DateFieldProps = {
  value?: string;
  defaultValue?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  onChange?: (event: { target: { value: string; name?: string }; currentTarget: { value: string; name?: string } }) => void;
};

export function DateField(props: DateFieldProps) {
  const controlled = props.value !== undefined;
  const [internal, setInternal] = useState(props.defaultValue ?? '');
  const value = controlled ? String(props.value ?? '') : internal;
  const rootRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  useFormValue(rootRef, props.name, value);
  const today = todayIso();
  const [viewMonth, setViewMonth] = useState(() => (value || today).slice(0, 7));
  const dateButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => {
    const button = dateButtonRef.current;
    if (!button) return;
    const handler = () => {
      const next = (button as unknown as { value?: string }).value;
      if (next && /^\d{4}-\d{2}-\d{2}$/.test(next)) chooseRef.current(next);
    };
    button.addEventListener('change', handler);
    return () => button.removeEventListener('change', handler);
  });
  const chooseRef = useRef<(iso: string) => void>(() => undefined);
  const choose = (iso: string) => {
    if (!controlled) setInternal(iso);
    setOpen(false);
    props.onChange?.({ target: { value: iso, name: props.name }, currentTarget: { value: iso, name: props.name } });
  };
  chooseRef.current = choose;

  const [year, month] = viewMonth.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const startOffset = (first.getUTCDay() + 6) % 7; // Monday first
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: startOffset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${viewMonth}-${String(i + 1).padStart(2, '0')}`),
  ];
  const shiftMonth = (delta: number) => {
    const date = new Date(Date.UTC(year, month - 1 + delta, 1));
    setViewMonth(date.toISOString().slice(0, 7));
  };
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);

  const onGridKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const iso = target.dataset?.date;
    if (!iso) return;
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1
      : event.key === 'ArrowDown' ? 7 : event.key === 'ArrowUp' ? -7 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = addDaysIso(iso, delta);
    if (next.slice(0, 7) !== viewMonth) setViewMonth(next.slice(0, 7));
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-date="${next}"]`)?.focus();
    });
  };

  return (
    <span ref={rootRef} className={`custom-date ${props.className ?? ''}`}>
      <button
        ref={dateButtonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={props['aria-label']}
        aria-required={props.required || undefined}
        disabled={props.disabled}
        className="custom-select-button"
        onClick={() => { setViewMonth((value || today).slice(0, 7)); setOpen((o) => !o); }}
        onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}
        onChange={(event) => {
          const next = (event.target as unknown as { value?: string }).value;
          if (next && /^\d{4}-\d{2}-\d{2}$/.test(next)) choose(next);
        }}
      >
        <span className={value ? '' : 'custom-select-placeholder'}>{value ? formatDateLabel(value) : 'Select date'}</span>
        <CalendarDays size={16} aria-hidden />
      </button>
      {open && (
        <span className="custom-calendar" role="dialog" aria-label="Choose date">
          <span className="custom-calendar-head">
            <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft size={16} /></button>
            <strong>{monthLabel}</strong>
            <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={16} /></button>
          </span>
          <span className="custom-calendar-weekdays" aria-hidden>
            {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => <span key={day}>{day}</span>)}
          </span>
          <span className="custom-calendar-grid" onKeyDown={onGridKeyDown}>
            {cells.map((iso, index) => iso === null
              ? <span key={`blank-${index}`} />
              : (
                <button
                  key={iso}
                  type="button"
                  data-date={iso}
                  aria-label={formatDateLabel(iso)}
                  aria-pressed={iso === value}
                  className={`custom-calendar-day ${iso === value ? 'selected' : ''} ${iso === today ? 'today' : ''}`}
                  onClick={() => choose(iso)}
                >
                  {Number(iso.slice(8))}
                </button>
              ))}
          </span>
          <span className="custom-calendar-foot">
            <button type="button" onClick={() => choose(today)}>Today</button>
            {!props.required && value && <button type="button" onClick={() => choose('')}>Clear</button>}
          </span>
        </span>
      )}
    </span>
  );
}

/* ---------- Date + time field (custom calendar + time dropdown) ---------- */

const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const hour = String(Math.floor(i / 2)).padStart(2, '0');
  const minute = i % 2 ? '30' : '00';
  const labelHour = Number(hour) % 12 || 12;
  return { value: `${hour}:${minute}`, label: `${labelHour}:${minute} ${Number(hour) < 12 ? 'AM' : 'PM'}` };
});

export function DateTimeField(props: {
  name?: string; defaultValue?: string; value?: string; required?: boolean;
  'aria-label'?: string;
  onChange?: (event: { target: { value: string; name?: string }; currentTarget: { value: string; name?: string } }) => void;
}) {
  const initial = props.value ?? props.defaultValue ?? '';
  const [date, setDate] = useState(initial.slice(0, 10));
  const [time, setTime] = useState(initial.slice(11, 16) || '10:00');
  const rootRef = useRef<HTMLSpanElement>(null);
  const combined = date ? `${date}T${time}` : '';
  useFormValue(rootRef, props.name, combined);
  const emit = (nextDate: string, nextTime: string) => {
    const value = nextDate ? `${nextDate}T${nextTime}` : '';
    props.onChange?.({ target: { value, name: props.name }, currentTarget: { value, name: props.name } });
  };
  return <span ref={rootRef} className="modal-datetime">
    <DateField aria-label={props['aria-label'] ? `${props['aria-label']} date` : 'Date'} required={props.required}
      value={date} onChange={(event) => { setDate(event.target.value); emit(event.target.value, time); }} />
    <CustomSelect aria-label={props['aria-label'] ? `${props['aria-label']} time` : 'Time'} value={time}
      onChange={(event) => { setTime(event.target.value); emit(date, event.target.value); }}>
      {TIME_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </CustomSelect>
  </span>;
}
