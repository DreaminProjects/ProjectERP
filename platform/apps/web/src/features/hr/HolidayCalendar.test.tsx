import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HolidayCalendar } from './HolidayCalendar';

afterEach(() => cleanup());
const holidays = [
  { id: 'h1', name: 'Tamu Lhosar', holiday_date: '2026-12-30', bs_label: '15 Poush 2083', classification: 'holiday', locked: false, source: 'manual' },
  { id: 'h2', name: 'Maghe Sankranti', holiday_date: '2027-01-15', bs_label: '1 Magh 2083', classification: 'government-locked', locked: true, source: 'government-locked' },
];

describe('Company Operations Calendar', () => {
  it('renders BS month, Devanagari days, controls and upcoming holidays', () => {
    render(<HolidayCalendar holidays={holidays} busy={false} post={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Company Operations Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Poush 2083' })).toBeInTheDocument();
    expect(screen.getByText('१४')).toBeInTheDocument();
    expect(screen.getByText('Holiday Controls')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Overwrite existing' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByText('Tamu Lhosar').length).toBeGreaterThan(0);
    expect(screen.getByText(/Government \/ Company Holiday/)).toBeInTheDocument();
  });
  it('week and list views are functional and day click fills the form', () => {
    render(<HolidayCalendar holidays={holidays} busy={false} post={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: /15 Poush 2083/ })[0]);
    expect(screen.getByDisplayValue('Tamu Lhosar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }));
    expect(screen.getByText(/Week of/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'List' }));
    expect(screen.getAllByText(/15 Poush 2083 · 30 Dec 2026/).length).toBeGreaterThan(1);
  });
});
