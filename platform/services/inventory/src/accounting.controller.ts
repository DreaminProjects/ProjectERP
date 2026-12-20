import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

const VALID_ACCOUNT_TYPES = new Set(['asset', 'liability', 'equity', 'revenue', 'expense']);

export const DEFAULT_NEPAL_COA = [
  { code: '1010', name: 'Cash on Hand', type: 'asset' },
  { code: '1020', name: 'Bank Account', type: 'asset' },
  { code: '1100', name: 'Accounts Receivable', type: 'asset' },
  { code: '1200', name: 'Inventory', type: 'asset' },
  { code: '2010', name: 'Accounts Payable', type: 'liability' },
  { code: '2100', name: 'VAT Payable (13%)', type: 'liability' },
  { code: '2110', name: 'TDS Payable', type: 'liability' },
  { code: '3010', name: 'Owner Capital', type: 'equity' },
  { code: '3100', name: 'Retained Earnings', type: 'equity' },
  { code: '4010', name: 'Sales Revenue', type: 'revenue' },
  { code: '4020', name: 'Other Income', type: 'revenue' },
  { code: '5010', name: 'Cost of Goods Sold', type: 'expense' },
  { code: '5100', name: 'Rent & Utilities', type: 'expense' },
  { code: '5110', name: 'Salaries & Wages', type: 'expense' },
  { code: '5120', name: 'Transport & Freight', type: 'expense' },
  { code: '5130', name: 'Breakage & Wastage Expense', type: 'expense' },
] as const;

export interface JournalLineInput {
  accountId: string;
  debitNpr?: string;
  creditNpr?: string;
  memo?: string;
}

export function validateJournalLines(rawLines: JournalLineInput[]) {
  if (!Array.isArray(rawLines) || rawLines.length < 2) {
    throw new BadRequestException('A journal entry requires at least 2 lines.');
  }
  let totalDebit = 0n;
  let totalCredit = 0n;
  const lines = rawLines.map((line) => {
    if (!isUuid(line.accountId)) {
      throw new BadRequestException('Each journal line requires a valid accountId.');
    }
    const debit = parsePaisa(line.debitNpr ?? '0', 'debitNpr');
    const credit = parsePaisa(line.creditNpr ?? '0', 'creditNpr');
    if ((debit > 0n && credit > 0n) || (debit === 0n && credit === 0n)) {
      throw new BadRequestException('Each line must have either a positive debit or a positive credit, not both.');
    }
    totalDebit += debit;
    totalCredit += credit;
    return {
      accountId: line.accountId,
      debitNpr: formatPaisa(debit),
      creditNpr: formatPaisa(credit),
      memo: typeof line.memo === 'string' ? line.memo.trim().slice(0, 300) : '',
    };
  });

  if (totalDebit === 0n || totalDebit !== totalCredit) {
    throw new BadRequestException(
      `Journal entry is unbalanced: debits (${formatPaisa(totalDebit)}) must equal credits (${formatPaisa(totalCredit)}).`,
    );
  }
  return {
    lines,
    totalDebitNpr: formatPaisa(totalDebit),
    totalCreditNpr: formatPaisa(totalCredit),
  };
}

