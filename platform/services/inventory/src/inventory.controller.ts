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
  Patch,
  Post,
  Body,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { createPool } from './database';

type MovementType = 'opening' | 'adjustment_in' | 'adjustment_out' | 'material_issue';

interface RequestContext {
  tenantId: string;
  userId: string;
  permissions: string[];
}

interface CatalogProduct {
  id: string;
  name?: string;
  base_unit_code?: string;
  baseUnitCode?: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}
function unitNotConfigured(product: CatalogProduct, lineUnit: string): string {
  const configured = [...new Map([
    product.baseUnitCode ?? product.base_unit_code,
    ...product.conversions.map((unit) => unit.unitCode),
  ].filter(Boolean).map((unit) => [String(unit).toLowerCase(), String(unit)])).values()];
  const name = product.name ?? 'This product';
  return `${name} is configured in ${configured.map((unit) => `"${unit}"`).join(', ')}, `
    + `but this line uses "${lineUnit}". Change the line unit to ${configured.map((unit) => `"${unit}"`).join(' or ')}, `
    + `or add "${lineUnit}" as an alternate unit on ${name} in Inventory.`;
}

interface TransactionLineInput {
  productId: string;
  quantity: string;
  unitCode: string;
  unitPriceNpr: string;
}

interface NewPartyInput {
  name: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
}

interface TransactionInput {
  partyId?: string;
  newParty?: NewPartyInput;
  reference: string;
  warehouseCode: string;
  paidNpr: string;
  paymentMethod: string;
  idempotencyKey: string;
  lines: TransactionLineInput[];
}

interface ResolvedLine extends TransactionLineInput {
  product: CatalogProduct;
  factor: string;
  baseQuantity: string;
  lineTotalNpr: string;
}

@Injectable()
export class InventoryDatabase {
  private readonly pool = createPool('smart-business-inventory', process.env.INVENTORY_PGDATABASE || 'inventory');

  query(text: string, values: unknown[] = []) {
    return this.pool.query(text, values);
  }

  connect(): Promise<PoolClient> {
    return this.pool.connect();
  }

  // Shared pool is ended by DatabaseHealthService on shutdown.
}

@Controller('inventory')
export class InventoryController {
  private readonly catalogUrl = process.env.CATALOG_SERVICE_URL;

  constructor(private readonly database: InventoryDatabase) {
    if (!this.catalogUrl) throw new Error('CATALOG_SERVICE_URL is required.');
  }

