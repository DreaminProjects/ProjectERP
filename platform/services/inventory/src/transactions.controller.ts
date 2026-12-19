import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Body,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { InventoryDatabase } from './inventory.controller';

type PartyType = 'supplier' | 'customer';
type DocumentType = 'purchase' | 'sale';

interface Context {
  tenantId: string;
  userId: string;
}

interface ProductInfo {
  conversions: { unitCode: string; toBaseFactor: string }[];
}

interface DocumentLine {
  productId: string;
  quantity: string;
  unitCode: string;
  unitPriceNpr: string;
}

@Injectable()
@Controller('inventory')
export class TransactionsController {
  private readonly catalogUrl = process.env.CATALOG_SERVICE_URL;

  constructor(private readonly database: InventoryDatabase) {
    if (!this.catalogUrl) throw new Error('CATALOG_SERVICE_URL is required.');
  }

  @Get('parties')
  async listParties(
    @Headers('x-tenant-id') tenantId: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenantId, undefined, permissions, 'inventory:read');
    const result = await this.database.query(
      `SELECT p.id, p.party_type, p.name, p.phone, p.created_at,
              COALESCE(sum(e.amount_npr), 0)::numeric(18, 2)::text AS balance_npr
       FROM business_parties p
       LEFT JOIN party_account_entries e ON e.tenant_id = p.tenant_id AND e.party_id = p.id
       WHERE p.tenant_id = $1
       GROUP BY p.id
       ORDER BY p.party_type, p.name`,
      [context.tenantId],
    );
    return { parties: result.rows };
  }

  @Post('parties')
  async createParty(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantId: string | undefined,
    @Headers('x-user-id') userId: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenantId, userId, permissions, 'inventory:write');
    const party = parseParty(body);
    const result = await this.database.query(
      `INSERT INTO business_parties (id, tenant_id, party_type, name, phone)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, party_type, name, phone, created_at`,
      [randomUUID(), context.tenantId, party.type, party.name, party.phone],
    );
    return { party: { ...result.rows[0], balance_npr: '0.00' } };
  }

  @Get('transactions/:type')
  async listDocuments(
    @Param('type') type: string,
    @Headers('x-tenant-id') tenantId: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenantId, undefined, permissions, 'inventory:read');
    const documentType = parseDocumentType(type);
    const result = await this.database.query(
      `SELECT d.id, d.document_type, d.reference, d.total_npr::text, d.paid_npr::text,
              (d.total_npr - d.paid_npr)::numeric(18, 2)::text AS balance_npr,
              d.created_at, p.id AS party_id, p.name AS party_name,
              count(l.id)::int AS line_count
       FROM business_documents d
       JOIN business_parties p ON p.tenant_id = d.tenant_id AND p.id = d.party_id
       LEFT JOIN business_document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       WHERE d.tenant_id = $1 AND d.document_type = $2
       GROUP BY d.id, p.id
       ORDER BY d.created_at DESC
       LIMIT 250`,
      [context.tenantId, documentType],
    );
    return { transactions: result.rows };
  }

  @Post('transactions/:type')
  async createDocument(
    @Param('type') type: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantId: string | undefined,
    @Headers('x-user-id') userId: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenantId, userId, permissions, 'inventory:write');
    const documentType = parseDocumentType(type);
    const input = parseDocument(body);
    const expectedPartyType = documentType === 'purchase' ? 'supplier' : 'customer';
    const products = await Promise.all(input.lines.map(async (line) => ({
      line,
      product: await this.getProduct(line.productId, context),
    })));
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:document:${input.idempotencyKey}`,
      ]);
      const existing = await client.query(
        `SELECT id, document_type, reference, total_npr::text, paid_npr::text,
                (total_npr - paid_npr)::numeric(18, 2)::text AS balance_npr, created_at
         FROM business_documents WHERE tenant_id = $1 AND idempotency_key = $2`,
        [context.tenantId, input.idempotencyKey],
      );
      if (existing.rowCount === 1) {
        if (existing.rows[0].document_type !== documentType) {
          throw new ConflictException('This idempotency key was already used for a different transaction type.');
        }
        await client.query('COMMIT');
        return { transaction: existing.rows[0], duplicate: true };
      }

      const partyResult = await client.query(
        'SELECT id FROM business_parties WHERE tenant_id = $1 AND id = $2 AND party_type = $3 FOR SHARE',
        [context.tenantId, input.partyId, expectedPartyType],
      );
      if (partyResult.rowCount !== 1) {
        throw new NotFoundException(`The selected ${expectedPartyType} was not found in this workspace.`);
      }

      const calculatedLines: {
        line: DocumentLine;
        baseQuantity: string;
        baseUnitCost: string;
        lineTotal: string;
      }[] = [];
      let total = '0.00';
      for (const { line, product } of products) {
        const conversion = product.conversions.find(
          (unit) => unit.unitCode.toLowerCase() === line.unitCode.toLowerCase(),
        );
        if (!conversion) throw new BadRequestException('The selected unit is not configured for this product.');
        const values = await client.query(
          `SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_quantity,
                  round($3::numeric * $4::numeric, 2)::numeric(18, 2)::text AS line_total,
                  CASE WHEN $5::boolean
                    THEN round($6::numeric / $2::numeric, 6)::numeric(18, 6)::text
                    ELSE '0'::numeric(18, 6)::text
                  END AS base_cost`,
          [
            line.quantity,
            conversion.toBaseFactor,
            line.quantity,
            line.unitPriceNpr,
            documentType === 'purchase',
            line.unitPriceNpr,
          ],
        );
        const calculated = values.rows[0] as {
          base_quantity: string;
          line_total: string;
          base_cost: string;
        };
        if (/^0(?:\.0+)?$/.test(calculated.base_quantity) || Number(calculated.line_total) <= 0) {
          throw new BadRequestException('A line quantity or total is too small to store.');
        }
        const sum = await client.query(
          'SELECT ($1::numeric + $2::numeric)::numeric(18, 2)::text AS total',
          [total, calculated.line_total],
        );
        total = sum.rows[0].total as string;
        calculatedLines.push({
          line,
          baseQuantity: calculated.base_quantity,
          baseUnitCost: calculated.base_cost,
          lineTotal: calculated.line_total,
        });
      }
      if (Number(input.paidNpr) > Number(total)) {
        throw new BadRequestException('Paid amount cannot exceed the transaction total.');
      }

      const documentId = randomUUID();
      const document = await client.query(
        `INSERT INTO business_documents
           (id, tenant_id, document_type, party_id, reference, warehouse_code,
            total_npr, paid_npr, idempotency_key, user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, document_type, reference, total_npr::text, paid_npr::text, created_at`,
        [
          documentId,
          context.tenantId,
          documentType,
          input.partyId,
          input.reference,
          input.warehouseCode,
          total,
          input.paidNpr,
          input.idempotencyKey,
          context.userId,
        ],
      );

      for (const { line, baseQuantity, baseUnitCost, lineTotal } of calculatedLines) {
        await this.postStockLine(
          client,
          context,
          documentType,
          documentId,
          input,
          line,
          baseQuantity,
          baseUnitCost,
          lineTotal,
        );
      }
      const accountBalance = await client.query(
        'SELECT greatest(0, $1::numeric - $2::numeric)::numeric(18, 2)::text AS balance',
        [total, input.paidNpr],
      );
      await client.query(
        `INSERT INTO party_account_entries (id, tenant_id, party_id, document_id, amount_npr)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), context.tenantId, input.partyId, documentId, accountBalance.rows[0].balance],
      );
      await client.query('COMMIT');
      return {
        transaction: { ...document.rows[0], balance_npr: accountBalance.rows[0].balance },
        duplicate: false,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back business transaction:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  private async postStockLine(
    client: PoolClient,
    context: Context,
    type: DocumentType,
    documentId: string,
    input: DocumentInput,
    line: DocumentLine,
    baseQuantity: string,
    baseUnitCost: string,
    lineTotal: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, product_id, warehouse_code) DO NOTHING`,
      [context.tenantId, line.productId, input.warehouseCode],
    );
    const result = await client.query(
      `SELECT quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
       FROM stock_balances
       WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3 FOR UPDATE`,
      [context.tenantId, line.productId, input.warehouseCode],
    );
    const balance = result.rows[0] as {
      quantity: string;
      inventory_value_npr: string;
      average_unit_cost_npr: string;
    };
    const incoming = type === 'purchase';
    if (!incoming) {
      const enough = await client.query(
        'SELECT $1::numeric >= $2::numeric AS enough',
        [balance.quantity, baseQuantity],
      );
      if (!enough.rows[0].enough) throw new BadRequestException('This sale would make stock negative.');
    }
    const cost = incoming ? baseUnitCost : balance.average_unit_cost_npr;
    const totals = await client.query(
      `SELECT CASE WHEN $1::boolean THEN $2::numeric ELSE -$2::numeric END::numeric(18, 4)::text AS delta,
              CASE WHEN $1::boolean
                THEN round($3::numeric + $2::numeric * $4::numeric, 2)
                ELSE greatest(0, round($3::numeric - $2::numeric * $5::numeric, 2))
              END::numeric(18, 2)::text AS value,
              CASE WHEN $1::boolean
                THEN ($6::numeric + $2::numeric)::numeric(18, 4)::text
                ELSE ($6::numeric - $2::numeric)::numeric(18, 4)::text
              END AS quantity`,
      [incoming, baseQuantity, balance.inventory_value_npr, cost, balance.average_unit_cost_npr, balance.quantity],
    );
    const values = totals.rows[0] as { delta: string; value: string; quantity: string };
    const average = await client.query(
      `SELECT CASE WHEN $1::numeric = 0 THEN 0
                   ELSE round($2::numeric / $1::numeric, 6)
              END::numeric(18, 6)::text AS average`,
      [values.quantity, values.value],
    );
    await client.query(
      `UPDATE stock_balances SET quantity = $4, inventory_value_npr = $5,
              average_unit_cost_npr = $6, updated_at = now()
       WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
      [context.tenantId, line.productId, input.warehouseCode, values.quantity, values.value, average.rows[0].average],
    );
    await client.query(
      `INSERT INTO stock_movements
         (id, tenant_id, product_id, user_id, warehouse_code, movement_type,
          quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        randomUUID(),
        context.tenantId,
        line.productId,
        context.userId,
        input.warehouseCode,
        type,
        values.delta,
        line.unitCode,
        cost,
        input.reference || documentId,
        randomUUID(),
      ],
    );
    await client.query(
      `INSERT INTO business_document_lines
         (id, tenant_id, document_id, product_id, quantity, unit_code, unit_price_npr, line_total_npr)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        context.tenantId,
        documentId,
        line.productId,
        line.quantity,
        line.unitCode,
        line.unitPriceNpr,
        lineTotal,
      ],
    );
  }

  private async getProduct(productId: string, context: Context): Promise<ProductInfo> {
    try {
      const response = await fetch(`${this.catalogUrl}/catalog/products/${productId}`, {
        headers: {
          'x-tenant-id': context.tenantId,
          'x-user-id': context.userId,
          'x-user-permissions': JSON.stringify(['catalog:read']),
        },
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 404) throw new NotFoundException('A selected product was not found in this workspace.');
      if (!response.ok) throw new ServiceUnavailableException('The product catalog could not be reached.');
      const value: unknown = await response.json();
      if (
        typeof value !== 'object' ||
        value === null ||
        !('id' in value) ||
        value.id !== productId ||
        !('conversions' in value) ||
        !Array.isArray(value.conversions) ||
        !value.conversions.every((unit) =>
          typeof unit === 'object' &&
          unit !== null &&
          'unitCode' in unit &&
          typeof unit.unitCode === 'string' &&
          'toBaseFactor' in unit &&
          typeof unit.toBaseFactor === 'string',
        )
      ) {
        throw new BadGatewayException('The product catalog returned an invalid product.');
      }
      return { conversions: value.conversions as ProductInfo['conversions'] };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException ||
        error instanceof BadGatewayException
      ) throw error;
      throw new ServiceUnavailableException('The product catalog is unavailable.');
    }
  }
}

