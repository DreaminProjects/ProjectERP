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
  Patch,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { InventoryDatabase } from './inventory.controller';

const ITEM_CATEGORIES = [
  'wardrobe',
  'bed',
  'dining_table',
  'sofa',
  'desk',
  'door',
  'cabinet',
  'other',
] as const;
type ItemCategory = typeof ITEM_CATEGORIES[number];

const MATERIAL_TYPES = [
  'solid_wood',
  'plywood_board',
  'laminate_veneer',
  'fabric_foam',
  'hardware',
  'polish_adhesive',
  'glass_stone',
  'other',
] as const;
type MaterialType = typeof MATERIAL_TYPES[number];

const ORDER_STATUSES = [
  'quoted',
  'confirmed',
  'in_production',
  'finishing',
  'ready',
  'delivered',
  'cancelled',
] as const;
type OrderStatus = typeof ORDER_STATUSES[number];

const REPAIR_TYPES = [
  'customer_repair',
  'warranty_repair',
  'showroom_refurbish',
  'site_adjustment',
] as const;
type RepairType = typeof REPAIR_TYPES[number];

const REPAIR_STATUSES = [
  'received',
  'diagnosing',
  'in_repair',
  'completed',
  'delivered',
  'cancelled',
] as const;
type RepairStatus = typeof REPAIR_STATUSES[number];

const ADJUSTMENT_REASONS = [
  'damage_breakage',
  'customer_return',
  'supplier_return',
  'audit_gain',
  'audit_loss',
  'workshop_scrap',
  'repair_consumption',
] as const;
type AdjustmentReason = typeof ADJUSTMENT_REASONS[number];

interface RequestContext {
  tenantId: string;
  userId: string;
  permissions: string[];
}

interface CatalogProductSummary {
  id: string;
  sku: string;
  name: string;
  category: string;
  base_unit_code: string;
  sale_price_npr: string;
  expected_cost_npr: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}

interface NewCustomerInput {
  name: string;
  phone: string;
  email: string;
}

interface CustomOrderMaterialInput {
  materialType: MaterialType;
  productId: string | null;
  materialName: string;
  unitCode: string;
  requiredQuantity: string;
  estimatedUnitCostNpr: string | null;
  predicted: boolean;
  predictionNote: string;
}

interface PredictedMaterial {
  materialType: MaterialType;
  materialName: string;
  unitCode: string;
  requiredQuantity: string;
  estimatedUnitCostNpr: string | null;
  predicted: true;
  predictionNote: string;
  basis: 'parametric' | 'parametric+historical';
  productId: string | null;
  productSku: string | null;
  productName: string | null;
  availableStock: string;
  shortageQuantity: string;
}

@Controller('inventory')
export class WorkshopController {
  private readonly catalogUrl = process.env.CATALOG_SERVICE_URL;

  constructor(private readonly database: InventoryDatabase) {
    if (!this.catalogUrl) throw new Error('CATALOG_SERVICE_URL is required.');
  }

  // ==================== CUSTOM ORDERS & WORKSHOP ====================

