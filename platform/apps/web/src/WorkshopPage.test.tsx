import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

    const predictButton = screen.getByRole('button', { name: 'Predict materials' });
    expect(predictButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Furniture / item category'), { target: { value: 'wardrobe' } });
    fireEvent.change(screen.getByLabelText('Length (ft)'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Width / Depth (ft)'), { target: { value: '2' } });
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
});
