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
  Put,
  Query,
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
      `SELECT s.id, s.transaction_id, s.transaction_type, s.receipt_no::text, s.payment_method, p.name AS party_name,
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
      const receipt = await client.query(
        `INSERT INTO receipt_sequences (tenant_id, kind, next_no) VALUES ($1,$2,2)
         ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = receipt_sequences.next_no + 1
         RETURNING next_no - 1 AS receipt_no`, [context.tenantId, `${transactionType}-payment`]);
      const inserted = await client.query(
        `INSERT INTO account_settlements
           (id, tenant_id, party_id, transaction_id, transaction_type, receipt_no, payment_method, amount_npr, payment_date,
            reference, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $11, $12, $6, $7::date, $8, $9, $10) RETURNING id, receipt_no::text`,
        [randomUUID(), context.tenantId, partyId, input.transactionId, transactionType, input.amount,
          input.date, input.reference, input.key, context.userId, receipt.rows[0].receipt_no, input.method],
      );
      await client.query('COMMIT');
      return { settlement: { id: inserted.rows[0].id, receipt_no: inserted.rows[0].receipt_no }, duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Settlement rollback failed:', rollbackError));
      throw error;
    } finally {
      client.release();
    }
  }

  @Get('payments/overview')
  async paymentsOverview(
    @Query('days') daysRaw: string | undefined,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'reports:read');
    const days = daysRaw === '14' ? 14 : 30;
    const t = context.tenantId;
    const [dues, history, chart, identity, employees] = await Promise.all([
      this.database.query(
        `SELECT * FROM (
           SELECT t.id, CASE WHEN t.transaction_type='sale' THEN 'customer' ELSE 'supplier' END AS segment,
             p.name, p.phone, p.email, p.pan, p.address,
             CASE WHEN t.transaction_type='sale' THEN 'Sales receipt' ELSE 'Purchase receipt' END AS source,
             t.receipt_no::text, t.reference, t.total_npr::text, t.paid_npr::text, t.balance_npr::text,
             t.created_at::date::text AS due_date,
             GREATEST(0, (CURRENT_DATE - t.created_at::date))::int AS age_days
           FROM inventory_transactions t JOIN account_parties p ON p.tenant_id=t.tenant_id AND p.id=t.party_id
           WHERE t.tenant_id=$1 AND t.balance_npr > 0
           UNION ALL
           SELECT o.id, 'employee', p.name, p.phone, p.email, '', '', 'Salary', NULL, '',
             o.amount_due_npr::text, o.amount_paid_npr::text, (o.amount_due_npr-o.amount_paid_npr)::text,
             o.period_end::text, GREATEST(0, (CURRENT_DATE - o.period_end))::int
           FROM payroll_obligations o JOIN people_records p ON p.tenant_id=o.tenant_id AND p.id=o.person_id
           WHERE o.tenant_id=$1 AND o.amount_due_npr > o.amount_paid_npr
           UNION ALL
           SELECT r.id, 'employee', p.name, p.phone, p.email, '', '', 'Reimbursement: ' || r.category, NULL, r.receipt_reference,
             r.amount_npr::text, '0', r.amount_npr::text, r.claim_date::text,
             GREATEST(0, (CURRENT_DATE - r.claim_date))::int
           FROM hr_reimbursements r JOIN people_records p ON p.tenant_id=r.tenant_id AND p.id=r.person_id
           WHERE r.tenant_id=$1 AND r.status='approved'
         ) d ORDER BY age_days DESC, balance_npr::numeric DESC LIMIT 500`, [t]),
      this.database.query(
        `SELECT * FROM (
           SELECT s.id, CASE WHEN s.transaction_type='sale' THEN 'customer' ELSE 'supplier' END AS segment,
             p.name, p.phone, p.pan, CASE WHEN s.transaction_type='sale' THEN 'Customer collection' ELSE 'Supplier payment' END AS source,
             s.receipt_no::text, s.amount_npr::text, s.payment_date::text AS payment_date, s.payment_method, s.reference, 'settled' AS status, s.created_at
           FROM account_settlements s JOIN account_parties p ON p.tenant_id=s.tenant_id AND p.id=s.party_id WHERE s.tenant_id=$1
           UNION ALL
           SELECT pp.id, 'employee', p.name, p.phone, '', 'Salary payment', pp.receipt_no::text, pp.amount_npr::text,
             pp.payment_date::text, pp.payment_method, pp.reference, 'settled', pp.created_at
           FROM payroll_payments pp JOIN payroll_obligations o ON o.tenant_id=pp.tenant_id AND o.id=pp.obligation_id
             JOIN people_records p ON p.tenant_id=o.tenant_id AND p.id=o.person_id WHERE pp.tenant_id=$1
           UNION ALL
           SELECT r.id, 'employee', p.name, p.phone, '', 'Reimbursement: ' || r.category, r.receipt_no::text, r.amount_npr::text,
             COALESCE(r.paid_at::date, r.claim_date)::text, r.payment_method, r.payment_reference, 'settled', COALESCE(r.paid_at, r.created_at)
           FROM hr_reimbursements r JOIN people_records p ON p.tenant_id=r.tenant_id AND p.id=r.person_id
           WHERE r.tenant_id=$1 AND r.status='paid'
           UNION ALL
           SELECT a.id, 'employee', p.name, p.phone, '', 'Advance', NULL, a.amount_npr::text, a.entry_date::text,
             'cash', a.reference, a.status, a.created_at
           FROM hr_advances a JOIN people_records p ON p.tenant_id=a.tenant_id AND p.id=a.person_id WHERE a.tenant_id=$1
         ) h ORDER BY payment_date DESC, created_at DESC LIMIT 500`, [t]),
      this.database.query(
        `WITH events AS (
           SELECT t.created_at::date AS day,
             CASE WHEN t.transaction_type='sale' THEN GREATEST(0, t.paid_npr - COALESCE((SELECT sum(s.amount_npr) FROM account_settlements s WHERE s.tenant_id=t.tenant_id AND s.transaction_id=t.id),0)) ELSE 0 END AS cash_in,
             CASE WHEN t.transaction_type='purchase' THEN GREATEST(0, t.paid_npr - COALESCE((SELECT sum(s.amount_npr) FROM account_settlements s WHERE s.tenant_id=t.tenant_id AND s.transaction_id=t.id),0)) ELSE 0 END AS cash_out
           FROM inventory_transactions t WHERE t.tenant_id=$1
           UNION ALL SELECT payment_date, CASE WHEN transaction_type='sale' THEN amount_npr ELSE 0 END,
             CASE WHEN transaction_type='purchase' THEN amount_npr ELSE 0 END FROM account_settlements WHERE tenant_id=$1
           UNION ALL SELECT payment_date, 0, amount_npr FROM payroll_payments WHERE tenant_id=$1
           UNION ALL SELECT COALESCE(paid_at::date, claim_date), 0, amount_npr FROM hr_reimbursements WHERE tenant_id=$1 AND status='paid'
           UNION ALL SELECT entry_date, 0, amount_npr FROM hr_advances WHERE tenant_id=$1 AND kind='advance'
         ), days AS (SELECT generate_series(CURRENT_DATE - ($2::int - 1), CURRENT_DATE, '1 day')::date AS day)
         SELECT d.day::text AS day, COALESCE(sum(e.cash_in),0)::text AS cash_in_npr, COALESCE(sum(e.cash_out),0)::text AS cash_out_npr
         FROM days d LEFT JOIN events e ON e.day=d.day GROUP BY d.day ORDER BY d.day`, [t, days]),
      this.database.query(`SELECT settings FROM hr_settings WHERE tenant_id=$1`, [t]),
      this.database.query(`SELECT id, name, phone FROM people_records WHERE tenant_id=$1 AND record_type='employee' ORDER BY name`, [t]),
    ]);
    const settings = (identity.rows[0]?.settings ?? {}) as Record<string, unknown>;
    return { days, dues: dues.rows, history: history.rows, chart: chart.rows, employees: employees.rows, identity: identityFrom(settings) };
  }

  @Get('business-identity')
  async businessIdentity(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'sales:read');
    const result = await this.database.query(`SELECT settings FROM hr_settings WHERE tenant_id=$1`, [context.tenantId]);
    return { identity: identityFrom((result.rows[0]?.settings ?? {}) as Record<string, unknown>) };
  }

  @Put('business-identity')
  async saveBusinessIdentity(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'people:write');
    const input = parseIdentity(body);
    const result = await this.database.query(
      `INSERT INTO hr_settings (tenant_id, settings, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (tenant_id) DO UPDATE SET settings = hr_settings.settings || EXCLUDED.settings,
         updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING settings`,
      [context.tenantId, JSON.stringify(input), context.userId],
    );
    return { identity: identityFrom(result.rows[0].settings as Record<string, unknown>) };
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
          WHERE tenant_id = $1 AND party_type = 'supplier' AND active) AS supplier_credit_npr,
         (SELECT COALESCE(sum(l.line_total_npr - l.base_quantity * l.base_unit_cost_npr), 0)::numeric(18, 2)::text
          FROM inventory_transaction_lines l
          JOIN inventory_transactions t ON t.tenant_id = l.tenant_id AND t.id = l.transaction_id
          WHERE l.tenant_id = $1 AND t.transaction_type = 'sale'
            AND t.created_at >= date_trunc('month', now())) AS gross_profit_month_npr,
         (SELECT count(*)::text FROM (
            SELECT product_id FROM stock_balances
            WHERE tenant_id = $1 GROUP BY product_id
            HAVING sum(quantity) > 0 AND sum(quantity) <= 5
          ) low_stock) AS low_stock_products,
         (SELECT count(*)::text FROM custom_orders
          WHERE tenant_id = $1 AND status NOT IN ('delivered', 'completed', 'cancelled')) AS pending_custom_orders`,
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
    method: readMethod(body.paymentMethod),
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

function readMethod(value: unknown): string {
  const method = typeof value === 'string' ? value : 'cash';
  if (!['cash','bank','esewa','khalti','cheque','other'].includes(method)) throw new BadRequestException('Choose a valid payment method.');
  return method;
}
function identityFrom(s: Record<string, unknown>) {
  const text = (k: string) => typeof s[k] === 'string' ? s[k] as string : '';
  return {
    legalName: text('legalName') || text('businessName'), displayName: text('displayName') || text('businessName'),
    registrationNumber: text('registrationNumber'), address: text('address'), city: text('city'),
    phone: text('phone'), email: text('email'), ownerName: text('ownerName'), logoDataUrl: text('logoDataUrl'),
  };
}
function parseIdentity(value: unknown) {
  const b = asObject(value);
  const logo = readText(b.logoDataUrl ?? '', 'Logo', 700000, true);
  if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw new BadRequestException('Logo must be a PNG, JPG or WebP image.');
  const email = readText(b.email ?? '', 'Email', 254, true);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Enter a valid business email.');
  return {
    legalName: readText(b.legalName ?? '', 'Legal business name', 180, true),
    displayName: readText(b.displayName ?? '', 'Display name', 180, true),
    businessName: readText(b.displayName ?? b.legalName ?? '', 'Business name', 180, true),
    registrationNumber: readText(b.registrationNumber ?? '', 'Registration / PAN number', 60, true),
    address: readText(b.address ?? '', 'Address', 300, true), city: readText(b.city ?? '', 'City', 120, true),
    phone: readText(b.phone ?? '', 'Phone', 40, true), email,
    ownerName: readText(b.ownerName ?? '', 'Founder / owner name', 160, true), logoDataUrl: logo,
  };
}
