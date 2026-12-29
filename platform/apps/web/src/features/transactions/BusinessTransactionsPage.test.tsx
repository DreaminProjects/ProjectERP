import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ToastHost } from '../../components/ui-states';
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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/purchase') && init?.method === 'POST') {
        return response({ transaction: { id: 'purchase-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" /></>);

    await screen.findByRole('button', { name: 'Save Purchase' });
    expect(screen.queryByText(/Select existing product to add stock/)).toBeNull();
    expect(screen.queryByText(/Stock and supplier payable/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'box' } });
    expect(screen.getByLabelText('Price per unit (NPR)')).toHaveValue('9000.00');
    fireEvent.change(screen.getByPlaceholderText('e.g. Bill 101'), { target: { value: 'BILL-100' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '9500' } });
    expect(screen.getByLabelText('Line total for item 1')).toHaveTextContent('NPR 28,500.00');
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Purchase' }));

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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/purchase') && init?.method === 'POST') {
        return response({ transaction: { id: 'purchase-new-product-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" /></>);

    await screen.findByRole('button', { name: 'Save Purchase' });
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
    fireEvent.click(screen.getByRole('button', { name: 'Save Purchase' }));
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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/sale') && init?.method === 'POST') {
        return response({ transaction: { id: 'sale-id' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });

    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" /></>);

    await screen.findByRole('button', { name: 'Save Sale' });
    fireEvent.click(screen.getByLabelText('Product'));
    expect(screen.queryByRole('option', { name: new RegExp(outOfStockProduct.name) })).toBeNull();
    expect(screen.queryByRole('option', { name: /Plywood sheet raw/ })).toBeNull(); // raw material never sold
    fireEvent.click(screen.getByLabelText('Product'));
    fireEvent.click(screen.getByLabelText('Customer'));
    expect(screen.queryByLabelText('Find customer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Search products for item 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Sharma Construction/ }));
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Sale' }));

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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" /></>);
    await screen.findByRole('button', { name: 'Save Sale' });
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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/purchase')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="purchase" title="Purchase receiving" /></>);
    await screen.findByRole('button', { name: 'Save Purchase' });
    const createSupplierButton = screen.getByRole('button', { name: 'New supplier' });
    expect(createSupplierButton).toHaveTextContent('New supplier');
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
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales receipts" /></>);
    await screen.findByRole('button', { name: 'Save Sale' });
    const createCustomerButton = screen.getByRole('button', { name: 'New customer' });
    expect(createCustomerButton).toHaveTextContent('New customer');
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

  it.each([
    { mode: 'sale', title: 'Sales', receipts: 'Sales receipts', heading: 'Customer collections' },
    { mode: 'purchase', title: 'Purchases', receipts: 'Purchase receipts', heading: 'Supplier payments' },
  ] as const)('does not duplicate Payments collections panel on $title', async ({ mode, title, receipts, heading }) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith(`/inventory/transactions/${mode}`)) return response({ transactions: [] });
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode={mode} title={title} businessName="Daunne Furniture" /></>);
    expect(await screen.findByRole('heading', { name: receipts })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: heading })).toBeNull();
    expect(screen.queryByRole('link', { name: /Open Payments/ })).toBeNull();
    expect(await screen.findByText(/Regd\/PAN: 601234567/)).toBeInTheDocument();
    expect(screen.queryByText(/Softvisory/)).toBeNull();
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
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="customer" title="Customers" /></>);
    const add = await screen.findByRole('button', { name: /Add Customer/ });
    expect(screen.queryByPlaceholderText('e.g. Ram Sharma')).toBeNull();
    fireEvent.click(add);
    expect(await screen.findByRole('dialog', { name: 'Add Customer' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. ram@example.com')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. 601234567')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Ram Sharma'), { target: { value: 'Ram Sharma' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 601234567'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Customer' }));
    expect(await screen.findByText(/valid 9-digit PAN/)).toBeInTheDocument();
  });

  it('suppliers list: real KPI totals reconcile, tabs and search filter rows', async () => {
    const suppliers = [
      { id: 's1', party_type: 'supplier', name: 'Sanam Suppliers', phone: '9887672562', email: 'sanam@gmail.com', pan: '', address: 'Kawasoti', balance_npr: '50000.00', total_npr: '320000.00', transaction_count: 4, last_transaction_at: '2026-12-28T00:00:00Z' },
      { id: 's2', party_type: 'supplier', name: 'ABC Traders', phone: '9841234567', email: '', pan: '601234567', address: '', balance_npr: '0.00', total_npr: '120000.00', transaction_count: 2, last_transaction_at: null },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: suppliers });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="supplier" title="Suppliers" /></>);
    expect(await screen.findByText('Total Suppliers')).toBeInTheDocument();
    expect(screen.getByText('NPR 440,000.00')).toBeInTheDocument();
    expect(screen.getByText('NPR 390,000.00')).toBeInTheDocument();
    expect(screen.getAllByText('NPR 50,000.00').length).toBeGreaterThan(0);
    expect(screen.queryByText(/\+20%/)).toBeNull();
    expect(screen.queryByText('Plan')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /With balance \(1\)/ }));
    expect(screen.getByText('Sanam Suppliers')).toBeInTheDocument();
    expect(screen.queryByText('ABC Traders')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /All Suppliers \(2\)/ }));
    fireEvent.change(screen.getByLabelText('Search suppliers'), { target: { value: 'abc' } });
    expect(screen.getByText('ABC Traders')).toBeInTheDocument();
    expect(screen.queryByText('Sanam Suppliers')).toBeNull();
    expect(screen.getByText(/Showing 1–1 of 1 suppliers/)).toBeInTheDocument();
  });

  it('walk-in fully-paid sale needs no customer; udharo sale requires customer', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [product] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [{ product_id: product.id, warehouse_code: 'MAIN', quantity: '10' }] });
      if (url.endsWith('/inventory/business-identity')) return response({ identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' } });
      if (url.endsWith('/inventory/transactions/sale') && init?.method === 'POST') return response({ transaction: { id: 'sale-id' } }, 201);
      if (url.endsWith('/inventory/transactions/sale')) return response({ transactions: [] });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales" /></>);
    await screen.findByRole('button', { name: 'Save Sale' });
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: product.id } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Price per unit (NPR)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Sale' }));
    expect(await screen.findByText(/Udharo balance needs a customer/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. 10000'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Sale' }));
    expect(await screen.findByText(/Fully paid walk-in sale/)).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith('/inventory/transactions/sale') && init?.method === 'POST');
    expect(JSON.parse(String(call?.[1]?.body)).partyId).toBeUndefined();
  });

  it('API failure shows unavailable/retry, never false empty stock or contacts', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/business-identity')) return response({ identity: {} });
      return response({ error: 'Upstream service unavailable' }, 503);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><BusinessTransactionsPage accessToken="test-token" mode="sale" title="Sales" /></>);
    expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No products are in stock/)).toBeNull();
    expect(screen.queryByText(/No customer contacts saved yet/)).toBeNull();
    expect(screen.getByText(/Customer contacts could not be loaded/)).toBeInTheDocument();
  });
});
