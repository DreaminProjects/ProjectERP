import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReceiptDocument, amountInWords } from './ReceiptDocument';

const base = {
  businessName: 'Daunne furniture', invoiceNo: 'INV-1', dateIso: '2026-12-27T00:00:00Z',
  partyName: 'Ram', lines: [{ sku: 'SOF-001', name: 'Sofa', quantity: '1', unitCode: 'piece', unitPriceNpr: '65000', lineTotalNpr: '65000' }],
  totalNpr: '65000', paidNpr: '5000', balanceNpr: '60000',
};
describe('standard receipt', () => {
  it('sale without VAT is Sales Invoice, honest VAT line, words', () => {
    render(<ReceiptDocument data={{ ...base, kind: 'sale' }} />);
    expect(screen.getByRole('heading', { name: 'Sales Invoice' })).toBeTruthy();
    expect(screen.getByText('Not charged')).toBeTruthy();
    expect(screen.getByText('Sixty Five Thousand Rupees Only')).toBeTruthy();
    expect(screen.getByText('SOF-001')).toBeTruthy();
  });
  it('purchase title and VAT title only when VAT present', () => {
    const { rerender } = render(<ReceiptDocument data={{ ...base, kind: 'purchase' }} />);
    expect(screen.getByRole('heading', { name: 'Purchase Receipt' })).toBeTruthy();
    rerender(<ReceiptDocument data={{ ...base, kind: 'sale', vatNpr: '8450', totalNpr: '73450' }} />);
    expect(screen.getByRole('heading', { name: 'Tax Invoice' })).toBeTruthy();
  });
  it('shows real business identity and never Softvisory or a fake regd number', () => {
    const { rerender } = render(<ReceiptDocument data={{ ...base, kind: 'sale', identity: {
      legalName: 'Daunne Furniture Pvt. Ltd.', registrationNumber: '601234567', address: 'Kawasoti-3',
      city: 'Nawalpur', phone: '9861544600', ownerName: 'Ram Gaihre',
    } }} />);
    expect(screen.getByText('Daunne Furniture Pvt. Ltd.')).toBeTruthy();
    expect(screen.getByText('Regd/PAN: 601234567')).toBeTruthy();
    expect(screen.getByText(/Founder\/Owner: Ram Gaihre/)).toBeTruthy();
    expect(screen.queryByText(/Softvisory/)).toBeNull();
    rerender(<ReceiptDocument data={{ ...base, kind: 'sale', draft: true }} />);
    expect(screen.getByText('Regd/PAN: add in Settings')).toBeTruthy();
  });
  it('amount words lakh grouping', () => {
    expect(amountInWords(125000)).toBe('One Lakh Twenty Five Thousand Rupees Only');
  });
});
