import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HrPage } from './HrPage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const empty = {
  employees: [], departments: [], designations: [], attendance: [], leavePolicies: [],
  leaveRequests: [], leaveBalances: [], holidays: [], shiftTemplates: [], shifts: [],
  salaryStructures: [], payrollRuns: [], payslips: [], advances: [], reimbursements: [],
  messages: [], announcements: [], templates: [], outbox: [], settings: { weekend: 'Saturday' },
  reports: { employees: 0, presentToday: 0, pendingLeave: 0, pendingReimbursements: 0, payrollNetNpr: 0 },
};
function mock() {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => empty } as Response)));
}
describe('HRMS pages', () => {
  it('leave page shows policy, request and balances without fake data', async () => {
    mock(); render(<HrPage accessToken="t" section="leave" />);
    expect(await screen.findByRole('heading', { name: 'Leave Management' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Leave balances' })).toBeInTheDocument();
    expect(screen.getByText('No leave requests yet.')).toBeInTheDocument();
  });
  it('whatsapp page is honest provider not configured', async () => {
    mock(); render(<HrPage accessToken="t" section="whatsapp" />);
    expect(await screen.findByText('Provider status: not configured')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Outbox / delivery log' })).toBeInTheDocument();
  });
  it('crm is handled by CrmPage, not HR coming soon', () => {
    const { container } = render(<HrPage accessToken="t" section="crm" />);
    expect(container.textContent).not.toContain('Coming soon');
  });
});
