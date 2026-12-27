import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CategorySelect, mergeProductCategories } from './categories';

afterEach(cleanup);

describe('product category dropdown', () => {
  it('merges defaults with existing shop categories without duplicates', () => {
    expect(mergeProductCategories(['Furniture', 'Sheet goods', ' furniture ', ''])).toEqual([
      'Furniture', 'Raw material', 'Kitchen', 'Living room', 'Bedroom',
      'Hardware', 'Tiles & sanitary', 'Electrical', 'Other', 'Sheet goods',
    ]);
  });

  it('offers defaults, existing categories and add-new typing', () => {
    const onChange = vi.fn();
    render(<CategorySelect value="" existingCategories={['Sheet goods']} onChange={onChange} />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Category' }));
    for (const name of ['Furniture', 'Raw material', 'Kitchen', 'Living room', 'Bedroom', 'Hardware', 'Tiles & sanitary', 'Electrical', 'Other', 'Sheet goods', '+ Add new category…']) {
      expect(screen.getByRole('option', { name })).toBeTruthy();
    }
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'Raw material' } });
    expect(onChange).toHaveBeenCalledWith('Raw material');
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: '__add_new_category__' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Outdoor furniture' } });
    expect(onChange).toHaveBeenLastCalledWith('Outdoor furniture');
  });
});
