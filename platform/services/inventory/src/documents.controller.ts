import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { InventoryDatabase } from './inventory.controller';

export type ErpDocumentType =
  | 'quotation'
  | 'sales_order'
  | 'delivery_challan'
  | 'purchase_order'
  | 'sales_return'
  | 'purchase_return';

export type ErpDocumentStatus =
  | 'draft'
  | 'sent'
  | 'approved'
  | 'in_transit'
  | 'completed'
  | 'cancelled';

export const DOC_PREFIXES: Record<ErpDocumentType | 'transfer', string> = {
  quotation: 'QT',
  sales_order: 'SO',
  delivery_challan: 'DC',
  purchase_order: 'PO',
  sales_return: 'SR',
  purchase_return: 'PR',
  transfer: 'TR',
};

export const ALLOWED_CONVERSIONS: Partial<Record<ErpDocumentType, ErpDocumentType>> = {
  quotation: 'sales_order',
  sales_order: 'delivery_challan',
};

const VALID_DOC_TYPES = new Set<string>([
  'quotation',
  'sales_order',
  'delivery_challan',
  'purchase_order',
  'sales_return',
  'purchase_return',
]);

const VALID_STATUSES = new Set<string>([
  'draft',
  'sent',
  'approved',
  'in_transit',
  'completed',
  'cancelled',
]);

interface RequestContext {
  tenantId: string;
  userId: string;
  permissions: string[];
}

export interface DocumentLineInput {
  productId?: string;
  sku?: string;
  productName: string;
  quantity: string;
  unitCode: string;
  unitPriceNpr: string;
  discountNpr?: string;
}

export interface ComputedDocumentTotals {
  lines: {
    productId: string | null;
    sku: string;
    productName: string;
    quantity: string;
    unitCode: string;
    unitPriceNpr: string;
    discountNpr: string;
    lineTotalNpr: string;
  }[];
  subtotalNpr: string;
  discountNpr: string;
  vatNpr: string;
  totalNpr: string;
}

export function calculateDocumentTotals(
  lines: DocumentLineInput[],
  documentDiscountNpr: string,
  vatEnabled: boolean,
): ComputedDocumentTotals {
  let subtotalPaisa = 0n;
  const computedLines = lines.map((line) => {
    const qtyScaled = parseDecimalScaled(line.quantity, 4, 'quantity');
    if (qtyScaled <= 0n) {
      throw new BadRequestException('Line quantity must be greater than zero.');
    }
    const pricePaisa = parseDecimalScaled(line.unitPriceNpr, 2, 'unitPriceNpr');
    const lineDiscPaisa = parseDecimalScaled(line.discountNpr ?? '0', 2, 'line discount');
    // (qtyScaled / 10000) * pricePaisa rounded half-up to nearest paisa
    const grossPaisa = (qtyScaled * pricePaisa + 5000n) / 10000n;
    if (lineDiscPaisa > grossPaisa) {
      throw new BadRequestException(`Discount exceeds line amount for "${line.productName}".`);
    }
    const lineTotalPaisa = grossPaisa - lineDiscPaisa;
    subtotalPaisa += lineTotalPaisa;
    return {
      productId: line.productId && isUuid(line.productId) ? line.productId : null,
      sku: (line.sku ?? '').trim().slice(0, 64),
      productName: line.productName.trim(),
      quantity: formatScaled(qtyScaled, 4),
      unitCode: line.unitCode.trim(),
      unitPriceNpr: formatScaled(pricePaisa, 2),
      discountNpr: formatScaled(lineDiscPaisa, 2),
      lineTotalNpr: formatScaled(lineTotalPaisa, 2),
    };
  });

  const docDiscountPaisa = parseDecimalScaled(documentDiscountNpr || '0', 2, 'discountNpr');
  if (docDiscountPaisa > subtotalPaisa) {
    throw new BadRequestException('Document discount cannot exceed subtotal.');
  }
  const taxablePaisa = subtotalPaisa - docDiscountPaisa;
  const vatPaisa = vatEnabled ? (taxablePaisa * 13n + 50n) / 100n : 0n;
  const totalPaisa = taxablePaisa + vatPaisa;

  return {
    lines: computedLines,
    subtotalNpr: formatScaled(subtotalPaisa, 2),
    discountNpr: formatScaled(docDiscountPaisa, 2),
    vatNpr: formatScaled(vatPaisa, 2),
    totalNpr: formatScaled(totalPaisa, 2),
  };
}

