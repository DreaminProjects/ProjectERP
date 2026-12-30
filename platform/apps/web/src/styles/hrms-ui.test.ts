import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/lime-theme.css'), 'utf8');
const app = readFileSync(join(process.cwd(), 'src/app/App.tsx'), 'utf8');
const overview = readFileSync(join(process.cwd(), 'src/features/dashboard/OverviewDashboard.tsx'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');

describe('HRMS-style dashboard trial', () => {
  it('lime theme loads last, screen only, with no blue or purple', () => {
    expect(main.indexOf("lime-theme.css")).toBeGreaterThan(main.indexOf("responsive.css"));
    expect(css).toContain('@media screen');
    expect(css).toContain('#A3D635');
    expect(css).toContain('#111827');
    expect(css.toLowerCase()).not.toMatch(/#(2563eb|1d4ed8|3b82f6|7c3aed|8b5cf6)/);
  });
  it('uses grouped sidebar and workspace/search/date/profile topbar', () => {
    for (const group of ['MAIN', 'OPERATIONS', 'FINANCE', 'PEOPLE / HRMS', 'COMMUNICATION', 'SETTINGS']) expect(app).toContain(`label: '${group}'`);
    expect(app).toContain('topbar-workspace');
    expect(app).toContain('Search customers, suppliers, invoices, payments');
    expect(app).toContain('topbar-date');
  });
  it('shows real-data panels, eight KPIs and honest announcements', () => {
    expect(overview).toContain('Sales overview');
    expect(overview).toContain('Needs attention');
    expect(overview).toContain('CRM pipeline');
    expect(overview).toContain('Gross profit');
    expect(overview).toContain('Low-stock items');
    expect(overview).toContain('No announcements yet');
    expect(overview).toContain('kpis.map');
  });
});
