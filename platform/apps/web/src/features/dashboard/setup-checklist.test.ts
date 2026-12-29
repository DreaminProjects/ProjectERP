import { describe, expect, it } from 'vitest';
import {
  dismissSetup,
  isSetupDismissed,
  nextSetupStep,
  setupComplete,
  setupSteps,
} from './setup-checklist';

describe('new-tenant setup checklist', () => {
  it('starts at adding products for an empty workspace', () => {
    const counts = { productCount: 0, stockedProductCount: 0, saleCount: 0 };
    expect(setupComplete(counts)).toBe(false);
    expect(nextSetupStep(counts)?.id).toBe('products');
    expect(nextSetupStep(counts)?.page).toBe('inventory');
  });

  it('moves to opening stock, then first sale, from real counts', () => {
    expect(nextSetupStep({ productCount: 3, stockedProductCount: 0, saleCount: 0 })?.id).toBe('stock');
    const stocked = { productCount: 3, stockedProductCount: 2, saleCount: 0 };
    expect(nextSetupStep(stocked)?.id).toBe('sale');
    expect(nextSetupStep(stocked)?.page).toBe('sales');
    expect(setupSteps(stocked).map((step) => step.done)).toEqual([true, true, false]);
  });

  it('disappears when complete', () => {
    const done = { productCount: 1, stockedProductCount: 1, saleCount: 1 };
    expect(setupComplete(done)).toBe(true);
    expect(nextSetupStep(done)).toBeNull();
  });

  it('dismissal is per tenant', () => {
    expect(isSetupDismissed('tenant-a')).toBe(false);
    dismissSetup('tenant-a');
    expect(isSetupDismissed('tenant-a')).toBe(true);
    expect(isSetupDismissed('tenant-b')).toBe(false);
  });
});