@Controller('inventory')
export class DocumentsController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('documents')
  async listDocuments(
    @Query('type') docType: string | undefined,
    @Query('status') status: string | undefined,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    const conditions: string[] = ['d.tenant_id = $1'];
    const params: unknown[] = [context.tenantId];

    if (docType) {
      if (!VALID_DOC_TYPES.has(docType)) {
        throw new BadRequestException('Invalid document type.');
      }
      params.push(docType);
      conditions.push(`d.doc_type = $${params.length}`);
    }
    if (status) {
      if (!VALID_STATUSES.has(status)) {
        throw new BadRequestException('Invalid document status.');
      }
      params.push(status);
      conditions.push(`d.status = $${params.length}`);
    }

    const result = await this.database.query(
      `SELECT d.id, d.doc_type, d.doc_number, d.status, d.party_id,
              d.party_name_snapshot AS party_name, d.warehouse_code,
              d.external_reference, d.source_document_id, d.vat_enabled,
              d.subtotal_npr::text, d.discount_npr::text, d.vat_npr::text, d.total_npr::text,
              d.due_date::text, d.notes, d.created_at, d.updated_at,
              (SELECT count(*)::int FROM erp_document_lines l WHERE l.document_id = d.id) AS line_count
       FROM erp_documents d
       WHERE ${conditions.join(' AND ')}
       ORDER BY d.created_at DESC
       LIMIT 200`,
      params,
    );
    return { documents: result.rows };
  }

  @Get('documents/:documentId')
  async getDocument(
    @Param('documentId') documentId: string,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    if (!isUuid(documentId)) throw new BadRequestException('Valid document ID is required.');

    const docResult = await this.database.query(
      `SELECT id, doc_type, doc_number, status, party_id,
              party_name_snapshot AS party_name, warehouse_code,
              external_reference, source_document_id, vat_enabled,
              subtotal_npr::text, discount_npr::text, vat_npr::text, total_npr::text,
              due_date::text, notes, created_at, updated_at
       FROM erp_documents
       WHERE tenant_id = $1 AND id = $2`,
      [context.tenantId, documentId],
    );
    if (docResult.rowCount === 0) throw new NotFoundException('Document not found.');

    const linesResult = await this.database.query(
      `SELECT id, product_id, sku_snapshot AS sku, product_name_snapshot AS product_name,
              quantity::text, unit_code, unit_price_npr::text, discount_npr::text, line_total_npr::text
       FROM erp_document_lines
       WHERE tenant_id = $1 AND document_id = $2
       ORDER BY line_order ASC`,
      [context.tenantId, documentId],
    );

    return { document: { ...docResult.rows[0], lines: linesResult.rows } };
  }

  @Post('documents')
  async createDocument(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    const payload = parseCreateDocument(body);
    const totals = calculateDocumentTotals(payload.lines, payload.discountNpr, payload.vatEnabled);

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      let partyName = payload.partyName.trim();
      if (payload.partyId) {
        const partyRes = await client.query(
          `SELECT name FROM account_parties WHERE tenant_id = $1 AND id = $2 AND active`,
          [context.tenantId, payload.partyId],
        );
        if (partyRes.rowCount === 0) {
          throw new NotFoundException('Selected party was not found.');
        }
        partyName = String(partyRes.rows[0].name);
      }

      const docNumber = await nextDocumentNumber(client, context.tenantId, payload.docType);
      const id = randomUUID();
      const inserted = await client.query(
        `INSERT INTO erp_documents (
           id, tenant_id, doc_type, doc_number, status, party_id, party_name_snapshot,
           warehouse_code, external_reference, vat_enabled,
           subtotal_npr, discount_npr, vat_npr, total_npr,
           due_date, notes, created_by
         )
         VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING id, doc_type, doc_number, status, party_id, party_name_snapshot AS party_name,
                   warehouse_code, external_reference, source_document_id, vat_enabled,
                   subtotal_npr::text, discount_npr::text, vat_npr::text, total_npr::text,
                   due_date::text, notes, created_at, updated_at`,
        [
          id,
          context.tenantId,
          payload.docType,
          docNumber,
          payload.partyId ?? null,
          partyName,
          payload.warehouseCode,
          payload.externalReference,
          payload.vatEnabled,
          totals.subtotalNpr,
          totals.discountNpr,
          totals.vatNpr,
          totals.totalNpr,
          payload.dueDate ?? null,
          payload.notes,
          context.userId,
        ],
      );

      for (const [index, line] of totals.lines.entries()) {
        await client.query(
          `INSERT INTO erp_document_lines (
             id, document_id, tenant_id, line_order, product_id, sku_snapshot,
             product_name_snapshot, quantity, unit_code, unit_price_npr, discount_npr, line_total_npr
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            randomUUID(),
            id,
            context.tenantId,
            index,
            line.productId,
            line.sku,
            line.productName,
            line.quantity,
            line.unitCode,
            line.unitPriceNpr,
            line.discountNpr,
            line.lineTotalNpr,
          ],
        );
      }

      await client.query('COMMIT');
      return { document: { ...inserted.rows[0], lines: totals.lines } };
    } catch (error) {
      await client.query('ROLLBACK').catch((e: unknown) => console.error('Document rollback failed:', e));
      throw error;
    } finally {
      client.release();
    }
  }

  @Patch('documents/:documentId/status')
  async updateDocumentStatus(
    @Param('documentId') documentId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:write');
    if (!isUuid(documentId)) throw new BadRequestException('Valid document ID is required.');
    const input = isRecord(body) ? body : {};
    const nextStatus = typeof input.status === 'string' ? input.status.trim() : '';
    if (!VALID_STATUSES.has(nextStatus)) {
      throw new BadRequestException('Invalid document status.');
    }

    const updated = await this.database.query(
      `UPDATE erp_documents
       SET status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING id, doc_type, doc_number, status, updated_at`,
      [context.tenantId, documentId, nextStatus],
    );
    if (updated.rowCount === 0) throw new NotFoundException('Document not found.');
    return { document: updated.rows[0] };
  }

  @Post('documents/:documentId/convert')
  async convertDocument(
    @Param('documentId') documentId: string,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    if (!isUuid(documentId)) throw new BadRequestException('Valid document ID is required.');

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const sourceRes = await client.query(
        `SELECT id, doc_type, status, party_id, party_name_snapshot, warehouse_code,
                external_reference, vat_enabled, subtotal_npr::text, discount_npr::text,
                vat_npr::text, total_npr::text, due_date, notes
         FROM erp_documents
         WHERE tenant_id = $1 AND id = $2
         FOR UPDATE`,
        [context.tenantId, documentId],
      );
      if (sourceRes.rowCount === 0) throw new NotFoundException('Source document not found.');
      const source = sourceRes.rows[0];
      const sourceType = source.doc_type as ErpDocumentType;
      const targetType = ALLOWED_CONVERSIONS[sourceType];
      if (!targetType) {
        throw new BadRequestException(`Documents of type "${sourceType}" cannot be converted.`);
      }
      if (source.status === 'cancelled') {
        throw new ConflictException('Cancelled documents cannot be converted.');
      }

      const linesRes = await client.query(
        `SELECT line_order, product_id, sku_snapshot, product_name_snapshot,
                quantity::text, unit_code, unit_price_npr::text, discount_npr::text, line_total_npr::text
         FROM erp_document_lines
         WHERE tenant_id = $1 AND document_id = $2
         ORDER BY line_order ASC`,
        [context.tenantId, documentId],
      );

      const newNumber = await nextDocumentNumber(client, context.tenantId, targetType);
      const newId = randomUUID();
      const inserted = await client.query(
        `INSERT INTO erp_documents (
           id, tenant_id, doc_type, doc_number, status, party_id, party_name_snapshot,
           warehouse_code, external_reference, source_document_id, vat_enabled,
           subtotal_npr, discount_npr, vat_npr, total_npr, due_date, notes, created_by
         )
         VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         RETURNING id, doc_type, doc_number, status, party_id, party_name_snapshot AS party_name,
                   warehouse_code, external_reference, source_document_id, vat_enabled,
                   subtotal_npr::text, discount_npr::text, vat_npr::text, total_npr::text,
                   due_date::text, notes, created_at, updated_at`,
        [
          newId,
          context.tenantId,
          targetType,
          newNumber,
          source.party_id,
          source.party_name_snapshot,
          source.warehouse_code,
          source.external_reference,
          source.id,
          source.vat_enabled,
          source.subtotal_npr,
          source.discount_npr,
          source.vat_npr,
          source.total_npr,
          source.due_date,
          source.notes,
          context.userId,
        ],
      );

      for (const line of linesRes.rows) {
        await client.query(
          `INSERT INTO erp_document_lines (
             id, document_id, tenant_id, line_order, product_id, sku_snapshot,
             product_name_snapshot, quantity, unit_code, unit_price_npr, discount_npr, line_total_npr
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            randomUUID(),
            newId,
            context.tenantId,
            line.line_order,
            line.product_id,
            line.sku_snapshot,
            line.product_name_snapshot,
            line.quantity,
            line.unit_code,
            line.unit_price_npr,
            line.discount_npr,
            line.line_total_npr,
          ],
        );
      }

      await client.query(
        `UPDATE erp_documents SET status = 'approved', updated_at = now() WHERE tenant_id = $1 AND id = $2`,
        [context.tenantId, documentId],
      );

      await client.query('COMMIT');
      return { document: inserted.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK').catch((e: unknown) => console.error('Convert rollback failed:', e));
      throw error;
    } finally {
      client.release();
    }
  }

  @Get('transfers')
  async listTransfers(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    const result = await this.database.query(
      `SELECT t.id, t.transfer_number, t.from_warehouse, t.to_warehouse, t.status,
              t.notes, t.created_at,
              (SELECT count(*)::int FROM warehouse_transfer_lines l WHERE l.transfer_id = t.id) AS line_count
       FROM warehouse_transfers t
       WHERE t.tenant_id = $1
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [context.tenantId],
    );
    return { transfers: result.rows };
  }

  @Post('transfers')
  async createTransfer(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    const payload = parseTransferInput(body);

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${context.tenantId}:transfer:${payload.idempotencyKey}`],
      );
      const existing = await client.query(
        `SELECT id, transfer_number, from_warehouse, to_warehouse, status, notes, created_at
         FROM warehouse_transfers
         WHERE tenant_id = $1 AND idempotency_key = $2`,
        [context.tenantId, payload.idempotencyKey],
      );
      if ((existing.rowCount ?? 0) > 0) {
        await client.query('COMMIT');
        return { transfer: existing.rows[0], duplicate: true };
      }

      const transferNumber = await nextDocumentNumber(client, context.tenantId, 'transfer');
      const transferId = randomUUID();
      const inserted = await client.query(
        `INSERT INTO warehouse_transfers (
           id, tenant_id, transfer_number, from_warehouse, to_warehouse, status, notes, idempotency_key, created_by
         ) VALUES ($1, $2, $3, $4, $5, 'completed', $6, $7, $8)
         RETURNING id, transfer_number, from_warehouse, to_warehouse, status, notes, created_at`,
        [
          transferId,
          context.tenantId,
          transferNumber,
          payload.fromWarehouse,
          payload.toWarehouse,
          payload.notes,
          payload.idempotencyKey,
          context.userId,
        ],
      );

      for (const line of payload.lines) {
        const qtyScaled = parseDecimalScaled(line.quantity, 4, 'quantity');
        if (qtyScaled <= 0n) {
          throw new BadRequestException('Transfer quantity must be greater than zero.');
        }

        const sourceRes = await client.query(
          `SELECT quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
           FROM stock_balances
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
           FOR UPDATE`,
          [context.tenantId, line.productId, payload.fromWarehouse],
        );
        if (sourceRes.rowCount === 0) {
          throw new ConflictException(`Product "${line.productName}" is not stocked in ${payload.fromWarehouse}.`);
        }
        const sourceQty = parseDecimalScaled(String(sourceRes.rows[0].quantity), 4, 'source quantity');
        if (sourceQty < qtyScaled) {
          throw new ConflictException(`Insufficient stock for "${line.productName}" in ${payload.fromWarehouse}.`);
        }
        const avgCost = String(sourceRes.rows[0].average_unit_cost_npr);
        const avgCostScaled = parseDecimalScaled(avgCost, 6, 'average cost');
        // Transfer value in paisa = (qtyScaled / 10000) * (avgCostScaled / 1000000) * 100
        const transferValuePaisa = (qtyScaled * avgCostScaled + 50000000n) / 100000000n;
        const sourceValuePaisa = parseDecimalScaled(String(sourceRes.rows[0].inventory_value_npr), 2, 'source value');
        const nextSourceQty = sourceQty - qtyScaled;
        const nextSourceVal = sourceValuePaisa >= transferValuePaisa ? sourceValuePaisa - transferValuePaisa : 0n;

        await client.query(
          `UPDATE stock_balances
           SET quantity = $4, inventory_value_npr = $5, updated_at = now()
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
          [
            context.tenantId,
            line.productId,
            payload.fromWarehouse,
            formatScaled(nextSourceQty, 4),
            formatScaled(nextSourceVal, 2),
          ],
        );

        const destRes = await client.query(
          `SELECT quantity::text, inventory_value_npr::text
           FROM stock_balances
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
           FOR UPDATE`,
          [context.tenantId, line.productId, payload.toWarehouse],
        );
        if (destRes.rowCount === 0) {
          await client.query(
            `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code, quantity, inventory_value_npr, average_unit_cost_npr)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              context.tenantId,
              line.productId,
              payload.toWarehouse,
              formatScaled(qtyScaled, 4),
              formatScaled(transferValuePaisa, 2),
              avgCost,
            ],
          );
        } else {
          const destQty = parseDecimalScaled(String(destRes.rows[0].quantity), 4, 'dest quantity');
          const destVal = parseDecimalScaled(String(destRes.rows[0].inventory_value_npr), 2, 'dest value');
          const nextDestQty = destQty + qtyScaled;
          const nextDestVal = destVal + transferValuePaisa;
          const nextAvgScaled = nextDestQty > 0n ? (nextDestVal * 100000000n) / nextDestQty : 0n;
          await client.query(
            `UPDATE stock_balances
             SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
             WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
            [
              context.tenantId,
              line.productId,
              payload.toWarehouse,
              formatScaled(nextDestQty, 4),
              formatScaled(nextDestVal, 2),
              formatScaled(nextAvgScaled, 6),
            ],
          );
        }

        await client.query(
          `INSERT INTO warehouse_transfer_lines (
             id, transfer_id, tenant_id, product_id, product_name_snapshot, quantity, unit_code, unit_cost_npr
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            randomUUID(),
            transferId,
            context.tenantId,
            line.productId,
            line.productName,
            formatScaled(qtyScaled, 4),
            line.unitCode,
            avgCost,
          ],
        );

        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, product_id, user_id, warehouse_code, movement_type,
             quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, 'adjustment_out', $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            context.tenantId,
            line.productId,
            context.userId,
            payload.fromWarehouse,
            `-${formatScaled(qtyScaled, 4)}`,
            line.unitCode,
            avgCost,
            `${transferNumber} -> ${payload.toWarehouse}`,
            randomUUID(),
          ],
        );

        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, product_id, user_id, warehouse_code, movement_type,
             quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, 'adjustment_in', $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            context.tenantId,
            line.productId,
            context.userId,
            payload.toWarehouse,
            formatScaled(qtyScaled, 4),
            line.unitCode,
            avgCost,
            `${transferNumber} <- ${payload.fromWarehouse}`,
            randomUUID(),
          ],
        );
      }

      await client.query('COMMIT');
      return { transfer: inserted.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK').catch((e: unknown) => console.error('Transfer rollback failed:', e));
      throw error;
    } finally {
      client.release();
    }
  }
}