  @Get('custom-orders')
  async listCustomOrders(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT o.id, o.order_number, o.party_id, p.name AS party_name, p.phone AS party_phone,
              o.title, o.item_category, o.quantity, o.length_ft::text, o.width_ft::text, o.height_ft::text,
              o.material_types, o.specifications, o.assigned_to, o.status, o.warehouse_code,
              o.quoted_price_npr::text, o.deposit_npr::text,
              (o.quoted_price_npr - o.deposit_npr)::numeric(12, 2)::text AS balance_npr,
              o.estimated_material_cost_npr::text, o.due_date::text, o.notes, o.created_at, o.updated_at,
              count(m.id)::int AS material_count,
              COALESCE(sum(CASE
                WHEN m.product_id IS NOT NULL AND GREATEST(0, m.required_quantity - m.issued_quantity) > COALESCE(sb.quantity, 0)
                THEN 1 ELSE 0
              END), 0)::int AS shortage_count
       FROM custom_orders o
       JOIN account_parties p ON p.tenant_id = o.tenant_id AND p.id = o.party_id
       LEFT JOIN custom_order_materials m ON m.tenant_id = o.tenant_id AND m.order_id = o.id
       LEFT JOIN stock_balances sb ON sb.tenant_id = o.tenant_id AND sb.product_id = m.product_id AND sb.warehouse_code = o.warehouse_code
       WHERE o.tenant_id = $1
       GROUP BY o.id, p.name, p.phone
       ORDER BY o.created_at DESC
       LIMIT 200`,
      [context.tenantId],
    );
    return { orders: result.rows };
  }

  @Get('custom-orders/material-forecast')
  async materialForecast(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT m.material_type,
              COALESCE(m.product_id::text, '') AS product_id,
              m.material_name,
              m.unit_code,
              o.warehouse_code,
              sum(m.required_quantity)::numeric(18, 4)::text AS total_required,
              sum(m.issued_quantity)::numeric(18, 4)::text AS total_issued,
              sum(GREATEST(0, m.required_quantity - m.issued_quantity))::numeric(18, 4)::text AS remaining_needed,
              COALESCE(max(sb.quantity), 0)::numeric(18, 4)::text AS available_stock,
              GREATEST(0, sum(GREATEST(0, m.required_quantity - m.issued_quantity)) - COALESCE(max(sb.quantity), 0))::numeric(18, 4)::text AS shortage_quantity,
              count(DISTINCT o.id)::int AS order_count
       FROM custom_order_materials m
       JOIN custom_orders o ON o.tenant_id = m.tenant_id AND o.id = m.order_id
       LEFT JOIN stock_balances sb ON sb.tenant_id = o.tenant_id AND sb.product_id = m.product_id AND sb.warehouse_code = o.warehouse_code
       WHERE m.tenant_id = $1
         AND o.status IN ('quoted', 'confirmed', 'in_production', 'finishing')
       GROUP BY m.material_type, m.product_id, m.material_name, m.unit_code, o.warehouse_code
       HAVING sum(GREATEST(0, m.required_quantity - m.issued_quantity)) > 0
       ORDER BY
         GREATEST(
           0,
           sum(GREATEST(0, m.required_quantity - m.issued_quantity)) - COALESCE(max(sb.quantity), 0)
         ) DESC,
         sum(GREATEST(0, m.required_quantity - m.issued_quantity)) DESC`,
      [context.tenantId],
    );
    return { forecast: result.rows };
  }

  @Post('custom-orders/predict-materials')
  async predictMaterials(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const input = parsePredictionInput(body);

    const [catalogProducts, balanceRows, historicalRows] = await Promise.all([
      this.listCatalogProducts(context),
      this.database.query(
        `SELECT product_id::text, quantity::text, average_unit_cost_npr::text
         FROM stock_balances
         WHERE tenant_id = $1 AND warehouse_code = $2`,
        [context.tenantId, input.warehouseCode],
      ),
      this.database.query(
        `SELECT m.material_type, m.material_name, m.unit_code,
                avg(m.required_quantity / NULLIF(o.quantity, 0))::numeric(18, 4)::text AS avg_per_unit,
                avg(m.estimated_unit_cost_npr)::numeric(12, 2)::text AS avg_cost,
                count(*)::int AS sample_count
         FROM custom_order_materials m
         JOIN custom_orders o ON o.tenant_id = m.tenant_id AND o.id = m.order_id
         WHERE o.tenant_id = $1 AND o.item_category = $2 AND o.status <> 'cancelled'
         GROUP BY m.material_type, m.material_name, m.unit_code
         ORDER BY sample_count DESC
         LIMIT 20`,
        [context.tenantId, input.itemCategory],
      ),
    ]);

    const balanceMap = new Map<string, { quantity: string; averageCost: string }>();
    for (const row of balanceRows.rows as { product_id: string; quantity: string; average_unit_cost_npr: string }[]) {
      balanceMap.set(row.product_id, { quantity: row.quantity, averageCost: row.average_unit_cost_npr });
    }

    const baseEstimates = buildParametricMaterials(input);
    const historicalMap = new Map<string, { avgPerUnit: string; avgCost: string; samples: number }>();
    for (const row of historicalRows.rows as {
      material_type: string;
      material_name: string;
      unit_code: string;
      avg_per_unit: string;
      avg_cost: string;
      sample_count: number;
    }[]) {
      historicalMap.set(`${row.material_type}:${row.unit_code.toLowerCase()}`, {
        avgPerUnit: row.avg_per_unit,
        avgCost: row.avg_cost,
        samples: row.sample_count,
      });
    }

    const predictions: PredictedMaterial[] = baseEstimates.map((estimate) => {
      const history = historicalMap.get(`${estimate.materialType}:${estimate.unitCode.toLowerCase()}`);
      let qty = estimate.quantity;
      let basis: 'parametric' | 'parametric+historical' = 'parametric';
      let note = estimate.note;

      if (history && history.samples >= 2) {
        const histQty = Number(history.avgPerUnit) * input.quantity * (1 + input.wastagePercent / 100);
        qty = (estimate.quantity * 0.65 + histQty * 0.35);
        basis = 'parametric+historical';
        note = `${estimate.note} · Blended with ${history.samples} past ${input.itemCategory.replace('_', ' ')} order(s)`;
      }

      const roundedQty = Math.max(0.25, Math.ceil(qty * 4) / 4);
      const matchedProduct = matchCatalogProduct(catalogProducts, estimate.materialType, estimate.keywords);
      const stockInfo = matchedProduct ? balanceMap.get(matchedProduct.id) : undefined;
      const available = Number(stockInfo?.quantity ?? '0');
      const shortage = Math.max(0, roundedQty - available);
      const catalogCost = Number(matchedProduct?.expected_cost_npr ?? '0');
      const costNpr = matchedProduct
        ? (Number(stockInfo?.averageCost ?? '0') > 0
          ? Number(stockInfo!.averageCost)
          : catalogCost > 0 ? catalogCost : null)
        : (history && Number(history.avgCost) > 0 ? Number(history.avgCost) : null);

      return {
        materialType: estimate.materialType,
        materialName: matchedProduct ? matchedProduct.name : estimate.materialName,
        unitCode: matchedProduct ? matchedProduct.base_unit_code : estimate.unitCode,
        requiredQuantity: roundedQty.toFixed(2),
        estimatedUnitCostNpr: costNpr === null ? null : costNpr.toFixed(2),
        predicted: true,
        predictionNote: note.slice(0, 240),
        basis,
        productId: matchedProduct?.id ?? null,
        productSku: matchedProduct?.sku ?? null,
        productName: matchedProduct?.name ?? null,
        availableStock: available.toFixed(4),
        shortageQuantity: shortage.toFixed(4),
      };
    });

    const pricedPredictions = predictions.filter((item) => item.estimatedUnitCostNpr !== null);
    const estimatedTotalCostNpr = pricedPredictions
      .reduce((sum, item) => sum + Number(item.requiredQuantity) * Number(item.estimatedUnitCostNpr), 0)
      .toFixed(2);

    return {
      predictions,
      estimatedTotalCostNpr,
      unpricedMaterials: predictions.length - pricedPredictions.length,
      historicalSamplesUsed: historicalRows.rowCount ?? 0,
    };
  }

  @Get('custom-orders/:orderId')
  async getCustomOrder(
    @Param('orderId') orderId: string,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    if (!isUuid(orderId)) throw new BadRequestException('Order ID must be a UUID.');
    const order = await this.fetchCustomOrderById(orderId, context.tenantId);
    if (!order) throw new NotFoundException('Custom order not found in this workspace.');
    return { order };
  }

  @Post('custom-orders')
  async createCustomOrder(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseCustomOrder(body);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:custom-order:${input.idempotencyKey}`,
      ]);
      const duplicate = await client.query(
        'SELECT id FROM custom_orders WHERE tenant_id = $1 AND idempotency_key = $2',
        [context.tenantId, input.idempotencyKey],
      );
      if (duplicate.rowCount === 1) {
        await client.query('COMMIT');
        return {
          order: await this.fetchCustomOrderById(duplicate.rows[0].id as string, context.tenantId),
          duplicate: true,
        };
      }

      const partyId = await resolveOrCreateCustomer(client, context, input.partyId, input.newCustomer);
      const orderId = randomUUID();
      const orderNumber = input.orderNumber || `CO-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${orderId.slice(0, 4).toUpperCase()}`;
      const estimatedMaterialCost = input.materials
        .reduce((sum, item) => sum + Number(item.requiredQuantity) * Number(item.estimatedUnitCostNpr ?? 0), 0)
        .toFixed(2);

      await client.query(
        `INSERT INTO custom_orders (
           id, tenant_id, party_id, order_number, title, item_category, quantity,
           length_ft, width_ft, height_ft, material_types, specifications, assigned_to,
           status, warehouse_code, quoted_price_npr, deposit_npr, estimated_material_cost_npr,
           due_date, notes, idempotency_key, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17, $18, $19::date, $20, $21, $22)`,
        [
          orderId,
          context.tenantId,
          partyId,
          orderNumber,
          input.title,
          input.itemCategory,
          input.quantity,
          input.lengthFt,
          input.widthFt,
          input.heightFt,
          JSON.stringify(input.materialTypes),
          input.specifications,
          input.assignedTo,
          input.status,
          input.warehouseCode,
          input.quotedPriceNpr,
          input.depositNpr,
          estimatedMaterialCost,
          input.dueDate,
          input.notes,
          input.idempotencyKey,
          context.userId,
        ],
      );

      for (const material of input.materials) {
        await client.query(
          `INSERT INTO custom_order_materials (
             id, tenant_id, order_id, material_type, product_id, material_name,
             unit_code, required_quantity, estimated_unit_cost_npr, predicted, prediction_note
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            randomUUID(),
            context.tenantId,
            orderId,
            material.materialType,
            material.productId,
            material.materialName,
            material.unitCode,
            material.requiredQuantity,
            material.estimatedUnitCostNpr,
            material.predicted,
            material.predictionNote,
          ],
        );
      }

      await client.query('COMMIT');
      return { order: await this.fetchCustomOrderById(orderId, context.tenantId), duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back custom order:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  @Patch('custom-orders/:orderId')
  async updateCustomOrder(
    @Param('orderId') orderId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    if (!isUuid(orderId)) throw new BadRequestException('Order ID must be a UUID.');
    const patch = parseCustomOrderPatch(body);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        `SELECT id, quoted_price_npr::text, deposit_npr::text, status
         FROM custom_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [context.tenantId, orderId],
      );
      if (existing.rowCount !== 1) throw new NotFoundException('Custom order not found in this workspace.');

      const nextQuoted = patch.quotedPriceNpr ?? (existing.rows[0].quoted_price_npr as string);
      const nextDeposit = patch.depositNpr ?? (existing.rows[0].deposit_npr as string);
      if (Number(nextDeposit) > Number(nextQuoted)) {
        throw new BadRequestException('Deposit cannot exceed the quoted order price.');
      }

      await client.query(
        `UPDATE custom_orders
         SET status = COALESCE($3, status),
             assigned_to = COALESCE($4, assigned_to),
             due_date = COALESCE($5::date, due_date),
             quoted_price_npr = $6,
             deposit_npr = $7,
             specifications = COALESCE($8, specifications),
             notes = COALESCE($9, notes),
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [
          context.tenantId,
          orderId,
          patch.status,
          patch.assignedTo,
          patch.dueDate,
          nextQuoted,
          nextDeposit,
          patch.specifications,
          patch.notes,
        ],
      );

      if (patch.materials !== undefined) {
        await client.query(
          'DELETE FROM custom_order_materials WHERE tenant_id = $1 AND order_id = $2 AND issued_quantity = 0',
          [context.tenantId, orderId],
        );
        for (const material of patch.materials) {
          await client.query(
            `INSERT INTO custom_order_materials (
               id, tenant_id, order_id, material_type, product_id, material_name,
               unit_code, required_quantity, estimated_unit_cost_npr, predicted, prediction_note
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              randomUUID(),
              context.tenantId,
              orderId,
              material.materialType,
              material.productId,
              material.materialName,
              material.unitCode,
              material.requiredQuantity,
              material.estimatedUnitCostNpr,
              material.predicted,
              material.predictionNote,
            ],
          );
        }
        await client.query(
          `UPDATE custom_orders
           SET estimated_material_cost_npr = COALESCE((
             SELECT sum(required_quantity * COALESCE(estimated_unit_cost_npr, 0))::numeric(12, 2)
             FROM custom_order_materials WHERE tenant_id = $1 AND order_id = $2
           ), 0), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [context.tenantId, orderId],
        );
      }

      await client.query('COMMIT');
      return { order: await this.fetchCustomOrderById(orderId, context.tenantId) };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back custom order update:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  // ==================== REPAIRS & SERVICE JOBS ====================

  @Get('repairs')
  async listRepairs(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT r.id, r.job_number, r.party_id, COALESCE(p.name, 'In-house / Showroom') AS party_name,
              COALESCE(p.phone, '') AS party_phone, r.product_id, r.item_name, r.issue_description,
              r.repair_type, r.status, r.assigned_to, r.warehouse_code,
              r.labor_charge_npr::text, r.parts_charge_npr::text, r.total_charge_npr::text, r.paid_npr::text,
              (r.total_charge_npr - r.paid_npr)::numeric(12, 2)::text AS balance_npr,
              r.due_date::text, r.resolution_notes, r.created_at, r.updated_at,
              count(rp.id)::int AS part_count
       FROM repair_orders r
       LEFT JOIN account_parties p ON p.tenant_id = r.tenant_id AND p.id = r.party_id
       LEFT JOIN repair_order_parts rp ON rp.tenant_id = r.tenant_id AND rp.repair_id = r.id
       WHERE r.tenant_id = $1
       GROUP BY r.id, p.name, p.phone
       ORDER BY r.created_at DESC
       LIMIT 200`,
      [context.tenantId],
    );
    return { repairs: result.rows };
  }

  @Get('repairs/:repairId')
  async getRepair(
    @Param('repairId') repairId: string,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    if (!isUuid(repairId)) throw new BadRequestException('Repair ID must be a UUID.');
    const repair = await this.fetchRepairById(repairId, context.tenantId);
    if (!repair) throw new NotFoundException('Repair job not found in this workspace.');
    return { repair };
  }

  @Post('repairs')
  async createRepair(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseRepairOrder(body);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:repair:${input.idempotencyKey}`,
      ]);
      const duplicate = await client.query(
        'SELECT id FROM repair_orders WHERE tenant_id = $1 AND idempotency_key = $2',
        [context.tenantId, input.idempotencyKey],
      );
      if (duplicate.rowCount === 1) {
        await client.query('COMMIT');
        return {
          repair: await this.fetchRepairById(duplicate.rows[0].id as string, context.tenantId),
          duplicate: true,
        };
      }

      const partyId = input.partyId || input.newCustomer
        ? await resolveOrCreateCustomer(client, context, input.partyId, input.newCustomer)
        : null;

      const repairId = randomUUID();
      const jobNumber = input.jobNumber || `REP-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${repairId.slice(0, 4).toUpperCase()}`;
      const partsCharge = input.parts
        .reduce((sum, part) => sum + Number(part.quantity) * Number(part.unitCostNpr), 0)
        .toFixed(2);
      const totalCharge = (Number(input.laborChargeNpr) + Number(partsCharge)).toFixed(2);
      if (Number(input.paidNpr) > Number(totalCharge)) {
        throw new BadRequestException('Amount paid cannot exceed the total repair charge.');
      }

      await client.query(
        `INSERT INTO repair_orders (
           id, tenant_id, job_number, party_id, product_id, item_name, issue_description,
           repair_type, status, assigned_to, warehouse_code,
           labor_charge_npr, parts_charge_npr, total_charge_npr, paid_npr,
           due_date, resolution_notes, idempotency_key, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::date, $17, $18, $19)`,
        [
          repairId,
          context.tenantId,
          jobNumber,
          partyId,
          input.productId,
          input.itemName,
          input.issueDescription,
          input.repairType,
          input.status,
          input.assignedTo,
          input.warehouseCode,
          input.laborChargeNpr,
          partsCharge,
          totalCharge,
          input.paidNpr,
          input.dueDate,
          input.resolutionNotes,
          input.idempotencyKey,
          context.userId,
        ],
      );

      for (const part of input.parts) {
        let issuedFromStock = false;
        if (input.deductPartsFromStock && part.productId) {
          const catalogProduct = await this.getCatalogProduct(part.productId, context);
          const conversion = catalogProduct.conversions.find(
            (unit) => unit.unitCode.toLowerCase() === part.unitCode.toLowerCase(),
          );
          const factor = conversion?.toBaseFactor ?? '1';
          const baseQtyRes = await client.query(
            'SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_qty',
            [part.quantity, factor],
          );
          await this.applyStockDelta(client, {
            tenantId: context.tenantId,
            userId: context.userId,
            productId: part.productId,
            warehouseCode: input.warehouseCode,
            incoming: false,
            baseQuantity: baseQtyRes.rows[0].base_qty as string,
            unitCode: part.unitCode,
            incomingBaseCostNpr: '0',
            sourceReference: `REPAIR:${jobNumber}`,
            adjustmentReason: 'repair_consumption',
            notes: `Spare part used in repair ${jobNumber}: ${part.partName}`,
            recordAdjustmentLog: true,
          });
          issuedFromStock = true;
        }
        await client.query(
          `INSERT INTO repair_order_parts (
             id, tenant_id, repair_id, product_id, part_name, quantity, unit_code, unit_cost_npr, issued_from_stock
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            randomUUID(),
            context.tenantId,
            repairId,
            part.productId,
            part.partName,
            part.quantity,
            part.unitCode,
            part.unitCostNpr,
            issuedFromStock,
          ],
        );
      }

      await client.query('COMMIT');
      return { repair: await this.fetchRepairById(repairId, context.tenantId), duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back repair creation:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  @Patch('repairs/:repairId')
  async updateRepair(
    @Param('repairId') repairId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    if (!isUuid(repairId)) throw new BadRequestException('Repair ID must be a UUID.');
    const patch = parseRepairPatch(body);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        `SELECT id, job_number, warehouse_code, labor_charge_npr::text, parts_charge_npr::text,
                total_charge_npr::text, paid_npr::text
         FROM repair_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [context.tenantId, repairId],
      );
      if (existing.rowCount !== 1) throw new NotFoundException('Repair job not found.');
      const current = existing.rows[0] as {
        job_number: string;
        warehouse_code: string;
        labor_charge_npr: string;
        parts_charge_npr: string;
        paid_npr: string;
      };

      let addedPartsCharge = 0;
      if (patch.addParts && patch.addParts.length > 0) {
        for (const part of patch.addParts) {
          let issuedFromStock = false;
          if (patch.deductPartsFromStock && part.productId) {
            const catalogProduct = await this.getCatalogProduct(part.productId, context);
            const conversion = catalogProduct.conversions.find(
              (unit) => unit.unitCode.toLowerCase() === part.unitCode.toLowerCase(),
            );
            const factor = conversion?.toBaseFactor ?? '1';
            const baseQtyRes = await client.query(
              'SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_qty',
              [part.quantity, factor],
            );
            await this.applyStockDelta(client, {
              tenantId: context.tenantId,
              userId: context.userId,
              productId: part.productId,
              warehouseCode: current.warehouse_code,
              incoming: false,
              baseQuantity: baseQtyRes.rows[0].base_qty as string,
              unitCode: part.unitCode,
              incomingBaseCostNpr: '0',
              sourceReference: `REPAIR:${current.job_number}`,
              adjustmentReason: 'repair_consumption',
              notes: `Spare part used in repair ${current.job_number}: ${part.partName}`,
              recordAdjustmentLog: true,
            });
            issuedFromStock = true;
          }
          await client.query(
            `INSERT INTO repair_order_parts (
               id, tenant_id, repair_id, product_id, part_name, quantity, unit_code, unit_cost_npr, issued_from_stock
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              randomUUID(),
              context.tenantId,
              repairId,
              part.productId,
              part.partName,
              part.quantity,
              part.unitCode,
              part.unitCostNpr,
              issuedFromStock,
            ],
          );
          addedPartsCharge += Number(part.quantity) * Number(part.unitCostNpr);
        }
      }

      const nextLabor = patch.laborChargeNpr ?? current.labor_charge_npr;
      const nextParts = (Number(current.parts_charge_npr) + addedPartsCharge).toFixed(2);
      const nextTotal = (Number(nextLabor) + Number(nextParts)).toFixed(2);
      const nextPaid = patch.paidNpr ?? current.paid_npr;
      if (Number(nextPaid) > Number(nextTotal)) {
        throw new BadRequestException('Paid amount cannot exceed total repair charge.');
      }

      await client.query(
        `UPDATE repair_orders
         SET status = COALESCE($3, status),
             assigned_to = COALESCE($4, assigned_to),
             due_date = COALESCE($5::date, due_date),
             resolution_notes = COALESCE($6, resolution_notes),
             labor_charge_npr = $7,
             parts_charge_npr = $8,
             total_charge_npr = $9,
             paid_npr = $10,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [
          context.tenantId,
          repairId,
          patch.status,
          patch.assignedTo,
          patch.dueDate,
          patch.resolutionNotes,
          nextLabor,
          nextParts,
          nextTotal,
          nextPaid,
        ],
      );

      await client.query('COMMIT');
      return { repair: await this.fetchRepairById(repairId, context.tenantId) };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back repair update:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  // ==================== STOCK ADJUSTMENTS & RETURNS ====================

  @Get('adjustments')
  async listAdjustments(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, undefined, permissionsHeader, 'inventory:read');
    const result = await this.database.query(
      `SELECT l.id, l.movement_id, l.product_id, l.party_id, COALESCE(p.name, '') AS party_name,
              l.transaction_id, l.adjustment_reason, l.warehouse_code,
              l.quantity_delta::text, l.unit_code, l.cost_impact_npr::text,
              l.settlement_amount_npr::text, l.notes, l.created_at
       FROM stock_adjustment_logs l
       LEFT JOIN account_parties p ON p.tenant_id = l.tenant_id AND p.id = l.party_id
       WHERE l.tenant_id = $1
       ORDER BY l.created_at DESC
       LIMIT 250`,
      [context.tenantId],
    );
    return { adjustments: result.rows };
  }

  @Post('adjustments')
  async createAdjustment(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const context = getContext(tenantIdHeader, userIdHeader, permissionsHeader, 'inventory:write');
    const input = parseAdjustmentInput(body);
    const catalogProduct = await this.getCatalogProduct(input.productId, context);
    const conversion = catalogProduct.conversions.find(
      (unit) => unit.unitCode.toLowerCase() === input.unitCode.toLowerCase(),
    );
    if (!conversion) throw new BadRequestException('The selected unit is not configured for this product.');

    const incoming = input.reason === 'customer_return' || input.reason === 'audit_gain';
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `${context.tenantId}:adj:${input.idempotencyKey}`,
      ]);
      const existingMovement = await client.query(
        'SELECT id FROM stock_movements WHERE tenant_id = $1 AND idempotency_key = $2',
        [context.tenantId, input.idempotencyKey],
      );
      if (existingMovement.rowCount === 1) {
        const existingLog = await client.query(
          `SELECT id, movement_id, product_id, party_id, adjustment_reason, warehouse_code,
                  quantity_delta::text, unit_code, cost_impact_npr::text, settlement_amount_npr::text, notes, created_at
           FROM stock_adjustment_logs WHERE tenant_id = $1 AND movement_id = $2`,
          [context.tenantId, existingMovement.rows[0].id],
        );
        await client.query('COMMIT');
        return { adjustment: existingLog.rows[0] ?? null, duplicate: true };
      }

      const baseQtyRes = await client.query(
        'SELECT ($1::numeric * $2::numeric)::numeric(18, 4)::text AS base_quantity',
        [input.quantity, conversion.toBaseFactor],
      );
      const baseQuantity = baseQtyRes.rows[0].base_quantity as string;
      if (/^0(?:\.0+)?$/.test(baseQuantity)) {
        throw new BadRequestException('The converted quantity is too small to store.');
      }

      const baseCost = incoming
        ? (await client.query(
            'SELECT round($1::numeric / $2::numeric, 6)::text AS base_cost',
            [input.unitCostNpr, conversion.toBaseFactor],
          )).rows[0].base_cost as string
        : '0';

      let resolvedPartyId: string | null = null;
      if (input.partyId) {
        const expectedType = input.reason === 'customer_return' ? 'customer' : input.reason === 'supplier_return' ? 'supplier' : null;
        if (!expectedType) {
          throw new BadRequestException('Party link is only valid for customer or supplier returns.');
        }
        const partyRes = await client.query(
          `SELECT id FROM account_parties
           WHERE tenant_id = $1 AND id = $2 AND party_type = $3 AND active = true FOR UPDATE`,
          [context.tenantId, input.partyId, expectedType],
        );
        if (partyRes.rowCount !== 1) {
          throw new NotFoundException(`Active ${expectedType} account not found in this workspace.`);
        }
        resolvedPartyId = input.partyId;
      }

      const adjustment = await this.applyStockDelta(client, {
        tenantId: context.tenantId,
        userId: context.userId,
        productId: input.productId,
        warehouseCode: input.warehouseCode,
        incoming,
        baseQuantity,
        unitCode: input.unitCode,
        incomingBaseCostNpr: baseCost,
        sourceReference: input.reference || input.reason.toUpperCase(),
        adjustmentReason: input.reason,
        partyId: resolvedPartyId,
        settlementAmountNpr: input.creditAdjustmentNpr,
        notes: input.notes,
        idempotencyKey: input.idempotencyKey,
        recordAdjustmentLog: true,
      });

      if (resolvedPartyId && Number(input.creditAdjustmentNpr) > 0) {
        await client.query(
          `UPDATE account_parties
           SET balance_npr = GREATEST(0, balance_npr - $3::numeric), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [context.tenantId, resolvedPartyId, input.creditAdjustmentNpr],
        );
      }

      await client.query('COMMIT');
      return { adjustment, duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back stock adjustment:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  // ==================== HELPERS ====================

  private async fetchCustomOrderById(orderId: string, tenantId: string) {
    const orderResult = await this.database.query(
      `SELECT o.id, o.order_number, o.party_id, p.name AS party_name, p.phone AS party_phone,
              o.title, o.item_category, o.quantity, o.length_ft::text, o.width_ft::text, o.height_ft::text,
              o.material_types, o.specifications, o.assigned_to, o.status, o.warehouse_code,
              o.quoted_price_npr::text, o.deposit_npr::text,
              (o.quoted_price_npr - o.deposit_npr)::numeric(12, 2)::text AS balance_npr,
              o.estimated_material_cost_npr::text, o.due_date::text, o.notes, o.created_at, o.updated_at
       FROM custom_orders o
       JOIN account_parties p ON p.tenant_id = o.tenant_id AND p.id = o.party_id
       WHERE o.tenant_id = $1 AND o.id = $2`,
      [tenantId, orderId],
    );
    if (orderResult.rowCount !== 1) return null;
    const warehouseCode = orderResult.rows[0].warehouse_code as string;
    const materialsResult = await this.database.query(
      `SELECT m.id, m.material_type, m.product_id, m.material_name, m.unit_code,
              m.required_quantity::text, m.issued_quantity::text,
              GREATEST(0, m.required_quantity - m.issued_quantity)::numeric(18, 4)::text AS remaining_quantity,
              m.estimated_unit_cost_npr::text, m.predicted, m.prediction_note,
              COALESCE(sb.quantity, 0)::numeric(18, 4)::text AS available_stock,
              CASE
                WHEN m.product_id IS NULL THEN '0.0000'
                ELSE GREATEST(0, GREATEST(0, m.required_quantity - m.issued_quantity) - COALESCE(sb.quantity, 0))::numeric(18, 4)::text
              END AS shortage_quantity
       FROM custom_order_materials m
       LEFT JOIN stock_balances sb ON sb.tenant_id = m.tenant_id AND sb.product_id = m.product_id AND sb.warehouse_code = $3
       WHERE m.tenant_id = $1 AND m.order_id = $2
       ORDER BY m.created_at, m.id`,
      [tenantId, orderId, warehouseCode],
    );
    return {
      ...orderResult.rows[0],
      materials: materialsResult.rows,
    };
  }

  private async fetchRepairById(repairId: string, tenantId: string) {
    const repairResult = await this.database.query(
      `SELECT r.id, r.job_number, r.party_id, COALESCE(p.name, 'In-house / Showroom') AS party_name,
              COALESCE(p.phone, '') AS party_phone, r.product_id, r.item_name, r.issue_description,
              r.repair_type, r.status, r.assigned_to, r.warehouse_code,
              r.labor_charge_npr::text, r.parts_charge_npr::text, r.total_charge_npr::text, r.paid_npr::text,
              (r.total_charge_npr - r.paid_npr)::numeric(12, 2)::text AS balance_npr,
              r.due_date::text, r.resolution_notes, r.created_at, r.updated_at
       FROM repair_orders r
       LEFT JOIN account_parties p ON p.tenant_id = r.tenant_id AND p.id = r.party_id
       WHERE r.tenant_id = $1 AND r.id = $2`,
      [tenantId, repairId],
    );
    if (repairResult.rowCount !== 1) return null;
    const partsResult = await this.database.query(
      `SELECT id, product_id, part_name, quantity::text, unit_code, unit_cost_npr::text, issued_from_stock
       FROM repair_order_parts
       WHERE tenant_id = $1 AND repair_id = $2
       ORDER BY created_at, id`,
      [tenantId, repairId],
    );
    return {
      ...repairResult.rows[0],
      parts: partsResult.rows,
    };
  }

  private async applyStockDelta(
    client: PoolClient,
    params: {
      tenantId: string;
      userId: string;
      productId: string;
      warehouseCode: string;
      incoming: boolean;
      baseQuantity: string;
      unitCode: string;
      incomingBaseCostNpr: string;
      sourceReference: string;
      adjustmentReason: AdjustmentReason;
      partyId?: string | null;
      settlementAmountNpr?: string;
      notes: string;
      idempotencyKey?: string;
      recordAdjustmentLog: boolean;
    },
  ) {
    await client.query(
      `INSERT INTO stock_balances (tenant_id, product_id, warehouse_code)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, product_id, warehouse_code) DO NOTHING`,
      [params.tenantId, params.productId, params.warehouseCode],
    );
    const balanceResult = await client.query(
      `SELECT quantity::text, inventory_value_npr::text, average_unit_cost_npr::text
       FROM stock_balances
       WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3
       FOR UPDATE`,
      [params.tenantId, params.productId, params.warehouseCode],
    );
    const balance = balanceResult.rows[0] as {
      quantity: string;
      inventory_value_npr: string;
      average_unit_cost_npr: string;
    };

    if (!params.incoming) {
      const enough = await client.query(
        'SELECT $1::numeric >= $2::numeric AS enough',
        [balance.quantity, params.baseQuantity],
      );
      if (!enough.rows[0].enough) {
        throw new BadRequestException('Insufficient stock in the selected warehouse for this adjustment or issue.');
      }
    }

    const effectiveCost = params.incoming
      ? (Number(params.incomingBaseCostNpr) > 0 ? params.incomingBaseCostNpr : balance.average_unit_cost_npr)
      : balance.average_unit_cost_npr;

    const deltaResult = await client.query(
      `SELECT CASE WHEN $1::boolean THEN $2::numeric ELSE -$2::numeric END::numeric(18, 4)::text AS delta,
              CASE WHEN $1::boolean
                THEN round($3::numeric + $2::numeric * $4::numeric, 2)
                ELSE greatest(0, round($3::numeric - $2::numeric * $5::numeric, 2))
              END::numeric(18, 2)::text AS new_value,
              round($2::numeric * $4::numeric, 2)::numeric(12, 2)::text AS cost_impact`,
      [params.incoming, params.baseQuantity, balance.inventory_value_npr, effectiveCost, balance.average_unit_cost_npr],
    );
    const { delta, new_value: newValue, cost_impact: costImpact } = deltaResult.rows[0] as {
      delta: string;
      new_value: string;
      cost_impact: string;
    };
    const newQuantity = (await client.query(
      'SELECT ($1::numeric + $2::numeric)::numeric(18, 4)::text AS quantity',
      [balance.quantity, delta],
    )).rows[0].quantity as string;
    const newAverage = (await client.query(
      `SELECT CASE WHEN $1::numeric = 0 THEN 0
                   ELSE round($2::numeric / $1::numeric, 6)
              END::numeric(18, 6)::text AS average_cost`,
      [newQuantity, newValue],
    )).rows[0].average_cost as string;

    await client.query(
      `UPDATE stock_balances
       SET quantity = $4, inventory_value_npr = $5, average_unit_cost_npr = $6, updated_at = now()
       WHERE tenant_id = $1 AND product_id = $2 AND warehouse_code = $3`,
      [params.tenantId, params.productId, params.warehouseCode, newQuantity, newValue, newAverage],
    );

    const movementId = randomUUID();
    await client.query(
      `INSERT INTO stock_movements (
         id, tenant_id, product_id, user_id, warehouse_code, movement_type,
         quantity_delta, unit_code, unit_cost_npr, source_reference, idempotency_key
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        movementId,
        params.tenantId,
        params.productId,
        params.userId,
        params.warehouseCode,
        params.incoming ? 'adjustment_in' : 'adjustment_out',
        delta,
        params.unitCode,
        effectiveCost,
        params.sourceReference.slice(0, 120),
        params.idempotencyKey ?? randomUUID(),
      ],
    );

    if (!params.recordAdjustmentLog) return null;

    const logResult = await client.query(
      `INSERT INTO stock_adjustment_logs (
         id, tenant_id, movement_id, product_id, party_id, adjustment_reason,
         warehouse_code, quantity_delta, unit_code, cost_impact_npr, settlement_amount_npr, notes, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, movement_id, product_id, party_id, adjustment_reason, warehouse_code,
                 quantity_delta::text, unit_code, cost_impact_npr::text, settlement_amount_npr::text, notes, created_at`,
      [
        randomUUID(),
        params.tenantId,
        movementId,
        params.productId,
        params.partyId ?? null,
        params.adjustmentReason,
        params.warehouseCode,
        delta,
        params.unitCode,
        costImpact,
        params.settlementAmountNpr ?? '0.00',
        params.notes,
        params.userId,
      ],
    );
    return logResult.rows[0];
  }

  private async listCatalogProducts(context: RequestContext): Promise<CatalogProductSummary[]> {
    try {
      const response = await fetch(`${this.catalogUrl}/catalog/products`, {
        headers: {
          'x-tenant-id': context.tenantId,
          'x-user-id': context.userId,
          'x-user-permissions': JSON.stringify(context.permissions),
        },
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException('The product catalog could not be reached for material prediction.');
      }
      const data: unknown = await response.json();
      if (typeof data !== 'object' || data === null || !('products' in data) || !Array.isArray(data.products)) {
        throw new BadGatewayException('The product catalog returned an invalid product list.');
      }
      if (!data.products.every(isCatalogProductSummary)) {
        throw new BadGatewayException('The product catalog returned invalid product data.');
      }
      return data.products;
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('The product catalog is unavailable for material prediction.');
    }
  }

  private async getCatalogProduct(productId: string, context: RequestContext): Promise<CatalogProductSummary> {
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
      if (typeof product !== 'object' || product === null || !('id' in product) || product.id !== productId) {
        throw new BadGatewayException('The product catalog returned an invalid product.');
      }
      return product as CatalogProductSummary;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ServiceUnavailableException || error instanceof BadGatewayException) {
        throw error;
      }
      throw new ServiceUnavailableException('The product catalog is unavailable.');
    }
  }
}

