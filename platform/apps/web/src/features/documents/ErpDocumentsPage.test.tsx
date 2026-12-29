import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost } from '../../components/ui-states';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErpDocumentsPage } from './ErpDocumentsPage';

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

describe('ErpDocumentsPage', () => {
  it('lists quotations, converts a quotation to a sales order, and calculates 13% VAT in the composer', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/convert') && init?.method === 'POST') {
        return response({
          document: {
            id: 'so-1',
            doc_type: 'sales_order',
            doc_number: 'SO-2026-0001',
            status: 'draft',
          },
        });
      }
      if (url.endsWith('/inventory/documents')) {
        return response({
          documents: [
            {
              id: 'qt-1',
              doc_type: 'quotation',
              doc_number: 'QT-2026-0001',
              status: 'draft',
              party_name: 'Kathmandu Builders',
              warehouse_code: 'MAIN',
              external_reference: '',
              vat_enabled: true,
              subtotal_npr: '10000.00',
              discount_npr: '0.00',
              vat_npr: '1300.00',
              total_npr: '11300.00',
              due_date: null,
              notes: '',
              created_at: '2026-12-20T07:00:00Z',
            },
          ],
        });
      }
      if (url.endsWith('/inventory/transfers')) return response({ transfers: [] });
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/parties')) return response({ parties: [] });
      return response({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<><ToastHost /><ErpDocumentsPage accessToken="token" businessLabel="Tiles, marble & sanitary store" /></>);

    expect(await screen.findByText('QT-2026-0001')).toBeInTheDocument();
    expect(screen.getByText('Kathmandu Builders')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /To order/i }));
    await waitFor(() => {
      expect(screen.getByText('Converted QT-2026-0001 → SO-2026-0001.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /New document/i }));
    expect(screen.getByText('Apply Nepal VAT (13%)')).toBeInTheDocument();
  });
});
