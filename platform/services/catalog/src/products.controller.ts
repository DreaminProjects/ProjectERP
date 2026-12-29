import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Headers,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Body,
  ForbiddenException,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { createPool } from './database';
import { ProductImageStorage } from './product-image-storage';

interface ProductInput {
  sku: string;
  name: string;
  category: string;
  productType: 'finished_good' | 'raw_material';
  description: string;
  baseUnitCode: string;
  salePriceNpr: string;
  expectedCostNpr: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
  components: { productId: string | null; name: string | null; quantity: string | null }[];
}

@Injectable()
export class ProductsControllerDatabase {
  private readonly pool = createPool('smart-business-catalog', process.env.CATALOG_PGDATABASE || 'catalog');

  query(text: string, values: unknown[] = []) {
    return this.pool.query(text, values);
  }

  connect(): Promise<PoolClient> {
    return this.pool.connect();
  }

  // Shared pool is ended by DatabaseHealthService on shutdown.
}

@Controller('catalog/products')
export class ProductsController {
  constructor(
    private readonly database: ProductsControllerDatabase,
    private readonly imageStorage: ProductImageStorage,
  ) {}

  @Get()
  async list(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:read');
    const result = await this.database.query(
      `${productSelect}
       WHERE p.tenant_id = $1 AND p.active = true
       ORDER BY lower(p.name), lower(p.sku)`,
      [tenantId],
    );
    return { products: await Promise.all(result.rows.map((row) => this.withImageUrl(row))) };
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
       `,
      [tenantId, productId],
    );
    if (result.rowCount !== 1) throw new NotFoundException('Product not found.');
    return this.withImageUrl(result.rows[0]);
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
           id, tenant_id, business_type, sku, name, category, product_type, description, base_unit_code,
           sale_price_npr, expected_cost_npr, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          productId,
          tenantId,
          businessTypeHeader,
          product.sku,
          product.name,
          product.category,
          product.productType,
          product.description,
          product.baseUnitCode,
          product.salePriceNpr,
          product.expectedCostNpr,
          userIdHeader,
        ],
      );
      await this.assertComponentsBelongToTenant(client, tenantId, product.components);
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
      for (const component of product.components) {
        await client.query(
          `INSERT INTO product_components (tenant_id, product_id, component_product_id, material_name, quantity)
           VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, productId, component.productId, component.name, component.quantity],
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