async function resolveOrCreateCustomer(
  client: PoolClient,
  context: RequestContext,
  partyId: string | undefined,
  newCustomer: NewCustomerInput | undefined,
): Promise<string> {
  if (partyId) {
    const existing = await client.query(
      `SELECT id FROM account_parties
       WHERE tenant_id = $1 AND id = $2 AND party_type = 'customer' AND active = true FOR SHARE`,
      [context.tenantId, partyId],
    );
    if (existing.rowCount !== 1) throw new NotFoundException('Active customer account not found in this workspace.');
    return partyId;
  }
  if (!newCustomer) throw new BadRequestException('Select an existing customer or provide new customer details.');
  const createdId = randomUUID();
  await client.query(
    `INSERT INTO account_parties (id, tenant_id, party_type, name, phone, email, created_by)
     VALUES ($1, $2, 'customer', $3, $4, $5, $6)`,
    [createdId, context.tenantId, newCustomer.name, newCustomer.phone, newCustomer.email, context.userId],
  );
  return createdId;
}

// ==================== PARAMETRIC PREDICTION ENGINE ====================

interface ParametricEstimate {
  materialType: MaterialType;
  materialName: string;
  unitCode: string;
  quantity: number;
  keywords: string[];
  note: string;
}

function buildParametricMaterials(input: {
  itemCategory: ItemCategory;
  lengthFt: number;
  widthFt: number;
  heightFt: number;
  quantity: number;
  materialTypes: MaterialType[];
  wastagePercent: number;
}): ParametricEstimate[] {
  const { itemCategory, lengthFt, widthFt, heightFt, quantity, materialTypes, wastagePercent } = input;
  const wasteFactor = 1 + wastagePercent / 100;
  const surfaceSqFt = 2 * (lengthFt * heightFt + widthFt * heightFt + lengthFt * widthFt);
  const sheetAreaSqFt = 32; // standard 8x4 ft plywood/laminate sheet
  const estimates: ParametricEstimate[] = [];
  const activeTypes = materialTypes;

  const hasBoard = activeTypes.includes('plywood_board');
  const hasWood = activeTypes.includes('solid_wood');
  const hasLaminate = activeTypes.includes('laminate_veneer');
  const hasFabric = activeTypes.includes('fabric_foam');
  const hasHardware = activeTypes.includes('hardware');
  const hasPolish = activeTypes.includes('polish_adhesive');
  const hasGlass = activeTypes.includes('glass_stone');

  if (hasBoard) {
    const internalMultiplier = itemCategory === 'wardrobe' || itemCategory === 'cabinet' ? 1.45 : itemCategory === 'bed' ? 1.15 : 1.05;
    const sheets18mm = ((surfaceSqFt * internalMultiplier) / sheetAreaSqFt) * quantity * wasteFactor;
    estimates.push({
      materialType: 'plywood_board',
      materialName: '18mm Commercial Plywood / MDF Sheet (8x4 ft)',
      unitCode: 'sheet',
      quantity: Math.max(1, sheets18mm),
      keywords: ['plywood', 'ply', 'mdf', 'board', '18mm', '18 mm'],
      note: `Estimated from ${surfaceSqFt.toFixed(1)} sq.ft surface + ${wastagePercent}% cutting allowance`,
    });
    if (itemCategory === 'wardrobe' || itemCategory === 'cabinet' || itemCategory === 'desk') {
      const backSheets = ((lengthFt * heightFt) / sheetAreaSqFt) * quantity * wasteFactor;
      estimates.push({
        materialType: 'plywood_board',
        materialName: '6mm Backing Plywood Sheet (8x4 ft)',
        unitCode: 'sheet',
        quantity: Math.max(1, backSheets),
        keywords: ['6mm', 'backing', 'plywood'],
        note: `Back panel estimate for ${lengthFt}x${heightFt} ft footprint`,
      });
    }
  }

  if (hasWood) {
    const cftMultiplier = itemCategory === 'dining_table'
      ? 0.65
      : itemCategory === 'bed'
        ? 0.55
        : itemCategory === 'door'
          ? 0.85
          : itemCategory === 'sofa'
            ? 0.45
            : 0.4;
    const volumeCft = Math.max(1.5, (lengthFt * widthFt * 0.25 + heightFt * 0.6) * cftMultiplier) * quantity * wasteFactor;
    estimates.push({
      materialType: 'solid_wood',
      materialName: 'Seasoned Timber / Hardwood (Sheesham / Sal)',
      unitCode: 'cft',
      quantity: volumeCft,
      keywords: ['wood', 'timber', 'sheesham', 'teak', 'sal', 'hardwood'],
      note: `Structural frame & legs timber estimate (${cftMultiplier}x factor + ${wastagePercent}% wastage)`,
    });
  }

  if (hasLaminate) {
    const visibleArea = itemCategory === 'wardrobe' || itemCategory === 'cabinet' ? surfaceSqFt * 1.15 : surfaceSqFt * 0.85;
    const laminateSheets = (visibleArea / sheetAreaSqFt) * quantity * wasteFactor;
    estimates.push({
      materialType: 'laminate_veneer',
      materialName: 'Decorative Laminate / Sunmica Sheet (8x4 ft)',
      unitCode: 'sheet',
      quantity: Math.max(1, laminateSheets),
      keywords: ['laminate', 'sunmica', 'veneer', 'mica'],
      note: `Exterior & visible surface laminate coverage (+${wastagePercent}% waste)`,
    });
    const edgeMeters = (lengthFt + widthFt + heightFt) * 4 * 0.3048 * quantity * wasteFactor;
    estimates.push({
      materialType: 'laminate_veneer',
      materialName: 'PVC Edge Banding Tape',
      unitCode: 'meter',
      quantity: Math.max(5, edgeMeters),
      keywords: ['edge', 'banding', 'pvc', 'tape'],
      note: 'Perimeter edge-sealing estimate',
    });
  }

  if (hasFabric) {
    const fabricMeters = (itemCategory === 'sofa' ? lengthFt * 2.2 : itemCategory === 'bed' ? lengthFt * 1.1 : lengthFt * 0.9) * quantity * wasteFactor;
    estimates.push({
      materialType: 'fabric_foam',
      materialName: 'Upholstery Fabric / Rexine',
      unitCode: 'meter',
      quantity: Math.max(2, fabricMeters),
      keywords: ['fabric', 'cloth', 'rexine', 'leather', 'upholstery'],
      note: `Upholstery wrap estimate for ${lengthFt} ft length`,
    });
    const foamSheets = Math.max(1, ((lengthFt * widthFt) / 18) * quantity * wasteFactor);
    estimates.push({
      materialType: 'fabric_foam',
      materialName: 'High-Density Cushion Foam Sheet',
      unitCode: 'sheet',
      quantity: foamSheets,
      keywords: ['foam', 'cushion', 'sponge'],
      note: 'Seat & backrest cushioning estimate',
    });
  }

  if (hasHardware) {
    const hingeCount = itemCategory === 'wardrobe'
      ? Math.max(4, Math.ceil(lengthFt / 1.5) * 3) * quantity
      : itemCategory === 'cabinet'
        ? Math.max(4, Math.ceil(lengthFt / 1.5) * 2) * quantity
        : itemCategory === 'door'
          ? 4 * quantity
          : 2 * quantity;
    estimates.push({
      materialType: 'hardware',
      materialName: 'Soft-Close Hinges / Heavy Brackets',
      unitCode: 'piece',
      quantity: hingeCount,
      keywords: ['hinge', 'bracket', 'fitting', 'screw'],
      note: `Door & joint hardware count for ${quantity} unit(s)`,
    });
    if (itemCategory === 'wardrobe' || itemCategory === 'desk' || itemCategory === 'cabinet') {
      const channelPairs = (itemCategory === 'desk' ? 3 : 2) * quantity;
      estimates.push({
        materialType: 'hardware',
        materialName: 'Telescopic Drawer Channels (Pair) & Handles',
        unitCode: 'set',
        quantity: channelPairs,
        keywords: ['channel', 'handle', 'drawer', 'lock'],
        note: 'Drawer slide & pull hardware estimate',
      });
    }
  }

  if (hasPolish) {
    const adhesiveKg = Math.max(1, (surfaceSqFt / 28) * quantity * wasteFactor);
    estimates.push({
      materialType: 'polish_adhesive',
      materialName: 'Wood Adhesive (Fevicol) & Fasteners',
      unitCode: 'kg',
      quantity: adhesiveKg,
      keywords: ['adhesive', 'glue', 'fevicol', 'nail'],
      note: 'Lamination & joinery bonding estimate',
    });
    if (hasWood || itemCategory === 'dining_table' || itemCategory === 'door' || itemCategory === 'bed') {
      const polishLiters = Math.max(1, (surfaceSqFt / 45) * quantity * wasteFactor);
      estimates.push({
        materialType: 'polish_adhesive',
        materialName: 'Wood Sealer, Lacquer & Polish',
        unitCode: 'liter',
        quantity: polishLiters,
        keywords: ['polish', 'lacquer', 'sealer', 'varnish', 'paint'],
        note: 'Surface sanding & finishing coat estimate',
      });
    }
  }

  if (hasGlass) {
    const glassSqFt = Math.max(4, lengthFt * widthFt * quantity * wasteFactor);
    estimates.push({
      materialType: 'glass_stone',
      materialName: 'Toughened Glass / Marble Top Panel',
      unitCode: 'sqft',
      quantity: glassSqFt,
      keywords: ['glass', 'mirror', 'marble', 'granite', 'stone'],
      note: `Top/panel area estimate (${lengthFt}x${widthFt} ft)`,
    });
  }

  if (estimates.length === 0) {
    estimates.push({
      materialType: 'other',
      materialName: 'Primary Custom Fabrication Material',
      unitCode: 'piece',
      quantity: Math.max(1, quantity * 2),
      keywords: [],
      note: 'Baseline custom fabrication material unit estimate',
    });
  }

  return estimates;
}