async function nextDocumentNumber(
  client: PoolClient,
  tenantId: string,
  docType: ErpDocumentType | 'transfer',
): Promise<string> {
  const year = new Date().getUTCFullYear();
  const res = await client.query(
    `INSERT INTO erp_document_sequences (tenant_id, doc_type, year, last_number)
     VALUES ($1, $2, $3, 1)
     ON CONFLICT (tenant_id, doc_type, year)
     DO UPDATE SET last_number = erp_document_sequences.last_number + 1
     RETURNING last_number`,
    [tenantId, docType, year],
  );
  const seq = Number(res.rows[0].last_number);
  return `${DOC_PREFIXES[docType]}-${year}-${String(seq).padStart(4, '0')}`;
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
): RequestContext {
  if (!isUuid(tenantId)) throw new UnauthorizedException('Tenant context is missing.');
  if (userId !== undefined && !isUuid(userId)) throw new UnauthorizedException('User context is missing.');
  let permissions: string[] = [];
  try {
    const parsed: unknown = JSON.parse(permissionsHeader ?? '[]');
    if (Array.isArray(parsed)) permissions = parsed.filter((p): p is string => typeof p === 'string');
  } catch {
    throw new UnauthorizedException('Permission context is invalid.');
  }
  if (!permissions.includes('*') && !permissions.includes(requiredPermission)) {
    throw new ForbiddenException(`Missing required permission: ${requiredPermission}`);
  }
  return { tenantId, userId: userId ?? '', permissions };
}