  @Patch(':productId')
  async update(
    @Param('productId') productId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:write');
    if (!isUuid(productId)) throw new BadRequestException('Product ID must be a UUID.');
    const product = parseProduct(body);
    if (product.components.some(({ productId: componentId }) => componentId === productId)) {
      throw new BadRequestException('A product cannot be its own material.');
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<{ sku: string; base_unit_code: string }>(
        `SELECT sku, base_unit_code FROM products
         WHERE tenant_id = $1 AND id = $2 AND active = true FOR UPDATE`,
        [tenantId, productId],
      );
      if (current.rowCount !== 1) throw new NotFoundException('Product not found.');
      // SKU + base unit are immutable: stock ledger history is recorded in them.
      if (current.rows[0].sku !== product.sku || current.rows[0].base_unit_code !== product.baseUnitCode) {
        throw new BadRequestException('SKU and base unit cannot be changed after stock is recorded.');
      }
      await client.query(
        `UPDATE products SET name = $3, category = $4, product_type = $5, description = $6,
           sale_price_npr = $7, expected_cost_npr = $8, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, productId, product.name, product.category, product.productType,
          product.description, product.salePriceNpr, product.expectedCostNpr],
      );
      await this.assertComponentsBelongToTenant(client, tenantId, product.components);
      await client.query(
        `DELETE FROM product_unit_conversions WHERE tenant_id = $1 AND product_id = $2 AND unit_code <> $3`,
        [tenantId, productId, product.baseUnitCode],
      );
      for (const conversion of product.conversions) {
        await client.query(
          `INSERT INTO product_unit_conversions (tenant_id, product_id, unit_code, to_base_factor)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, product_id, unit_code) DO UPDATE SET to_base_factor = EXCLUDED.to_base_factor`,
          [tenantId, productId, conversion.unitCode, conversion.toBaseFactor],
        );
      }
      await client.query(`DELETE FROM product_components WHERE tenant_id = $1 AND product_id = $2`, [tenantId, productId]);
      for (const component of product.components) {
        await client.query(
          `INSERT INTO product_components (tenant_id, product_id, component_product_id, material_name, quantity)
           VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, productId, component.productId, component.name, component.quantity],
        );
      }
      await client.query('COMMIT');
      return this.get(productId, tenantId, JSON.stringify(['catalog:read']));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (isUniqueViolation(error)) throw new ConflictException('A unit code already exists for this product.');
      throw error;
    } finally {
      client.release();
    }
  }

  @Post(':productId/image')
  @UseInterceptors(FileInterceptor('image', {
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  }))
  async uploadImage(
    @Param('productId') productId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-user-permissions') permissionsHeader: string | undefined,
  ) {
    const tenantId = authorizedTenant(tenantIdHeader, permissionsHeader, 'catalog:write');
    if (!isUuid(productId)) throw new BadRequestException('Product ID must be a UUID.');
    if (!file) throw new BadRequestException('Choose a product image to upload.');

    const client = await this.database.connect();
    let uploadedKey: string | undefined;
    let previousKey: string | null = null;
    try {
      await client.query('BEGIN');
      const current = await client.query<{ image_key: string | null }>(
        `SELECT image_key FROM products
         WHERE tenant_id = $1 AND id = $2 AND active = true
         FOR UPDATE`,
        [tenantId, productId],
      );
      if (current.rowCount !== 1) throw new NotFoundException('Product not found.');
      previousKey = current.rows[0].image_key;
      uploadedKey = await this.imageStorage.put(tenantId, productId, file);
      await client.query(
        `UPDATE products SET image_key = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, productId, uploadedKey],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back product image update:', rollbackError);
      });
      if (uploadedKey) {
        await this.imageStorage.delete(uploadedKey).catch((cleanupError: unknown) => {
          console.error('Failed to clean up an unreferenced product image:', cleanupError);
        });
      }
      throw error;
    } finally {
      client.release();
    }

    if (previousKey && previousKey !== uploadedKey) {
      await this.imageStorage.delete(previousKey).catch((cleanupError: unknown) => {
        console.error('Failed to remove replaced product image:', cleanupError);
      });
    }
    return this.get(productId, tenantId, JSON.stringify(['catalog:read']));
  }

  private async withImageUrl<T extends { image_key?: string | null }>(row: T): Promise<Omit<T, 'image_key'> & { image_url: string | null }> {
    const { image_key: imageKey, ...product } = row;
    return {
      ...product,
      image_url: imageKey ? await this.imageStorage.signedUrl(imageKey) : null,
    };
  }

  private async assertComponentsBelongToTenant(
    client: PoolClient,
    tenantId: string,
    components: ProductInput['components'],
  ): Promise<void> {
    if (components.length === 0) return;
    const productIds = components.flatMap(({ productId }) => productId ? [productId] : []);
    if (productIds.length === 0) return;
    const result = await client.query(
      `SELECT id FROM products
       WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND active = true
       FOR KEY SHARE`,
      [tenantId, productIds],
    );
    if (result.rowCount !== productIds.length) {
      throw new BadRequestException('Every material must be an active product in this workspace.');
    }
  }
}

const productSelect = `
  SELECT p.id, p.sku, p.name, p.category, p.product_type, p.business_type,
         p.description, p.image_key,
         p.base_unit_code, p.sale_price_npr::text, p.expected_cost_npr::text,
         p.created_at, p.updated_at,
         COALESCE((
           SELECT json_agg(json_build_object(
             'unitCode', c.unit_code,
             'toBaseFactor', c.to_base_factor::text
           ) ORDER BY c.unit_code)
           FROM product_unit_conversions c
           WHERE c.tenant_id = p.tenant_id AND c.product_id = p.id
         ), '[]'::json) AS conversions,
         COALESCE((
           SELECT json_agg(json_build_object(
             'productId', component.id,
             'sku', COALESCE(component.sku, ''),
             'name', COALESCE(component.name, pc.material_name),
             'quantity', pc.quantity::text,
             'unitCode', COALESCE(component.base_unit_code, '')
           ) ORDER BY lower(COALESCE(component.name, pc.material_name)))
           FROM product_components pc
           LEFT JOIN products component
             ON component.tenant_id = pc.tenant_id AND component.id = pc.component_product_id
           WHERE pc.tenant_id = p.tenant_id AND pc.product_id = p.id
         ), '[]'::json) AS components
  FROM products p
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
  // Legacy clients may still send consumable; store it as raw material.
  const productType = body.productType === undefined ? 'finished_good'
    : body.productType === 'consumable' ? 'raw_material' : body.productType;
  if (productType !== 'finished_good' && productType !== 'raw_material') {
    throw new BadRequestException('Product type must be finished good or raw material.');
  }
  const description = body.description === undefined ? '' : readText(body.description, 'Description', 2000, true);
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
  if (body.components !== undefined && !Array.isArray(body.components)) {
    throw new BadRequestException('Product materials must be a list.');
  }
  const components = (body.components ?? []).map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new BadRequestException('Each material must include a product and quantity.');
    }
    const component = item as Record<string, unknown>;
    const hasProduct = component.productId !== undefined && component.productId !== null && component.productId !== '';
    const hasName = typeof component.name === 'string' && component.name.trim().length > 0;
    if (!hasProduct && !hasName) {
      throw new BadRequestException('Type a material name or choose a catalog product for every material.');
    }
    if (hasProduct && !isUuid(component.productId)) {
      throw new BadRequestException('Each catalog material must reference a valid product.');
    }
    return {
      productId: hasProduct ? component.productId as string : null,
      name: hasProduct ? null : readText(component.name, 'Material name', 160),
      // Quantity may be unknown (imported/homemade): null is stored honestly.
      quantity: component.quantity === null || component.quantity === undefined || component.quantity === ''
        ? null
        : readDecimal(component.quantity, 'Material quantity', 6, false),
    };
  });
  if (components.length > 100) throw new BadRequestException('A product can have at most 100 materials.');
  const componentKeys = components.map(({ productId, name }) => productId ?? `name:${name?.toLowerCase()}`);
  if (new Set(componentKeys).size !== components.length) {
    throw new BadRequestException('A material can only be listed once.');
  }
  return { sku, name, category, productType, description, baseUnitCode, salePriceNpr, expectedCostNpr, conversions, components };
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