function matchCatalogProduct(
  products: CatalogProductSummary[],
  materialType: MaterialType,
  keywords: string[],
): CatalogProductSummary | undefined {
  if (products.length === 0 || keywords.length === 0) return undefined;
  let best: CatalogProductSummary | undefined;
  let bestScore = 0;
  for (const product of products) {
    const haystack = `${product.sku} ${product.name} ${product.category}`.toLowerCase();
    let score = 0;
    for (const keyword of keywords) {
      if (haystack.includes(keyword)) score += 2;
    }
    if (haystack.includes(materialType.replace('_', ' '))) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = product;
    }
  }
  return bestScore > 0 ? best : undefined;
}

// ==================== VALIDATION PARSERS ====================

function getContext(
  tenantId: string | undefined,
  userId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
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
  if (!permissions.includes('*') && !permissions.includes(requiredPermission)) {
    throw new ForbiddenException('Your role does not allow this workshop or inventory operation.');
  }
  return { tenantId, userId: userId ?? '', permissions };
}

function isCatalogProductSummary(value: unknown): value is CatalogProductSummary {
  if (typeof value !== 'object' || value === null) return false;
  const product = value as Record<string, unknown>;
  return typeof product.id === 'string' &&
    typeof product.sku === 'string' &&
    typeof product.name === 'string' &&
    typeof product.category === 'string' &&
    typeof product.base_unit_code === 'string' &&
    typeof product.sale_price_npr === 'string' &&
    typeof product.expected_cost_npr === 'string' &&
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

function parsePredictionInput(value: unknown) {
  const body = asObject(value);
  if (!ITEM_CATEGORIES.includes(body.itemCategory as ItemCategory)) {
    throw new BadRequestException('Select a valid item category for material prediction.');
  }
  const category = body.itemCategory as ItemCategory;
  const lengthFt = Number(readDecimal(String(body.lengthFt), 'Length', 2, false));
  const widthFt = Number(readDecimal(String(body.widthFt), 'Width', 2, false));
  const heightFt = Number(readDecimal(String(body.heightFt), 'Height', 2, false));
  const quantity = Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
    throw new BadRequestException('Quantity must be a whole number between 1 and 500.');
  }
  const wastagePercent = Number(readDecimal(
    body.wastagePercent === undefined ? '10' : String(body.wastagePercent),
    'Wastage percentage',
    2,
    true,
  ));
  if (wastagePercent > 50) throw new BadRequestException('Wastage percentage cannot exceed 50.');
  const materialTypes = parseMaterialTypes(body.materialTypes);
  if (materialTypes.length === 0) throw new BadRequestException('Select at least one material type to predict.');
  const warehouseCode = body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40);
  return { itemCategory: category, lengthFt, widthFt, heightFt, quantity, materialTypes, wastagePercent, warehouseCode };
}

