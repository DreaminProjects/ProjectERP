import { describe, expect, it } from 'vitest';
import {
  firstInvalidFieldId,
  hasMoneyFormErrors,
  validateMoneyForm,
  validateQuantity,
  validateRate,
  validateTrialForm,
} from './validation';

describe('money form validation', () => {
  it('requires quantity greater than 0', () => {
    expect(validateQuantity('')).toContain('greater than 0');
    expect(validateQuantity('0')).toContain('greater than 0');
    expect(validateQuantity('-2')).toContain('greater than 0');
    expect(validateQuantity('abc')).toContain('greater than 0');
    expect(validateQuantity('2')).toBe('');
    expect(validateQuantity('0.5')).toBe('');
  });

  it('requires a rate, allowing 0 for a free item', () => {
    expect(validateRate('')).toContain('Enter a rate');
    expect(validateRate('-100')).toContain('0 or more');
    expect(validateRate('0')).toBe('');
    expect(validateRate('65000')).toBe('');
    expect(validateRate('99.999')).toContain('two decimals');
  });

  it('flags party, product, quantity, rate and paid together', () => {
    const errors = validateMoneyForm({
      lines: [{ productId: '', quantity: '0', unitPriceNpr: '' }],
      partyRequired: true,
      partySelected: false,
      partyLabel: 'customer',
      productRequired: true,
      paidNpr: '-5',
    });
    expect(hasMoneyFormErrors(errors)).toBe(true);
    expect(errors.party).toContain('Select a customer');
    expect(errors.lines['0.product']).toBeTruthy();
    expect(errors.lines['0.quantity']).toBeTruthy();
    expect(errors.lines['0.rate']).toBeTruthy();
    expect(errors.paidNpr).toBeTruthy();
    expect(firstInvalidFieldId(errors, 'txn')).toBe('txn-party');
  });

  it('accepts a complete sale line with an inline new party', () => {
    const errors = validateMoneyForm({
      lines: [{ productId: 'p1', quantity: '1', unitPriceNpr: '65000' }],
      partyRequired: true,
      partySelected: true,
      productRequired: true,
      paidNpr: '0',
    });
    expect(hasMoneyFormErrors(errors)).toBe(false);
    expect(firstInvalidFieldId(errors, 'txn')).toBeNull();
  });

  it('allows walk-in documents without a party', () => {
    const errors = validateMoneyForm({
      lines: [{ productName: 'Chair', quantity: '2', unitPriceNpr: '5000' }],
      partyRequired: false,
      partySelected: false,
      productRequired: true,
    });
    expect(hasMoneyFormErrors(errors)).toBe(false);
  });
});

describe('trial form validation (Krishna 2026-12-27 screenshots)', () => {
  const valid = {
    companyName: 'Daunne furniture', companyDomain: '', businessType: 'furniture',
    location: 'Kawasoti-4', expectedMonthlySalesNpr: '10000',
    ownerName: 'Ram Gaire', ownerEmail: 'owner@business.com', planCode: 'enterprise',
  };
  it('accepts monthly sales 10000 (the value the native tooltip rejected)', () => {
    expect(validateTrialForm(valid)).toEqual({});
  });
  it('accepts comma-grouped sales and a real domain with protocol', () => {
    expect(validateTrialForm({ ...valid, expectedMonthlySalesNpr: '5,00,000', companyDomain: 'https://daunnefurniture.com.np/' })).toEqual({});
  });
  it('rejects a bare word as domain with the exact plain message', () => {
    expect(validateTrialForm({ ...valid, companyDomain: 'furniture' }).companyDomain)
      .toBe('Enter a valid company domain or leave it blank.');
  });
  it('rejects non-numeric sales, bad email and missing fields in plain words', () => {
    const errors = validateTrialForm({ ...valid, companyName: '', location: '', ownerName: '', ownerEmail: 'not-an-email', expectedMonthlySalesNpr: 'ten thousand', planCode: '' });
    expect(errors.expectedMonthlySalesNpr).toContain('numbers only');
    expect(errors.ownerEmail).toContain('valid email');
    expect(errors.companyName).toContain('business name');
    expect(errors.location).toContain('Kawasoti-4');
    expect(errors.planCode).toContain('Choose a plan');
  });
});
