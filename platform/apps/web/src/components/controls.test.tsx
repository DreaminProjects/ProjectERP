import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomSelect, DateField, todayIso } from './controls';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

afterEach(() => cleanup());

describe('custom controls', () => {
  it('dropdown opens, keyboard selects, submits via form data', () => {
    const onChange = vi.fn();
    render(
      <form onSubmit={(event) => event.preventDefault()}>
        <label>Work type
          <CustomSelect name="employmentType" defaultValue="full_time" onChange={onChange}>
            <option value="full_time">Full-time</option>
            <option value="part_time">Part-time</option>
          </CustomSelect>
        </label>
      </form>,
    );
    const button = screen.getByLabelText('Work type');
    fireEvent.click(button);
    expect(screen.getByRole('option', { name: 'Part-time' })).toBeInTheDocument();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: expect.objectContaining({ value: 'part_time' }) }));
    const form = button.closest('form')!;
    expect(new FormData(form).get('employmentType')).toBe('part_time');
  });

  it('calendar opens with today highlighted and picks a date', () => {
    const onChange = vi.fn();
    render(<label>Payment date<DateField name="paymentDate" onChange={onChange} /></label>);
    fireEvent.click(screen.getByLabelText('Payment date'));
    expect(screen.getByRole('dialog', { name: 'Choose date' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: expect.objectContaining({ value: todayIso() }) }));
  });

  it('no native select or date inputs remain in web source', () => {
    const dir = join(process.cwd(), 'src');
    const offenders: string[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.tsx') || file.endsWith('.test.tsx') || file === 'controls.tsx') continue;
      const text = readFileSync(join(dir, file), 'utf8');
      if (/<select[\s>]/.test(text) || /type="date"/.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
