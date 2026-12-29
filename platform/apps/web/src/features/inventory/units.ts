/* Shared unit choices so owners pick from a list instead of typing codes
   freehand (Krishna feedback 2026-12-27). Values stay short lowercase codes
   because they are stored on products and used in stock conversions. */
export const unitOptions: { value: string; label: string }[] = [
  { value: 'piece', label: 'Piece' },
  { value: 'set', label: 'Set' },
  { value: 'pair', label: 'Pair' },
  { value: 'dozen', label: 'Dozen' },
  { value: 'box', label: 'Box' },
  { value: 'bundle', label: 'Bundle' },
  { value: 'sheet', label: 'Sheet' },
  { value: 'roll', label: 'Roll' },
  { value: 'kg', label: 'Kilogram (kg)' },
  { value: 'gram', label: 'Gram' },
  { value: 'litre', label: 'Litre' },
  { value: 'metre', label: 'Metre' },
  { value: 'foot', label: 'Foot' },
  { value: 'sqft', label: 'Square foot (sqft)' },
];
