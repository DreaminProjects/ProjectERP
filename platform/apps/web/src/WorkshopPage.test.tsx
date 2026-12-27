import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkshopPage } from './WorkshopPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe('custom workshop orders', () => {
  it('requires explicit dimensions and keeps unavailable material prices unpriced without issuing stock', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/inventory/parties')) {
        return response({ parties: [{
          id: '550e8400-e29b-41d4-a716-446655440004',
          party_type: 'customer',
          name: 'Existing Customer',
          phone: '',
          email: '',
          balance_npr: '0.00',
        }] });
      }
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/custom-orders/material-forecast')) return response({ forecast: [] });
      if (url.endsWith('/inventory/custom-orders')) return response({ orders: [] });
      if (url.endsWith('/inventory/custom-orders/predict-materials') && init?.method === 'POST') {
        return response({
          predictions: [{
            materialType: 'plywood_board',
            productId: null,
            materialName: 'Plywood estimate',
            unitCode: 'sheet',
            requiredQuantity: '2.00',
            estimatedUnitCostNpr: null,
            predictionNote: 'Calculated from dimensions.',
            availableStock: '0.0000',
            shortageQuantity: '2.0000',
          }],
          estimatedTotalCostNpr: '0.00',
          unpricedMaterials: 1,
          historicalSamplesUsed: 0,
        });
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<WorkshopPage accessToken="test-access-token" title="Workshop" />);


    // Clean sections; customer details stay on Customers page.
    for (const name of ['Customer section', 'Item section', 'Money section', 'Workshop section', 'Materials section']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
    expect(screen.queryByLabelText('Find customer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create new customer' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Height (ft)')).toHaveAttribute('placeholder', 'e.g. 7');
    fireEvent.click(screen.getByRole('button', { name: 'New customer' }));
    expect(screen.getByRole('dialog', { name: 'Quick create customer' })).toBeInTheDocument();
    const predictButton = screen.getByRole('button', { name: 'Predict materials' });
    expect(predictButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'wardrobe' } });
    fireEvent.change(screen.getByLabelText('Length (ft)'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Width / depth (ft)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Height (ft)'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plywood / MDF' }));

    expect(predictButton).toBeEnabled();
    fireEvent.click(predictButton);
    await screen.findByText(/1 line\(s\) have no catalog or historical price/);
    expect(screen.getByLabelText('Est. unit cost (NPR)')).toHaveValue('');

    const predictionRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/custom-orders/predict-materials') && init?.method === 'POST',
    );
    expect(JSON.parse(String(predictionRequest?.[1]?.body))).toMatchObject({
      itemCategory: 'wardrobe',
      lengthFt: '6',
      widthFt: '2',
      heightFt: '7',
      materialTypes: ['plywood_board'],
    });
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).includes('/inventory/movements') && init?.method === 'POST',
    )).toBe(false);
  });

  it('keeps orders visible and reports a material forecast failure independently', async () => {
    let forecastRequests = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/custom-orders/material-forecast')) {
        forecastRequests += 1;
        return forecastRequests === 1
          ? response({ message: 'Forecast service unavailable.' }, 500)
          : response({ forecast: [] });
      }
      if (url.endsWith('/inventory/custom-orders')) {
        return response({ orders: [{
          id: 'order-1',
          order_number: 'WO-2026-0001',
          party_id: 'customer-1',
          party_name: 'Asha Furniture',
          party_phone: '9800000000',
          title: 'Walnut wardrobe',
          item_category: 'wardrobe',
          quantity: 1,
          length_ft: '6',
          width_ft: '2',
          height_ft: '7',
          material_types: ['solid_wood'],
          specifications: '',
          assigned_to: 'Workshop team',
          status: 'confirmed',
          warehouse_code: 'MAIN',
          quoted_price_npr: '50000.00',
          deposit_npr: '10000.00',
          balance_npr: '40000.00',
          estimated_material_cost_npr: '15000.00',
          due_date: null,
          notes: '',
          material_count: 2,
          shortage_count: 1,
          created_at: '2026-12-20T00:00:00.000Z',
        }] });
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<WorkshopPage accessToken="test-access-token" title="Workshop" />);

    expect(await screen.findByText('WO-2026-0001')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Forecast service unavailable.');
    expect(screen.getByText('Walnut wardrobe')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(forecastRequests).toBe(2);
    const search = screen.getByLabelText('Search workshop orders');
    fireEvent.change(search, { target: { value: 'no matching order' } });
    expect(screen.queryByText('WO-2026-0001')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'Asha' } });
    expect(screen.getByText('WO-2026-0001')).toBeInTheDocument();
  });
});