function parseCustomOrder(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  const partyId = isUuid(body.partyId) ? body.partyId : undefined;
  const newCustomer = !partyId && body.newCustomer ? parseNewCustomer(body.newCustomer) : undefined;
  if (!partyId && !newCustomer) {
    throw new BadRequestException('Select an existing customer or enter new customer details.');
  }
  const itemCategory = body.itemCategory as ItemCategory;
  if (!ITEM_CATEGORIES.includes(itemCategory)) throw new BadRequestException('Select a valid item category.');
  const quantity = Number(body.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
    throw new BadRequestException('Quantity must be a whole number between 1 and 500.');
  }
  const materialTypes = body.materialTypes === undefined ? [] : parseMaterialTypes(body.materialTypes);
  const status: OrderStatus = body.status === undefined
    ? 'quoted'
    : ORDER_STATUSES.includes(body.status as OrderStatus)
      ? (body.status as OrderStatus)
      : (() => { throw new BadRequestException('Invalid custom order status.'); })();
  const quotedPriceNpr = body.quotedPriceNpr === undefined ? '0' : readDecimal(body.quotedPriceNpr, 'Quoted price', 2, true);
  const depositNpr = body.depositNpr === undefined ? '0' : readDecimal(body.depositNpr, 'Deposit', 2, true);
  if (Number(depositNpr) > Number(quotedPriceNpr)) {
    throw new BadRequestException('Deposit cannot exceed the quoted price.');
  }
  const materials = parseOrderMaterials(body.materials ?? []);
  return {
    partyId,
    newCustomer,
    orderNumber: body.orderNumber === undefined ? '' : readText(body.orderNumber, 'Order number', 64, true),
    title: readText(body.title, 'Order title', 180),
    itemCategory,
    quantity,
    lengthFt: readOptionalDecimal(body.lengthFt, 'Length', 2),
    widthFt: readOptionalDecimal(body.widthFt, 'Width', 2),
    heightFt: readOptionalDecimal(body.heightFt, 'Height', 2),
    materialTypes,
    specifications: body.specifications === undefined ? '' : readText(body.specifications, 'Specifications', 1000, true),
    assignedTo: body.assignedTo === undefined ? '' : readText(body.assignedTo, 'Assigned artisan', 160, true),
    status,
    warehouseCode: body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40),
    quotedPriceNpr,
    depositNpr,
    dueDate: body.dueDate ? readDate(body.dueDate, 'Due date') : null,
    notes: body.notes === undefined ? '' : readText(body.notes, 'Notes', 1000, true),
    idempotencyKey: body.idempotencyKey,
    materials,
  };
}

