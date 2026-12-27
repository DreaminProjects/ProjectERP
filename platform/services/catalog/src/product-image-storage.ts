import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/**
 * When object storage (R2) is not configured or unreachable, the image is
 * kept as a data URI in products.image_key so a chosen photo is never
 * silently dropped. Capped smaller than the S3 limit because the data URI
 * travels with product list responses; configure PRODUCT_IMAGE_S3_* for
 * larger images and proper object storage.
 */
const MAX_FALLBACK_IMAGE_BYTES = 2 * 1024 * 1024;
const SIGNED_URL_SECONDS = 60 * 60;

interface ProductImageFile {
  buffer: Buffer;
  size: number;
}

@Injectable()
export class ProductImageStorage {
  private readonly logger = new Logger(ProductImageStorage.name);
  private internalClient: S3Client | undefined;
  private publicClient: S3Client | undefined;
  private warnedUnconfigured = false;

  isConfigured(): boolean {
    return Boolean(
      process.env.PRODUCT_IMAGE_S3_BUCKET &&
      process.env.PRODUCT_IMAGE_S3_ENDPOINT &&
      process.env.PRODUCT_IMAGE_S3_ACCESS_KEY &&
      process.env.PRODUCT_IMAGE_S3_SECRET_KEY,
    );
  }

  async put(tenantId: string, productId: string, file: ProductImageFile): Promise<string> {
    if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Product images must be no larger than 5 MB.');
    }

    const imageType = detectImageType(file.buffer);
    if (!imageType) {
      throw new BadRequestException('Use a valid PNG, JPEG, or WebP product image.');
    }

    if (!this.isConfigured()) {
      return this.fallbackDataUri(file, imageType.contentType);
    }
    const key = `${tenantId}/products/${productId}/${randomUUID()}.${imageType.extension}`;
    try {
      await this.getInternalClient().send(new PutObjectCommand({
        Bucket: this.bucket(),
        Key: key,
        Body: file.buffer,
        ContentLength: file.buffer.length,
        ContentType: imageType.contentType,
        CacheControl: 'private, max-age=3600, immutable',
        ContentDisposition: `inline; filename="product-image.${imageType.extension}"`,
      }));
      return key;
    } catch (error) {
      // Never silently drop a chosen photo because object storage is down:
      // keep it in the database fallback and log the storage failure.
      this.logger.error('Product image upload failed; using database fallback', error instanceof Error ? error.stack : String(error));
      return this.fallbackDataUri(file, imageType.contentType);
    }
  }

  private fallbackDataUri(file: ProductImageFile, contentType: string): string {
    if (file.buffer.length > MAX_FALLBACK_IMAGE_BYTES) {
      throw new ServiceUnavailableException(
        'Product image storage is unavailable and this image is larger than 2 MB. Use a smaller image or configure product image storage.',
      );
    }
    return `data:${contentType};base64,${file.buffer.toString('base64')}`;
  }

  /** Null when storage is not configured: product lists keep working without images. */
  async signedUrl(key: string): Promise<string | null> {
    if (key.startsWith('data:image/')) return key;
    if (!this.isConfigured()) {
      if (!this.warnedUnconfigured) {
        this.warnedUnconfigured = true;
        this.logger.warn('Product image storage not configured; images hidden. Set PRODUCT_IMAGE_S3_* to enable.');
      }
      return null;
    }
    try {
      return await getSignedUrl(
        this.getPublicClient(),
        new GetObjectCommand({
          Bucket: this.bucket(),
          Key: key,
        }),
        { expiresIn: SIGNED_URL_SECONDS },
      );
    } catch (error) {
      this.logger.error('Product image URL signing failed', error instanceof Error ? error.stack : String(error));
      throw new ServiceUnavailableException('Product image could not be made available.');
    }
  }

  async delete(key: string): Promise<void> {
    if (key.startsWith('data:image/')) return;
    try {
      await this.getInternalClient().send(new DeleteObjectCommand({
        Bucket: this.bucket(),
        Key: key,
      }));
    } catch (error) {
      this.logger.error('Product image cleanup failed', error instanceof Error ? error.stack : String(error));
      throw new ServiceUnavailableException('Product image cleanup failed.');
    }
  }

  private bucket(): string {
    const bucket = process.env.PRODUCT_IMAGE_S3_BUCKET;
    if (!bucket) throw new ServiceUnavailableException('Product image storage is not configured. Set PRODUCT_IMAGE_S3_* (Cloudflare R2) to enable uploads.');
    return bucket;
  }

  private getInternalClient(): S3Client {
    this.internalClient ??= this.createClient(
      process.env.PRODUCT_IMAGE_S3_ENDPOINT,
      'Product image storage is not configured.',
    );
    return this.internalClient;
  }

  private getPublicClient(): S3Client {
    this.publicClient ??= this.createClient(
      process.env.PRODUCT_IMAGE_S3_PUBLIC_ENDPOINT ?? process.env.PRODUCT_IMAGE_S3_ENDPOINT,
      'Product image URL access is not configured.',
    );
    return this.publicClient;
  }

  private createClient(endpoint: string | undefined, errorMessage: string): S3Client {
    const accessKeyId = process.env.PRODUCT_IMAGE_S3_ACCESS_KEY;
    const secretAccessKey = process.env.PRODUCT_IMAGE_S3_SECRET_KEY;
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException(errorMessage);
    }
    return new S3Client({
      endpoint,
      region: process.env.PRODUCT_IMAGE_S3_REGION ?? 'us-east-1',
      // MinIO needs path style; Cloudflare R2 accepts it too. Override if your provider differs.
      forcePathStyle: process.env.PRODUCT_IMAGE_S3_FORCE_PATH_STYLE !== 'false',
      credentials: { accessKeyId, secretAccessKey },
    });
  }
}

function detectImageType(buffer: Buffer): { extension: string; contentType: string } | undefined {
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  return undefined;
}