function parseCreateDocument(body: unknown): {
  docType: ErpDocumentType;
  partyId?: string;
  partyName: string;
  warehouseCode: string;
  externalReference: string;
  vatEnabled: boolean;
  discountNpr: string;
  dueDate?: string;
  notes: string;
  lines: DocumentLineInput[];
} {
  const input = isRecord(body) ? body : {};
  const docType = typeof input.docType === 'string' ? input.docType.trim() : '';
  if (!VALID_DOC_TYPES.has(docType)) {
    throw new BadRequestException('Select a valid document type.');
  }
  const partyId = typeof input.partyId === 'string' && input.partyId.trim() ? input.partyId.trim() : undefined;
  if (partyId && !isUuid(partyId)) {
    throw new BadRequestException('Selected party ID is invalid.');
  }
  const partyName = typeof input.partyName === 'string' ? input.partyName.trim().slice(0, 160) : '';
  const warehouseCode = typeof input.warehouseCode === 'string' && input.warehouseCode.trim()
    ? input.warehouseCode.trim().toUpperCase().slice(0, 40)
    : 'MAIN';
  const externalReference = typeof input.externalReference === 'string'
    ? input.externalReference.trim().slice(0, 120)
    : '';
  const vatEnabled = Boolean(input.vatEnabled);
  const discountNpr = typeof input.discountNpr === 'string' ? input.discountNpr.trim() : '0';
  const dueDate = typeof input.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate.trim())
    ? input.dueDate.trim()
    : undefined;
  const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 1000) : '';
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length === 0 || rawLines.length > 100) {
    throw new BadRequestException('Add between 1 and 100 document lines.');
  }
  const lines: DocumentLineInput[] = rawLines.map((item) => {
    const line = isRecord(item) ? item : {};
    const productName = typeof line.productName === 'string' ? line.productName.trim() : '';
    if (!productName) throw new BadRequestException('Each line requires a product name.');
    const unitCode = typeof line.unitCode === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(line.unitCode.trim())
      ? line.unitCode.trim()
      : 'piece';
    return {
      productId: typeof line.productId === 'string' ? line.productId.trim() : undefined,
      sku: typeof line.sku === 'string' ? line.sku.trim() : '',
      productName,
      quantity: typeof line.quantity === 'string' ? line.quantity.trim() : String(line.quantity ?? ''),
      unitCode,
      unitPriceNpr: typeof line.unitPriceNpr === 'string' ? line.unitPriceNpr.trim() : String(line.unitPriceNpr ?? '0'),
      discountNpr: typeof line.discountNpr === 'string' ? line.discountNpr.trim() : String(line.discountNpr ?? '0'),
    };
  });

  return {
    docType: docType as ErpDocumentType,
    partyId,
    partyName,
    warehouseCode,
    externalReference,
    vatEnabled,
    discountNpr,
    dueDate,
    notes,
    lines,
  };
}