function parseCustomOrderPatch(value: unknown) {
  const body = asObject(value);
  let status: OrderStatus | null = null;
  if (body.status !== undefined) {
    if (!ORDER_STATUSES.includes(body.status as OrderStatus)) throw new BadRequestException('Invalid order status.');
    status = body.status as OrderStatus;
  }
  return {
    status,
    assignedTo: body.assignedTo !== undefined ? readText(body.assignedTo, 'Assigned artisan', 160, true) : null,
    dueDate: body.dueDate ? readDate(body.dueDate, 'Due date') : null,
    quotedPriceNpr: body.quotedPriceNpr !== undefined ? readDecimal(body.quotedPriceNpr, 'Quoted price', 2, true) : undefined,
    depositNpr: body.depositNpr !== undefined ? readDecimal(body.depositNpr, 'Deposit', 2, true) : undefined,
    specifications: body.specifications !== undefined ? readText(body.specifications, 'Specifications', 1000, true) : null,
    notes: body.notes !== undefined ? readText(body.notes, 'Notes', 1000, true) : null,
    materials: body.materials !== undefined ? parseOrderMaterials(body.materials) : undefined,
  };
}

function parseMaterialTypes(value: unknown): MaterialType[] {
  if (!Array.isArray(value) || !value.every((item) => MATERIAL_TYPES.includes(item as MaterialType))) {
    throw new BadRequestException('Material types must be a list of supported values.');
  }
  return [...new Set(value as MaterialType[])];
}

