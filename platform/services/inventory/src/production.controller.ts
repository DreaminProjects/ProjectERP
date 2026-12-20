import { createHash, randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { InventoryDatabase } from './inventory.controller';

interface RequestContext {
  tenantId: string;
  userId: string;
  permissions: string[];
}

interface CatalogProduct {
  id: string;
  name: string;
  base_unit_code: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}

interface ProductionOrderInput {
  outputProductId: string;
  plannedQuantity: string;
  warehouseCode: string;
  reference: string;
  notes: string;
  idempotencyKey: string;
}

interface MaterialInput {
  productId: string;
  quantity: string;
  unitCode: string;
}

interface CompletionInput {
  producedQuantity: string;
  materials: MaterialInput[];
  laborCostNpr: string;
  equipmentCostNpr: string;
  idempotencyKey: string;
}

interface StockBalance {
  product_id: string;
  quantity: string;
  inventory_value_npr: string;
  average_unit_cost_npr: string;
}

const ORDER_SELECT = `
  SELECT o.id, o.order_number, o.reference, o.output_product_id,
         o.warehouse_code, o.planned_quantity::text, o.produced_quantity::text,
         o.material_cost_npr::text, o.labor_cost_npr::text,
         o.equipment_cost_npr::text, o.total_cost_npr::text,
         o.status, o.notes, o.created_at, o.completed_at,
         COALESCE(
           jsonb_agg(jsonb_build_object(
             'product_id', m.product_id,
             'product_name', m.product_name,
             'quantity', m.quantity::text,
             'unit_code', m.unit_code,
             'unit_cost_npr', m.unit_cost_npr::text,
             'cost_npr', m.cost_npr::text
           ) ORDER BY m.product_name, m.product_id) FILTER (WHERE m.id IS NOT NULL),
           '[]'::jsonb
         ) AS materials
  FROM production_orders o
  LEFT JOIN production_order_materials m
    ON m.tenant_id = o.tenant_id AND m.production_order_id = o.id
`;

@Controller('inventory')
export class ProductionController {
  private readonly catalogUrl = process.env.CATALOG_SERVICE_URL;

  constructor(private readonly database: InventoryDatabase) {
    if (!this.catalogUrl) throw new Error('CATALOG_SERVICE_URL is required.');
  }

  @Get('production-orders')
  async list(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `${ORDER_SELECT}
       WHERE o.tenant_id = $1
       GROUP BY o.id
       ORDER BY o.created_at DESC
       LIMIT 200`,
      [context.tenantId],
    );
    return { orders: result.rows };
  }

  @Post('production-orders')
  async create(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseProductionOrder(body);
    await this.getCatalogProduct(input.outputProductId, context);

    const client = await this.database.connect();
    const id = randomUUID();
    const orderNumber = `MFG-${id.slice(0, 8).toUpperCase()}`;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:production:create:${input.idempotencyKey}`,
      ]);
      const existing = await client.query(
        `SELECT id, output_product_id, planned_quantity::text, warehouse_code, reference, notes
         FROM production_orders WHERE tenant_id = $1 AND idempotency_key = $2`,
        [context.tenantId, input.idempotencyKey],
      );
      if (existing.rowCount) {
        const order = existing.rows[0] as {
          id: string;
          output_product_id: string;
          planned_quantity: string;
          warehouse_code: string;
          reference: string;
          notes: string;
        };
        if (
          order.output_product_id !== input.outputProductId ||
          !sameDecimal(order.planned_quantity, input.plannedQuantity) ||
          order.warehouse_code !== input.warehouseCode ||
          order.reference !== input.reference ||
          order.notes !== input.notes
        ) {
          throw new ConflictException('This production request key was already used with different details.');
        }
        const productionOrder = await this.getOrder(client, context.tenantId, order.id);
        await client.query('COMMIT');
        return { productionOrder, duplicate: true };
      }

      await client.query(
        `INSERT INTO production_orders (
           id, tenant_id, order_number, reference, output_product_id, warehouse_code,
           planned_quantity, notes, idempotency_key, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          context.tenantId,
          orderNumber,
          input.reference,
          input.outputProductId,
          input.warehouseCode,
          input.plannedQuantity,
          input.notes,
          input.idempotencyKey,
          context.userId,
        ],
      );
      const productionOrder = await this.getOrder(client, context.tenantId, id);
      await client.query('COMMIT');
      return { productionOrder, duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back production order creation:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  @Post('production-orders/:orderId/complete')
  async complete(
    @Param('orderId') orderId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    if (!isUuid(orderId)) throw new BadRequestException('Production order ID must be a UUID.');
    const input = parseCompletion(body);
    const payloadHash = hashCompletion(input);
    const existingOrder = await this.database.query(
      `SELECT output_product_id, status, completion_idempotency_key, completion_payload_hash
       FROM production_orders WHERE tenant_id = $1 AND id = $2`,
      [context.tenantId, orderId],
    );
    if (!existingOrder.rowCount) throw new NotFoundException('Production order not found.');
    const existingOrderState = existingOrder.rows[0] as {
      output_product_id: string;
      status: 'draft' | 'completed';
      completion_idempotency_key: string | null;
      completion_payload_hash: string | null;
    };
    if (existingOrderState.status === 'completed') {
      if (
        existingOrderState.completion_idempotency_key !== input.idempotencyKey ||
        existingOrderState.completion_payload_hash !== payloadHash
      ) {
        throw new ConflictException('This production order has already been completed.');
      }
      const completedOrder = await this.database.query(
        `${ORDER_SELECT}
         WHERE o.tenant_id = $1 AND o.id = $2
         GROUP BY o.id`,
        [context.tenantId, orderId],
      );
      return { productionOrder: completedOrder.rows[0], duplicate: true };
    }

    const products = await this.listCatalogProducts(context);
    const productById = new Map(products.map((product) => [product.id, product]));
    const materials = [...input.materials].sort((left, right) => left.productId.localeCompare(right.productId));
    const outputProduct = productById.get(existingOrderState.output_product_id);
    if (!outputProduct) throw new NotFoundException('The finished product is not available in this workspace catalog.');
    if (materials.some((material) => !productById.has(material.productId))) {
      throw new NotFoundException('A consumed material is not available in this workspace catalog.');
    }
    if (materials.some((material) => material.productId === outputProduct.id)) {
      throw new BadRequestException('The finished product cannot also be consumed as a material.');
    }
    for (const material of materials) {
      const product = productById.get(material.productId)!;
      if (material.unitCode !== product.base_unit_code.toLowerCase()) {
        throw new BadRequestException(`Use the base unit (${product.base_unit_code}) for ${product.name}.`);
      }
    }

    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:production:complete:${input.idempotencyKey}`,
      ]);

      const reusedKey = await client.query(
        `SELECT id, completion_payload_hash
         FROM production_orders
         WHERE tenant_id = $1 AND completion_idempotency_key = $2`,
        [context.tenantId, input.idempotencyKey],
      );
      if (reusedKey.rowCount) {
        const prior = reusedKey.rows[0] as { id: string; completion_payload_hash: string };
        if (prior.id !== orderId || prior.completion_payload_hash !== payloadHash) {
          throw new ConflictException('This completion request key was already used with different details.');
        }
        const productionOrder = await this.getOrder(client, context.tenantId, orderId);
        await client.query('COMMIT');
        return { productionOrder, duplicate: true };
      }

      const orderResult = await client.query(
        `SELECT id, order_number, output_product_id, warehouse_code, planned_quantity::text, status,
                completion_idempotency_key, completion_payload_hash
         FROM production_orders
         WHERE tenant_id = $1 AND id = $2
         FOR UPDATE`,
        [context.tenantId, orderId],
      );
      if (!orderResult.rowCount) throw new NotFoundException('Production order not found.');
      const order = orderResult.rows[0] as {
        id: string;
        order_number: string;
        output_product_id: string;
        warehouse_code: string;
        planned_quantity: string;
        status: 'draft' | 'completed';
        completion_idempotency_key: string | null;
        completion_payload_hash: string | null;
      };
      if (order.status === 'completed') {
        if (order.completion_idempotency_key === input.idempotencyKey && order.completion_payload_hash === payloadHash) {
          const productionOrder = await this.getOrder(client, context.tenantId, orderId);
          await client.query('COMMIT');
          return { productionOrder, duplicate: true };
        }
        throw new ConflictException('This production order has already been completed.');
      }
      if (order.output_product_id !== outputProduct.id) {
        throw new ConflictException('The finished product changed after this production order was created.');
      }
      if (compareDecimals(input.producedQuantity, order.planned_quantity) > 0) {
        throw new BadRequestException('Produced quantity cannot exceed the planned quantity.');
      }

      const productIds = [...materials.map((material) => material.productId), outputProduct.id].sort();
      for (const productId of productIds) {
        await client.query(
          `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, product_id, warehouse_code) DO NOTHING`,
          [context.tenantId, productId, order.warehouse_code],
        );
      }
      const balancesResult = await client.query(
        `SELECT product_id, quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
         FROM stock_balances
         WHERE tenant_id = $1 AND warehouse_code = $2 AND product_id = ANY($3::uuid[])
         ORDER BY product_id
         FOR UPDATE`,
        [context.tenantId, order.warehouse_code, productIds],
      );
      const balances = new Map(
        (balancesResult.rows as StockBalance[]).map((balance) => [balance.product_id, balance]),
      );
      const missingBalance = productIds.find((productId) => !balances.has(productId));
      if (missingBalance) throw new ConflictException('A stock balance could not be locked for production.');

      let materialCostCents = 0n;
      for (const material of materials) {
        const balance = balances.get(material.productId)!;
        if (compareDecimals(balance.quantity, material.quantity) < 0) {
          throw new ConflictException(`Insufficient stock for ${productById.get(material.productId)!.name}.`);
        }
        const cost = await client.query(
          'SELECT round($1::numeric * $2::numeric, 2)::numeric(18, 2)::text AS cost',
          [material.quantity, balance.average_unit_cost_npr],
        );
        materialCostCents += amountToCents(cost.rows[0].cost as string);
      }
      const laborCents = amountToCents(input.laborCostNpr);
      const equipmentCents = amountToCents(input.equipmentCostNpr);
      const totalCostCents = materialCostCents + laborCents + equipmentCents;
      if (totalCostCents > 999999999999n) {
        throw new BadRequestException('Total production cost exceeds the supported NPR limit.');
      }
      const materialCostNpr = centsToAmount(materialCostCents);
      const totalCostNpr = centsToAmount(totalCostCents);
      const unitCostResult = await client.query(
        'SELECT round($1::numeric / $2::numeric, 6)::numeric(18, 6)::text AS unit_cost',
        [totalCostNpr, input.producedQuantity],
      );
      const outputUnitCost = unitCostResult.rows[0].unit_cost as string;

      for (const material of materials) {
        const balance = balances.get(material.productId)!;
        const product = productById.get(material.productId)!;
        const costResult = await client.query(
          'SELECT round($1::numeric * $2::numeric, 2)::numeric(18, 2)::text AS cost',
          [material.quantity, balance.average_unit_cost_npr],
        );
        const cost = costResult.rows[0].cost as string;
        const newValues = await client.query(
          `SELECT ($1::numeric - $2::numeric)::numeric(18, 4)::text AS quantity,
                  greatest(0, round($3::numeric - $4::numeric, 2))::numeric(18, 2)::text AS value,
                  $5::numeric::numeric(18, 6)::text AS average_cost`,
          [
            balance.quantity,
            material.quantity,
            balance.inventory_value_npr,
            cost,
            balance.average_unit_cost_npr,
          ],
        );
        const newBalance = newValues.rows[0] as { quantity: string; value: string; average_cost: string };
        const averageResult = await client.query(
          `SELECT CASE WHEN $1::numeric = 0 THEN 0
                       ELSE round($2::numeric / $1::numeric, 6)
                  END::numeric(18, 6)::text AS average_cost`,
          [newBalance.quantity, newBalance.value],
        );
        await client.query(
          `UPDATE stock_balances
           SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
           WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
          [
            context.tenantId,
            material.productId,
            order.warehouse_code,
            newBalance.quantity,
            newBalance.value,
            averageResult.rows[0].average_cost,
          ],
        );
        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, product_id, user_id, warehouse_code, movement_type,
             quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
           )
           VALUES ($1, $2, $3, $4, $5, 'production_issue', $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            context.tenantId,
            material.productId,
            context.userId,
            order.warehouse_code,
            `-${material.quantity}`,
            product.base_unit_code,
            balance.average_unit_cost_npr,
            order.order_number,
            randomUUID(),
          ],
        );
        await client.query(
          `INSERT INTO production_order_materials (
             id, tenant_id, production_order_id, product_id, product_name,
             unit_code, quantity, unit_cost_npr, cost_npr
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            randomUUID(),
            context.tenantId,
            order.id,
            material.productId,
            product.name,
            product.base_unit_code,
            material.quantity,
            balance.average_unit_cost_npr,
            cost,
          ],
        );
      }

      const outputBalance = balances.get(outputProduct.id)!;
      const outputValues = await client.query(
        `SELECT ($1::numeric + $2::numeric)::numeric(18, 4)::text AS quantity,
                round($3::numeric + $4::numeric, 2)::numeric(18, 2)::text AS value`,
        [outputBalance.quantity, input.producedQuantity, outputBalance.inventory_value_npr, totalCostNpr],
      );
      const newOutput = outputValues.rows[0] as { quantity: string; value: string };
      const newOutputAverage = await client.query(
        `SELECT round($1::numeric / $2::numeric, 6)::numeric(18, 6)::text AS average_cost`,
        [newOutput.value, newOutput.quantity],
      );
      await client.query(
        `UPDATE stock_balances
         SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
         WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
        [
          context.tenantId,
          outputProduct.id,
          order.warehouse_code,
          newOutput.quantity,
          newOutput.value,
          newOutputAverage.rows[0].average_cost,
        ],
      );
      await client.query(
        `INSERT INTO stock_movements (
           id, tenant_id, product_id, user_id, warehouse_code, movement_type,
           quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
         )
         VALUES ($1, $2, $3, $4, $5, 'production_receipt', $6, $7, $8, $9, $10)`,
        [
          randomUUID(),
          context.tenantId,
          outputProduct.id,
          context.userId,
          order.warehouse_code,
          input.producedQuantity,
          outputProduct.base_unit_code,
          outputUnitCost,
          order.order_number,
          randomUUID(),
        ],
      );
      await client.query(
        `UPDATE production_orders
         SET status = 'completed', produced_quantity = $3, material_cost_npr = $4,
             labor_cost_npr = $5, equipment_cost_npr = $6, total_cost_npr = $7,
             completion_idempotency_key = $8, completion_payload_hash = $9,
             completed_by = $10, completed_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status = 'draft'`,
        [
          context.tenantId,
          order.id,
          input.producedQuantity,
          materialCostNpr,
          input.laborCostNpr,
          input.equipmentCostNpr,
          totalCostNpr,
          input.idempotencyKey,
          payloadHash,
          context.userId,
        ],
      );
      const productionOrder = await this.getOrder(client, context.tenantId, order.id);
      await client.query('COMMIT');
      return { productionOrder, duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back production completion:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  private async getOrder(client: PoolClient, tenantId: string, orderId: string) {
    const result = await client.query(
      `${ORDER_SELECT}
       WHERE o.tenant_id = $1 AND o.id = $2
       GROUP BY o.id`,
      [tenantId, orderId],
    );
    return result.rows[0];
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
      if (!isCatalogProduct(product) || product.id !== productId) {
        throw new BadGatewayException('The product catalog returned invalid product data.');
      }
      return product;
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException ||
        error instanceof BadGatewayException
      ) {
        throw error;
      }
      throw new ServiceUnavailableException('The product catalog is unavailable.');
    }
  }

  private async listCatalogProducts(context: RequestContext): Promise<CatalogProduct[]> {
    try {
      const response = await fetch(`${this.catalogUrl}/catalog/products`, {
        headers: {
          'x-tenant-id': context.tenantId,
          'x-user-id': context.userId,
          'x-user-permissions': JSON.stringify(context.permissions),
        },
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new ServiceUnavailableException('The product catalog could not be reached.');
      const body: unknown = await response.json();
      if (
        typeof body !== 'object' ||
        body === null ||
        !('products' in body) ||
        !Array.isArray(body.products) ||
        !body.products.every(isCatalogProduct)
      ) {
        throw new BadGatewayException('The product catalog returned invalid product data.');
      }
      return body.products;
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof BadGatewayException) throw error;
      throw new ServiceUnavailableException('The product catalog is unavailable.');
    }
  }
}

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
): RequestContext {
  if (!isUuid(tenantId)) throw new UnauthorizedException('A valid authenticated tenant is required.');
  if (userId !== undefined && !isUuid(userId)) {
    throw new UnauthorizedException('A valid authenticated user is required.');
  }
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
    throw new ForbiddenException('Your role does not allow this manufacturing operation.');
  }
  return { tenantId, userId: userId ?? '', permissions };
}

