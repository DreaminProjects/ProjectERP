import { Controller, Get, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { createPool } from './database';
import { ProductsController, ProductsControllerDatabase } from './products.controller';
import { ProductImageStorage } from './product-image-storage';

@Injectable()
class DatabaseHealthService {
  private readonly pool: Pool;
  private readonly logger = new Logger(DatabaseHealthService.name);

  constructor() {
    this.pool = createPool('smart-business-catalog', process.env.CATALOG_PGDATABASE || 'catalog');
  }

  private readyUntil = 0;
  private inFlight: Promise<void> | null = null;

  async check(): Promise<void> {
    // Cache + single-flight: gateway/supervisor/frontend readiness probes
    // must not queue a SELECT 1 behind business queries on a 2-client pool.
    if (Date.now() < this.readyUntil) return;
    if (this.inFlight) return this.inFlight;
    this.inFlight = (async () => {
    try {
      await this.pool.query({ text: 'SELECT 1', query_timeout: 3500 } as never);
      this.readyUntil = Date.now() + 5000;
    } catch (error) {
      this.logger.error(
        'Database readiness check failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    } finally {
      this.inFlight = null;
    }
    })();
    return this.inFlight;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Controller('health')
class HealthController {
  constructor(private readonly databaseHealth: DatabaseHealthService) {}

  @Get('live')
  live(): { status: string } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: string }> {
    try {
      await this.databaseHealth.check();
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException({ status: 'not_ready', dependency: 'database' });
    }
  }
}

@Module({
  controllers: [HealthController, ProductsController],
  providers: [DatabaseHealthService, ProductsControllerDatabase, ProductImageStorage],
})
export class AppModule {}
