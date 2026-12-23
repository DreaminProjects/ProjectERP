import { Controller, Get, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { createPool } from './database';

@Injectable()
class DatabaseHealthService {
  private readonly pool: Pool;
  private readonly logger = new Logger(DatabaseHealthService.name);

  constructor() {
    this.pool = createPool('smart-business-sales');
  }

  async check(): Promise<void> {
    try {
      await this.pool.query('SELECT 1');
    } catch (error) {
      this.logger.error(
        'Database readiness check failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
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
  controllers: [HealthController],
  providers: [DatabaseHealthService],
})
export class AppModule {}
