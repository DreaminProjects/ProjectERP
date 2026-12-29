import { describe, expect, it } from 'vitest';
import { adToBs, bsLabel, bsMonthDays, bsToAd, devanagariNumber, shiftBsMonth } from './bs-calendar';

describe('Bikram Sambat conversion', () => {
  it('maps today boundary 29 Dec 2026 to 14 Poush 2083', () => {
    expect(adToBs('2026-12-29')).toEqual({ year: 2083, month: 9, day: 14 });
    expect(bsLabel(adToBs('2026-12-29'))).toBe('14 Poush 2083');
  });
  it('handles Poush start/end and Magh boundary', () => {
    expect(adToBs('2026-12-16')).toEqual({ year: 2083, month: 9, day: 1 });
    expect(adToBs('2027-01-14')).toEqual({ year: 2083, month: 9, day: 30 });
    expect(adToBs('2027-01-15')).toEqual({ year: 2083, month: 10, day: 1 });
    expect(bsMonthDays(2083, 9)).toBe(30);
    expect(bsMonthDays(2083, 10)).toBe(29);
  });
  it('handles BS new year boundaries', () => {
    expect(adToBs('2026-04-13')).toEqual({ year: 2082, month: 12, day: 30 });
    expect(adToBs('2026-04-14')).toEqual({ year: 2083, month: 1, day: 1 });
    expect(bsToAd({ year: 2083, month: 9, day: 14 })).toBe('2026-12-29');
  });
  it('shifts months across years and renders Devanagari numerals', () => {
    expect(shiftBsMonth(2083, 12, 1)).toEqual({ year: 2084, month: 1 });
    expect(shiftBsMonth(2083, 1, -1)).toEqual({ year: 2082, month: 12 });
    expect(devanagariNumber(14)).toBe('१४');
    expect(devanagariNumber(30)).toBe('३०');
  });
});
