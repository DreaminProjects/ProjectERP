import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ToastHost } from '../../components/ui-states';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductionPage } from './ProductionPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('manufacturing production workflow', () => {
  it('creates a draft without stock changes and posts actual inputs and costs on completion', async () => {
    const finishedProduct = {
      id: '550e8400-e29b-41d4-a716-446655440013',
      sku: 'TABLE-1',
      name: 'Dining table',
      base_unit_code: 'piece',
    };
    const materialProduct = {
      id: '550e8400-e29b-41d4-a716-446655440014',
      sku: 'WOOD-1',
      name: 'Oak board',
      base_unit_code: 'piece',
    };
    const draft = {
      id: '550e8400-e29b-41d4-a716-446655440012',
      order_number: 'MFG-TEST0001',
      reference: 'JOB-1',
      output_product_id: finishedProduct.id,
      warehouse_code: 'MAIN',
      planned_quantity: '4.0000',
      produced_quantity: null,
      material_cost_npr: '0.00',
      labor_cost_npr: '0.00',
      equipment_cost_npr: '0.00',
      total_cost_npr: '0.00',
      status: 'draft',
      notes: '',
      created_at: '2026-03-01T00:00:00.000Z',
      completed_at: null,
      materials: [],
    };
    const completed = {
      ...draft,
      produced_quantity: '4.0000',
      material_cost_npr: '200.00',
      labor_cost_npr: '150.00',
      equipment_cost_npr: '50.00',
      total_cost_npr: '400.00',
      status: 'completed',
      completed_at: '2026-03-01T01:00:00.000Z',
      materials: [{
        product_id: materialProduct.id,
        product_name: materialProduct.name,
        quantity: '2.0000',
        unit_code: 'piece',
        unit_cost_npr: '100.000000',
        cost_npr: '200.00',
      }],
    };
    let currentOrder: typeof draft | typeof completed | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [finishedProduct, materialProduct] });
      if (url.endsWith('/inventory/balances')) {
        return response({ balances: [{
          product_id: materialProduct.id,
          warehouse_code: 'MAIN',
          quantity: '8.0000',
        }] });
      }
      if (url.endsWith('/inventory/production-orders') && init?.method === 'POST') {
        currentOrder = draft;
        return response({ productionOrder: draft, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/production-orders') && init?.method !== 'POST') {
        return response({ orders: currentOrder ? [currentOrder] : [] });
      }
      if (url.endsWith(`/inventory/production-orders/${draft.id}/complete`)) {
        currentOrder = completed;
        return response({ productionOrder: completed, duplicate: false }, 201);
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><ProductionPage accessToken="test-access-token" /></>);

    await screen.findByRole('heading', { name: 'Manufacturing' });
    fireEvent.change(screen.getByLabelText('Finished product'), { target: { value: finishedProduct.id } });
    fireEvent.change(screen.getByLabelText('Planned output quantity'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Reference (optional)'), { target: { value: 'JOB-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create production order' }));

    await screen.findByRole('heading', { name: `Complete ${draft.order_number}` });
    const createCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/production-orders') && init?.method === 'POST',
    );
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({
      outputProductId: finishedProduct.id,
      plannedQuantity: '4',
      warehouseCode: 'MAIN',
      reference: 'JOB-1',
    });
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/movements') && init?.method === 'POST',
    )).toBe(false);

    fireEvent.change(screen.getByLabelText('Material product'), { target: { value: materialProduct.id } });
    fireEvent.change(screen.getByLabelText(`Actual quantity ${materialProduct.name}`), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Actual direct labor cost (NPR)'), { target: { value: '150.00' } });
    fireEvent.change(screen.getByLabelText('Actual equipment cost (NPR)'), { target: { value: '50.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete production and post inventory' }));

    await screen.findByText(/MFG-TEST0001 completed/);
    const completionCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith(`/inventory/production-orders/${draft.id}/complete`) && init?.method === 'POST',
    );
    expect(JSON.parse(String(completionCall?.[1]?.body))).toMatchObject({
      producedQuantity: '4.0000',
      materials: [{
        productId: materialProduct.id,
        quantity: '2',
        unitCode: 'piece',
      }],
      laborCostNpr: '150.00',
      equipmentCostNpr: '50.00',
    });
  });
});
