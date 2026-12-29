// Bikram Sambat month lengths are published year by year (29-32 days),
// so conversion uses a table, never a fixed AD offset. Anchor:
// 1 Baisakh 2078 BS = 14 April 2021 AD. 2084-2085 are provisional
// projections until the official calendar is gazetted.
export const BS_MONTHS = ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'] as const;
export const BS_MONTH_DAYS: Record<number, number[]> = {
  2078: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2082: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30],
  2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30],
};
export const BS_MIN_YEAR = 2078;
export const BS_MAX_YEAR = 2085;
const ANCHOR_AD = Date.UTC(2021, 3, 14);
const DAY_MS = 86400000;

export type BsDate = { year: number; month: number; day: number };

export function bsMonthDays(year: number, month: number): number {
  const days = BS_MONTH_DAYS[year]?.[month - 1];
  if (!days) throw new RangeError(`BS calendar table covers ${BS_MIN_YEAR}-${BS_MAX_YEAR}.`);
  return days;
}

export function adToBs(iso: string): BsDate {
  let offset = Math.round((Date.parse(`${iso}T00:00:00Z`) - ANCHOR_AD) / DAY_MS);
  if (Number.isNaN(offset) || offset < 0) throw new RangeError(`Date is before the BS calendar table (${BS_MIN_YEAR} BS).`);
  for (let year = BS_MIN_YEAR; year <= BS_MAX_YEAR; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const days = BS_MONTH_DAYS[year][month - 1];
      if (offset < days) return { year, month, day: offset + 1 };
      offset -= days;
    }
  }
  throw new RangeError(`Date is after the BS calendar table (${BS_MAX_YEAR} BS).`);
}

export function bsToAd({ year, month, day }: BsDate): string {
  if (day < 1 || day > bsMonthDays(year, month)) throw new RangeError('Invalid BS day for this month.');
  let offset = day - 1;
  for (let y = BS_MIN_YEAR; y < year; y += 1) offset += BS_MONTH_DAYS[y].reduce((a, b) => a + b, 0);
  for (let m = 1; m < month; m += 1) offset += BS_MONTH_DAYS[year][m - 1];
  return new Date(ANCHOR_AD + offset * DAY_MS).toISOString().slice(0, 10);
}

export function shiftBsMonth(year: number, month: number, delta: number): { year: number; month: number } | null {
  const index = year * 12 + (month - 1) + delta;
  const next = { year: Math.floor(index / 12), month: (index % 12) + 1 };
  return next.year < BS_MIN_YEAR || next.year > BS_MAX_YEAR ? null : next;
}

export const bsLabel = ({ year, month, day }: BsDate) => `${day} ${BS_MONTHS[month - 1]} ${year}`;
export const devanagariNumber = (value: number | string) =>
  String(value).replace(/\d/g, (d) => '०१२३४५६७८९'[Number(d)]);
