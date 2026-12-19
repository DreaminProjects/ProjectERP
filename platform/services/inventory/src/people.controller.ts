import {
  Body,
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

type PeopleContext = { tenantId: string; userId: string; permissions: string[] };

@Controller('inventory')
export class PeopleController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('people/records')
  async records(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'people:read');
    const result = await this.database.query(
      `SELECT id, record_type, name, phone, email, employment_type, pay_basis,
              base_rate_npr::text, active, created_at
       FROM people_records WHERE tenant_id = $1 AND active = true
       ORDER BY record_type, lower(name)`,
      [context.tenantId],
    );
    return { records: result.rows };
  }

  @Post('people/records')
  async createRecord(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'people:write');
    const input = parseRecord(body);
    const result = await this.database.query(
      `INSERT INTO people_records
         (id, tenant_id, record_type, name, phone, email, employment_type, pay_basis, base_rate_npr, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, record_type, name, phone, email, employment_type, pay_basis,
                 base_rate_npr::text, active, created_at`,
      [randomUUID(), context.tenantId, input.type, input.name, input.phone, input.email,
        input.employmentType, input.payBasis, input.rate, context.userId],
    );
    return { record: result.rows[0] };
  }

  @Get('people/attendance')
  async attendance(
    @Query('date') date: string | undefined,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'people:read');
    const attendanceDate = date ? readDate(date, 'Attendance date') : new Date().toISOString().slice(0, 10);
    const result = await this.database.query(
      `SELECT p.id AS person_id, p.name, p.employment_type,
              a.id, a.status, COALESCE(a.hours_worked, 0)::text AS hours_worked,
              COALESCE(a.note, '') AS note
       FROM people_records p
       LEFT JOIN attendance_entries a
         ON a.tenant_id = p.tenant_id AND a.person_id = p.id AND a.attendance_date = $2
       WHERE p.tenant_id = $1 AND p.record_type = 'employee' AND p.active = true
       ORDER BY lower(p.name)`,
      [context.tenantId, attendanceDate],
    );
    return { date: attendanceDate, attendance: result.rows };
  }

  @Post('people/attendance')
  async markAttendance(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'people:write');
    const input = parseAttendance(body);
    const result = await this.database.query(
      `INSERT INTO attendance_entries
         (id, tenant_id, person_id, attendance_date, status, hours_worked, note, created_by)
       SELECT $1, $2, id, $4::date, $5, $6, $7, $8
       FROM people_records WHERE tenant_id = $2 AND id = $3
         AND record_type = 'employee' AND active = true
       ON CONFLICT (tenant_id, person_id, attendance_date)
       DO UPDATE SET status = EXCLUDED.status, hours_worked = EXCLUDED.hours_worked,
                     note = EXCLUDED.note, created_by = EXCLUDED.created_by
       RETURNING id, person_id, attendance_date, status, hours_worked::text, note`,
      [randomUUID(), context.tenantId, input.personId, input.date, input.status, input.hours, input.note, context.userId],
    );
    if (!result.rowCount) throw new ConflictException('Active employee not found in this workspace.');
    return { attendance: result.rows[0] };
  }

  @Get('people/payroll')
  async payroll(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'payroll:read');
    const result = await this.database.query(
      `SELECT o.id, o.person_id, p.name, p.record_type, o.period_start, o.period_end,
              o.amount_due_npr::text, o.amount_paid_npr::text,
              (o.amount_due_npr - o.amount_paid_npr)::text AS balance_npr,
              o.created_at
       FROM payroll_obligations o
       JOIN people_records p ON p.tenant_id = o.tenant_id AND p.id = o.person_id
       WHERE o.tenant_id = $1 ORDER BY o.period_end DESC, lower(p.name)`,
      [context.tenantId],
    );
    const payments = await this.database.query(
      `SELECT pp.id, pp.obligation_id, p.name, pp.amount_npr::text, pp.payment_date,
              pp.reference, pp.created_at
       FROM payroll_payments pp
       JOIN payroll_obligations o ON o.tenant_id = pp.tenant_id AND o.id = pp.obligation_id
       JOIN people_records p ON p.tenant_id = o.tenant_id AND p.id = o.person_id
       WHERE pp.tenant_id = $1 ORDER BY pp.payment_date DESC, pp.created_at DESC LIMIT 250`,
      [context.tenantId],
    );
    return { obligations: result.rows, payments: payments.rows };
  }

  @Post('people/payroll')
  async createObligation(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'payroll:write');
    const input = parseObligation(body);
    const id = randomUUID();
    const result = await this.database.query(
      `INSERT INTO payroll_obligations
         (id, tenant_id, person_id, period_start, period_end, amount_due_npr, created_by)
       SELECT $1, $2, id, $4::date, $5::date, $6, $7 FROM people_records
       WHERE tenant_id = $2 AND id = $3 AND active = true
       ON CONFLICT (tenant_id, person_id, period_start, period_end) DO NOTHING
       RETURNING id`,
      [id, context.tenantId, input.personId, input.start, input.end, input.amount, context.userId],
    );
    if (result.rowCount) return { obligation: await this.getObligation(result.rows[0].id, context.tenantId) };
    const existing = await this.database.query(
      `SELECT id, amount_due_npr = $5::numeric AS amount_matches FROM payroll_obligations
       WHERE tenant_id = $1 AND person_id = $2 AND period_start = $3 AND period_end = $4`,
      [context.tenantId, input.personId, input.start, input.end, input.amount],
    );
    if (!existing.rowCount || !existing.rows[0].amount_matches) {
      throw new ConflictException('A pay period already exists with a different amount.');
    }
    return { obligation: await this.getObligation(existing.rows[0].id, context.tenantId), duplicate: true };
  }

  @Post('people/payments')
  async pay(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'payroll:write');
    const input = parsePayment(body);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${context.tenantId}:${input.key}`]);
      const duplicate = await client.query(
        'SELECT id FROM payroll_payments WHERE tenant_id = $1 AND idempotency_key = $2',
        [context.tenantId, input.key],
      );
      if (duplicate.rowCount) {
        await client.query('COMMIT');
        return { payment: await this.paymentById(duplicate.rows[0].id, context.tenantId), duplicate: true };
      }
      const obligation = await client.query(
        `SELECT amount_due_npr, amount_paid_npr FROM payroll_obligations
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [context.tenantId, input.obligationId],
      );
      if (!obligation.rowCount) throw new ConflictException('Pay period not found in this workspace.');
      const updated = await client.query(
        `UPDATE payroll_obligations SET amount_paid_npr = amount_paid_npr + $3
         WHERE tenant_id = $1 AND id = $2 AND amount_paid_npr + $3 <= amount_due_npr
         RETURNING id`,
        [context.tenantId, input.obligationId, input.amount],
      );
      if (!updated.rowCount) throw new ConflictException('Payment exceeds the remaining amount due.');
      const inserted = await client.query(
        `INSERT INTO payroll_payments
           (id, tenant_id, obligation_id, amount_npr, payment_date, reference, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8) RETURNING id`,
        [randomUUID(), context.tenantId, input.obligationId, input.amount, input.date, input.reference, input.key, context.userId],
      );
      await client.query('COMMIT');
      return { payment: await this.paymentById(inserted.rows[0].id, context.tenantId), duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Payroll payment rollback failed:', rollbackError));
      throw error;
    } finally {
      client.release();
    }
  }

  private async getObligation(id: string, tenantId: string) {
    const result = await this.database.query(
      `SELECT o.id, o.person_id, p.name, p.record_type, o.period_start, o.period_end,
              o.amount_due_npr::text, o.amount_paid_npr::text,
              (o.amount_due_npr - o.amount_paid_npr)::text AS balance_npr
       FROM payroll_obligations o JOIN people_records p
         ON p.tenant_id = o.tenant_id AND p.id = o.person_id
       WHERE o.tenant_id = $1 AND o.id = $2`,
      [tenantId, id],
    );
    return result.rows[0];
  }

  private async paymentById(id: string, tenantId: string) {
    const result = await this.database.query(
      `SELECT id, obligation_id, amount_npr::text, payment_date, reference, created_at
       FROM payroll_payments WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
    return result.rows[0];
  }
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  header: string | undefined,
  permission: string,
): PeopleContext {
  if (!isUuid(tenantId) || !isUuid(userId)) throw new UnauthorizedException('Authenticated tenant context is required.');
  let permissions: unknown;
  try { permissions = JSON.parse(header ?? 'null'); } catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(permissions) || !permissions.every((item) => typeof item === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  if (!permissions.includes('*') && !permissions.includes(permission)) {
    throw new ForbiddenException('Your role does not allow this people operation.');
  }
  return { tenantId, userId, permissions };
}

function parseRecord(value: unknown) {
  const body = asObject(value);
  if (body.type !== 'employee' && body.type !== 'payee') throw new BadRequestException('Record type must be employee or payee.');
  const employeeType = body.employmentType;
  if (body.type === 'employee' && !['full_time', 'part_time', 'daily_wage'].includes(String(employeeType))) {
    throw new BadRequestException('Select full-time, part-time, or daily-wage employment.');
  }
  const basis = body.type === 'employee' ? body.payBasis : 'manual';
  const allowed = body.type === 'employee'
    ? ['monthly', 'hourly', 'daily']
    : ['manual'];
  if (!allowed.includes(String(basis))) throw new BadRequestException('Invalid pay basis.');
  return {
    type: body.type,
    name: readText(body.name, 'Name', 160),
    phone: readText(body.phone ?? '', 'Phone', 40, true),
    email: readEmail(body.email ?? ''),
    employmentType: body.type === 'employee' ? employeeType : null,
    payBasis: basis,
    rate: readMoney(body.baseRateNpr, 'Base rate', body.type === 'payee'),
  };
}

function parseAttendance(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.personId)) throw new BadRequestException('Select a valid employee.');
  if (!['present', 'absent', 'leave'].includes(String(body.status))) throw new BadRequestException('Invalid attendance status.');
  const hours = readDecimal(body.hoursWorked ?? '0', 'Hours worked', 2, true);
  if (body.status !== 'present' && hours !== '0') throw new BadRequestException('Only present employees can have worked hours.');
  return {
    personId: body.personId,
    date: readDate(body.date, 'Attendance date'),
    status: body.status,
    hours,
    note: readText(body.note ?? '', 'Note', 240, true),
  };
}

function parseObligation(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.personId)) throw new BadRequestException('Select a valid employee or payee.');
  const start = readDate(body.periodStart, 'Period start');
  const end = readDate(body.periodEnd, 'Period end');
  if (end < start) throw new BadRequestException('Period end must not be before period start.');
  return { personId: body.personId, start, end, amount: readMoney(body.amountDueNpr, 'Amount due', false) };
}

function parsePayment(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.obligationId) || !isUuid(body.idempotencyKey)) throw new BadRequestException('A valid pay period and payment key are required.');
  return {
    obligationId: body.obligationId,
    amount: readMoney(body.amountNpr, 'Payment amount', false),
    date: readDate(body.paymentDate, 'Payment date'),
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

function readEmail(value: unknown): string {
  const email = readText(value, 'Email', 254, true);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Email must be valid.');
  return email.toLowerCase();
}

function readMoney(value: unknown, label: string, allowZero: boolean): string {
  return readDecimal(value, label, 2, allowZero);
}

function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const regex = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !regex.test(value) || (!allowZero && /^0(?:\\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a valid decimal.`);
  }
  return value;
}

function readDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(`${label} must be a valid date.`);
  }
  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${label} must be a valid date.`);
  }
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