  @Get('balances')
  async balances(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT product_id, warehouse_code, quantity::text,
              inventory_value_npr::text, average_unit_cost_npr::text, updated_at
       FROM stock_balances
       WHERE tenant_id = $1 AND quantity > 0
       ORDER BY warehouse_code, product_id`,
      [context.tenantId],
    );
    return { balances: result.rows };
  }

  @Get('movements')
  async movements(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT id, product_id, warehouse_code, movement_type, quantity_delta::text,
              unit_code, unit_cost_npr::text, source_reference, linked_product_id, linked_label, quantity_unknown, created_at
       FROM stock_movements
       WHERE tenant_id = $1
       ORDER BY created_at DESC
       LIMIT 250`,
      [context.tenantId],
    );
    return { movements: result.rows };
  }

  @Post('movements')
  async createMovement(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseMovement(body);
    const product = await this.getCatalogProduct(input.productId, context);
    const conversion = product.conversions.find(
      (unit) => unit.unitCode.toLowerCase() === input.unitCode.toLowerCase(),
    );
    if (!conversion) throw new BadRequestException(unitNotConfigured(product, input.unitCode));

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:${input.idempotencyKey}`,
      ]);
      const existing = await client.query(
        `SELECT id, product_id, warehouse_code, movement_type, quantity_delta::text,
                unit_code, unit_cost_npr::text, source_reference, created_at
         FROM stock_movements
         WHERE tenant_id = $1 AND idempotency_key = $2`,
        [context.tenantId, input.idempotencyKey],
      );
      if (existing.rowCount === 1) {
        await client.query('COMMIT');
        return { movement: existing.rows[0], duplicate: true };
      }

      const quantityResult = await client.query(
        'SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_quantity',
        [input.quantity, conversion.toBaseFactor],
      );
      const baseQuantity = quantityResult.rows[0].base_quantity as string;
      if (!input.quantityUnknown && /^0(?:\.0+)?$/.test(baseQuantity)) {
        throw new BadRequestException('The converted quantity is too small to store.');
      }

      await client.query(
        `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, product_id, warehouse_code) DO NOTHING`,
        [context.tenantId, input.productId, input.warehouseCode],
      );
      const balanceResult = await client.query(
        `SELECT quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
         FROM stock_balances
         WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
         FOR UPDATE`,
        [context.tenantId, input.productId, input.warehouseCode],
      );
      const balance = balanceResult.rows[0] as {
        quantity: string;
        inventory_value_npr: string;
        average_unit_cost_npr: string;
      };
      const isIncoming = input.type === 'opening' || input.type === 'adjustment_in';
      if (input.type === 'opening') {
        const priorMovement = await client.query(
          `SELECT 1 FROM stock_movements
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
           LIMIT 1`,
          [context.tenantId, input.productId, input.warehouseCode],
        );
        if (priorMovement.rowCount !== 0) {
          throw new ConflictException('Opening stock can only be recorded before other movements.');
        }
      }
      if (!isIncoming) {
        const hasEnough = await client.query(
          'SELECT $1::numeric >= $2::numeric AS enough',
          [balance.quantity, baseQuantity],
        );
        if (!hasEnough.rows[0].enough) {
          throw new BadRequestException('This movement would make stock negative.');
        }
      }

      const baseUnitCost = isIncoming
        ? (await client.query(
            'SELECT round($1::numeric / $2::numeric, 6)::text AS base_cost',
            [input.unitCostNpr, conversion.toBaseFactor],
          )).rows[0].base_cost as string
        : balance.average_unit_cost_npr;
      const deltaResult = await client.query(
        `SELECT CASE WHEN $1::boolean THEN $2::numeric ELSE -$2::numeric END::numeric(18, 4)::text AS delta,
                CASE WHEN $1::boolean
                  THEN round($3::numeric + $2::numeric * $4::numeric, 2)
                  ELSE greatest(0, round($3::numeric - $2::numeric * $5::numeric, 2))
                END::numeric(18, 2)::text AS new_value`,
        [isIncoming, baseQuantity, balance.inventory_value_npr, baseUnitCost, balance.average_unit_cost_npr],
      );
      const delta = deltaResult.rows[0].delta as string;
      const newValue = deltaResult.rows[0].new_value as string;
      const newQuantityResult = await client.query(
        'SELECT ($1::numeric + $2::numeric)::numeric(18, 4)::text AS quantity',
        [balance.quantity, delta],
      );
      const newQuantity = newQuantityResult.rows[0].quantity as string;
      const newAverageResult = await client.query(
        `SELECT CASE WHEN $1::numeric = 0 THEN 0
                     ELSE round($2::numeric / $1::numeric, 6)
                END::numeric(18, 6)::text AS average_cost`,
        [newQuantity, newValue],
      );
      const newAverageCost = newAverageResult.rows[0].average_cost as string;

      await client.query(
        `UPDATE stock_balances
         SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
         WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
        [context.tenantId, input.productId, input.warehouseCode, newQuantity, newValue, newAverageCost],
      );
      const movementResult = await client.query(
        `INSERT INTO stock_movements (
           id, tenant_id, product_id, user_id, warehouse_code, movement_type,
           quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key,
           linked_product_id, linked_label, quantity_unknown
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id, product_id, warehouse_code, movement_type, quantity_delta::text,
                   unit_code, unit_cost_npr::text, source_reference, linked_product_id,
                   linked_label, quantity_unknown, created_at`,
        [
          randomUUID(),
          context.tenantId,
          input.productId,
          context.userId,
          input.warehouseCode,
          input.type,
          delta,
          input.unitCode,
          baseUnitCost,
          input.reference,
          input.idempotencyKey,
          input.linkedProductId,
          input.linkedLabel,
          input.quantityUnknown,
        ],
      );
      await client.query('COMMIT');
      return {
        movement: movementResult.rows[0],
        balance: {
          productId: input.productId,
          warehouseCode: input.warehouseCode,
          quantity: newQuantity,
          inventoryValueNpr: newValue,
          averageUnitCostNpr: newAverageCost,
        },
        duplicate: false,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back stock movement:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }


  @Get('equipment')
  async listEquipment(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT id, name, quantity, location, purchase_date, purchase_cost_npr::text,
              condition, maintenance_note, useful_life_years, created_at
       FROM equipment_assets WHERE tenant_id = $1 ORDER BY lower(name)`,
      [context.tenantId],
    );
    return { equipment: result.rows };
  }

  @Post('equipment')
  async createEquipment(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseEquipment(body);
    const id = randomUUID();
    await this.database.query(
      `INSERT INTO equipment_assets (tenant_id, id, name, quantity, location, purchase_date,
         purchase_cost_npr, condition, maintenance_note, useful_life_years)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [context.tenantId, id, input.name, input.quantity, input.location, input.purchaseDate,
       input.purchaseCostNpr, input.condition, input.maintenanceNote, input.usefulLifeYears],
    );
    return { equipment: { id, ...input } };
  }

  @Get('parties')
  async listParties(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader);
    if (!hasPermission(context.permissions, 'customers:read') && !hasPermission(context.permissions, 'purchases:read')) {
      throw new ForbiddenException('Your role does not allow access to account parties.');
    }
    const result = await this.database.query(
      `SELECT p.id, p.party_type, p.name, p.phone, p.email, p.pan, p.address, p.balance_npr::text,
              p.created_at, p.updated_at,
              count(t.id)::int AS transaction_count, max(t.created_at) AS last_transaction_at,
              COALESCE(sum(t.total_npr), 0)::text AS total_npr
       FROM account_parties p
       LEFT JOIN inventory_transactions t ON t.tenant_id = p.tenant_id AND t.party_id = p.id
       WHERE p.tenant_id = $1 AND p.active = true
       GROUP BY p.id
       ORDER BY p.party_type, lower(p.name), p.id`,
      [context.tenantId],
    );
    return { parties: result.rows };
  }

  @Post('parties')
  async createParty(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader);
    const input = parseParty(body);
    requirePermission(
      context.permissions,
      input.type === 'supplier' ? 'purchases:write' : 'customers:write',
    );
    try {
      // Repeat customer: same name + phone links to the existing account
      // instead of creating a duplicate with split balance/history.
      if (input.phone) {
        const existing = await this.database.query(
          `SELECT id, party_type, name, phone, email, pan, address, balance_npr::text, created_at, updated_at
           FROM account_parties
           WHERE tenant_id = $1 AND party_type = $2 AND active = true
             AND lower(name) = lower($3) AND phone = $4
           ORDER BY created_at LIMIT 1`,
          [context.tenantId, input.type, input.name, input.phone],
        );
        if (existing.rowCount === 1) return { party: existing.rows[0], duplicate: true };
      }
      const result = await this.database.query(
        `INSERT INTO account_parties (id, tenant_id, party_type, name, phone, email, pan, address, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, party_type, name, phone, email, pan, address, balance_npr::text, created_at, updated_at`,
        [randomUUID(), context.tenantId, input.type, input.name, input.phone, input.email, input.pan, input.address, context.userId],
      );
      return { party: result.rows[0] };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('Could not create this account; check its details and try again.');
      throw error;
    }
  }

  @Patch('parties/:partyId')
  async updateParty(
    @Param('partyId') partyId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader);
    const input = parseParty(body);
    requirePermission(
      context.permissions,
      input.type === 'supplier' ? 'purchases:write' : 'customers:write',
    );
    const result = await this.database.query(
      `UPDATE account_parties
       SET name = $4, phone = $5, email = $6, pan = $7, address = $8, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND party_type = $3 AND active = true
       RETURNING id, party_type, name, phone, email, pan, address, balance_npr::text, created_at, updated_at`,
      [context.tenantId, partyId, input.type, input.name, input.phone, input.email, input.pan, input.address],
    );
    if (result.rowCount !== 1) throw new NotFoundException('That account was not found.');
    return { party: result.rows[0] };
  }

  @Get('transactions/:type')
  async listTransactions(
    @Param('type') type: string,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const transactionType = parseTransactionType(type);
    const requiredPermission = transactionType === 'purchase' ? 'purchases:read' : 'sales:read';
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, requiredPermission);
    const result = await this.database.query(
      `SELECT t.id, t.receipt_no::text, t.reference, t.warehouse_code, t.total_npr::text, t.paid_npr::text, t.balance_npr::text,
              t.created_at, p.id AS party_id, p.name AS party_name, count(l.id)::int AS line_count
       FROM inventory_transactions t
       JOIN account_parties p ON p.tenant_id = t.tenant_id AND p.id = t.party_id
       LEFT JOIN inventory_transaction_lines l ON l.tenant_id = t.tenant_id AND l.transaction_id = t.id
       WHERE t.tenant_id = $1 AND t.transaction_type = $2
       GROUP BY t.id, p.id, p.name
       ORDER BY t.created_at DESC
       LIMIT 250`,
      [context.tenantId, transactionType],
    );
    return { transactions: result.rows };
  }

  @Get('transactions/:type/:transactionId')
  async getTransaction(
    @Param('type') type: string,
    @Param('transactionId') transactionId: string,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const transactionType = parseTransactionType(type);
    const requiredPermission = transactionType === 'purchase' ? 'purchases:read' : 'sales:read';
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, requiredPermission);
    if (!isUuid(transactionId)) throw new BadRequestException('Transaction ID must be a UUID.');
    const header = await this.database.query(
      `SELECT t.id, t.transaction_type, t.receipt_no::text, t.reference, t.warehouse_code,
              t.total_npr::text, t.paid_npr::text, t.balance_npr::text, t.created_at,
              p.id AS party_id, p.name AS party_name, p.phone AS party_phone, p.email AS party_email, p.pan AS party_pan, p.address AS party_address
       FROM inventory_transactions t
       JOIN account_parties p ON p.tenant_id = t.tenant_id AND p.id = t.party_id
       WHERE t.tenant_id = $1 AND t.id = $2 AND t.transaction_type = $3`,
      [context.tenantId, transactionId, transactionType],
    );
    if (header.rowCount !== 1) throw new NotFoundException('Transaction not found in this workspace.');
    const [lines, settlements] = await Promise.all([
      this.database.query(
        `SELECT id, product_id, quantity::text, unit_code, unit_price_npr::text,
                base_quantity::text, base_unit_cost_npr::text, line_total_npr::text
         FROM inventory_transaction_lines
         WHERE tenant_id = $1 AND transaction_id = $2
         ORDER BY created_at, id`,
        [context.tenantId, transactionId],
      ),
      this.database.query(
        `SELECT id, receipt_no::text, payment_method, amount_npr::text, payment_date, reference, created_at
         FROM account_settlements
         WHERE tenant_id = $1 AND transaction_id = $2
         ORDER BY payment_date DESC, created_at DESC`,
        [context.tenantId, transactionId],
      ),
    ]);
    return {
      transaction: {
        ...header.rows[0],
        lines: lines.rows,
        settlements: settlements.rows,
      },
    };
  }

  @Post('transactions/:type')
  async createTransaction(
    @Param('type') type: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const transactionType = parseTransactionType(type);
    const requiredPermission = transactionType === 'purchase' ? 'purchases:write' : 'sales:write';
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, requiredPermission);
    const input = parseTransaction(body);
    const expectedPartyType = transactionType === 'purchase' ? 'supplier' : 'customer';
    const resolvedLines = await this.resolveTransactionLines(input.lines, context);

    const totalResult = await this.database.query(
      `SELECT sum(line_total::numeric)::numeric(12, 2)::text AS total
       FROM unnest($1::text[]) AS line_total`,
      [resolvedLines.map((line) => line.lineTotalNpr)],
    );
    const totalNpr = totalResult.rows[0].total as string;
    const paidCheck = await this.database.query(
      'SELECT $1::numeric <= $2::numeric AS valid',
      [input.paidNpr, totalNpr],
    );
    if (!paidCheck.rows[0].valid) {
      throw new BadRequestException('Amount paid cannot exceed the transaction total.');
    }
    // Udharo/advance: paid less than total leaves a balance, which must
    // belong to a named party. Fully-paid sale may be walk-in (no customer).
    const balanceDue = Number(totalNpr) - Number(input.paidNpr);
    if (!input.partyId && !input.newParty) {
      if (transactionType === 'purchase') {
        throw new BadRequestException('Select a supplier or add a new supplier contact.');
      }
      if (balanceDue > 0) {
        throw new BadRequestException(
          'Udharo balance needs a customer: select or add the customer (name and phone) so the balance is tracked.',
        );
      }
    }
    if (input.newParty && balanceDue > 0 && !input.newParty.phone) {
      throw new BadRequestException(
        'Udharo balance needs the customer phone number so the balance can be followed up.',
      );
    }

    const client = await this.database.connect();
    const transactionId = randomUUID();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:${input.idempotencyKey}`,
      ]);
      const duplicate = await client.query(
        `SELECT t.id, t.transaction_type, t.reference, t.total_npr::text, t.paid_npr::text, t.balance_npr::text,
                t.created_at, p.name AS party_name, count(l.id)::int AS line_count
         FROM inventory_transactions t
         JOIN account_parties p ON p.tenant_id = t.tenant_id AND p.id = t.party_id
         LEFT JOIN inventory_transaction_lines l ON l.tenant_id = t.tenant_id AND l.transaction_id = t.id
         WHERE t.tenant_id = $1 AND t.idempotency_key = $2
         GROUP BY t.id, p.name`,
        [context.tenantId, input.idempotencyKey],
      );
      if (duplicate.rowCount === 1) {
        if (duplicate.rows[0].transaction_type !== transactionType) {
          throw new ConflictException('This idempotency key was already used for a different transaction.');
        }
        await client.query('COMMIT');
        return { transaction: duplicate.rows[0], duplicate: true };
      }

      let resolvedPartyId = input.partyId;
      if (!resolvedPartyId) {
        requirePermission(
          context.permissions,
          expectedPartyType === 'supplier' ? 'purchases:write' : 'customers:write',
        );
        // Walk-in fully-paid sale: shared walk-in account, no customer needed.
        const partyInput: NewPartyInput = input.newParty ?? {
          name: 'Walk-in customer', phone: '', email: '', pan: '', address: '',
        };
        const existing = await client.query(
          `SELECT id FROM account_parties
           WHERE tenant_id = $1 AND party_type = $2 AND active = true
             AND lower(name) = lower($3) AND phone = $4
           ORDER BY created_at LIMIT 1 FOR UPDATE`,
          [context.tenantId, expectedPartyType, partyInput.name, partyInput.phone],
        );
        if (existing.rowCount === 1 && (partyInput.phone || !input.newParty)) {
          resolvedPartyId = existing.rows[0].id;
        } else {
          resolvedPartyId = randomUUID();
          await client.query(
            `INSERT INTO account_parties (id, tenant_id, party_type, name, phone, email, pan, address, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              resolvedPartyId, context.tenantId, expectedPartyType, partyInput.name,
              partyInput.phone, partyInput.email, partyInput.pan, partyInput.address, context.userId,
            ],
          );
        }
      } else {
        const partyResult = await client.query(
          `SELECT id, party_type FROM account_parties
           WHERE tenant_id = $1 AND id = $2 AND active = true
           FOR UPDATE`,
          [context.tenantId, resolvedPartyId],
        );
        if (partyResult.rowCount !== 1 || partyResult.rows[0].party_type !== expectedPartyType) {
          throw new NotFoundException(`Active ${expectedPartyType} account not found in this workspace.`);
        }
      }

      const balanceByProduct = new Map<string, {
        quantity: string;
        value: string;
        averageCost: string;
      }>();
      const productIds = [...new Set(resolvedLines.map((line) => line.productId))].sort();
      for (const productId of productIds) {
        await client.query(
          `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, product_id, warehouse_code) DO NOTHING`,
          [context.tenantId, productId, input.warehouseCode],
        );
        const result = await client.query(
          `SELECT quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
           FROM stock_balances
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
           FOR UPDATE`,
          [context.tenantId, productId, input.warehouseCode],
        );
        balanceByProduct.set(productId, {
          quantity: result.rows[0].quantity,
          value: result.rows[0].inventory_value_npr,
          averageCost: result.rows[0].average_unit_cost_npr,
        });
      }

      const balanceAmountResult = await client.query(
        'SELECT ($1::numeric - $2::numeric)::numeric(12, 2)::text AS balance',
        [totalNpr, input.paidNpr],
      );
      const balanceNpr = balanceAmountResult.rows[0].balance as string;
      const receipt = await client.query(
        `INSERT INTO receipt_sequences (tenant_id, kind, next_no) VALUES ($1,$2,2)
         ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = receipt_sequences.next_no + 1
         RETURNING next_no - 1 AS receipt_no`,
        [context.tenantId, transactionType],
      );
      await client.query(
        `INSERT INTO inventory_transactions (
           id, tenant_id, party_id, transaction_type, receipt_no, reference, warehouse_code,
           total_npr, paid_npr, balance_npr, payment_method, idempotency_key, created_by
         )
         VALUES ($1, $2, $3, $4, $12, $5, $6, $7, $8, $9, $13, $10, $11)`, 
        [
          transactionId,
          context.tenantId,
          resolvedPartyId,
          transactionType,
          input.reference,
          input.warehouseCode,
          totalNpr,
          input.paidNpr,
          balanceNpr,
          input.idempotencyKey,
          context.userId,
          receipt.rows[0].receipt_no,
          input.paymentMethod,
        ],
      );

      for (const line of resolvedLines) {
        const current = balanceByProduct.get(line.productId);
        if (!current) throw new Error('Locked product stock balance is unavailable.');
        const isPurchase = transactionType === 'purchase';
        const availableCheck = await client.query(
          'SELECT $1::numeric >= $2::numeric AS enough',
          [current.quantity, line.baseQuantity],
        );
        if (!isPurchase && !availableCheck.rows[0].enough) {
          throw new BadRequestException(`Insufficient stock for product ${line.productId}.`);
        }

        const unitCost = isPurchase
          ? (await client.query(
              'SELECT round($1::numeric / $2::numeric, 6)::numeric(18, 6)::text AS cost',
              [line.unitPriceNpr, line.factor],
            )).rows[0].cost as string
          : current.averageCost;
        const deltaResult = await client.query(
          `SELECT CASE WHEN $1::boolean THEN $2::numeric ELSE -$2::numeric END::numeric(18, 4)::text AS delta,
                  CASE WHEN $1::boolean
                    THEN round($3::numeric + $2::numeric * $4::numeric, 2)
                    ELSE greatest(0, round($3::numeric - $2::numeric * $5::numeric, 2))
                  END::numeric(18, 2)::text AS value`,
          [isPurchase, line.baseQuantity, current.value, unitCost, current.averageCost],
        );
        const nextQuantity = (await client.query(
          'SELECT ($1::numeric + $2::numeric)::numeric(18, 4)::text AS quantity',
          [current.quantity, deltaResult.rows[0].delta],
        )).rows[0].quantity as string;
        const nextAverage = (await client.query(
          `SELECT CASE WHEN $1::numeric = 0 THEN 0
                       ELSE round($2::numeric / $1::numeric, 6)
                  END::numeric(18, 6)::text AS average_cost`,
          [nextQuantity, deltaResult.rows[0].value],
        )).rows[0].average_cost as string;

        await client.query(
          `UPDATE stock_balances
           SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
          [
            context.tenantId,
            line.productId,
            input.warehouseCode,
            nextQuantity,
            deltaResult.rows[0].value,
            nextAverage,
          ],
        );
        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, product_id, user_id, warehouse_code, movement_type,
             quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            randomUUID(),
            context.tenantId,
            line.productId,
            context.userId,
            input.warehouseCode,
            isPurchase ? 'purchase' : 'sale',
            deltaResult.rows[0].delta,
            line.unitCode,
            unitCost,
            input.reference || transactionId,
            randomUUID(),
          ],
        );
        await client.query(
          `INSERT INTO inventory_transaction_lines (
             id, tenant_id, transaction_id, product_id, quantity, unit_code,
             unit_price_npr, base_quantity, base_unit_cost_npr, line_total_npr
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            context.tenantId,
            transactionId,
            line.productId,
            line.quantity,
            line.unitCode,
            line.unitPriceNpr,
            line.baseQuantity,
            unitCost,
            line.lineTotalNpr,
          ],
        );
        balanceByProduct.set(line.productId, {
          quantity: nextQuantity,
          value: deltaResult.rows[0].value,
          averageCost: nextAverage,
        });
      }

      await client.query(
        `UPDATE account_parties
         SET balance_npr = balance_npr + $3::numeric, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [context.tenantId, resolvedPartyId, balanceNpr],
      );
      const transactionResult = await client.query(
        `SELECT t.id, t.reference, t.total_npr::text, t.paid_npr::text, t.balance_npr::text,
                t.created_at, p.name AS party_name, count(l.id)::int AS line_count
         FROM inventory_transactions t
         JOIN account_parties p ON p.tenant_id = t.tenant_id AND p.id = t.party_id
         LEFT JOIN inventory_transaction_lines l ON l.tenant_id = t.tenant_id AND l.transaction_id = t.id
         WHERE t.tenant_id = $1 AND t.id = $2
         GROUP BY t.id, p.name`,
        [context.tenantId, transactionId],
      );
      await client.query('COMMIT');
      return { transaction: transactionResult.rows[0], duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back inventory transaction:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  private async resolveTransactionLines(
    lines: TransactionLineInput[],
    context: RequestContext,
  ): Promise<ResolvedLine[]> {
    return Promise.all(lines.map(async (line) => {
      const product = await this.getCatalogProduct(line.productId, context);
      const unit = product.conversions.find(
        (conversion) => conversion.unitCode.toLowerCase() === line.unitCode.toLowerCase(),
      );
      if (!unit) throw new BadRequestException(unitNotConfigured(product, line.unitCode));
      const calculated = await this.database.query(
        `SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_quantity,
                round($1::numeric * $3::numeric, 2)::numeric(12, 2)::text AS line_total`,
        [line.quantity, unit.toBaseFactor, line.unitPriceNpr],
      );
      const values = calculated.rows[0] as { base_quantity: string; line_total: string };
      if (/^0(?:\.0+)?$/.test(values.base_quantity)) {
        throw new BadRequestException('A converted transaction quantity is too small to store.');
      }
      return {
        ...line,
        product,
        factor: unit.toBaseFactor,
        baseQuantity: values.base_quantity,
        lineTotalNpr: values.line_total,
      };
    }));
  }

  private async getCatalogProduct(productId: string, context: RequestContext): Promise<CatalogProduct> {
    try {
      const response = await fetch(`${this.catalogUrl}/catalog/products/${productId}`, {
        headers: {
          'x-tenant-id': context.tenantId,
          'x-user-id': context.userId,
          'x-user-permissions': JSON.stringify(context.permissions),
        },
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 404) throw new NotFoundException('Product not found in this workspace.');
      if (!response.ok) throw new ServiceUnavailableException('The product catalog could not be reached.');
      const product: unknown = await response.json();
      if (
        typeof product !== 'object' ||
        product === null ||
        !('id' in product) ||
        product.id !== productId ||
        !('conversions' in product) ||
        !Array.isArray(product.conversions) ||
        !product.conversions.every((unit) =>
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
      return product as CatalogProduct;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ServiceUnavailableException || error instanceof BadGatewayException) {
        throw error;
      }
      throw new ServiceUnavailableException('The product catalog is unavailable.');
    }
  }
}

interface MovementInput {
  productId: string;
  type: MovementType;
  quantity: string;
  unitCode: string;
  unitCostNpr: string;
  warehouseCode: string;
  reference: string;
  linkedProductId: string | null;
  linkedLabel: string;
  quantityUnknown: boolean;
  idempotencyKey: string;
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission?: string,
): RequestContext {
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
  if (requiredPermission && !permissions.includes('*') && !permissions.includes(requiredPermission)) {
    throw new ForbiddenException('Your role does not allow this inventory operation.');
  }
  return { tenantId, userId: userId ?? '', permissions };
}

function parseMovement(value: unknown): MovementInput {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Stock movement details are required.');
  }
  const body = value as Record<string, unknown>;
  const types: MovementType[] = ['opening', 'adjustment_in', 'adjustment_out', 'material_issue'];
  if (!types.includes(body.type as MovementType)) throw new BadRequestException('Invalid stock movement type.');
  if (!isUuid(body.productId)) throw new BadRequestException('A valid product ID is required.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  const unitCode = readUnit(body.unitCode);
  const quantityUnknown = body.type === 'material_issue' && body.quantityUnknown === true;
  const quantity = quantityUnknown ? '0' : readDecimal(body.quantity, 'Quantity', 4, false);
  const linkedProductId = body.linkedProductId ? (isUuid(body.linkedProductId) ? body.linkedProductId : (() => { throw new BadRequestException('Linked product must be valid.'); })()) : null;
  const linkedLabel = body.linkedLabel === undefined ? '' : readText(body.linkedLabel, 'Linked product/order', 160, true);
  if (body.type === 'material_issue' && !linkedProductId && !linkedLabel) {
    throw new BadRequestException('Material issue needs a linked finished product or custom order.');
  }
  const isIncoming = body.type === 'opening' || body.type === 'adjustment_in';
  const unitCostNpr = isIncoming
    ? readDecimal(body.unitCostNpr, 'Unit cost', 2, false)
    : '0';
  const warehouseCode = body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40);
  const reference = body.reference === undefined ? '' : readText(body.reference, 'Reference', 120, true);
  return {
    productId: body.productId,
    type: body.type as MovementType,
    quantity,
    unitCode,
    unitCostNpr,
    warehouseCode,
    reference,
    linkedProductId,
    linkedLabel,
    quantityUnknown,
    idempotencyKey: body.idempotencyKey,
  };
}

function parseParty(value: unknown): { type: 'supplier' | 'customer'; name: string; phone: string; email: string; pan: string; address: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Account details are required.');
  }
  const body = value as Record<string, unknown>;
  if (body.type !== 'supplier' && body.type !== 'customer') {
    throw new BadRequestException('Party type must be supplier or customer.');
  }
  return {
    type: body.type,
    name: readText(body.name, 'Account name', 160),
    phone: readPhone(body.phone),
    email: readEmail(body.email),
    pan: readPan(body.pan),
    address: body.address === undefined ? '' : readText(body.address, 'Address', 300, true),
  };
}

function readPhone(value: unknown): string {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !/^[+0-9][0-9\s-]{6,19}$/.test(value.trim())) {
    throw new BadRequestException('Enter a valid phone number, e.g. 98XXXXXXXX, or leave it blank.');
  }
  return value.trim();
}

function readPan(value: unknown): string {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !/^[0-9]{9}$/.test(value.trim())) {
    throw new BadRequestException('Enter a valid 9-digit PAN, e.g. 601234567, or leave it blank.');
  }
  return value.trim();
}

function readEmail(value: unknown): string {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    throw new BadRequestException('Enter a valid email, e.g. ram@example.com, or leave it blank.');
  }
  return value.trim().toLowerCase();
}

function parseTransactionType(value: string): 'purchase' | 'sale' {
  if (value !== 'purchase' && value !== 'sale') {
    throw new BadRequestException('Transaction type must be purchase or sale.');
  }
  return value;
}

function parseTransaction(value: unknown): TransactionInput {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Transaction details are required.');
  }
  const body = value as Record<string, unknown>;
  let partyId: string | undefined;
  let newParty: NewPartyInput | undefined;
  if (isUuid(body.partyId)) {
    partyId = body.partyId;
  } else if (typeof body.newParty === 'object' && body.newParty !== null && !Array.isArray(body.newParty)) {
    const candidate = body.newParty as Record<string, unknown>;
    newParty = {
      name: readText(candidate.name, 'Account name', 160),
      phone: readPhone(candidate.phone),
      email: readEmail(candidate.email),
      pan: readPan(candidate.pan),
      address: candidate.address === undefined ? '' : readText(candidate.address, 'Address', 300, true),
    };
  }
  // No party is allowed here; createTransaction enforces udharo/walk-in rules.
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  if (!Array.isArray(body.lines) || body.lines.length === 0 || body.lines.length > 100) {
    throw new BadRequestException('A transaction must contain between 1 and 100 lines.');
  }
  const lines = body.lines.map((value): TransactionLineInput => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException('Each transaction line must be an object.');
    }
    const line = value as Record<string, unknown>;
    if (!isUuid(line.productId)) throw new BadRequestException('Each line requires a valid product ID.');
    return {
      productId: line.productId,
      quantity: readDecimal(line.quantity, 'Quantity', 4, false),
      unitCode: readUnit(line.unitCode),
      unitPriceNpr: readDecimal(line.unitPriceNpr, 'Unit price', 2, true),
    };
  });
  return {
    partyId,
    newParty,
    reference: body.reference === undefined ? '' : readText(body.reference, 'Reference', 120, true),
    warehouseCode: body.warehouseCode === undefined
      ? 'MAIN'
      : readText(body.warehouseCode, 'Warehouse code', 40),
    paidNpr: body.paidNpr === undefined
      ? '0'
      : readDecimal(body.paidNpr, 'Amount paid', 2, true),
    paymentMethod: readPaymentMethod(body.paymentMethod),
    idempotencyKey: body.idempotencyKey,
    lines,
  };
}

function readText(value: unknown, label: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > maxLength || (!allowEmpty && value.trim().length === 0)) {
    throw new BadRequestException(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function readUnit(value: unknown): string {
  const unit = readText(value, 'Unit code', 16);
  if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(unit)) {
    throw new BadRequestException('Invalid unit code.');
  }
  return unit.toLowerCase();
}

function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const decimalPattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !decimalPattern.test(value) || (!allowZero && /^0(?:\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a positive decimal with at most ${precision} decimal places.`);
  }
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function hasPermission(permissions: string[], permission: string): boolean {
  return permissions.includes('*') || permissions.includes(permission);
}

