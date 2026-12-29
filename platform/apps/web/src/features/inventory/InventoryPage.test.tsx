import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryPage } from './InventoryPage';
import { ToastHost } from '../../components/ui-states';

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
  it('treats a purchase unit equal to its base unit as no additional conversion', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440020',
      sku: 'PLY-10',
      name: 'Plywood 10 mm',
      category: 'Sheet goods',
      business_type: 'furniture',
      base_unit_code: 'piece',
      sale_price_npr: '1200.00',
      expected_cost_npr: '900.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: product.sku } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: product.name } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Optional purchase unit'), { target: { value: 'piece' } });
    fireEvent.change(screen.getByLabelText('Base units per purchase unit'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await screen.findByText('Product PLY-10 saved.');
    const productRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    );
    expect(JSON.parse(String(productRequest?.[1]?.body))).toMatchObject({
      baseUnitCode: 'piece',
      conversions: [],
    });
  });

  it('explains incomplete unit conversions before calling the catalog', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'PLY-12' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Plywood 12 mm' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Optional purchase unit'), { target: { value: 'box' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Enter both a purchase unit and its base-unit quantity, or leave both fields blank.',
    );
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    )).toBe(false);
  });

  it('shows catalog validation details when product creation is rejected', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') {
        return response({ message: ['A product with this SKU already exists.'] }, 409);
      }
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'PLY-10' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Plywood 10 mm' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('A product with this SKU already exists.');
  });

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
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'PLY-18' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Plywood 18 mm' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '1200.00' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '90.00' } });
    fireEvent.change(screen.getByLabelText('Base unit code'), { target: { value: 'sheet' } });
    fireEvent.change(screen.getByLabelText('Optional purchase unit'), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText('Base units per purchase unit'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await screen.findByText('Product PLY-18 saved.');

    const productRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    );
    expect(productRequest).toBeDefined();
    expect(JSON.parse(String(productRequest?.[1]?.body))).toMatchObject({
      sku: 'PLY-18',
      baseUnitCode: 'sheet',
      conversions: [{ unitCode: 'box', toBaseFactor: '10' }],
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Stock Movement' })[0]);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText('Cost per selected unit (NPR)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'OPENING-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record movement' }));

    await screen.findByText('Stock movement recorded.');
    await waitFor(() => expect(screen.getAllByText('20 sheet').length).toBeGreaterThan(0));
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

  it('saves material composition and opens product pricing and material details', async () => {
    const rawMaterial = {
      id: '550e8400-e29b-41d4-a716-446655440030',
      sku: 'RAW-01',
      name: 'Birch board',
      category: 'Timber',
      business_type: 'furniture',
      description: '',
      image_url: null,
      base_unit_code: 'piece',
      sale_price_npr: '800.00',
      expected_cost_npr: '500.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
      components: [],
    };
    const finishedProduct = {
      id: '550e8400-e29b-41d4-a716-446655440031',
      sku: 'TABLE-01',
      name: 'Birch table',
      category: 'Furniture',
      business_type: 'furniture',
      description: 'Dining table made to order',
      image_url: null,
      base_unit_code: 'piece',
      sale_price_npr: '24000.00',
      expected_cost_npr: '15000.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
      components: [{
        productId: rawMaterial.id,
        sku: rawMaterial.sku,
        name: rawMaterial.name,
        quantity: '4.000000',
        unitCode: 'piece',
      }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(finishedProduct, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [rawMaterial] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByText('Birch board');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Add material' }));
    fireEvent.change(screen.getByLabelText('Material'), { target: { value: 'Birch board' } });
    fireEvent.change(screen.getByLabelText('Quantity per product'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: finishedProduct.sku } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: finishedProduct.name } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '24000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByText('RAW-01 · Birch board')).toBeInTheDocument();
    expect(screen.getByText('Dining table made to order')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText('4 piece')).toBeInTheDocument();
    const createRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    );
    expect(JSON.parse(String(createRequest?.[1]?.body))).toMatchObject({
      description: '',
      components: [{ productId: rawMaterial.id, quantity: '4' }],
    });
    expect(within(screen.getByRole('dialog')).getByText('NPR 24,000.00')).toBeInTheDocument();
  });

  it('uploads product images as multipart data without overriding the browser boundary', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440032',
      sku: 'DESK-01',
      name: 'Work desk',
      category: '',
      business_type: 'furniture',
      description: '',
      image_url: null,
      base_unit_code: 'piece',
      sale_price_npr: '12000.00',
      expected_cost_npr: '8000.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
      components: [],
    };
    const savedProduct = { ...product, image_url: 'https://images.example/work-desk.png' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith(`/catalog/products/${product.id}/image`) && init?.method === 'POST') {
        return response(savedProduct);
      }
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);

    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: product.sku } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: product.name } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '8000' } });
    fireEvent.change(screen.getByLabelText(/Product image/), {
      target: { files: [new File(['image data'], 'desk.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByText('Product DESK-01 saved.')).toBeInTheDocument();
    const imageRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith(`/catalog/products/${product.id}/image`) && init?.method === 'POST',
    );
    expect(imageRequest?.[1]?.body).toBeInstanceOf(FormData);
    expect(imageRequest?.[1]?.headers).not.toHaveProperty('content-type');
    expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe(savedProduct.image_url);
  });

  it('unit dropdown, placeholders, free-text material with unknown quantity, image preview', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440033', sku: 'SO4', name: 'Sofa 4 seated pink',
      category: 'Furniture', business_type: 'furniture', description: 'Well comfortable',
      image_url: null, base_unit_code: 'piece', sale_price_npr: '65000.00',
      expected_cost_npr: '45000.00', conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
      components: [{ productId: null, sku: '', name: 'Imported foam', quantity: null, unitCode: '' }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/image') && init?.method === 'POST') return response(product);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);
    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    // Placeholders on product fields; factor hidden until purchase unit chosen
    expect(screen.getByPlaceholderText('e.g. SOF-001')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Sofa 4 seated pink')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Base units per purchase unit/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Base unit code/));
    for (const unit of ['Piece', 'Dozen', 'Kilogram (kg)', 'Foot', 'Set', 'Square foot (sqft)']) {
      expect(await screen.findByRole('option', { name: unit })).toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'SO4' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Sofa 4 seated pink' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '65000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '45000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add material' }));
    fireEvent.change(screen.getByLabelText('Material'), { target: { value: 'Imported foam' } });
    fireEvent.click(screen.getByLabelText(/Quantity unknown/));
    expect(screen.getByLabelText(/Quantity per product/)).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Product image/), {
      target: { files: [new File(['png-bytes'], 'download.jpeg', { type: 'image/jpeg' })] },
    });
    const preview = await screen.findByAltText('Selected product preview');
    expect(preview.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByText(/Product SO4 saved/)).toBeInTheDocument();
    const createRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST');
    expect(JSON.parse(String(createRequest?.[1]?.body))).toMatchObject({
      components: [{ name: 'Imported foam', quantity: null }],
    });
    expect(within(screen.getByRole('dialog')).getByText('Quantity unknown')).toBeInTheDocument();
  });

  it('posts opening stock in the same submit when opening quantity is entered', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440040', sku: 'SOF-001', name: 'Sofa',
      category: 'Furniture', business_type: 'furniture', description: '', image_url: null,
      base_unit_code: 'piece', sale_price_npr: '65000.00', expected_cost_npr: '45000.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }], components: [],
    };
    let productCreated = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') { productCreated = true; return response(product, 201); }
      if (url.endsWith('/catalog/products')) return response({ products: productCreated ? [product] : [] });
      if (url.endsWith('/inventory/movements') && init?.method === 'POST') return response({ movement: { id: 'm1' }, duplicate: false }, 201);
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: productCreated ? [{ product_id: product.id, warehouse_code: 'MAIN', quantity: '5.0000', inventory_value_npr: '225000.00', average_unit_cost_npr: '45000.000000' }] : [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);
    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    expect(screen.getByText('Optional — stock you already have.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'SOF-001' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Sofa' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '65000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '45000' } });
    fireEvent.change(screen.getByLabelText('Opening quantity'), { target: { value: '5' } });
    expect(screen.getByLabelText('Opening warehouse code')).toHaveValue('MAIN');
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect((await screen.findAllByText('Product SOF-001 saved with opening stock 5 piece.')).length).toBe(1); // toast only, no inline banner
    const movementRequest = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/movements') && init?.method === 'POST');
    expect(JSON.parse(String(movementRequest?.[1]?.body))).toMatchObject({
      productId: product.id, type: 'opening', quantity: '5', unitCode: 'piece',
      unitCostNpr: '45000', warehouseCode: 'MAIN', reference: 'Opening stock',
    });
    await waitFor(() => expect(screen.getAllByText('5 piece').length).toBeGreaterThan(0));
  });

  it('blank opening quantity saves the product with no stock movement', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440041', sku: 'CHR-001', name: 'Chair',
      category: 'Furniture', business_type: 'furniture', description: '', image_url: null,
      base_unit_code: 'piece', sale_price_npr: '750.00', expected_cost_npr: '500.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }], components: [],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);
    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'CHR-001' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Chair' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '750' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByText('Product CHR-001 saved.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/movements') && init?.method === 'POST')).toBe(false);
  });

  it('rejects zero opening quantity and prefills retry when the movement fails', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440042', sku: 'BED-001', name: 'Bed',
      category: 'Furniture', business_type: 'furniture', description: '', image_url: null,
      base_unit_code: 'piece', sale_price_npr: '30000.00', expected_cost_npr: '20000.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }], components: [],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/movements') && init?.method === 'POST') return response({ message: 'Inventory unavailable.' }, 503);
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);
    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'BED-001' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Bed' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '30000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '20000' } });
    fireEvent.change(screen.getByLabelText('Opening quantity'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect((await screen.findAllByText('Enter an opening quantity greater than 0, or leave it blank for no stock.')).length).toBeGreaterThanOrEqual(2); // inline error + toast
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('Opening quantity'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect((await screen.findAllByText(/opening stock could not be recorded/)).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText('Quantity')).toHaveValue('3');
    expect(screen.getByLabelText('Warehouse code')).toHaveValue('MAIN');
  });

  it('saved image displays in the product record and upload failure toasts', async () => {
    const product = {
      id: '550e8400-e29b-41d4-a716-446655440050', sku: 'DIN-001', name: 'Dining Table',
      category: 'Furniture', business_type: 'furniture', description: '', image_url: null,
      base_unit_code: 'piece', sale_price_npr: '45000.00', expected_cost_npr: '30000.00',
      conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }], components: [],
    };
    const dataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    let failUpload = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/image') && init?.method === 'POST') {
        return failUpload
          ? response({ message: 'Product image storage is unavailable.' }, 503)
          : response({ ...product, image_url: dataUri });
      }
      if (url.endsWith('/catalog/products') && init?.method === 'POST') return response(product, 201);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="test-access-token" businessType="furniture" title="Inventory" /></>);
    await screen.findByRole('heading', { name: 'Products' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Product' })[0]);
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'DIN-001' } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Dining Table' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '45000' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '30000' } });
    fireEvent.change(screen.getByLabelText(/Product image/), {
      target: { files: [new File(['jpeg-bytes'], 'dining.jpeg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await screen.findByText('Product DIN-001 saved.');
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe(dataUri));
    expect(within(dialog).queryByText('No product image')).not.toBeInTheDocument();

    failUpload = true;
    fireEvent.change(within(dialog).getByLabelText(/Add or replace image/), {
      target: { files: [new File(['jpeg-bytes'], 'dining.jpeg', { type: 'image/jpeg' })] },
    });
    expect((await screen.findAllByText(/Image could not be saved for DIN-001/)).length).toBeGreaterThanOrEqual(2);
  });

  it('material issue with quantity unknown linked to custom order', async () => {
    const plywood = { id: '550e8400-e29b-41d4-a716-446655440020', sku: 'PLY-18', name: 'Plywood 18mm', category: 'Raw material', product_type: 'raw_material', business_type: 'furniture', base_unit_code: 'sheet', sale_price_npr: '0.00', expected_cost_npr: '900.00', conversions: [{ unitCode: 'sheet', toBaseFactor: '1' }] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [plywood] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/equipment')) return response({ equipment: [] });
      if (url.endsWith('/inventory/movements') && init?.method === 'POST') return response({ movement: { id: 'm1' } }, 201);
      if (url.endsWith('/inventory/movements')) return response({ movements: [{ id: 'm1', product_id: plywood.id, warehouse_code: 'MAIN', movement_type: 'material_issue', quantity_delta: '0', unit_code: 'sheet', unit_cost_npr: '900', source_reference: '', linked_product_id: null, linked_label: '10 lowbeds', quantity_unknown: true, created_at: new Date().toISOString() }] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="t" businessType="furniture" title="Inventory" /></>);
    await screen.findByText('Material consumption');
    expect(screen.getByText('10 lowbeds')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Stock Movement' })[0]);
    fireEvent.change(screen.getByLabelText('Movement'), { target: { value: 'material_issue' } });
    fireEvent.change(screen.getByLabelText('Custom order / batch'), { target: { value: '10 lowbeds' } });
    fireEvent.click(screen.getByLabelText('Quantity unknown'));
    fireEvent.click(screen.getByRole('button', { name: 'Record movement' }));
    await screen.findByText('Stock movement recorded.');
    const call = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith('/inventory/movements') && init?.method === 'POST');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ type: 'material_issue', quantityUnknown: true, linkedLabel: '10 lowbeds' });
  });

  it('products layout: tabs with counts, stock count on card, raw filter, movement preselect', async () => {
    const sofa = { id: '550e8400-e29b-41d4-a716-446655440060', sku: 'SOF-001', name: 'Sofa 4 Head', category: 'Furniture', product_type: 'finished_good', business_type: 'furniture', description: '', image_url: null, base_unit_code: 'piece', sale_price_npr: '65000.00', expected_cost_npr: '45000.00', conversions: [{ unitCode: 'piece', toBaseFactor: '1' }], components: [] };
    const plywood = { id: '550e8400-e29b-41d4-a716-446655440061', sku: 'PLY-18', name: 'Plywood 18mm', category: 'Raw material', product_type: 'raw_material', business_type: 'furniture', description: '', image_url: null, base_unit_code: 'sheet', sale_price_npr: '0.00', expected_cost_npr: '2450.00', conversions: [{ unitCode: 'sheet', toBaseFactor: '1' }], components: [] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [sofa, plywood] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [
        { product_id: sofa.id, warehouse_code: 'MAIN', quantity: '5.0000', inventory_value_npr: '225000', average_unit_cost_npr: '45000' },
        { product_id: plywood.id, warehouse_code: 'MAIN', quantity: '20.0000', inventory_value_npr: '49000', average_unit_cost_npr: '2450' },
      ] });
      if (url.endsWith('/inventory/movements') && init?.method === 'POST') return response({ movement: { id: 'm9' } }, 201);
      if (url.endsWith('/inventory/movements')) return response({ movements: [] });
      if (url.endsWith('/inventory/equipment')) return response({ equipment: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><InventoryPage accessToken="t" businessType="furniture" title="Inventory" /></>);
    expect(await screen.findByRole('heading', { name: 'Products' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /All Products/ })).toHaveTextContent('2');
    expect(screen.getByRole('tab', { name: /Finished Goods \(Sellable\)/ })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /Raw Materials \(Non-sellable\)/ })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /Low Stock/ })).toHaveTextContent('1');
    expect(screen.getAllByText('5 piece').length).toBeGreaterThan(0);
    expect(screen.getAllByText('20 sheet').length).toBeGreaterThan(0);
    expect(screen.getByText('Low stock')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Raw Materials/ }));
    expect(within(screen.getByLabelText('Products')).queryByText('Sofa 4 Head')).not.toBeInTheDocument();
    expect(screen.getAllByText('Plywood 18mm').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Stock Movement' }).at(-1)!);
    expect(screen.getByRole('dialog', { name: 'Stock Movement' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog', { name: 'Stock Movement' })).getByText('PLY-18 · Plywood 18mm')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Movement'), { target: { value: 'adjustment_out' } });
    expect(within(screen.getByRole('dialog', { name: 'Stock Movement' })).getByText('Broken / Damaged')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record movement' }));
    await screen.findByText('Stock movement recorded.');
    const call = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith('/inventory/movements') && init?.method === 'POST');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ productId: plywood.id, type: 'adjustment_out', reference: 'Broken / Damaged' });
  });
});
