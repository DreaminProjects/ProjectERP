import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Headers,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Body,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { Pool } from 'pg';

interface ProductInput {
  sku: string;
  name: string;
  category: string;
  baseUnitCode: string;
  salePriceNpr: string;
  expectedCostNpr: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}

@Injectable()
export class ProductsControllerDatabase {
  private readonly pool = new Pool();

  query(text: string, values: unknown[] = []) {
    return this.pool.query(text, values);
  }

  connect(): Promise<PoolClient> {
    return this.pool.connect();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Controller('catalog/products')
export class ProductsController {
  constructor(private readonly database: ProductsControllerDatabase) {}

  @Get()
  async list(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:read');
    const result = await this.database.query(
      `${productSelect}
       WHERE p.tenant_id = $1 AND p.active = true
       GROUP BY p.id
       ORDER BY lower(p.name), lower(p.sku)`,
      [tenantId],
    );
    return { products: result.rows };
  }

  @Get(':productId')
  async get(
    @Param('productId') productId: string,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:read');
    if (!isUuid(productId)) throw new BadRequestException('Product ID must be a UUID.');
    const result = await this.database.query(
      `${productSelect}
       WHERE p.tenant_id = $1 AND p.id = $2 AND p.active = true
       GROUP BY p.id`,
      [tenantId, productId],
    );
    if (result.rowCount !== 1) throw new NotFoundException('Product not found.');
    return result.rows[0];
  }

  @Post()
  async create(
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
    @Headers('x-tenant-business-type') businessTypeHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:write');
    if (!isUuid(userIdHeader)) throw new BadRequestException('A valid authenticated user is required.');
    if (
      businessTypeHeader !== 'furniture' &&
      businessTypeHeader !== 'tiles_marble' &&
      businessTypeHeader !== 'hardware'
    ) {
      throw new BadRequestException('A valid tenant business type is required.');
    }
    const product = parseProduct(body);
    const client = await this.database.connect();
    const productId = randomUUID();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO products (
           id, tenant_id, business_type, sku, name, category, base_unit_code,
           sale_price_npr, expected_cost_npr, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          productId,
          tenantId,
          businessTypeHeader,
          product.sku,
          product.name,
          product.category,
          product.baseUnitCode,
          product.salePriceNpr,
          product.expectedCostNpr,
          userIdHeader,
        ],
      );
      await client.query(
        `INSERT INTO product_unit_conversions (tenant_id, product_id, unit_code, to_base_factor)
         VALUES ($1, $2, $3, 1)`,
        [tenantId, productId, product.baseUnitCode],
      );
      for (const conversion of product.conversions) {
        await client.query(
          `INSERT INTO product_unit_conversions (tenant_id, product_id, unit_code, to_base_factor)
           VALUES ($1, $2, $3, $4)`,
          [tenantId, productId, conversion.unitCode, conversion.toBaseFactor],
        );
      }
      await client.query('COMMIT');
      return this.get(productId, tenantId, JSON.stringify(['catalog:read']));
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back product creation:', rollbackError);
      });
      if (isUniqueViolation(error)) {
        throw new ConflictException('A product with this SKU or unit code already exists in this workspace.');
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

const productSelect = `
  SELECT p.id, p.sku, p.name, p.category, p.business_type,
         p.base_unit_code, p.sale_price_npr::text, p.expected_cost_npr::text,
         p.created_at, p.updated_at,
         COALESCE(
           json_agg(json_build_object(
             'unitCode', c.unit_code,
             'toBaseFactor', c.to_base_factor::text
           ) ORDER BY c.unit_code) FILTER (WHERE c.unit_code IS NOT NULL),
           '[]'::json
         ) AS conversions
  FROM products p
  LEFT JOIN product_unit_conversions c
    ON c.tenant_id = p.tenant_id AND c.product_id = p.id
`;

function authorizedTenant(
  tenantId: string | undefined,
  permissionsHeader: string | undefined,
  requiredPermission: string,
): string {
  if (!isUuid(tenantId)) throw new UnauthorizedException('A valid authenticated tenant is required.');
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
    throw new ForbiddenException('Your role does not allow this catalog operation.');
  }
  return tenantId;
}

function parseProduct(value: unknown): ProductInput {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Product details are required.');
  }
  const body = value as Record<string, unknown>;
  const sku = readText(body.sku, 'SKU', 64);
  const name = readText(body.name, 'Product name', 160);
  const category = body.category === undefined ? '' : readText(body.category, 'Category', 100, true);
  const baseUnitCode = readUnit(body.baseUnitCode);
  const salePriceNpr = readDecimal(body.salePriceNpr, 'Sale price', 2, true);
  const expectedCostNpr = readDecimal(body.expectedCostNpr, 'Expected cost', 2, true);
  if (body.conversions !== undefined && !Array.isArray(body.conversions)) {
    throw new BadRequestException('Unit conversions must be a list.');
  }
  const conversions = (body.conversions ?? []).map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new BadRequestException('Each unit conversion must include a unit and factor.');
    }
    const conversion = item as Record<string, unknown>;
    const unitCode = readUnit(conversion.unitCode);
    const toBaseFactor = readDecimal(conversion.toBaseFactor, 'Unit conversion factor', 6, false);
    if (unitCode.toLowerCase() === baseUnitCode.toLowerCase()) {
      throw new BadRequestException('The base unit is already included and cannot be converted to itself.');
    }
    return { unitCode, toBaseFactor };
  });
  if (conversions.length > 12) throw new BadRequestException('A product can have at most 12 unit conversions.');
  if (new Set(conversions.map(({ unitCode }) => unitCode.toLowerCase())).size !== conversions.length) {
    throw new BadRequestException('Unit conversion codes must be unique.');
  }
  return { sku, name, category, baseUnitCode, salePriceNpr, expectedCostNpr, conversions };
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
    throw new BadRequestException('Unit codes must start with a letter and use only letters, numbers, ".", "_" or "-".');
  }
  return unit.toLowerCase();
}

function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const decimalPattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !decimalPattern.test(value) || (!allowZero && /^0(?:\\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a non-negative decimal with at most ${precision} decimal places.`);
  }
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
