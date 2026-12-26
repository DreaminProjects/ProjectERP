import { describe, expect, it } from 'vitest';
import { canSeeFeatureReview, hashForPage, pageFromHash, resolvePage } from './routing';

describe('hash routing', () => {
  it('parses known pages from the hash', () => {
    expect(pageFromHash('#/sales')).toBe('sales');
    expect(pageFromHash('#/inventory')).toBe('inventory');
    expect(pageFromHash('#/orders')).toBe('orders');
    expect(pageFromHash('#sales')).toBe('sales');
  });

  it('falls back to overview for empty or unknown hashes', () => {
    expect(pageFromHash('')).toBe('overview');
    expect(pageFromHash('#/')).toBe('overview');
    expect(pageFromHash('#/no-such-page')).toBe('overview');
    expect(pageFromHash('#/admin')).toBe('overview');
  });

  it('round-trips page to hash', () => {
    expect(hashForPage('sales')).toBe('#/sales');
    expect(pageFromHash(hashForPage('compliance'))).toBe('compliance');
  });

  it('hides feature review from staff/member roles, keeps owner/admin', () => {
    expect(canSeeFeatureReview('owner')).toBe(true);
    expect(canSeeFeatureReview('admin')).toBe(true);
    expect(canSeeFeatureReview('staff')).toBe(false);
    expect(canSeeFeatureReview('member')).toBe(false);
    expect(canSeeFeatureReview(undefined)).toBe(false);
    expect(resolvePage('#/review', 'staff')).toBe('overview');
    expect(resolvePage('#/review', 'owner')).toBe('review');
    expect(resolvePage('#/sales', 'staff')).toBe('sales');
  });
});
