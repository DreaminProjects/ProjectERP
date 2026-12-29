import type { AppPage } from '../../lib/routing';

/**
 * New-tenant setup checklist (Zeigarnik / Goal-Gradient): the three steps
 * between an empty workspace and a working shop, derived from real record
 * counts — never faked. The card disappears when every step is done, and an
 * owner who already knows the ropes can dismiss it per tenant.
 */

export interface SetupCounts {
  productCount: number;
  /** Products with stock on hand (opening stock / received purchases). */
  stockedProductCount: number;
  saleCount: number;
}

export interface SetupStep {
  id: 'products' | 'stock' | 'sale';
  label: string;
  description: string;
  done: boolean;
  page: AppPage;
  actionLabel: string;
}

export function setupSteps(counts: SetupCounts): SetupStep[] {
  return [
    {
      id: 'products',
      label: 'Add your products',
      description: 'Create the items you sell, with their prices.',
      done: counts.productCount > 0,
      page: 'inventory',
      actionLabel: 'Add products',
    },
    {
      id: 'stock',
      label: 'Add opening stock',
      description: 'Record what is already on your shelves, or receive a purchase.',
      done: counts.stockedProductCount > 0,
      page: 'inventory',
      actionLabel: 'Add opening stock',
    },
    {
      id: 'sale',
      label: 'Record your first sale',
      description: 'Save a sales receipt; stock and customer balance update together.',
      done: counts.saleCount > 0,
      page: 'sales',
      actionLabel: 'Record first sale',
    },
  ];
}

export function setupComplete(counts: SetupCounts): boolean {
  return setupSteps(counts).every((step) => step.done);
}

/** The one primary next action: the first unfinished step, or null when done. */
export function nextSetupStep(counts: SetupCounts): SetupStep | null {
  return setupSteps(counts).find((step) => !step.done) ?? null;
}

export function setupDismissKey(tenantId: string): string {
  return `projecterp.setup-checklist-dismissed.${tenantId}`;
}

export function isSetupDismissed(tenantId: string): boolean {
  try {
    return localStorage.getItem(setupDismissKey(tenantId)) === '1';
  } catch {
    return false;
  }
}

export function dismissSetup(tenantId: string): void {
  try {
    localStorage.setItem(setupDismissKey(tenantId), '1');
  } catch {
    /* storage blocked — checklist simply stays visible */
  }
}
