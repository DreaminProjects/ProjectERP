import { describe, expect, it } from 'vitest';
import { businessTypes, dashboards, getReviewFeatures } from './dashboard-data';

describe('industry dashboard profiles', () => {
  it('provides business-type labels and module definitions without mock metrics', () => {
    expect(businessTypes.map(({ id }) => id)).toEqual(['furniture', 'tiles_marble', 'hardware']);
    for (const { id } of businessTypes) {
      expect(Object.hasOwn(dashboards[id], 'metrics')).toBe(false);
      expect(Object.hasOwn(dashboards[id], 'workQueue')).toBe(false);
      expect(dashboards[id].industryFeatures.length).toBeGreaterThan(0);
    }
    expect(dashboards.furniture.modules).toContain('Bill of materials');
    expect(dashboards.tiles_marble.modules).toContain('Shade & batch lots');
    expect(dashboards.hardware.modules).toContain('Godowns & transfers');
  });

  it('includes the requested employee attendance, pay, supplier credit, and customer credit options', () => {
    const featureIds = getReviewFeatures('hardware').map(({ id }) => id);
    expect(featureIds).toEqual(expect.arrayContaining([
      'full-time-attendance',
      'part-time-attendance',
      'employee-payees-partial-pay',
      'supplier-credit',
      'customer-credit',
    ]));
  });
});