interface DocumentInput {
  partyId: string;
  reference: string;
  warehouseCode: string;
  paidNpr: string;
  idempotencyKey: string;
  lines: DocumentLine[];
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
): Context {
  if (!isUuid(tenantId)) throw new UnauthorizedException('A valid authenticated tenant is required.');
  if (userId !== undefined && !isUuid(userId)) throw new UnauthorizedException('A valid authenticated user is required.');
  let permissions: unknown;
  try {
    permissions = JSON.parse(permissionsHeader ?? 'null');
  } catch {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  if (!Array.isArray(permissions) || !permissions.every((permission) => typeof permission === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  if (!permissions.includes('*') && !permissions.includes(requiredPermission)) {
    throw new ForbiddenException('Your role does not allow this business transaction.');
  }
  return { tenantId, userId: userId ?? '' };
}

function parseParty(value: unknown): { type: PartyType; name: string; phone: string } {
  const body = asRecord(value);
  if (body.type !== 'supplier' && body.type !== 'customer') {
    throw new BadRequestException('Party type must be supplier or customer.');
  }
  return {
    type: body.type,
    name: readText(body.name, 'Name', 160),
    phone: body.phone === undefined ? '' : readText(body.phone, 'Phone', 40, true),
  };
}

function parseDocumentType(value: string): DocumentType {
  if (value !== 'purchase' && value !== 'sale') throw new NotFoundException('Transaction type not found.');
  return value;
}

function parseDocument(value: unknown): DocumentInput {
  const body = asRecord(value);
  if (!isUuid(body.partyId)) throw new BadRequestException('A valid supplier or customer is required.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) {
    throw new BadRequestException('Add between 1 and 100 transaction lines.');
  }
  const lines = body.lines.map((value): DocumentLine => {
    const line = asRecord(value);
    if (!isUuid(line.productId)) throw new BadRequestException('A valid product ID is required for every line.');
    const unitCode = readText(line.unitCode, 'Unit code', 16);
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(unitCode)) {
      throw new BadRequestException('Invalid unit code.');
    }
    return {
      productId: line.productId,
      quantity: readDecimal(line.quantity, 'Quantity', 4),
      unitCode: unitCode.toLowerCase(),
      unitPriceNpr: readDecimal(line.unitPriceNpr, 'Unit price', 2),
    };
  });
  return {
    partyId: body.partyId,
    reference: body.reference === undefined ? '' : readText(body.reference, 'Reference', 120, true),
    warehouseCode: body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40),
    paidNpr: body.paidNpr === undefined ? '0' : readDecimal(body.paidNpr, 'Paid amount', 2, true),
    idempotencyKey: body.idempotencyKey,
    lines,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Transaction details are required.');
  }
  return value as Record<string, unknown>;
}

function readText(value: unknown, label: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > maxLength || (!allowEmpty && value.trim().length === 0)) {
    throw new BadRequestException(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function readDecimal(value: unknown, label: string, precision: number, allowZero = false): string {
  const pattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (
    typeof value !== 'string' ||
    !pattern.test(value) ||
    (!allowZero && /^0(?:\\.0+)?$/.test(value))
  ) {
    throw new BadRequestException(`${label} must be a positive decimal with at most ${precision} decimal places.`);
  }
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
