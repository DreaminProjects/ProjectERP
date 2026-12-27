import { describe, expect, it } from 'vitest';
import { annualDepreciation, bookValue } from './EquipmentSection';

describe('equipment depreciation', () => {
  it('straight-line annual depreciation and book value floor at zero', () => {
    expect(annualDepreciation('150000', 10)).toBe(15000);
    const item = { id: '1', name: 'Saw', quantity: 1, location: '', purchase_date: '2020-01-01', purchase_cost_npr: '100000', condition: 'good', maintenance_note: '', useful_life_years: 10 };
    expect(bookValue(item, new Date('2025-01-01'))).toBeCloseTo(50000, -2);
    expect(bookValue(item, new Date('2040-01-01'))).toBe(0);
  });
});
