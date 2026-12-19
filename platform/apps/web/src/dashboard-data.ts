export type BusinessType = 'furniture' | 'tiles_marble' | 'hardware';
export type ReviewChoice = 'keep' | 'remove' | 'discuss';

export interface ReviewFeature {
  id: string;
  title: string;
  description: string;
  group: 'People & pay' | 'Credit & collections' | 'Industry workflow';
}

export interface DashboardProfile {
  label: string;
  shortLabel: string;
  description: string;
  modules: string[];
  industryFeatures: ReviewFeature[];
}

export const businessTypes: { id: BusinessType; label: string; icon: string }[] = [
  { id: 'furniture', label: 'Furniture', icon: 'F' },
  { id: 'tiles_marble', label: 'Tiles & Marble', icon: 'T' },
  { id: 'hardware', label: 'Hardware', icon: 'H' },
];

export const sharedReviewFeatures: ReviewFeature[] = [
  {
    id: 'full-time-attendance',
    title: 'Full-time employee attendance',
    description: 'Daily attendance, leave, shifts, and monthly timesheets.',
    group: 'People & pay',
  },
  {
    id: 'part-time-attendance',
    title: 'Part-time employee attendance',
    description: 'Hourly or shift-based attendance with configurable pay periods.',
    group: 'People & pay',
  },
  {
    id: 'employee-payees-partial-pay',
    title: 'Employee payees & partial pay',
    description: 'Employee/payee records, salary advances, and partial wage settlements.',
    group: 'People & pay',
  },
  {
    id: 'supplier-credit',
    title: 'Supplier credit',
    description: 'Track supplier balances, due dates, payments, and purchase-credit history.',
    group: 'Credit & collections',
  },
  {
    id: 'customer-credit',
    title: 'Customer credit',
    description: 'Track customer credit limits, outstanding balances, and collection follow-ups.',
    group: 'Credit & collections',
  },
];

export const dashboards: Record<BusinessType, DashboardProfile> = {
  furniture: {
    label: 'Furniture store',
    shortLabel: 'Furniture',
    description: 'Furniture inventory, purchasing, sales, and employee workflows.',
    modules: ['Showroom', 'Custom orders', 'Bill of materials', 'Workshop', 'Materials', 'Customer credit'],
    industryFeatures: [
      { id: 'furniture-bom', title: 'Furniture bill of materials', description: 'Plan materials and labor for made-to-order pieces.', group: 'Industry workflow' },
      { id: 'furniture-workshop', title: 'Workshop jobs & delivery dates', description: 'Track production stages and promised delivery dates.', group: 'Industry workflow' },
      { id: 'furniture-variants', title: 'Furniture variants & deposits', description: 'Manage size, finish, fabric choices, and customer deposits.', group: 'Industry workflow' },
    ],
  },
  tiles_marble: {
    label: 'Tiles & marble store',
    shortLabel: 'Tiles & Marble',
    description: 'Tile and marble inventory, unit conversions, and customer projects.',
    modules: ['Area calculator', 'Shade & batch lots', 'Box conversions', 'Breakage', 'Project quotes', 'Customer credit'],
    industryFeatures: [
      { id: 'tile-area-calculator', title: 'Room area & box calculator', description: 'Convert room measurements to area and whole-box estimates.', group: 'Industry workflow' },
      { id: 'tile-shade-lots', title: 'Shade, batch & slab lots', description: 'Reserve matching tile lots and track slabs and remnants.', group: 'Industry workflow' },
      { id: 'tile-breakage', title: 'Breakage & project quotes', description: 'Record damage and prepare measurement-sheet quotes.', group: 'Industry workflow' },
    ],
  },
  hardware: {
    label: 'Hardware store',
    shortLabel: 'Hardware',
    description: 'Hardware inventory, multiple units, purchasing, and sales.',
    modules: ['Multi-unit stock', 'Godowns & transfers', 'Contractor ledger', 'Purchase orders', 'Cheques', 'Customer credit'],
    industryFeatures: [
      { id: 'hardware-units', title: 'Multi-unit stock & conversions', description: 'Sell and receive pieces, bags, bundles, meters, boxes, and bulk quantities.', group: 'Industry workflow' },
      { id: 'hardware-godowns', title: 'Godowns & transit challans', description: 'Track stock across stores, warehouses, and delivery vehicles.', group: 'Industry workflow' },
      { id: 'hardware-contractor-credit', title: 'Contractor credit & due cheques', description: 'Review site-wise balances, payment promises, and cheque dates.', group: 'Industry workflow' },
    ],
  },
};

export function getReviewFeatures(businessType: BusinessType): ReviewFeature[] {
  return [...sharedReviewFeatures, ...dashboards[businessType].industryFeatures];
}