function parseProductionOrder(value: unknown): ProductionOrderInput {
  const body = asRecord(value);
  if (!isUuid(body.outputProductId)) throw new BadRequestException('Select a valid finished product.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid request key is required.');
  return {
    outputProductId: body.outputProductId,
    plannedQuantity: readDecimal(body.plannedQuantity, 'Planned quantity', 4, false),
    warehouseCode: body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40),
    reference: body.reference === undefined ? '' : readText(body.reference, 'Reference', 120, true),
    notes: body.notes === undefined ? '' : readText(body.notes, 'Notes', 1000, true),
    idempotencyKey: body.idempotencyKey,
  };
}

function parseCompletion(value: unknown): CompletionInput {
  const body = asRecord(value);
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid completion request key is required.');
  if (!Array.isArray(body.materials) || body.materials.length < 1 || body.materials.length > 100) {
    throw new BadRequestException('Record between 1 and 100 consumed material lines.');
  }
  const materials = body.materials.map((value): MaterialInput => {
    const material = asRecord(value);
    if (!isUuid(material.productId)) throw new BadRequestException('Select a valid material product.');
    return {
      productId: material.productId,
      quantity: readDecimal(material.quantity, 'Consumed quantity', 4, false),
      unitCode: readUnit(material.unitCode),
    };
  });
  if (new Set(materials.map((material) => material.productId)).size !== materials.length) {
    throw new BadRequestException('Each consumed product must appear only once.');
  }
  return {
    producedQuantity: readDecimal(body.producedQuantity, 'Produced quantity', 4, false),
    materials,
    laborCostNpr: readDecimal(body.laborCostNpr, 'Labor cost', 2, true),
    equipmentCostNpr: readDecimal(body.equipmentCostNpr, 'Equipment cost', 2, true),
    idempotencyKey: body.idempotencyKey,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Production details are required.');
  }
  return value as Record<string, unknown>;
}