@Controller('inventory/accounting')
export class AccountingController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('accounts')
  async listAccounts(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:read');
    const result = await this.database.query(
      `SELECT id, account_code, account_name, account_type, is_active, created_at
       FROM chart_of_accounts
       WHERE tenant_id = $1
       ORDER BY account_code ASC`,
      [context.tenantId],
    );
    return { accounts: result.rows };
  }

  @Post('accounts/seed')
  async seedAccounts(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:write');
    let created = 0;
    for (const acc of DEFAULT_NEPAL_COA) {
      const res = await this.database.query(
        `INSERT INTO chart_of_accounts (id, tenant_id, account_code, account_name, account_type)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, account_code) DO NOTHING`,
        [randomUUID(), context.tenantId, acc.code, acc.name, acc.type],
      );
      created += res.rowCount ?? 0;
    }
    return { created, totalDefaults: DEFAULT_NEPAL_COA.length };
  }

  @Post('accounts')
  async createAccount(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:write');
    const input = isRecord(body) ? body : {};
    const accountCode = typeof input.accountCode === 'string' ? input.accountCode.trim().toUpperCase() : '';
    const accountName = typeof input.accountName === 'string' ? input.accountName.trim() : '';
    const accountType = typeof input.accountType === 'string' ? input.accountType.trim() : '';
    if (!accountCode || accountCode.length > 24) throw new BadRequestException('Valid accountCode is required.');
    if (!accountName || accountName.length > 120) throw new BadRequestException('Valid accountName is required.');
    if (!VALID_ACCOUNT_TYPES.has(accountType)) throw new BadRequestException('Invalid accountType.');

    try {
      const result = await this.database.query(
        `INSERT INTO chart_of_accounts (id, tenant_id, account_code, account_name, account_type)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, account_code, account_name, account_type, is_active, created_at`,
        [randomUUID(), context.tenantId, accountCode, accountName, accountType],
      );
      return { account: result.rows[0] };
    } catch (error) {
      if (isRecord(error) && error.code === '23505') {
        throw new ConflictException(`Account code ${accountCode} already exists.`);
      }
      throw error;
    }
  }

  @Get('journals')
  async listJournals(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:read');
    const result = await this.database.query(
      `SELECT j.id, j.entry_number, j.entry_date::text, j.reference, j.description,
              j.total_debit_npr::text, j.total_credit_npr::text, j.created_at,
              (SELECT count(*)::int FROM journal_entry_lines l WHERE l.journal_entry_id = j.id) AS line_count
       FROM journal_entries j
       WHERE j.tenant_id = $1
       ORDER BY j.entry_date DESC, j.created_at DESC
       LIMIT 150`,
      [context.tenantId],
    );
    return { journals: result.rows };
  }

  @Post('journals')
  async createJournal(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'accounting:write');
    const input = isRecord(body) ? body : {};
    const entryDate = typeof input.entryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.entryDate.trim())
      ? input.entryDate.trim()
      : new Date().toISOString().slice(0, 10);
    const reference = typeof input.reference === 'string' ? input.reference.trim().slice(0, 120) : '';
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '';
    const rawLines = Array.isArray(input.lines) ? (input.lines as JournalLineInput[]) : [];
    const validated = validateJournalLines(rawLines);

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const countRes = await client.query(
        `SELECT count(*)::int AS total FROM journal_entries WHERE tenant_id = $1`,
        [context.tenantId],
      );
      const year = new Date().getUTCFullYear();
      const seq = Number(countRes.rows[0]?.total ?? 0) + 1;
      const entryNumber = `JE-${year}-${String(seq).padStart(4, '0')}`;
      const id = randomUUID();

      const inserted = await client.query(
        `INSERT INTO journal_entries (
           id, tenant_id, entry_number, entry_date, reference, description,
           total_debit_npr, total_credit_npr, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, entry_number, entry_date::text, reference, description,
                   total_debit_npr::text, total_credit_npr::text, created_at`,
        [
          id,
          context.tenantId,
          entryNumber,
          entryDate,
          reference,
          description,
          validated.totalDebitNpr,
          validated.totalCreditNpr,
          context.userId,
        ],
      );

      for (const line of validated.lines) {
        await client.query(
          `INSERT INTO journal_entry_lines (
             id, journal_entry_id, tenant_id, account_id, debit_npr, credit_npr, memo
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [randomUUID(), id, context.tenantId, line.accountId, line.debitNpr, line.creditNpr, line.memo],
        );
      }

      await client.query('COMMIT');
      return { journal: inserted.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK').catch((e: unknown) => console.error('Journal rollback failed:', e));
      throw error;
    } finally {
      client.release();
    }
  }

  @Get('trial-balance')
  async trialBalance(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:read');
    const result = await this.database.query(
      `SELECT a.id, a.account_code, a.account_name, a.account_type,
              COALESCE(sum(l.debit_npr), 0)::text AS total_debit_npr,
              COALESCE(sum(l.credit_npr), 0)::text AS total_credit_npr
       FROM chart_of_accounts a
       LEFT JOIN journal_entry_lines l ON l.account_id = a.id AND l.tenant_id = a.tenant_id
       WHERE a.tenant_id = $1
       GROUP BY a.id, a.account_code, a.account_name, a.account_type
       ORDER BY a.account_code ASC`,
      [context.tenantId],
    );

    let sumDebit = 0n;
    let sumCredit = 0n;
    let revenue = 0n;
    let expense = 0n;
    let assets = 0n;
    let liabilities = 0n;
    let equity = 0n;

    for (const row of result.rows) {
      const dr = parsePaisa(String(row.total_debit_npr), 'debit');
      const cr = parsePaisa(String(row.total_credit_npr), 'credit');
      sumDebit += dr;
      sumCredit += cr;
      if (row.account_type === 'revenue') revenue += cr - dr;
      if (row.account_type === 'expense') expense += dr - cr;
      if (row.account_type === 'asset') assets += dr - cr;
      if (row.account_type === 'liability') liabilities += cr - dr;
      if (row.account_type === 'equity') equity += cr - dr;
    }

    return {
      rows: result.rows,
      totals: {
        totalDebitNpr: formatPaisa(sumDebit),
        totalCreditNpr: formatPaisa(sumCredit),
        balanced: sumDebit === sumCredit,
      },
      statements: {
        revenueNpr: formatPaisa(revenue),
        expenseNpr: formatPaisa(expense),
        netProfitNpr: formatPaisa(revenue - expense),
        assetsNpr: formatPaisa(assets),
        liabilitiesNpr: formatPaisa(liabilities),
        equityNpr: formatPaisa(equity),
      },
    };
  }

  @Get('tax-books')
  async taxBooks(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'accounting:read');
    const result = await this.database.query(
      `SELECT id, doc_type, doc_number, party_name_snapshot AS party_name,
              vat_enabled, subtotal_npr::text, discount_npr::text,
              vat_npr::text, total_npr::text, created_at
       FROM erp_documents
       WHERE tenant_id = $1
         AND status <> 'cancelled'
         AND doc_type IN ('sales_order', 'delivery_challan', 'purchase_order', 'sales_return', 'purchase_return')
       ORDER BY created_at DESC
       LIMIT 300`,
      [context.tenantId],
    );
    return {
      disclaimer: 'Internal draft register only — not IRD-filed or CBMS-synced.',
      entries: result.rows,
    };
  }
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
) {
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
  return { tenantId, userId: userId ?? '' };
}

function parsePaisa(raw: string, fieldName: string): bigint {
  const value = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new BadRequestException(`Invalid decimal value for ${fieldName}.`);
  }
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole + frac.padEnd(2, '0'));
}

function formatPaisa(value: bigint): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
