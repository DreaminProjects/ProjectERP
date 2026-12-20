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
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

const VALID_LOT_TYPES = new Set(['tile_shade', 'marble_slab', 'sanitary_batch']);
const VALID_BREAKAGE_REASONS = new Set(['transit', 'unloading', 'cutting', 'showroom', 'installation', 'other']);
const VALID_CHEQUE_DIRECTIONS = new Set(['received', 'issued']);
const VALID_CHEQUE_STATUSES = new Set(['pending', 'deposited', 'cleared', 'bounced']);

@Controller('inventory')
export class VerticalsController {
  constructor(private readonly database: InventoryDatabase) {}

  // --- Tiles, Marble & Sanitary: Shade / Batch / Slab Lots ---

  @Get('material-lots')
  async listMaterialLots(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    const result = await this.database.query(
      `SELECT id, product_id, product_name, lot_type, shade_code, batch_code,
              dimensions, warehouse_code, quantity_available::text, unit_code, notes, created_at
       FROM material_lots
       WHERE tenant_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [context.tenantId],
    );
    return { lots: result.rows };
  }

  @Post('material-lots')
  async createMaterialLot(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    const input = isRecord(body) ? body : {};
    const productName = requireText(input.productName, 'productName', 160);
    const lotType = typeof input.lotType === 'string' && VALID_LOT_TYPES.has(input.lotType)
      ? input.lotType
      : 'tile_shade';
    const shadeCode = optionalText(input.shadeCode, 40);
    const batchCode = optionalText(input.batchCode, 60);
    const dimensions = optionalText(input.dimensions, 60);
    const warehouseCode = (optionalText(input.warehouseCode, 40) || 'MAIN').toUpperCase();
    const qty = parsePositiveDecimal(input.quantityAvailable, 'quantityAvailable', 4);
    const unitCode = requireUnit(input.unitCode, 'box');
    const notes = optionalText(input.notes, 500);
    const productId = typeof input.productId === 'string' && isUuid(input.productId) ? input.productId : null;

    const result = await this.database.query(
      `INSERT INTO material_lots (
         id, tenant_id, product_id, product_name, lot_type, shade_code, batch_code,
         dimensions, warehouse_code, quantity_available, unit_code, notes, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, product_id, product_name, lot_type, shade_code, batch_code,
                 dimensions, warehouse_code, quantity_available::text, unit_code, notes, created_at`,
      [
        randomUUID(),
        context.tenantId,
        productId,
        productName,
        lotType,
        shadeCode,
        batchCode,
        dimensions,
        warehouseCode,
        qty,
        unitCode,
        notes,
        context.userId,
      ],
    );
    return { lot: result.rows[0] };
  }

  // --- Tiles, Marble & Sanitary: Breakage & Damage Ledger ---

  @Get('breakage-logs')
  async listBreakageLogs(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    const result = await this.database.query(
      `SELECT id, lot_id, product_name, quantity::text, unit_code, reason,
              estimated_loss_npr::text, warehouse_code, notes, created_at
       FROM breakage_logs
       WHERE tenant_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [context.tenantId],
    );
    return { logs: result.rows };
  }

  @Post('breakage-logs')
  async createBreakageLog(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    const input = isRecord(body) ? body : {};
    const productName = requireText(input.productName, 'productName', 160);
    const quantity = parsePositiveDecimal(input.quantity, 'quantity', 4);
    const unitCode = requireUnit(input.unitCode, 'piece');
    const reason = typeof input.reason === 'string' && VALID_BREAKAGE_REASONS.has(input.reason)
      ? input.reason
      : 'other';
    const estimatedLoss = parseNonNegativeDecimal(input.estimatedLossNpr ?? '0', 'estimatedLossNpr', 2);
    const warehouseCode = (optionalText(input.warehouseCode, 40) || 'MAIN').toUpperCase();
    const notes = optionalText(input.notes, 500);
    const lotId = typeof input.lotId === 'string' && isUuid(input.lotId) ? input.lotId : null;

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      if (lotId) {
        const lotRes = await client.query(
          `SELECT quantity_available::text FROM material_lots
           WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [context.tenantId, lotId],
        );
        if (lotRes.rowCount === 0) throw new NotFoundException('Linked material lot not found.');
        const available = Number(lotRes.rows[0].quantity_available);
        const deduct = Number(quantity);
        if (deduct > available) {
          throw new ConflictException('Breakage quantity exceeds available quantity in this lot.');
        }
        await client.query(
          `UPDATE material_lots
           SET quantity_available = quantity_available - $3
           WHERE tenant_id = $1 AND id = $2`,
          [context.tenantId, lotId, quantity],
        );
      }

      const result = await client.query(
        `INSERT INTO breakage_logs (
           id, tenant_id, lot_id, product_name, quantity, unit_code, reason,
           estimated_loss_npr, warehouse_code, notes, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, lot_id, product_name, quantity::text, unit_code, reason,
                   estimated_loss_npr::text, warehouse_code, notes, created_at`,
        [
          randomUUID(),
          context.tenantId,
          lotId,
          productName,
          quantity,
          unitCode,
          reason,
          estimatedLoss,
          warehouseCode,
          notes,
          context.userId,
        ],
      );
      await client.query('COMMIT');
      return { log: result.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK').catch((e: unknown) => console.error('Breakage rollback failed:', e));
      throw error;
    } finally {
      client.release();
    }
  }

  // --- Hardware: PDC Cheque Register & Contractor Site Tracking ---

  @Get('cheques')
  async listCheques(
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:read');
    const result = await this.database.query(
      `SELECT id, direction, party_name, site_name, bank_name, cheque_number,
              cheque_date::text, amount_npr::text, status, notes, created_at, updated_at
       FROM cheque_register
       WHERE tenant_id = $1
       ORDER BY cheque_date ASC, created_at DESC
       LIMIT 300`,
      [context.tenantId],
    );
    return { cheques: result.rows };
  }

  @Post('cheques')
  async createCheque(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-id') user: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, user, permissions, 'inventory:write');
    const input = isRecord(body) ? body : {};
    const direction = typeof input.direction === 'string' && VALID_CHEQUE_DIRECTIONS.has(input.direction)
      ? input.direction
      : 'received';
    const partyName = requireText(input.partyName, 'partyName', 160);
    const siteName = optionalText(input.siteName, 120);
    const bankName = requireText(input.bankName, 'bankName', 120);
    const chequeNumber = requireText(input.chequeNumber, 'chequeNumber', 60);
    const chequeDate = typeof input.chequeDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.chequeDate.trim())
      ? input.chequeDate.trim()
      : '';
    if (!chequeDate) throw new BadRequestException('A valid cheque date (YYYY-MM-DD) is required.');
    const amountNpr = parsePositiveDecimal(input.amountNpr, 'amountNpr', 2);
    const notes = optionalText(input.notes, 500);

    const result = await this.database.query(
      `INSERT INTO cheque_register (
         id, tenant_id, direction, party_name, site_name, bank_name,
         cheque_number, cheque_date, amount_npr, status, notes, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10, $11)
       RETURNING id, direction, party_name, site_name, bank_name, cheque_number,
                 cheque_date::text, amount_npr::text, status, notes, created_at, updated_at`,
      [
        randomUUID(),
        context.tenantId,
        direction,
        partyName,
        siteName,
        bankName,
        chequeNumber,
        chequeDate,
        amountNpr,
        notes,
        context.userId,
      ],
    );
    return { cheque: result.rows[0] };
  }

  @Patch('cheques/:chequeId/status')
  async updateChequeStatus(
    @Param('chequeId') chequeId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenant: string | undefined,
    @Headers('x-user-permissions') permissions: string | undefined,
  ) {
    const context = getContext(tenant, undefined, permissions, 'inventory:write');
    if (!isUuid(chequeId)) throw new BadRequestException('Valid cheque ID is required.');
    const input = isRecord(body) ? body : {};
    const status = typeof input.status === 'string' ? input.status.trim() : '';
    if (!VALID_CHEQUE_STATUSES.has(status)) {
      throw new BadRequestException('Invalid cheque status.');
    }

    const result = await this.database.query(
      `UPDATE cheque_register
       SET status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING id, direction, party_name, bank_name, cheque_number,
                 cheque_date::text, amount_npr::text, status, updated_at`,
      [context.tenantId, chequeId, status],
    );
    if (result.rowCount === 0) throw new NotFoundException('Cheque record not found.');
    return { cheque: result.rows[0] };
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

function requireText(value: unknown, field: string, maxLen: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLen) {
    throw new BadRequestException(`${field} is required and must be at most ${maxLen} characters.`);
  }
  return value.trim();
}

function optionalText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function requireUnit(value: unknown, fallback: string): string {
  const unit = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(unit)) {
    throw new BadRequestException('Invalid unit code.');
  }
  return unit;
}

function parsePositiveDecimal(value: unknown, field: string, decimals: number): string {
  const raw = typeof value === 'string' ? value.trim() : String(value ?? '');
  const pattern = new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(raw) || Number(raw) <= 0) {
    throw new BadRequestException(`${field} must be a positive number with up to ${decimals} decimals.`);
  }
  return raw;
}

function parseNonNegativeDecimal(value: unknown, field: string, decimals: number): string {
  const raw = typeof value === 'string' ? value.trim() : String(value ?? '0');
  const pattern = new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(raw)) {
    throw new BadRequestException(`${field} must be a non-negative number with up to ${decimals} decimals.`);
  }
  return raw;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
