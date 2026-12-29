import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from './database.service';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  private readyUntil = 0;
  private inFlight: Promise<void> | null = null;

  constructor(private readonly database: DatabaseService) {}

  @Get('live')
  live(): { status: string } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: string }> {
    if (Date.now() < this.readyUntil) return { status: 'ready' };
    if (!this.inFlight) {
      this.inFlight = (async () => {
        try {
          await this.database.pool.query({ text: 'SELECT 1', query_timeout: 3500 } as never);
          this.readyUntil = Date.now() + 5000;
        } finally {
          this.inFlight = null;
        }
      })();
    }
    try {
      await this.inFlight;
      return { status: 'ready' };
    } catch (error) {
      this.logger.error(
        'Database readiness check failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException({
        status: 'not_ready',
        dependency: 'database',
      });
    }
  }
}
