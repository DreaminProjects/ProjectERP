import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusinessTransactionsPage } from './BusinessTransactionsPage';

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

const product = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  sku: 'PLY-18',
  name: 'Plywood 18 mm',
  base_unit_code: 'sheet',
  sale_price_npr: '1200.00',
  expected_cost_npr: '900.00',
  conversions: [
    { unitCode: 'sheet', toBaseFactor: '1.000000' },
    { unitCode: 'box', toBaseFactor: '10.000000' },
  ],
};
const outOfStockProduct = {
  ...product,
  id: '550e8400-e29b-41d4-a716-446655440003',
  sku: 'PLY-12',
  name: 'Plywood 12 mm',
};

describe('persisted business transactions', () => {
  it('creates a purchase receipt using the selected supplier and item lines', async () => {
    const supplier = {
      id: '550e8400-e29b-41d4-a716-446655440001',
      party_type: 'supplier',
      name: 'Terai Timber Traders',
      phone: '',
      email: 'orders@teraitimber.example',
      balance_npr: '0.00',
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product, outOfStockProduct] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [supplier] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/settlements/supplier')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/purchase') && init?.method === 'POST') {
        return response({ transaction: { id: 'purchase-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" />);

    await screen.findByRole('heading', { name: 'Receive purchase' });
    expect(screen.getByText(/Search and select the existing product below/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Existing product (stock will be added)'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'box' } });
    expect(screen.getByLabelText('Price per unit (NPR)')).toHaveValue('9000.00');
    fireEvent.change(screen.getByPlaceholderText('Supplier bill / receipt reference'), { target: { value: 'BILL-100' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '9500' } });
    expect(screen.getByLabelText('Line total for item 1')).toHaveTextContent('NPR 28,500.00');
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive purchase' }));

    await screen.findByText(/Purchase received — NPR .*Supplier balance updated\./);
    const call = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/transactions/purchase') && init?.method === 'POST',
    );
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      partyId: supplier.id,
      reference: 'BILL-100',
      paidNpr: '1000',
      lines: [{
        productId: product.id,
        quantity: '3',
        unitCode: 'box',
        unitPriceNpr: '9500',
      }],
    });
    expect(call?.[1]?.headers).toMatchObject({ authorization: 'Bearer test-token' });
  });

  it('creates a catalog product from purchase entry and receives it from the selected supplier', async () => {
    const supplier = {
      id: '550e8400-e29b-41d4-a716-446655440001',
      party_type: 'supplier',
      name: 'Terai Timber Traders',
      phone: '',
      email: 'orders@teraitimber.example',
      balance_npr: '0.00',
    };
    const createdProduct = {
      id: '550e8400-e29b-41d4-a716-446655440009',
      sku: 'OAK-PLANK-01',
      name: 'Oak plank',
      category: 'Hardwood',
      business_type: 'furniture',
      base_unit_code: 'piece',
      sale_price_npr: '750.00',
      expected_cost_npr: '120.00',
      conversions: [
        { unitCode: 'bundle', toBaseFactor: '6.000000' },
        { unitCode: 'piece', toBaseFactor: '1.000000' },
      ],
    };
    let productCreated = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products') && init?.method === 'POST') {
        productCreated = true;
        return response(createdProduct, 201);
      }
      if (url.endsWith('/catalog/products')) return response({ products: productCreated ? [createdProduct] : [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [supplier] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/settlements/supplier')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/purchase') && init?.method === 'POST') {
        return response({ transaction: { id: 'purchase-new-product-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" />);

    await screen.findByRole('heading', { name: 'Receive purchase' });
    fireEvent.click(screen.getByRole('button', { name: 'Create new product' }));
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: createdProduct.sku } });
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: createdProduct.name } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: '__add_new_category__' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: createdProduct.category } });
    fireEvent.change(screen.getByLabelText('Base unit code'), { target: { value: 'piece' } });
    fireEvent.change(screen.getByLabelText('Sale price per base unit (NPR)'), { target: { value: '750' } });
    fireEvent.change(screen.getByLabelText('Expected cost per base unit (NPR)'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Optional purchase unit'), { target: { value: 'bundle' } });
    fireEvent.change(screen.getByLabelText('Base units per purchase unit'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & add product' }));

    await screen.findByText(/OAK-PLANK-01 · Oak plank/);
    expect(screen.getByLabelText('Unit')).toHaveTextContent('bundle');
    expect(screen.getByLabelText('Price per unit (NPR)')).toHaveValue('720.00');
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/transactions/purchase') && init?.method === 'POST',
    )).toBe(false);

    const productCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/catalog/products') && init?.method === 'POST',
    );
    expect(JSON.parse(String(productCall?.[1]?.body))).toMatchObject({
      sku: createdProduct.sku,
      name: createdProduct.name,
      category: createdProduct.category,
      baseUnitCode: 'piece',
      salePriceNpr: '750',
      expectedCostNpr: '120',
      conversions: [{ unitCode: 'bundle', toBaseFactor: '6' }],
    });

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '700' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive purchase' }));
    await screen.findByText(/Purchase received — NPR .*Supplier balance updated\./);

    const purchaseCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/transactions/purchase') && init?.method === 'POST',
    );
    expect(JSON.parse(String(purchaseCall?.[1]?.body))).toMatchObject({
      partyId: supplier.id,
      lines: [{
        productId: createdProduct.id,
        quantity: '2',
        unitCode: 'bundle',
        unitPriceNpr: '700',
      }],
    });
  });

  it('creates a sales receipt rather than using the sample sales page', async () => {
    const customer = {
      id: '550e8400-e29b-41d4-a716-446655440002',
      party_type: 'customer',
      name: 'Sharma Construction',
      phone: '',
      email: 'accounts@sharma.example',
      balance_npr: '0.00',
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product, outOfStockProduct, { ...product, id: '550e8400-e29b-41d4-a716-446655440099', sku: 'PLY-RAW', name: 'Plywood sheet raw', product_type: 'raw_material' }] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [customer] });
      if (url.endsWith('/inventory/balances')) {
        return response({ balances: [{ product_id: product.id, warehouse_code: 'MAIN', quantity: '5.0000' }, { product_id: '550e8400-e29b-41d4-a716-446655440099', warehouse_code: 'MAIN', quantity: '9.0000' }] });
      }
      if (url.endsWith('/inventory/settlements/customer')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/sale') && init?.method === 'POST') {
        return response({ transaction: { id: 'sale-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });

    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" />);

    await screen.findByRole('heading', { name: 'Create sales receipt' });
    fireEvent.click(screen.getByLabelText('Product'));
    expect(screen.queryByRole('option', { name: new RegExp(outOfStockProduct.name) })).toBeNull();
    expect(screen.queryByRole('option', { name: /Plywood sheet raw/ })).toBeNull(); // raw material never sold
    fireEvent.click(screen.getByLabelText('Product'));
    fireEvent.click(screen.getByLabelText('Customer'));
    expect(screen.getByRole('option', { name: /accounts@sharma\.example/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /accounts@sharma\.example/ }));
    fireEvent.change(screen.getByLabelText('Search products for item 1'), { target: { value: 'PLY-18' } });
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sales receipt' }));

    await screen.findByText(/Sale saved — NPR .*Udharo balance .* tracked on the customer\./);
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/transactions/sale') && init?.method === 'POST',
    )).toBe(true);
  });

  it('converts the default sale price when switching from a base unit to a larger unit', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [{
        id: '550e8400-e29b-41d4-a716-446655440002',
        party_type: 'customer',
        name: 'Sharma Construction',
        phone: '',
        email: '',
        balance_npr: '0.00',
      }] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [{
        product_id: product.id,
        warehouse_code: 'MAIN',
        quantity: '5.0000',
      }] });
      if (url.endsWith('/inventory/settlements/customer')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" />);
    await screen.findByRole('heading', { name: 'Create sales receipt' });
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'box' } });
    expect(screen.getByLabelText('Price per unit (NPR)')).toHaveValue('12000.00');
  });

  it('saves supplier contact email and selects the newly created supplier for the purchase', async () => {
    const supplier = {
      id: '550e8400-e29b-41d4-a716-446655440004',
      party_type: 'supplier',
      name: 'New Timber Supplier',
      phone: '9800000000',
      email: 'sales@timber.example',
      balance_npr: '0.00',
    };
    let supplierCreated = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product] });
      if (url.endsWith('/inventory/parties') && init?.method === 'POST') {
        supplierCreated = true;
        return response({ party: supplier }, 201);
      }
      if (url.endsWith('/inventory/parties')) return response({ parties: supplierCreated ? [supplier] : [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/settlements/supplier')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" />);
    await screen.findByRole('heading', { name: 'Receive purchase' });
    const createSupplierButton = screen.getByRole('button', { name: 'Create new supplier' });
    expect(createSupplierButton).toHaveTextContent('Create new supplier');
    expect(screen.getByLabelText('Supplier').closest('.party-select-group')).toContainElement(createSupplierButton);
    fireEvent.click(createSupplierButton);
    fireEvent.change(screen.getByLabelText('Supplier name'), { target: { value: supplier.name } });
    fireEvent.change(screen.getByLabelText('Contact phone'), { target: { value: supplier.phone } });
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: supplier.email } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & select supplier' }));

    expect((await screen.findAllByText(new RegExp(supplier.name))).length).toBeGreaterThan(0);
    const createCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/parties') && init?.method === 'POST',
    );
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({
      type: 'supplier',
      name: supplier.name,
      phone: supplier.phone,
      email: supplier.email,
    });
  });

  it('creates a missing customer inline and selects the saved contact for a sale', async () => {
    const customer = {
      id: '550e8400-e29b-41d4-a716-446655440005',
      party_type: 'customer',
      name: 'Walk-in Customer',
      phone: '9811111111',
      email: 'buyer@example.test',
      balance_npr: '0.00',
    };
    let customerCreated = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product] });
      if (url.endsWith('/inventory/parties') && init?.method === 'POST') {
        customerCreated = true;
        return response({ party: customer }, 201);
      }
      if (url.endsWith('/inventory/parties')) return response({ parties: customerCreated ? [customer] : [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [{
        product_id: product.id,
        warehouse_code: 'MAIN',
        quantity: '3.0000',
      }] });
      if (url.endsWith('/inventory/settlements/customer')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" />);
    await screen.findByRole('heading', { name: 'Create sales receipt' });
    const createCustomerButton = screen.getByRole('button', { name: 'Create new customer' });
    expect(createCustomerButton).toHaveTextContent('Create new customer');
    expect(screen.getByLabelText('Customer').closest('.party-select-group')).toContainElement(createCustomerButton);
    fireEvent.click(createCustomerButton);
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: customer.name } });
    fireEvent.change(screen.getByLabelText('Contact phone'), { target: { value: customer.phone } });
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: customer.email } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & select customer' }));

    expect((await screen.findAllByText(new RegExp(customer.name))).length).toBeGreaterThan(0);
    const createCall = fetchMock.mock.calls.find(([input, init]) =>
      String(input).endsWith('/inventory/parties') && init?.method === 'POST',
    );
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({
      type: 'customer',
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
    });
  });

  it('records a customer settlement against an open sale and reloads payment history', async () => {
    let settlementSaved = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [{
        id: '550e8400-e29b-41d4-a716-446655440006',
        party_type: 'customer',
        name: 'Walk-in Customer',
        phone: '',
        email: '',
        balance_npr: '50.00',
      }] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [{
        id: '550e8400-e29b-41d4-a716-446655440007',
        reference: 'SALE-1',
        total_npr: '100.00',
        paid_npr: settlementSaved ? '100.00' : '50.00',
        balance_npr: settlementSaved ? '0.00' : '50.00',
        created_at: '2026-03-01T00:00:00.000Z',
        party_name: 'Walk-in Customer',
        line_count: 1,
      }] });
      if (url.endsWith('/inventory/settlements/customer') && init?.method === 'POST') {
        settlementSaved = true;
        return response({ settlement: { id: '550e8400-e29b-41d4-a716-446655440008' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/settlements/customer')) {
        return response({ settlements: settlementSaved ? [{
          id: '550e8400-e29b-41d4-a716-446655440008',
          transaction_id: '550e8400-e29b-41d4-a716-446655440007',
          party_name: 'Walk-in Customer',
          amount_npr: '50.00',
          payment_date: '2026-03-01',
          reference: 'BANK-1',
        }] : [] });
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" />);

    await screen.findByRole('heading', { name: 'Record customer collection' });
    fireEvent.click(screen.getByLabelText('Open transaction'));
    await screen.findByRole('option', { name: /SALE-1.*Walk-in Customer.*Due NPR 50\.00/ });
    fireEvent.click(screen.getByLabelText('Open transaction'));
    fireEvent.change(screen.getByLabelText('Open transaction'), { target: { value: '550e8400-e29b-41d4-a716-446655440007' } });
    fireEvent.change(screen.getByLabelText('Amount (NPR)'), { target: { value: '50' } });
    fireEvent.change(screen.getAllByLabelText('Reference')[1], { target: { value: 'BANK-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));

    expect(await screen.findByText('Customer payment recorded.')).toBeInTheDocument();
    expect((await screen.findAllByText('NPR 50.00')).length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/settlements/customer') && init?.method === 'POST',
    )).toBe(true);
  });
});

describe('customers modal and udharo rules', () => {
  it('shows only Add customer button, opens modal card with correct placeholders and PAN validation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="customer" title="Customers & balances" />);
    const add = await screen.findByRole('button', { name: /Add customer/ });
    expect(screen.queryByPlaceholderText('e.g. Ram Sharma')).toBeNull();
    fireEvent.click(add);
    expect(await screen.findByRole('dialog', { name: 'Add customer' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. ram@example.com')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. 601234567')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Ram Sharma'), { target: { value: 'Ram Sharma' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 601234567'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save customer' }));
    expect(await screen.findByText(/valid 9-digit PAN/)).toBeInTheDocument();
  });

  it('walk-in fully-paid sale needs no customer; udharo sale requires customer', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [{ product_id: product.id, warehouse_code: 'MAIN', quantity: '10' }] });
      if (url.endsWith('/inventory/settlements/customer')) return response({ settlements: [] });
      if (url.endsWith('/inventory/transactions/sale') && init?.method === 'POST') return response({ transaction: { id: 'sale-id' } }, 201);
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales & invoices" />);
    await screen.findByRole('heading', { name: 'Create sales receipt' });
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sales receipt' }));
    expect(await screen.findByText(/Udharo balance needs a customer/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sales receipt' }));
    expect(await screen.findByText(/Fully paid walk-in sale/)).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith('/inventory/transactions/sale') && init?.method === 'POST');
    expect(JSON.parse(String(call?.[1]?.body)).partyId).toBeUndefined();
  });
});
