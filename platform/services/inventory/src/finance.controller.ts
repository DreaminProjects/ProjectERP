import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

type FinanceContext = { tenantId: string; userId: string; permissions: string[] };

@Controller('inventory')
export class FinanceController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('settlements/:partyType')
  async settlements(
    @Param('partyType') partyType: string,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const type = readPartyType(partyType);
    const context = getContext(tenant, undefined, permissions, type === 'customer' ? 'sales:read' : 'purchases:read');
    const result = await this.database.query(
      `SELECT s.id, s.transaction_id, s.transaction_type, p.name AS party_name,
              s.amount_npr::text, s.payment_date, s.reference, s.created_at
       FROM account_settlements s JOIN account_parties p
         ON p.tenant_id = s.tenant_id AND p.id = s.party_id
       WHERE s.tenant_id = $1 AND p.party_type = $2
       ORDER BY s.payment_date DESC, s.created_at DESC LIMIT 250`,
      [context.tenantId, type],
    );
    return { settlements: result.rows };
  }

  @Post('settlements/:partyType')
  async settle(
    @Param('partyType') partyType: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const type = readPartyType(partyType);
    const permission = type === 'customer' ? 'sales:write' : 'purchases:write';
    const context = getContext(tenant, user, permissions, permission);
    const input = parseSettlement(body);
    const transactionType = type === 'customer' ? 'sale' : 'purchase';
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${context.tenantId}:${input.key}`]);
      const duplicate = await client.query(
        `SELECT id, transaction_id, transaction_type, amount_npr::text, payment_date::text, reference
         FROM account_settlements WHERE tenant_id = $1 AND idempotency_key = $2`,
        [context.tenantId, input.key],
      );
      if (duplicate.rowCount) {
        const existing = duplicate.rows[0];
        if (
          existing.transaction_id !== input.transactionId ||
          existing.transaction_type !== transactionType ||
          existing.amount_npr !== input.amount ||
          existing.payment_date !== input.date ||
          existing.reference !== input.reference
        ) {
          throw new ConflictException('Payment key was already used for a different payment.');
        }
        await client.query('COMMIT');
        return { settlement: { id: existing.id }, duplicate: true };
      }

      const transaction = await client.query(
        `SELECT party_id FROM inventory_transactions
         WHERE tenant_id = $1 AND id = $2 AND transaction_type = $3 FOR UPDATE`,
        [context.tenantId, input.transactionId, transactionType],
      );
      if (!transaction.rowCount) throw new ConflictException('Open transaction not found in this workspace.');
      const partyId = transaction.rows[0].party_id as string;
      const party = await client.query(
        `SELECT id FROM account_parties
         WHERE tenant_id = $1 AND id = $2 AND party_type = $3 AND active = true FOR UPDATE`,
        [context.tenantId, partyId, type],
      );
      if (!party.rowCount) throw new ConflictException('Account is no longer active.');
      const updated = await client.query(
        `UPDATE inventory_transactions SET paid_npr = paid_npr + $3,
           balance_npr = balance_npr - $3
         WHERE tenant_id = $1 AND id = $2 AND balance_npr >= $3 RETURNING id`,
        [context.tenantId, input.transactionId, input.amount],
      );
      if (!updated.rowCount) throw new ConflictException('Payment exceeds the remaining transaction balance.');
      const partyUpdated = await client.query(
        `UPDATE account_parties SET balance_npr = balance_npr - $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND balance_npr >= $3`,
        [context.tenantId, partyId, input.amount],
      );
      if (!partyUpdated.rowCount) throw new ConflictException('Payment exceeds the outstanding account balance.');
      const inserted = await client.query(
        `INSERT INTO account_settlements
           (id, tenant_id, party_id, transaction_id, transaction_type, amount_npr, payment_date,
            reference, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10) RETURNING id`,
        [randomUUID(), context.tenantId, partyId, input.transactionId, transactionType, input.amount,
          input.date, input.reference, input.key, context.userId],
      );
      await client.query('COMMIT');
      return { settlement: { id: inserted.rows[0].id }, duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Settlement rollback failed:', rollbackError));
      throw error;
    } finally {
      client.release();
    }
  }

  @Get('reports/summary')
  async reportSummary(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'reports:read');
    const result = await this.database.query(
      `SELECT
         (SELECT count(DISTINCT product_id)::text FROM stock_balances WHERE tenant_id = $1 AND quantity > 0) AS stocked_products,
         (SELECT COALESCE(sum(inventory_value_npr), 0)::text FROM stock_balances WHERE tenant_id = $1) AS inventory_value_npr,
         (SELECT COALESCE(sum(total_npr), 0)::text FROM inventory_transactions
          WHERE tenant_id = $1 AND transaction_type = 'sale' AND created_at >= date_trunc('month', now())) AS sales_month_npr,
         (SELECT COALESCE(sum(total_npr), 0)::text FROM inventory_transactions
          WHERE tenant_id = $1 AND transaction_type = 'purchase' AND created_at >= date_trunc('month', now())) AS purchases_month_npr,
         (SELECT COALESCE(sum(balance_npr), 0)::text FROM account_parties
          WHERE tenant_id = $1 AND party_type = 'customer' AND active) AS customer_credit_npr,
         (SELECT COALESCE(sum(balance_npr), 0)::text FROM account_parties
          WHERE tenant_id = $1 AND party_type = 'supplier' AND active) AS supplier_credit_npr`,
      [context.tenantId],
    );
    return { summary: result.rows[0] };
  }

  @Get('cashbook')
  async cashbook(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:read');
    const result = await this.database.query(
      `SELECT * FROM (
         SELECT t.id, CASE WHEN t.transaction_type = 'sale' THEN 'in' ELSE 'out' END AS direction,
                t.transaction_type AS category, t.paid_npr::text AS amount_npr,
                t.created_at::date AS entry_date, t.reference, 'transaction' AS source
         FROM inventory_transactions t WHERE t.tenant_id = $1 AND t.paid_npr > 0
         UNION ALL
         SELECT s.id, CASE WHEN s.transaction_type = 'sale' THEN 'in' ELSE 'out' END,
                'settlement', s.amount_npr::text, s.payment_date, s.reference, 'settlement'
         FROM account_settlements s WHERE s.tenant_id = $1
         UNION ALL
         SELECT id, direction, category, amount_npr::text, entry_date, reference, 'manual'
         FROM cashbook_manual_entries WHERE tenant_id = $1
         UNION ALL
         SELECT pp.id, 'out', 'staff_payment', pp.amount_npr::text, pp.payment_date, pp.reference, 'payroll'
         FROM payroll_payments pp WHERE pp.tenant_id = $1
       ) entries ORDER BY entry_date DESC, id DESC LIMIT 500`,
      [context.tenantId],
    );
    return { entries: result.rows };
  }

  @Post('cashbook')
  async createCashbookEntry(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'accounting:write');
    const input = parseCashbookEntry(body);
    const result = await this.database.query(
      `INSERT INTO cashbook_manual_entries
         (id, tenant_id, direction, category, amount_npr, entry_date, reference, idempotency_key, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, direction, category, amount_npr::text, entry_date, reference`,
      [randomUUID(), context.tenantId, input.direction, input.category, input.amount, input.date,
        input.reference, input.key, context.userId],
    );
    if (result.rowCount) return { entry: result.rows[0], duplicate: false };
    return { duplicate: true };
  }
}

function getContext(
  tenant: string | undefined,
  user: string | undefined,
  header: string | undefined,
  permission: string,
): FinanceContext {
  if (!isUuid(tenant) || (user !== undefined && !isUuid(user))) {
    throw new UnauthorizedException('Authenticated tenant context is required.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(header ?? 'null'); } catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  if (!parsed.includes('*') && !parsed.includes(permission)) {
    throw new ForbiddenException('Your role does not allow this finance operation.');
  }
  return { tenantId: tenant, userId: user ?? '', permissions: parsed };
}

function readPartyType(value: string): 'customer' | 'supplier' {
  if (value !== 'customer' && value !== 'supplier') throw new BadRequestException('Party type must be customer or supplier.');
  return value;
}

function parseSettlement(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.transactionId) || !isUuid(body.idempotencyKey)) throw new BadRequestException('A transaction and payment key are required.');
  return {
    transactionId: body.transactionId,
    key: body.idempotencyKey,
    amount: readMoney(body.amountNpr, 'Amount'),
    date: readDate(body.paymentDate),
    reference: readText(body.reference ?? '', 'Reference', 120, true),
  };
}

function parseCashbookEntry(value: unknown) {
  const body = asObject(value);
  if (body.direction !== 'in' && body.direction !== 'out') throw new BadRequestException('Direction must be in or out.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  return {
    direction: body.direction,
    category: readText(body.category, 'Category', 80),
    amount: readMoney(body.amountNpr, 'Amount'),
    date: readDate(body.entryDate),
    reference: readText(body.reference ?? '', 'Reference', 120, true),
    key: body.idempotencyKey,
  };
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequestException('Request details are required.');
  return value as Record<string, unknown>;
}

function readText(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > max || (!allowEmpty && !value.trim())) {
    throw new BadRequestException(`${label} is invalid.`);
  }
  return value.trim();
}

function readMoney(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value) || /^0(?:\.0+)?$/.test(value)) {
    throw new BadRequestException(`${label} must be a positive amount with at most two decimal places.`);
  }
  return value;
}

function readDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('A valid date is required.');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('A valid date is required.');
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
