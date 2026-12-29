import { useMemo, useState } from 'react';
import { CustomSelect } from '../../components/controls';

/* Shared product categories (Krishna feedback 2026-12-28): owners pick from a
   dropdown instead of typing freehand, existing shop categories are merged in,
   and "Add new category" still allows typing a custom one. */
export const defaultProductCategories = [
  'Furniture',
  'Raw material',
  'Kitchen',
  'Living room',
  'Bedroom',
  'Hardware',
  'Tiles & sanitary',
  'Electrical',
  'Other',
];

const ADD_NEW = '__add_new_category__';

export function mergeProductCategories(existing: Iterable<string>): string[] {
  const merged = [...defaultProductCategories];
  const seen = new Set(merged.map((category) => category.toLowerCase()));
  for (const category of existing) {
    const trimmed = category.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      merged.push(trimmed);
      seen.add(trimmed.toLowerCase());
    }
  }
  return merged;
}

interface CategorySelectProps {
  value: string;
  existingCategories?: Iterable<string>;
  onChange: (category: string) => void;
}

export function CategorySelect({ value, existingCategories = [], onChange }: CategorySelectProps) {
  const [addingNew, setAddingNew] = useState(false);
  const categories = useMemo(
    () => mergeProductCategories([...existingCategories, value]),
    // existingCategories is rebuilt by callers each render; join for stability.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [Array.from(existingCategories).join('|'), value],
  );

  return (
    <label>
      Category
      <CustomSelect
        aria-label="Category"
        value={addingNew ? ADD_NEW : value}
        placeholder="Select category, e.g. Furniture"
        onChange={(event) => {
          if (event.target.value === ADD_NEW) {
            setAddingNew(true);
            onChange('');
          } else {
            setAddingNew(false);
            onChange(event.target.value);
          }
        }}
      >
        <option value="">Select category</option>
        {categories.map((category) => (
          <option key={category} value={category}>{category}</option>
        ))}
        <option value={ADD_NEW}>+ Add new category…</option>
      </CustomSelect>
      <small className="field-hint">Or add your own.</small>
      {addingNew && (
        <input
          aria-label="New category"
          maxLength={100}
          placeholder="e.g. Outdoor furniture"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}

export type ProductType = 'finished_good' | 'raw_material';
export const productTypeOptions: { value: ProductType; label: string }[] = [
  { value: 'finished_good', label: 'Finished good (sellable)' },
  { value: 'raw_material', label: 'Raw material (non-selling)' },
];
// Legacy consumable rows display as raw material (Krishna 2026-12-28).
export const normalizeProductType = (type: unknown): ProductType =>
  type === 'raw_material' || type === 'consumable' ? 'raw_material' : 'finished_good';
export const productTypeLabel = (type: string) =>
  productTypeOptions.find((option) => option.value === normalizeProductType(type))?.label ?? 'Finished good (sellable)';