function parseOrderMaterials(value: unknown): CustomOrderMaterialInput[] {
  if (!Array.isArray(value) || value.length > 100) {
    throw new BadRequestException('Materials must be a list of at most 100 rows.');
  }
  return value.map((item) => {
    const row = asObject(item);
    if (!MATERIAL_TYPES.includes(row.materialType as MaterialType)) {
      throw new BadRequestException('Select a supported material type.');
    }
    const materialType = row.materialType as MaterialType;
    const productId = row.productId ? (isUuid(row.productId) ? row.productId : (() => { throw new BadRequestException('Invalid product ID in material line.'); })()) : null;
    return {
      materialType,
      productId,
      materialName: readText(row.materialName, 'Material name', 160),
      unitCode: readUnit(row.unitCode),
      requiredQuantity: readDecimal(row.requiredQuantity, 'Required quantity', 4, false),
      estimatedUnitCostNpr: readOptionalDecimal(row.estimatedUnitCostNpr, 'Unit cost', 2),
      predicted: Boolean(row.predicted),
      predictionNote: row.predictionNote === undefined ? '' : readText(row.predictionNote, 'Prediction note', 240, true),
    };
  });
}

function parseRepairOrder(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  const partyId = isUuid(body.partyId) ? body.partyId : undefined;
  const newCustomer = !partyId && body.newCustomer ? parseNewCustomer(body.newCustomer) : undefined;
  const repairType = body.repairType === undefined ? 'customer_repair' : body.repairType as RepairType;
  if (!REPAIR_TYPES.includes(repairType)) throw new BadRequestException('Invalid repair type.');
  const status = body.status === undefined ? 'received' : body.status as RepairStatus;
  if (!REPAIR_STATUSES.includes(status)) throw new BadRequestException('Invalid repair status.');
  const productId = body.productId ? (isUuid(body.productId) ? body.productId : (() => { throw new BadRequestException('Invalid product ID.'); })()) : null;
  return {
    partyId,
    newCustomer,
    productId,
    jobNumber: body.jobNumber === undefined ? '' : readText(body.jobNumber, 'Job number', 64, true),
    itemName: readText(body.itemName, 'Item name', 180),
    issueDescription: readText(body.issueDescription, 'Issue description', 1000),
    repairType,
    status,
    assignedTo: body.assignedTo === undefined ? '' : readText(body.assignedTo, 'Technician', 160, true),
    warehouseCode: body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40),
    laborChargeNpr: body.laborChargeNpr === undefined ? '0' : readDecimal(body.laborChargeNpr, 'Labor charge', 2, true),
    paidNpr: body.paidNpr === undefined ? '0' : readDecimal(body.paidNpr, 'Paid amount', 2, true),
    dueDate: body.dueDate ? readDate(body.dueDate, 'Due date') : null,
    resolutionNotes: body.resolutionNotes === undefined ? '' : readText(body.resolutionNotes, 'Resolution notes', 1000, true),
    deductPartsFromStock: Boolean(body.deductPartsFromStock),
    parts: parseRepairParts(body.parts ?? []),
    idempotencyKey: body.idempotencyKey,
  };
}

