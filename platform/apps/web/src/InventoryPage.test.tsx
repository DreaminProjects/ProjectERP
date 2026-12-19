import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryPage } from './InventoryPage';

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

describe('live inventory workspace', () => {
  it('creates a product with a unit conversion and records its opening stock', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      sku: 'PLY-18',
      name: 'Plywood 18 mm',
      category: 'Sheet goods',
      business_type: 'furniture',
      base_unit_code: 'sheet',
      sale_price_npr: '1200.00',
      expected_cost_npr: '900.00',
      conversions: [
        { unitCode: 'box', toBaseFactor: '10.000000' },
        { unitCode: 'sheet', toBaseFactor: '1.000000' },
      ],
    };
    let productCreated = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') {
        productCreated = true;
        return response(product, 201);
      }
      if (url.endsWith('/catalog/products')) return response({ products: productCreated ? [product] : [] });
      if (url.endsWith('/inventory/movements') && init?.method === 'POST') {
        return response({ movement: { id: 'movement-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      if (url.endsWith('/inventory/balances')) {
        return response({
          balances: [{
            product_id: product.id,
            warehouse_code: 'MAIN',
            quantity: '20.0000',
            inventory_value_npr: '1800.00',
            average_unit_cost_npr: '90.000000',
          }],
        });
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory & materials" />);

    await screen.findByRole('heading', { name: 'Inventory & materials' });
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'PLY-18' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Plywood 18 mm' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '1200.00' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '90.00' } });
    fireEvent.change(screen.getByLabelText('Base unit code'), { target: { value: 'sheet' } });
    fireEvent.change(screen.getByLabelText('Optional purchase unit'), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText('Base units per purchase unit'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await screen.findByText('Product PLY-18 saved. Record its opening stock below.');

    const productRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    );
    expect(productRequest).toBeDefined();
    expect(JSON.parse(String(productRequest?.[1]?.body))).toMatchObject({
      sku: 'PLY-18',
      baseUnitCode: 'sheet',
      conversions: [{ unitCode: 'box', toBaseFactor: '10' }],
    });

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText('Cost per selected unit (NPR)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'OPENING-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record movement' }));

    await screen.findByText('Stock movement recorded.');
    await waitFor(() => expect(screen.getByText('20.0000 sheet')).toBeInTheDocument());
    const movementRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/movements') && init?.method === 'POST',
    );
    expect(JSON.parse(String(movementRequest?.[1]?.body))).toMatchObject({
      productId: product.id,
      type: 'opening',
      quantity: '2',
      unitCode: 'box',
      unitCostNpr: '900',
      warehouseCode: 'MAIN',
      reference: 'OPENING-1',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/catalog/products',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer test-access-token' }) }),
    );
  });
});
