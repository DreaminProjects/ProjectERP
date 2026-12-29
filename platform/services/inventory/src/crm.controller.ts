import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers,
  Param, Patch, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

type Ctx = { tenantId: string; userId: string; permissions: string[] };
export const CRM_STAGES = ['new', 'contacted', 'quote_sent', 'negotiation', 'won', 'lost'] as const;
const SOURCES = ['walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'referral', 'website', 'exhibition', 'other'];
const ACTIVITY_TYPES = ['call', 'whatsapp', 'email', 'meeting', 'note', 'quote', 'follow_up'];
const uuid = (v: unknown): v is string => typeof v === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Lead details are required.');
  return v as Record<string, unknown>;
};
const text = (v: unknown, label: string, max = 240, optional = false) => {
  if (typeof v !== 'string' || v.trim().length > max || (!optional && !v.trim())) {
    throw new BadRequestException(`${label} is invalid.`);
  }
  return v.trim();
};
const money = (v: unknown) => {
  const s = typeof v === 'number' ? String(v) : v;
  if (typeof s !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(s)) {
    throw new BadRequestException('Expected amount must be a valid NPR amount.');
  }
  return s;
};
const optUuid = (v: unknown, label: string) => (v === '' || v == null ? null
  : uuid(v) ? v : (() => { throw new BadRequestException(`${label} is invalid.`); })());
const datetime = (v: unknown, label: string) => {
  if (v === '' || v == null) return null;
  const s = text(v, label, 40);
  if (Number.isNaN(Date.parse(s))) throw new BadRequestException(`${label} must be a valid date and time.`);
  return new Date(s).toISOString();
};
export const normalizePhone = (v: string) => v.replace(/\D/g, '').replace(/^977(?=\d{10}$)/, '');