function requirePermission(permissions: string[], permission: string): void {
  if (!hasPermission(permissions, permission)) {
    throw new ForbiddenException('Your role does not allow this inventory operation.');
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

function parseEquipment(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Equipment details are required.');
  }
  const body = value as Record<string, unknown>;
  const text = (v: unknown, label: string, max: number, required = false) => {
    if (v === undefined || v === null || v === '') {
      if (required) throw new BadRequestException(`${label} is required.`);
      return '';
    }
    if (typeof v !== 'string' || v.trim().length > max) throw new BadRequestException(`${label} must be at most ${max} characters.`);
    return v.trim();
  };
  const quantity = Number(body.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) throw new BadRequestException('Quantity must be a whole number of at least 1.');
  const usefulLifeYears = Number(body.usefulLifeYears ?? 10);
  if (!Number.isInteger(usefulLifeYears) || usefulLifeYears < 1 || usefulLifeYears > 50) throw new BadRequestException('Useful life must be 1–50 years.');
  const purchaseCostNpr = text(body.purchaseCostNpr, 'Purchase cost', 20) || '0';
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(purchaseCostNpr)) throw new BadRequestException('Purchase cost must be a valid NPR amount.');
  const purchaseDate = text(body.purchaseDate, 'Purchase date', 10) || null;
  if (purchaseDate && !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) throw new BadRequestException('Purchase date must be YYYY-MM-DD.');
  const condition = text(body.condition, 'Condition', 20) || 'good';
  if (!['new','good','needs_repair','broken'].includes(condition)) throw new BadRequestException('Condition must be new, good, needs repair, or broken.');
  return {
    name: text(body.name, 'Equipment name', 160, true),
    quantity,
    location: text(body.location, 'Location', 160),
    purchaseDate,
    purchaseCostNpr,
    condition,
    maintenanceNote: text(body.maintenanceNote, 'Maintenance note', 500),
    usefulLifeYears,
  };
}

function readPaymentMethod(value: unknown): string {
  if (value === undefined) return 'cash';
  if (typeof value !== 'string' || !['cash', 'bank', 'esewa', 'khalti', 'cheque', 'other'].includes(value)) {
    throw new BadRequestException('Payment method must be cash, bank, eSewa, Khalti, cheque or other.');
  }
  return value;
}
