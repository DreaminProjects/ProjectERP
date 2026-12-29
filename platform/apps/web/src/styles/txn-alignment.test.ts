import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/txn-alignment.css'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');

describe('sales/purchase item alignment', () => {
  it('header and rows share one fixed-column grid', () => {
    expect(css).toContain('grid-template-columns: minmax(180px, 1fr) 76px 104px 148px 172px 44px');
    expect(css).toContain('.txn-workspace .transaction-table-head');
    expect(css).toContain('align-items: start');
  });
  it('total is right-aligned tabular in reserved width, footer blocks fixed', () => {
    expect(css).toContain('justify-content: flex-end');
    expect(css).toContain('font-variant-numeric: tabular-nums');
    expect(css).toContain('flex-basis: 208px');
  });
  it('alignment layer loads last', () => {
    expect(main.indexOf("txn-alignment.css")).toBeGreaterThan(main.indexOf("inventory.css"));
  });
});