function readText(value: unknown, label: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > maxLength || (!allowEmpty && value.trim().length === 0)) {
    throw new BadRequestException(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const pattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !pattern.test(value) || (!allowZero && /^0(?:\\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} decimal with at most ${precision} decimal places.`);
  }
  return value;
}

function readUnit(value: unknown): string {
  const unit = readText(value, 'Unit code', 16);
  if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/.test(unit)) throw new BadRequestException('Invalid unit code.');
  return unit.toLowerCase();
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isCatalogProduct(value: unknown): value is CatalogProduct {
  if (typeof value !== 'object' || value === null) return false;
  const product = value as Record<string, unknown>;
  return typeof product.id === 'string' &&
    typeof product.name === 'string' &&
    typeof product.base_unit_code === 'string' &&
    Array.isArray(product.conversions) &&
    product.conversions.every((conversion) =>
      typeof conversion === 'object' &&
      conversion !== null &&
      'unitCode' in conversion &&
      typeof conversion.unitCode === 'string' &&
      'toBaseFactor' in conversion &&
      typeof conversion.toBaseFactor === 'string',
    );
}

function normalizeDecimal(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const normalizedFraction = fraction.replace(/0+$/, '');
  return normalizedFraction ? `${whole}.${normalizedFraction}` : whole;
}

function sameDecimal(left: string, right: string): boolean {
  return normalizeDecimal(left) === normalizeDecimal(right);
}

function compareDecimals(left: string, right: string): -1 | 0 | 1 {
  const scale = Math.max(left.split('.')[1]?.length ?? 0, right.split('.')[1]?.length ?? 0);
  const factor = 10n ** BigInt(scale);
  const toInteger = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * factor + BigInt(fraction.padEnd(scale, '0') || '0');
  };
  const leftValue = toInteger(left);
  const rightValue = toInteger(right);
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function amountToCents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function centsToAmount(value: bigint): string {
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}

function hashCompletion(input: CompletionInput): string {
  const canonical = {
    producedQuantity: normalizeDecimal(input.producedQuantity),
    materials: [...input.materials]
      .sort((left, right) => left.productId.localeCompare(right.productId))
      .map((material) => ({
        productId: material.productId,
        quantity: normalizeDecimal(material.quantity),
        unitCode: material.unitCode,
      })),
    laborCostNpr: centsToAmount(amountToCents(input.laborCostNpr)),
    equipmentCostNpr: centsToAmount(amountToCents(input.equipmentCostNpr)),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
