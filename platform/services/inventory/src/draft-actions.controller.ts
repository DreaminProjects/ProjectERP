import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  Headers, NotFoundException, Param, Patch, Post, UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryController, InventoryDatabase } from './inventory.controller';
import { FinanceController } from './finance.controller';

export type DraftIntent = 'record_sale' | 'record_purchase' | 'record_payment';
type Ctx = { tenantId: string; userId: string; permissions: string[] };
const COLUMNS = `id, intent, status, source, transcript, language, payload, confidence,
  idempotency_key, created_by, confirmed_by, posted_ref, error_message, edit_count,
  expires_at, created_at, updated_at`;

@Controller('inventory/draft-actions')
export class DraftActionsController {
  constructor(
    private readonly database: InventoryDatabase,
    private readonly inventory: InventoryController,
    private readonly finance: FinanceController,
  ) {}

  @Post()
  async create(@Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const input = parseCreate(body);
    requireIntentPermission(ctx, input.intent);
    const existing = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 AND idempotency_key=$2`,
      [ctx.tenantId, input.idempotencyKey]);
    if (existing.rowCount) {
      if (existing.rows[0].intent !== input.intent) {
        throw new ConflictException('This idempotency key was already used for a different draft.');
      }
      return { draft: existing.rows[0], duplicate: true };
    }
    const result = await this.database.query(
      `INSERT INTO draft_actions (id, tenant_id, intent, source, transcript, language, payload,
         confidence, idempotency_key, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10) RETURNING ${COLUMNS}`,
      [randomUUID(), ctx.tenantId, input.intent, input.source, input.transcript, input.language,
       JSON.stringify(input.payload), JSON.stringify(input.confidence), input.idempotencyKey, ctx.userId]);
    return { draft: result.rows[0], duplicate: false };
  }

  @Get()
  async list(@Headers('x-tenant-id') t?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, undefined, p);
    if (!has(ctx, 'sales:read') && !has(ctx, 'purchases:read')) {
      throw new ForbiddenException('Your role does not allow draft actions.');
    }
    await this.expire(ctx.tenantId);
    const result = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [ctx.tenantId]);
    return { drafts: result.rows };
  }

  @Get(':id')
  async get(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, undefined, p);
    return { draft: await this.find(ctx.tenantId, id) };
  }

  @Patch(':id')
  async edit(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    assertEditable(draft.status);
    const payload = validatePayload(draft.intent, asObject(body).payload);
    const result = await this.database.query(
      `UPDATE draft_actions SET payload=$3::jsonb, status='edited', edit_count=edit_count+1,
         error_message='', updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status IN ('proposed','edited','failed')
       RETURNING ${COLUMNS}`,
      [ctx.tenantId, id, JSON.stringify(payload)]);
    if (!result.rowCount) throw new ConflictException('Draft can no longer be edited.');
    return { draft: result.rows[0] };
  }

  @Post(':id/reject')
  async reject(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    assertEditable(draft.status);
    const result = await this.database.query(
      `UPDATE draft_actions SET status='rejected', confirmed_by=$3, updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status IN ('proposed','edited','failed') RETURNING ${COLUMNS}`,
      [ctx.tenantId, id, ctx.userId]);
    if (!result.rowCount) throw new ConflictException('Draft can no longer be rejected.');
    return { draft: result.rows[0] };
  }

  @Post(':id/confirm')
  async confirm(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    await this.expire(ctx.tenantId);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    if (draft.status === 'posted') return { draft, duplicate: true };
    assertEditable(draft.status, true);
    await this.database.query(
      `UPDATE draft_actions SET status='confirmed', confirmed_by=$3, updated_at=now()
       WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, ctx.userId]);
    try {
      const postedRef = await this.post(draft, ctx, t, u, p);
      const result = await this.database.query(
        `UPDATE draft_actions SET status='posted', posted_ref=$3, error_message='', updated_at=now()
         WHERE tenant_id=$1 AND id=$2 RETURNING ${COLUMNS}`, [ctx.tenantId, id, postedRef]);
      return { draft: result.rows[0], duplicate: false };
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Posting failed.';
      await this.database.query(
        `UPDATE draft_actions SET status='failed', error_message=$3, updated_at=now()
         WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, message]).catch(() => undefined);
      throw error;
    }
  }

  private async post(draft: any, ctx: Ctx, t?: string, u?: string, p?: string): Promise<string> {
    // Draft id doubles as the posting idempotency key: confirm retries cannot double-post.
    if (draft.intent === 'record_payment') {
      const body = { ...draft.payload, idempotencyKey: draft.id };
      const result: any = await this.finance.settle(draft.payload.partyType, body, t, u, p);
      return result.settlement.id as string;
    }
    const type = draft.intent === 'record_sale' ? 'sale' : 'purchase';
    const body = { ...draft.payload, idempotencyKey: draft.id };
    const result: any = await this.inventory.createTransaction(type, body, t, u, p);
    return result.transaction.id as string;
  }

  private async find(tenantId: string, id: string) {
    if (!isUuid(id)) throw new BadRequestException('Draft ID must be a UUID.');
    await this.expire(tenantId);
    const result = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    if (!result.rowCount) throw new NotFoundException('Draft not found in this workspace.');
    return result.rows[0];
  }

  private async expire(tenantId: string) {
    await this.database.query(
      `UPDATE draft_actions SET status='expired', updated_at=now()
       WHERE tenant_id=$1 AND status IN ('proposed','edited') AND expires_at <= now()`, [tenantId]);
  }
}

export function parseCreate(value: unknown) {
  const body = asObject(value);
  const intents: DraftIntent[] = ['record_sale', 'record_purchase', 'record_payment'];
  if (!intents.includes(body.intent as DraftIntent)) throw new BadRequestException('Invalid draft intent.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  const source = body.source === undefined ? 'text' : body.source;
  if (!['voice', 'text', 'whatsapp'].includes(source as string)) throw new BadRequestException('Invalid draft source.');
  const language = body.language === undefined ? 'mixed' : body.language;
  if (!['ne', 'en', 'mixed'].includes(language as string)) throw new BadRequestException('Invalid draft language.');
  return {
    intent: body.intent as DraftIntent,
    source: source as string, language: language as string,
    transcript: readText(body.transcript ?? '', 'Transcript', 2000, true),
    confidence: typeof body.confidence === 'object' && body.confidence !== null && !Array.isArray(body.confidence)
      ? body.confidence : {},
    idempotencyKey: body.idempotencyKey as string,
    payload: validatePayload(body.intent as DraftIntent, body.payload),
  };
}

export function validatePayload(intent: DraftIntent, value: unknown): Record<string, unknown> {
  const payload = asObject(value);
  if (intent === 'record_payment') {
    if (payload.partyType !== 'customer' && payload.partyType !== 'supplier') {
      throw new BadRequestException('Payment partyType must be customer or supplier.');
    }
    if (!isUuid(payload.transactionId)) throw new BadRequestException('Payment requires an open transaction ID.');
    readDecimal(payload.amountNpr, 'Amount', 2, false);
    if (typeof payload.paymentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)) {
      throw new BadRequestException('Payment date must be YYYY-MM-DD.');
    }
    return { partyType: payload.partyType, transactionId: payload.transactionId,
      amountNpr: payload.amountNpr, paymentDate: payload.paymentDate,
      reference: readText(payload.reference ?? '', 'Reference', 120, true),
      partyName: readText(payload.partyName ?? '', 'Party name', 160, true) };
  }
  const hasParty = isUuid(payload.partyId);
  const newParty = typeof payload.newParty === 'object' && payload.newParty !== null && !Array.isArray(payload.newParty)
    ? payload.newParty as Record<string, unknown> : undefined;
  if (!hasParty && !newParty) throw new BadRequestException('A valid customer or supplier is required.');
  if (!Array.isArray(payload.lines) || payload.lines.length === 0 || payload.lines.length > 100) {
    throw new BadRequestException('A draft must contain between 1 and 100 lines.');
  }
  const lines = payload.lines.map((raw) => {
    const line = asObject(raw);
    if (!isUuid(line.productId)) throw new BadRequestException('Each line requires a valid product ID.');
    return { productId: line.productId,
      productName: readText(line.productName ?? '', 'Product name', 200, true),
      quantity: readDecimal(line.quantity, 'Quantity', 4, false),
      unitCode: readText(line.unitCode, 'Unit code', 16).toLowerCase(),
      unitPriceNpr: readDecimal(line.unitPriceNpr, 'Unit price', 2, true) };
  });
  return {
    ...(hasParty ? { partyId: payload.partyId } : { newParty: {
      name: readText(newParty!.name, 'Account name', 160),
      phone: readText(newParty!.phone ?? '', 'Phone', 40, true),
      email: readText(newParty!.email ?? '', 'Email', 254, true) } }),
    partyName: readText(payload.partyName ?? '', 'Party name', 160, true),
    reference: readText(payload.reference ?? '', 'Reference', 120, true),
    warehouseCode: payload.warehouseCode === undefined ? 'MAIN' : readText(payload.warehouseCode, 'Warehouse code', 40),
    paidNpr: payload.paidNpr === undefined ? '0' : readDecimal(payload.paidNpr, 'Amount paid', 2, true),
    lines,
  };
}

function assertEditable(status: string, allowConfirmed = false) {
  const ok = ['proposed', 'edited', 'failed', ...(allowConfirmed ? ['confirmed'] : [])];
  if (!ok.includes(status)) throw new ConflictException(`Draft is ${status} and can no longer change.`);
}
function requireIntentPermission(ctx: Ctx, intent: DraftIntent) {
  const permission = intent === 'record_purchase' ? 'purchases:write' : 'sales:write';
  if (!has(ctx, permission)) throw new ForbiddenException('Your role does not allow this draft action.');
}
function has(ctx: Ctx, permission: string) {
  return ctx.permissions.includes('*') || ctx.permissions.includes(permission);
}
function getContext(tenantId?: string, userId?: string, permissionsHeader?: string): Ctx {
  if (!isUuid(tenantId)) throw new UnauthorizedException('A valid authenticated tenant is required.');
  if (userId !== undefined && !isUuid(userId)) throw new UnauthorizedException('A valid authenticated user is required.');
  let permissions: unknown;
  try { permissions = JSON.parse(permissionsHeader ?? 'null'); }
  catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(permissions) || !permissions.every((x) => typeof x === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  return { tenantId, userId: userId ?? '', permissions };
}
function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Draft details are required.');
  }
  return value as Record<string, unknown>;
}
function readText(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > max || (!allowEmpty && !value.trim())) {
    throw new BadRequestException(`${label} is required and must be at most ${max} characters.`);
  }
  return value.trim();
}
function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const pattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !pattern.test(value) || (!allowZero && /^0(?:\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a positive decimal with at most ${precision} decimal places.`);
  }
  return value;
}
function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