function parseRepairPatch(value: unknown) {
  const body = asObject(value);
  let status: RepairStatus | null = null;
  if (body.status !== undefined) {
    if (!REPAIR_STATUSES.includes(body.status as RepairStatus)) throw new BadRequestException('Invalid repair status.');
    status = body.status as RepairStatus;
  }
  return {
    status,
    assignedTo: body.assignedTo !== undefined ? readText(body.assignedTo, 'Technician', 160, true) : null,
    dueDate: body.dueDate ? readDate(body.dueDate, 'Due date') : null,
    resolutionNotes: body.resolutionNotes !== undefined ? readText(body.resolutionNotes, 'Resolution notes', 1000, true) : null,
    laborChargeNpr: body.laborChargeNpr !== undefined ? readDecimal(body.laborChargeNpr, 'Labor charge', 2, true) : undefined,
    paidNpr: body.paidNpr !== undefined ? readDecimal(body.paidNpr, 'Paid amount', 2, true) : undefined,
    deductPartsFromStock: Boolean(body.deductPartsFromStock),
    addParts: body.addParts !== undefined ? parseRepairParts(body.addParts) : undefined,
  };
}

function parseRepairParts(value: unknown) {
  if (!Array.isArray(value) || value.length > 50) {
    throw new BadRequestException('Parts must be a list of at most 50 rows.');
  }
  return value.map((item) => {
    const row = asObject(item);
    const productId = row.productId ? (isUuid(row.productId) ? row.productId : (() => { throw new BadRequestException('Invalid product ID in part line.'); })()) : null;
    return {
      productId,
      partName: readText(row.partName, 'Part name', 160),
      quantity: readDecimal(row.quantity, 'Part quantity', 4, false),
      unitCode: readUnit(row.unitCode),
      unitCostNpr: row.unitCostNpr === undefined ? '0' : readDecimal(row.unitCostNpr, 'Part unit cost', 2, true),
    };
  });
}

function parseAdjustmentInput(value: unknown) {
  const body = asObject(value);
  if (!isUuid(body.productId)) throw new BadRequestException('Select a valid product.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  if (!ADJUSTMENT_REASONS.includes(body.reason as AdjustmentReason)) {
    throw new BadRequestException('Select a valid adjustment or return reason.');
  }
  const reason = body.reason as AdjustmentReason;
  const partyId = body.partyId ? (isUuid(body.partyId) ? body.partyId : (() => { throw new BadRequestException('Invalid party ID.'); })()) : undefined;
  return {
    productId: body.productId,
    reason,
    partyId,
    quantity: readDecimal(body.quantity, 'Quantity', 4, false),
    unitCode: readUnit(body.unitCode),
    unitCostNpr: body.unitCostNpr === undefined ? '0' : readDecimal(body.unitCostNpr, 'Unit cost', 2, true),
    creditAdjustmentNpr: body.creditAdjustmentNpr === undefined ? '0' : readDecimal(body.creditAdjustmentNpr, 'Credit adjustment', 2, true),
    warehouseCode: body.warehouseCode === undefined ? 'MAIN' : readText(body.warehouseCode, 'Warehouse code', 40),
    reference: body.reference === undefined ? '' : readText(body.reference, 'Reference', 120, true),
    notes: body.notes === undefined ? '' : readText(body.notes, 'Notes', 500, true),
    idempotencyKey: body.idempotencyKey,
  };
}

function parseNewCustomer(value: unknown): NewCustomerInput {
  const candidate = asObject(value);
  const email = candidate.email === undefined || candidate.email === ''
    ? ''
    : readEmail(candidate.email);
  return {
    name: readText(candidate.name, 'Customer name', 160),
    phone: candidate.phone === undefined ? '' : readText(candidate.phone, 'Phone', 40, true),
    email,
  };
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Request details are required.');
  }
  return value as Record<string, unknown>;
}

function readText(value: unknown, label: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > maxLength || (!allowEmpty && value.trim().length === 0)) {
    throw new BadRequestException(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function readEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    throw new BadRequestException('Email must be a valid address of at most 254 characters.');
  }
  return value.trim().toLowerCase();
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

function readOptionalDecimal(value: unknown, label: string, precision: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return readDecimal(String(value), label, precision, false);
}

function readDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(`${label} must be a valid date.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${label} must be a valid date.`);
  }
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