function context(t: string | undefined, u: string | undefined, p: string | undefined, permission: string): Ctx {
  if (!uuid(t) || !uuid(u)) throw new UnauthorizedException('Authenticated tenant context is required.');
  let permissions: unknown;
  try { permissions = JSON.parse(p ?? 'null'); } catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(permissions) || !permissions.every((x) => typeof x === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  if (!permissions.includes('*') && !permissions.includes(permission)) {
    throw new ForbiddenException('Your role does not allow CRM access.');
  }
  return { tenantId: t, userId: u, permissions };
}

export function parseLead(body: unknown, partial = false) {
  const b = obj(body);
  const stage = b.stage === undefined ? (partial ? undefined : 'new') : text(b.stage, 'Stage', 30);
  if (stage !== undefined && !(CRM_STAGES as readonly string[]).includes(stage)) {
    throw new BadRequestException('Choose a valid pipeline stage.');
  }
  if (stage === 'won') throw new BadRequestException('Won is set by converting the lead, not by editing stage.');
  const source = b.source === undefined ? (partial ? undefined : 'walk_in') : text(b.source, 'Source', 30);
  if (source !== undefined && !SOURCES.includes(source)) throw new BadRequestException('Choose a valid lead source.');
  const probability = b.probability === undefined ? (partial ? undefined : 20) : Number(b.probability);
  if (probability !== undefined && (!Number.isInteger(probability) || probability < 0 || probability > 100)) {
    throw new BadRequestException('Probability must be between 0 and 100.');
  }
  const email = b.email === undefined ? (partial ? undefined : '') : text(b.email, 'Email', 254, true);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Enter a valid email address.');
  const phone = b.phone === undefined ? (partial ? undefined : '') : text(b.phone, 'Phone', 40, true);
  if (phone && normalizePhone(phone).length < 7) throw new BadRequestException('Enter a valid phone number.');
  const lostReason = b.lostReason === undefined ? (partial ? undefined : '') : text(b.lostReason, 'Lost reason', 300, true);
  if (stage === 'lost' && !lostReason) throw new BadRequestException('Add a lost reason.');
  return {
    name: b.name === undefined && partial ? undefined : text(b.name, 'Lead name', 160),
    company: b.company === undefined ? (partial ? undefined : '') : text(b.company, 'Company', 160, true),
    phone, email,
    address: b.address === undefined ? (partial ? undefined : '') : text(b.address, 'Address', 300, true),
    source,
    productInterest: b.productInterest === undefined ? (partial ? undefined : '')
      : text(b.productInterest, 'Product interest', 240, true),
    expectedAmountNpr: b.expectedAmountNpr === undefined ? (partial ? undefined : '0') : money(b.expectedAmountNpr),
    probability, stage,
    assignedEmployeeId: b.assignedEmployeeId === undefined ? (partial ? undefined : null)
      : optUuid(b.assignedEmployeeId, 'Assigned employee'),
    nextFollowUpAt: b.nextFollowUpAt === undefined ? (partial ? undefined : null)
      : datetime(b.nextFollowUpAt, 'Next follow-up'),
    notes: b.notes === undefined ? (partial ? undefined : '') : text(b.notes, 'Notes', 2000, true),
    lostReason,
    force: b.force === true,
  };
}

const LEAD_SELECT = `SELECT l.*, e.name AS assigned_employee_name, c.name AS customer_name
  FROM crm_leads l
  LEFT JOIN people_records e ON e.tenant_id=l.tenant_id AND e.id=l.assigned_employee_id
  LEFT JOIN account_parties c ON c.tenant_id=l.tenant_id AND c.id=l.customer_id`;

@Controller('inventory/crm')
export class CrmController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('overview')
  async overview(@Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string,
    @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:read');
    const [leads, activities, employees, customers] = await Promise.all([
      this.database.query(`${LEAD_SELECT} WHERE l.tenant_id=$1 ORDER BY l.next_follow_up_at NULLS LAST, l.created_at DESC LIMIT 1000`, [c.tenantId]),
      this.database.query(`SELECT a.*, l.name AS lead_name FROM crm_activities a
        JOIN crm_leads l ON l.tenant_id=a.tenant_id AND l.id=a.lead_id
        WHERE a.tenant_id=$1 ORDER BY a.created_at DESC LIMIT 500`, [c.tenantId]),
      this.database.query(`SELECT id, name FROM people_records WHERE tenant_id=$1 AND record_type='employee' AND active ORDER BY lower(name)`, [c.tenantId]),
      this.database.query(`SELECT id, name, phone, email FROM account_parties WHERE tenant_id=$1 AND party_type='customer' AND active ORDER BY lower(name) LIMIT 500`, [c.tenantId]),
    ]);
    return { leads: leads.rows, activities: activities.rows, employees: employees.rows,
      customers: customers.rows, kpis: crmKpis(leads.rows), reports: crmReports(leads.rows) };
  }

  @Get('leads')
  async list(@Query() query: Record<string, string>, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:read');
    const where = ['l.tenant_id=$1']; const params: unknown[] = [c.tenantId];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (query.search) add(`(lower(l.name) LIKE ? OR lower(l.company) LIKE ? OR l.phone LIKE ? OR lower(l.email) LIKE ? OR lower(l.product_interest) LIKE ?)`,
      `%${query.search.toLowerCase()}%`);
    // The LIKE placeholder above is expanded below for the repeated parameter.
    let sql = `${LEAD_SELECT} WHERE ${where.join(' AND ')}`;
    if (query.search) {
      const term = `%${query.search.toLowerCase()}%`;
      sql = `${LEAD_SELECT} WHERE l.tenant_id=$1 AND (lower(l.name) LIKE $2 OR lower(l.company) LIKE $2
        OR l.phone LIKE $2 OR lower(l.email) LIKE $2 OR lower(l.product_interest) LIKE $2)`;
      params.splice(1, 1, term);
    }
    const extra: string[] = [];
    if (query.stage && (CRM_STAGES as readonly string[]).includes(query.stage)) { params.push(query.stage); extra.push(`l.stage=$${params.length}`); }
    if (query.source && SOURCES.includes(query.source)) { params.push(query.source); extra.push(`l.source=$${params.length}`); }
    if (query.assignee && uuid(query.assignee)) { params.push(query.assignee); extra.push(`l.assigned_employee_id=$${params.length}`); }
    if (query.due === 'today') extra.push(`l.stage NOT IN ('won','lost') AND l.next_follow_up_at::date = (now() AT TIME ZONE 'Asia/Kathmandu')::date`);
    if (query.due === 'overdue') extra.push(`l.stage NOT IN ('won','lost') AND l.next_follow_up_at < now()`);
    if (extra.length) sql += ` AND ${extra.join(' AND ')}`;
    sql += ' ORDER BY l.next_follow_up_at NULLS LAST, l.created_at DESC LIMIT 1000';
    const result = await this.database.query(sql, params);
    return { leads: result.rows };
  }

  @Post('leads')
  async create(@Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:write');
    const input = parseLead(body);
    const duplicates = await this.duplicates(c.tenantId, input.phone!, input.email!);
    if (duplicates.length && !input.force) {
      return { duplicateWarning: true, duplicates,
        message: 'A lead or customer with this phone/email already exists. Save anyway only if this is a separate enquiry.' };
    }
    const id = randomUUID();
    const result = await this.database.query(
      `INSERT INTO crm_leads (id, tenant_id, name, company, phone, email, address, source, product_interest,
         expected_amount_npr, probability, stage, assigned_employee_id, assigned_user_id, next_follow_up_at,
         notes, lost_reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$14) RETURNING *`,
      [id, c.tenantId, input.name, input.company, input.phone, input.email, input.address, input.source,
        input.productInterest, input.expectedAmountNpr, input.probability, input.stage,
        input.assignedEmployeeId, c.userId, input.nextFollowUpAt, input.notes, input.lostReason]);
    await this.activity(c, id, 'note', 'Lead created', input.notes ?? '', input.nextFollowUpAt ?? null);
    return { lead: result.rows[0], duplicateWarning: false };
  }

  @Patch('leads/:id')
  async update(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:write');
    if (!uuid(id)) throw new BadRequestException('Lead is invalid.');
    const input = parseLead(body, true);
    const current = await this.find(c.tenantId, id);
    if (current.stage === 'won') throw new ConflictException('A won lead is converted and cannot be edited.');
    const map: Record<string, unknown> = {
      name: input.name, company: input.company, phone: input.phone, email: input.email, address: input.address,
      source: input.source, product_interest: input.productInterest, expected_amount_npr: input.expectedAmountNpr,
      probability: input.probability, stage: input.stage, assigned_employee_id: input.assignedEmployeeId,
      next_follow_up_at: input.nextFollowUpAt, notes: input.notes, lost_reason: input.lostReason,
    };
    const entries = Object.entries(map).filter(([, v]) => v !== undefined);
    if (!entries.length) throw new BadRequestException('Nothing to update.');
    const sets = entries.map(([k], i) => `${k}=$${i + 3}`);
    if (input.stage && input.stage !== current.stage) sets.push('stage_changed_at=now()');
    const result = await this.database.query(
      `UPDATE crm_leads SET ${sets.join(', ')}, updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [c.tenantId, id, ...entries.map(([, v]) => v)]);
    if (input.stage && input.stage !== current.stage) {
      await this.activity(c, id, 'stage', `Stage: ${current.stage} → ${input.stage}`, input.lostReason ?? '');
    }
    return { lead: result.rows[0] };
  }

  @Post('leads/:id/stage')
  async stage(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const b = obj(body);
    return this.update(id, { stage: b.stage, lostReason: b.lostReason ?? '' }, t, u, p);
  }

  @Post('leads/:id/activities')
  async addActivity(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:write');
    if (!uuid(id)) throw new BadRequestException('Lead is invalid.');
    await this.find(c.tenantId, id);
    const b = obj(body);
    const type = text(b.activityType, 'Activity type', 30);
    if (!ACTIVITY_TYPES.includes(type)) throw new BadRequestException('Choose a valid activity type.');
    const dueAt = datetime(b.dueAt, 'Due date');
    const record = await this.activity(c, id, type, text(b.title, 'Title', 200),
      text(b.details ?? '', 'Details', 2000, true), dueAt, b.done === true);
    if (dueAt && b.done !== true) {
      await this.database.query(
        `UPDATE crm_leads SET next_follow_up_at=$3, updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [c.tenantId, id, dueAt]);
    }
    return { activity: record };
  }

  @Patch('activities/:id')
  async completeActivity(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:write');
    if (!uuid(id)) throw new BadRequestException('Activity is invalid.');
    const done = obj(body).done !== false;
    const result = await this.database.query(
      `UPDATE crm_activities SET done_at=${done ? 'now()' : 'NULL'}, updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`, [c.tenantId, id]);
    if (!result.rowCount) throw new ConflictException('Activity not found in this workspace.');
    return { activity: result.rows[0] };
  }

  @Post('leads/:id/convert')
  async convert(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'crm:write');
    if (!uuid(id)) throw new BadRequestException('Lead is invalid.');
    const target = text(obj(body).target, 'Conversion target', 30);
    if (!['customer', 'quote', 'custom_order', 'sale_prefill'].includes(target)) {
      throw new BadRequestException('Choose customer, quote, custom order or sale.');
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const leadResult = await client.query(
        'SELECT * FROM crm_leads WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [c.tenantId, id]);
      if (!leadResult.rowCount) throw new ConflictException('Lead not found in this workspace.');
      const lead = leadResult.rows[0];
      if (lead.stage === 'lost') throw new ConflictException('A lost lead cannot be converted. Reopen it first.');
      const existingId = target === 'quote' ? lead.quote_document_id
        : target === 'custom_order' ? lead.custom_order_id : lead.customer_id;
      if (lead.stage === 'won' && existingId) {
        await client.query('COMMIT');
        return { lead, target, convertedId: existingId, duplicate: true,
          salePrefill: target === 'sale_prefill' ? salePrefill(lead) : undefined };
      }
      const customerId = lead.customer_id ?? await resolveCustomer(client, c, lead);
      let convertedId: string = customerId;
      let quoteDocumentId = lead.quote_document_id;
      let customOrderId = lead.custom_order_id;
      if (target === 'quote' && !quoteDocumentId) {
        quoteDocumentId = await createQuote(client, c, lead, customerId);
        convertedId = quoteDocumentId;
      }
      if (target === 'custom_order' && !customOrderId) {
        customOrderId = await createCustomOrder(client, c, lead, customerId);
        convertedId = customOrderId;
      }
      const updated = await client.query(
        `UPDATE crm_leads SET stage='won', probability=100, customer_id=$3, quote_document_id=$4,
           custom_order_id=$5, converted_at=COALESCE(converted_at, now()), stage_changed_at=now(), updated_at=now()
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [c.tenantId, id, customerId, quoteDocumentId, customOrderId]);
      await client.query(
        `INSERT INTO crm_activities (id, tenant_id, lead_id, activity_type, title, details, done_at, created_by)
         VALUES ($1,$2,$3,'conversion',$4,$5,now(),$6)`,
        [randomUUID(), c.tenantId, id, `Converted to ${target.replace('_', ' ')}`,
          'Customer linked once. No stock or money posted by CRM conversion.', c.userId]);
      await client.query('COMMIT');
      return { lead: updated.rows[0], target, convertedId, duplicate: false,
        salePrefill: target === 'sale_prefill' ? salePrefill(updated.rows[0]) : undefined };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  private async find(tenantId: string, id: string) {
    const result = await this.database.query(
      'SELECT * FROM crm_leads WHERE tenant_id=$1 AND id=$2', [tenantId, id]);
    if (!result.rowCount) throw new ConflictException('Lead not found in this workspace.');
    return result.rows[0];
  }

  private async duplicates(tenantId: string, phone: string, email: string) {
    const digits = normalizePhone(phone);
    if (!digits && !email) return [];
    const result = await this.database.query(
      `SELECT 'lead' AS kind, id, name, phone, email, stage FROM crm_leads
        WHERE tenant_id=$1 AND stage NOT IN ('lost')
          AND (($2 <> '' AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2)
            OR ($3 <> '' AND lower(email)=lower($3)))
       UNION ALL
       SELECT 'customer', id, name, phone, email, 'customer' FROM account_parties
        WHERE tenant_id=$1 AND party_type='customer' AND active
          AND (($2 <> '' AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2)
            OR ($3 <> '' AND lower(email)=lower($3)))
       LIMIT 10`, [tenantId, digits.slice(-10), email]);
    return result.rows;
  }

  private async activity(c: Ctx, leadId: string, type: string, title: string, details = '',
    dueAt: string | null = null, done = false) {
    const result = await this.database.query(
      `INSERT INTO crm_activities (id, tenant_id, lead_id, activity_type, title, details, due_at, done_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,${done ? 'now()' : 'NULL'},$8) RETURNING *`,
      [randomUUID(), c.tenantId, leadId, type, title, details, dueAt, c.userId]);
    return result.rows[0];
  }
}

async function resolveCustomer(client: any, c: Ctx, lead: any): Promise<string> {
  const digits = normalizePhone(lead.phone ?? '').slice(-10);
  const found = await client.query(
    `SELECT id FROM account_parties WHERE tenant_id=$1 AND party_type='customer' AND active
       AND (($2 <> '' AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2)
         OR ($3 <> '' AND lower(email)=lower($3))
         OR (lower(name)=lower($4) AND $2 <> '' AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2))
     ORDER BY created_at LIMIT 1`, [c.tenantId, digits, lead.email ?? '', lead.name]);
  if (found.rowCount) return found.rows[0].id;
  const id = randomUUID();
  await client.query(
    `INSERT INTO account_parties (id, tenant_id, party_type, name, phone, email, address, created_by)
     VALUES ($1,$2,'customer',$3,$4,$5,$6,$7)`,
    [id, c.tenantId, lead.company || lead.name, lead.phone ?? '', lead.email ?? '', lead.address ?? '', c.userId]);
  return id;
}

async function createQuote(client: any, c: Ctx, lead: any, customerId: string): Promise<string> {
  const year = new Date().getFullYear();
  const seq = await client.query(
    `INSERT INTO erp_document_sequences (tenant_id, doc_type, year, last_number) VALUES ($1,'quotation',$2,1)
     ON CONFLICT (tenant_id, doc_type, year) DO UPDATE SET last_number=erp_document_sequences.last_number+1
     RETURNING last_number`, [c.tenantId, year]);
  const id = randomUUID();
  const amount = String(lead.expected_amount_npr ?? '0');
  await client.query(
    `INSERT INTO erp_documents (id, tenant_id, doc_type, doc_number, status, party_id, party_name_snapshot,
       subtotal_npr, total_npr, notes, created_by)
     VALUES ($1,$2,'quotation',$3,'draft',$4,$5,$6,$6,$7,$8)`,
    [id, c.tenantId, `QT-${year}-${String(seq.rows[0].last_number).padStart(4, '0')}`, customerId,
      lead.company || lead.name, amount, `CRM lead: ${lead.product_interest || lead.name}`, c.userId]);
  await client.query(
    `INSERT INTO erp_document_lines (id, document_id, tenant_id, line_order, product_name_snapshot,
       quantity, unit_code, unit_price_npr, line_total_npr)
     VALUES ($1,$2,$3,0,$4,1,'piece',$5,$5)`,
    [randomUUID(), id, c.tenantId, lead.product_interest || 'CRM enquiry', amount]);
  return id;
}

async function createCustomOrder(client: any, c: Ctx, lead: any, customerId: string): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO custom_orders (id, tenant_id, party_id, order_number, title, item_category, quantity,
       specifications, status, quoted_price_npr, notes, idempotency_key, created_by)
     VALUES ($1,$2,$3,$4,$5,'other',1,$6,'quoted',$7,$8,$9,$10)`,
    [id, c.tenantId, customerId, `CO-CRM-${id.slice(0, 8).toUpperCase()}`,
      lead.product_interest || `Custom order for ${lead.name}`, lead.notes ?? '',
      String(lead.expected_amount_npr ?? '0'), 'Created from CRM lead conversion.', randomUUID(), c.userId]);
  return id;
}

function salePrefill(lead: any) {
  return { customerId: lead.customer_id, customerName: lead.company || lead.name,
    productInterest: lead.product_interest, expectedAmountNpr: String(lead.expected_amount_npr ?? '0') };
}

export function crmKpis(leads: any[], now = new Date()) {
  const open = leads.filter((l) => !['won', 'lost'].includes(l.stage));
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
  const dueDay = (l: any) => l.next_follow_up_at
    ? new Date(l.next_follow_up_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' }) : '';
  const won = leads.filter((l) => l.stage === 'won');
  const lost = leads.filter((l) => l.stage === 'lost');
  return {
    openLeads: open.length,
    pipelineValueNpr: open.reduce((s, l) => s + Number(l.expected_amount_npr || 0), 0),
    weightedValueNpr: open.reduce((s, l) => s + Number(l.expected_amount_npr || 0) * Number(l.probability || 0) / 100, 0),
    followUpsToday: open.filter((l) => dueDay(l) === today).length,
    overdue: open.filter((l) => l.next_follow_up_at && new Date(l.next_follow_up_at) < now).length,
    wonThisMonth: won.filter((l) => String(l.converted_at ?? l.stage_changed_at ?? '').slice(0, 7) === today.slice(0, 7)).length,
    conversionRate: won.length + lost.length ? Math.round(won.length * 100 / (won.length + lost.length)) : 0,
  };
}

export function crmReports(leads: any[]) {
  const group = (key: (l: any) => string) => {
    const map = new Map<string, { name: string; count: number; valueNpr: number; won: number }>();
    for (const lead of leads) {
      const name = key(lead) || 'Unassigned';
      const row = map.get(name) ?? { name, count: 0, valueNpr: 0, won: 0 };
      row.count += 1; row.valueNpr += Number(lead.expected_amount_npr || 0);
      if (lead.stage === 'won') row.won += 1;
      map.set(name, row);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  };
  return { bySource: group((l) => l.source), byStage: group((l) => l.stage),
    byAssignee: group((l) => l.assigned_employee_name) };
}
