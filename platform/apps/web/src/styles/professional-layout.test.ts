import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/professional-layout.css'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const people = readFileSync(join(process.cwd(), 'src/features/hr/PeoplePage.tsx'), 'utf8');

describe('professional layout shell', () => {
  it('loads last and pins date/profile to the far right', () => {
    expect(main.indexOf('professional-layout.css')).toBeGreaterThan(main.indexOf('hrms.css'));
    expect(css).toContain('.topbar-date { flex:0 0 auto; margin-left:auto; }');
    expect(css).toContain('width:calc(100% - 264px)');
  });
  it('keeps panel headings inside padded panels and tables full width', () => {
    expect(css).toContain('.preview-table-panel > .page-title-row');
    expect(css).toContain('padding:16px 18px 12px');
    expect(css).toContain('table.preview-table { width:100%');
  });
  it('puts Add employee in the page header without duplicated panel title', () => {
    expect(people).toContain('Employee directory');
    expect(people).not.toContain('party-page-actions');
  });
});
