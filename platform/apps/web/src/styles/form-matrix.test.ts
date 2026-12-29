import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/form-matrix.css'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const txn = readFileSync(join(process.cwd(), 'src/features/transactions/BusinessTransactionsPage.tsx'), 'utf8');
const palette = readFileSync(join(process.cwd(), 'src/styles/hrms-palette.css'), 'utf8');
const previewCss = readFileSync(join(process.cwd(), 'src/styles/receipt-preview.css'), 'utf8');

describe('form matrix layout', () => {
  it('loads after professional layout as the final form layer', () => {
    expect(main.indexOf('form-matrix.css')).toBeGreaterThan(main.indexOf('professional-layout.css'));
  });
  it('uses balanced two-column forms and one column on phones', () => {
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toContain('@media (max-width: 720px)');
    expect(css).toContain('.transaction-top-matrix { grid-template-columns: minmax(0, 1fr); }');
  });
  it('pairs sales party with reference/warehouse and keeps receipt history full width', () => {
    expect(txn).toContain('transaction-top-matrix');
    expect(txn).toContain('transaction-meta-grid');
    expect(txn).toContain('transaction-bottom-matrix');
    expect(css).toContain('@media (min-width: 1500px)');
    expect(css).not.toContain('transaction-collection');
    expect(txn).not.toContain('Open Payments');
    expect(css).toContain('margin: 14px 76px 0 0');
  });
});

describe('HRMS palette', () => {
  it('loads last with exact slate tokens and green primary', () => {
    expect(main.indexOf('hrms-palette.css')).toBeGreaterThan(main.indexOf('form-matrix.css'));
    for (const token of ['#F8FAFC', '#FFFFFF', '#0F172A', '#475569', '#64748B', '#E2E8F0', '#F1F5F9', '#166534']) {
      expect(palette).toContain(token);
    }
    expect(palette).not.toContain('#2563EB');
  });
});

describe('sales receipt preview pattern', () => {
  it('plain header, 62/38 workspace, live draft preview without fake number', () => {
    expect(txn).not.toContain('txn-banner');
    expect(txn).toContain('Draft preview');
    expect(txn).toContain('receipt number is assigned when you save');
    expect(previewCss).toContain('62fr');
    expect(previewCss).toContain('38fr');
    expect(main.indexOf('receipt-preview.css')).toBeGreaterThan(main.indexOf('hrms-palette.css'));
  });
});