function parseTransferInput(body: unknown): {
  fromWarehouse: string;
  toWarehouse: string;
  notes: string;
  idempotencyKey: string;
  lines: { productId: string; productName: string; quantity: string; unitCode: string }[];
} {
  const input = isRecord(body) ? body : {};
  const fromWarehouse = typeof input.fromWarehouse === 'string' ? input.fromWarehouse.trim().toUpperCase() : '';
  const toWarehouse = typeof input.toWarehouse === 'string' ? input.toWarehouse.trim().toUpperCase() : '';
  if (!fromWarehouse || !toWarehouse) {
    throw new BadRequestException('Source and destination warehouses are required.');
  }
  if (fromWarehouse === toWarehouse) {
    throw new BadRequestException('Source and destination warehouses must be different.');
  }
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (!isUuid(idempotencyKey)) {
    throw new BadRequestException('A valid idempotencyKey is required.');
  }
  const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : '';
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length === 0 || rawLines.length > 50) {
    throw new BadRequestException('Add between 1 and 50 items to transfer.');
  }
  const lines = rawLines.map((item) => {
    const line = isRecord(item) ? item : {};
    const productId = typeof line.productId === 'string' ? line.productId.trim() : '';
    if (!isUuid(productId)) throw new BadRequestException('Each transfer line requires a valid product.');
    const productName = typeof line.productName === 'string' && line.productName.trim()
      ? line.productName.trim().slice(0, 160)
      : 'Item';
    const unitCode = typeof line.unitCode === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(line.unitCode.trim())
      ? line.unitCode.trim()
      : 'piece';
    return {
      productId,
      productName,
      quantity: typeof line.quantity === 'string' ? line.quantity.trim() : String(line.quantity ?? ''),
      unitCode,
    };
  });
  return { fromWarehouse, toWarehouse, notes, idempotencyKey, lines };
}

function parseDecimalScaled(raw: string, decimals: number, fieldName: string): bigint {
  const value = raw.trim();
  const pattern = new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(value)) {
    throw new BadRequestException(`Invalid decimal value for ${fieldName}.`);
  }
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

function formatScaled(value: bigint, decimals: number): string {
  const factor = 10n ** BigInt(decimals);
  const whole = value / factor;
  const frac = (value % factor).toString().padStart(decimals, '0');
  return `${whole}.${frac}`;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
