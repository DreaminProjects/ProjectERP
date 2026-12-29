import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock, Upload } from 'lucide-react';
import { CustomSelect, DateField, todayIso, addDaysIso, formatDateLabel } from '../../components/controls';
import { BS_MONTHS, adToBs, bsLabel, bsMonthDays, bsToAd, devanagariNumber, shiftBsMonth } from '../../lib/bs-calendar';

type Row = Record<string, any>;
type View = 'month' | 'week' | 'list';
const CLASSIFICATIONS = [
  { value: 'holiday', label: '● Holiday (red)' },
  { value: 'observance', label: '● Observance (optional)' },
  { value: 'government-locked', label: 'Government locked entry' },
];

export function HolidayCalendar({ holidays, busy, post }: {
  holidays: Row[]; busy: boolean;
  post: (path: string, body: unknown, message: string) => Promise<any>;
}) {
  const today = todayIso();
  const todayBs = adToBs(today);
  const [cursor, setCursor] = useState({ year: todayBs.year, month: todayBs.month });
  const [view, setView] = useState<View>('month');
  const [selected, setSelected] = useState(today);
  const [editingId, setEditingId] = useState('');
  const [date, setDate] = useState(today);
  const [classification, setClassification] = useState('holiday');
  const [name, setName] = useState('');
  const [overwrite, setOverwrite] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [showAll, setShowAll] = useState(false);

  const byDate = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const h of holidays) {
      const key = String(h.holiday_date).slice(0, 10);
      map.set(key, [...(map.get(key) ?? []), h]);
    }
    return map;
  }, [holidays]);

  const monthDays = useMemo(() => Array.from({ length: bsMonthDays(cursor.year, cursor.month) }, (_, i) =>
    bsToAd({ year: cursor.year, month: cursor.month, day: i + 1 })), [cursor]);
  const firstWeekday = new Date(`${monthDays[0]}T00:00:00Z`).getUTCDay();
  const weekStart = addDaysIso(selected, -new Date(`${selected}T00:00:00Z`).getUTCDay());
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i));
  const upcoming = holidays.filter((h) => String(h.holiday_date).slice(0, 10) >= today)
    .sort((a, b) => String(a.holiday_date).localeCompare(String(b.holiday_date)));
  const listRows = (showAll ? [...holidays].sort((a, b) => String(a.holiday_date).localeCompare(String(b.holiday_date))) : upcoming).slice(0, showAll ? 200 : 5);

  function pickDay(iso: string) {
    setSelected(iso); setDate(iso);
    const existing = byDate.get(iso)?.[0];
    if (existing) {
      setEditingId(existing.locked ? '' : existing.id);
      setName(existing.name);
      setClassification(existing.classification || (existing.locked ? 'government-locked' : 'holiday'));
    } else { setEditingId(''); setName(''); setClassification('holiday'); }
  }
  function move(delta: number) {
    if (view === 'week') {
      const next = addDaysIso(selected, delta * 7);
      try { const bs = adToBs(next); setCursor({ year: bs.year, month: bs.month }); pickDay(next); } catch { /* table edge */ }
      return;
    }
    const next = shiftBsMonth(cursor.year, cursor.month, delta);
    if (next) setCursor(next);
  }
  function goToday() { setCursor({ year: todayBs.year, month: todayBs.month }); pickDay(today); }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const bs = adToBs(date);
    const result = await post('/api/v1/inventory/hr/holidays-save', {
      id: editingId || undefined, name, holidayDate: date, classification,
      bsLabel: bsLabel(bs), source: editingId ? undefined : 'manual',
    }, editingId ? 'Holiday updated.' : 'Holiday saved to calendar.');
    if (result) { setCursor({ year: bs.year, month: bs.month }); setSelected(date); }
  }
  async function remove() {
    if (!editingId) return;
    const result = await post('/api/v1/inventory/hr/holidays-delete', { id: editingId }, 'Holiday deleted.');
    if (result) { setEditingId(''); setName(''); }
  }
  async function runImport(event: React.FormEvent) {
    event.preventDefault();
    const yearStart = bsToAd({ year: cursor.year, month: 1, day: 1 });
    const yearEnd = bsToAd({ year: cursor.year, month: 12, day: bsMonthDays(cursor.year, 12) });
    const result = await post('/api/v1/inventory/hr/holidays-import', {
      csv: importText, overwrite, replaceFrom: yearStart, replaceTo: yearEnd,
    }, overwrite ? `Imported holidays, replacing ${cursor.year} BS entries.` : 'Holidays imported.');
    if (result) { setImportText(''); setImportOpen(false); }
  }

  const dayCell = (iso: string, large = false) => {
    const bs = adToBs(iso);
    const entries = byDate.get(iso) ?? [];
    const saturday = new Date(`${iso}T00:00:00Z`).getUTCDay() === 6;
    const kind = entries.some((e) => e.locked || e.classification === 'government-locked') ? 'locked'
      : entries.some((e) => (e.classification || 'holiday') === 'holiday') ? 'holiday'
      : entries.length ? 'observance' : saturday ? 'saturday' : '';
    return <button key={iso} type="button" onClick={() => pickDay(iso)}
      aria-label={`${bsLabel(bs)}, ${formatDateLabel(iso)}${entries.length ? `, ${entries.map((e) => e.name).join(', ')}` : ''}`}
      aria-pressed={iso === selected}
      className={`ops-day ${kind} ${iso === today ? 'today' : ''} ${iso === selected ? 'selected' : ''} ${large ? 'large' : ''}`}>
      <span className="ops-bs-day">{devanagariNumber(bs.day)}</span>
      {entries.map((e) => <span key={e.id} className="ops-day-name">{e.locked ? <Lock size={11} aria-hidden /> : null}{e.name}</span>)}
      <span className="ops-ad-day">{Number(iso.slice(8))}</span>
    </button>;
  };

  return <div className="ops-calendar-layout">
    <section className="panel ops-calendar-panel" aria-label="Company Operations Calendar">
      <header className="ops-calendar-head">
        <div><h1>Company Operations Calendar</h1>
          <p>Track business sessions, government public holidays, and store closure days.</p></div>
        <button type="button" className="secondary-action ops-import-button" onClick={() => setImportOpen((v) => !v)}>
          <Upload size={16} aria-hidden /> Import Holidays
        </button>
      </header>
      <div className="ops-calendar-toolbar">
        <h2>{BS_MONTHS[cursor.month - 1]} {cursor.year}</h2>
        <div className="ops-toolbar-actions">
          <div className="ops-segmented" role="tablist" aria-label="Calendar view">
            {(['month', 'week', 'list'] as View[]).map((v) =>
              <button key={v} type="button" role="tab" aria-selected={view === v}
                className={view === v ? 'active' : ''} onClick={() => setView(v)}>
                {v[0].toUpperCase() + v.slice(1)}</button>)}
          </div>
          <button type="button" className="ops-nav-button" aria-label="Previous" onClick={() => move(-1)}><ChevronLeft size={17} /></button>
          <button type="button" className="ops-nav-button" aria-label="Next" onClick={() => move(1)}><ChevronRight size={17} /></button>
          <button type="button" className="secondary-action" onClick={goToday}>Today</button>
        </div>
      </div>

      {view === 'month' && <>
        <div className="ops-weekdays" aria-hidden>{['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => <span key={d}>{d}</span>)}</div>
        <div className="ops-grid">
          {Array.from({ length: firstWeekday }, (_, i) => <span key={`blank-${i}`} className="ops-day blank" aria-hidden />)}
          {monthDays.map((iso) => dayCell(iso))}
        </div>
      </>}
      {view === 'week' && <>
        <div className="ops-weekdays" aria-hidden>{['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => <span key={d}>{d}</span>)}</div>
        <div className="ops-grid week">{weekDays.map((iso) => dayCell(iso, true))}</div>
        <p className="ops-week-note">Week of {formatDateLabel(weekStart)} — click a day to add or edit its holiday.</p>
      </>}
      {view === 'list' && <div className="ops-list">
        {holidays.filter((h) => { try { const bs = adToBs(String(h.holiday_date).slice(0, 10)); return bs.year === cursor.year && bs.month === cursor.month; } catch { return false; } })
          .sort((a, b) => String(a.holiday_date).localeCompare(String(b.holiday_date)))
          .map((h) => <button key={h.id} type="button" className="ops-list-row" onClick={() => pickDay(String(h.holiday_date).slice(0, 10))}>
            <span><strong>{h.name}</strong><small>{h.bs_label || bsLabel(adToBs(String(h.holiday_date).slice(0, 10)))} · {formatDateLabel(String(h.holiday_date).slice(0, 10))}</small></span>
            <span className={`ops-pill ${h.classification || 'holiday'}`}>{h.locked ? 'Locked' : h.classification || 'holiday'}</span>
          </button>)}
        {!holidays.some((h) => { try { const bs = adToBs(String(h.holiday_date).slice(0, 10)); return bs.year === cursor.year && bs.month === cursor.month; } catch { return false; } }) &&
          <p className="ops-empty">No holidays in {BS_MONTHS[cursor.month - 1]} {cursor.year} yet. Click a day in Month view to add one.</p>}
      </div>}

      <footer className="ops-legend">
        <span><i className="legend-holiday" /> Government / Company Holiday</span>
        <span><i className="legend-observance" /> Observance (Optional)</span>
        <span><Lock size={13} aria-hidden /> Government Locked Entry</span>
        <span><i className="legend-today" /> Today · {bsLabel(todayBs)}</span>
      </footer>
    </section>

    <aside className="ops-rail">
      <section className="panel ops-controls" aria-label="Holiday Controls">
        <h2>Holiday Controls</h2><p>Manage and update holiday calendar</p>
        <div className="ops-overwrite">
          <div><strong>Overwrite existing</strong><small>Replace current year holidays on import</small></div>
          <button type="button" role="switch" aria-checked={overwrite} aria-label="Overwrite existing"
            className={`ops-switch ${overwrite ? 'on' : ''}`} onClick={() => setOverwrite((v) => !v)}><span /></button>
        </div>
        {importOpen && <form className="ops-import" onSubmit={runImport}>
          <label>Import your holiday list
            <textarea value={importText} onChange={(e) => setImportText(e.target.value)} required rows={6}
              placeholder={'Tamu Lhosar, 2026-12-30, holiday\nMaghe Sankranti, 2027-01-15, holiday'} /></label>
          <p>One per line: Name, YYYY-MM-DD, classification (holiday / observance / government-locked). Rows are labelled user-import — verify dates from an official source.{overwrite ? ` Import replaces non-locked ${cursor.year} BS entries.` : ' Existing entries are kept.'}</p>
          <button className="primary-action" disabled={busy}>Import holidays</button>
        </form>}
        <form className="ops-details" onSubmit={save}>
          <h3>Holiday Details</h3>
          <label>Date<DateField value={date} required aria-label="Holiday date"
            onChange={(e) => { setDate(e.target.value); setSelected(e.target.value); }} /></label>
          <label>Event Classification
            <CustomSelect value={classification} aria-label="Event Classification"
              onChange={(e) => setClassification(e.target.value)}>
              {CLASSIFICATIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </CustomSelect></label>
          <label>Occasion / Details
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160}
              placeholder="e.g. Dashain, Office Anniversary" /></label>
          <button className="primary-action ops-save" disabled={busy}>✓ {editingId ? 'Update Calendar' : 'Save to Calendar'}</button>
          {editingId && <button type="button" className="ops-delete" disabled={busy} onClick={() => void remove()}>Delete this holiday</button>}
        </form>
      </section>

      <section className="panel ops-upcoming" aria-label="Upcoming Holidays">
        <header><h2>Upcoming Holidays</h2>
          <button type="button" onClick={() => { setShowAll((v) => !v); setView('list'); }}>{showAll ? 'Show upcoming' : 'View all'}</button></header>
        {listRows.length ? listRows.map((h) => <button key={h.id} type="button" className="ops-upcoming-row"
          onClick={() => pickDay(String(h.holiday_date).slice(0, 10))}>
          <span><strong>{h.name}</strong><small>{h.bs_label || ''} · {formatDateLabel(String(h.holiday_date).slice(0, 10))}</small></span>
          <span className={`ops-pill ${h.classification || 'holiday'}`}>{h.locked ? 'Locked' : h.classification || 'holiday'}</span>
        </button>) : <p className="ops-empty">No upcoming holidays scheduled.</p>}
        <button type="button" className="secondary-action ops-full-list" onClick={() => { setShowAll(true); setView('list'); }}>
          View Full Holiday List</button>
      </section>
    </aside>
  </div>;
}
