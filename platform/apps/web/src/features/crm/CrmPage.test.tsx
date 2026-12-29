import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CrmPage } from './CrmPage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body } as Response);
const lead = {
  id: 'lead-1', name: 'Ram Sharma', company: 'Hotel Everest', phone: '9812345678', email: '',
  source: 'whatsapp', product_interest: 'Sofa 4 head', expected_amount_npr: '65000', probability: 40,
  stage: 'contacted', assigned_employee_id: 'e1', assigned_employee_name: 'Karan',
  next_follow_up_at: '2026-12-30T05:00:00.000Z', notes: 'Asked delivery date',
};
const payload = {
  leads: [lead], employees: [{ id: 'e1', name: 'Karan' }], customers: [],
  activities: [{ id: 'a1', lead_id: 'lead-1', activity_type: 'call', title: 'Called Ram',
    details: 'Interested', due_at: null, done_at: '2026-12-29T05:00:00.000Z', created_at: '2026-12-29T05:00:00.000Z' }],
  kpis: { openLeads: 1, pipelineValueNpr: 65000, followUpsToday: 0, overdue: 0, wonThisMonth: 0, conversionRate: 0 },
  reports: { bySource: [{ name: 'whatsapp', count: 1, valueNpr: 65000, won: 0 }],
    byStage: [{ name: 'contacted', count: 1, valueNpr: 65000, won: 0 }],
    byAssignee: [{ name: 'Karan', count: 1, valueNpr: 65000, won: 0 }] },
};

describe('CRM pipeline', () => {
  it('shows KPIs, kanban card, drawer timeline and conversion actions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(payload)));
    render(<CrmPage accessToken="t" />);
    expect(await screen.findByRole('heading', { name: 'CRM Pipeline' })).toBeTruthy();
    expect(screen.getByText('Open leads')).toBeTruthy();
    expect(screen.getByText('Ram Sharma')).toBeTruthy();
    expect(screen.queryByText(/Coming soon/)).toBeNull();
    expect(screen.getByRole('button', { name: /WhatsApp lead links/ })).toBeTruthy();
    expect(document.getElementById('whatsapp-lead-links')).toBeTruthy();
    expect(document.querySelectorAll('.crm-kpi-icon')).toHaveLength(6);
    fireEvent.click(screen.getByText('Ram Sharma'));
    expect(await screen.findByText('Timeline')).toBeTruthy();
    expect(screen.getByText('Called Ram')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Quote draft' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create sale' })).toBeTruthy();
  });
  it('add lead modal is two-column form with placeholders', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(payload)));
    render(<CrmPage accessToken="t" />);
    fireEvent.click(await screen.findByRole('button', { name: /Add lead/ }));
    expect(await screen.findByRole('dialog', { name: 'Add lead' })).toBeTruthy();
    expect(screen.getByPlaceholderText('e.g. Ram Sharma')).toBeTruthy();
    expect(screen.getByPlaceholderText('e.g. Sofa 4 head')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Contact' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Opportunity' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Follow-up' })).toBeTruthy();
    expect(screen.queryByLabelText(/Lost reason/)).toBeNull();
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(screen.getByLabelText('Probability percent')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save lead' })).toBeTruthy();
  });
});
