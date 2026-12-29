import { Controller, Get, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { createPool } from './database';
import { InventoryController, InventoryDatabase } from './inventory.controller';
import { PeopleController } from './people.controller';
import { FinanceController } from './finance.controller';
import { WorkshopController } from './workshop.controller';
import { ProductionController } from './production.controller';
import { DocumentsController } from './documents.controller';
import { VerticalsController } from './verticals.controller';
import { AccountingController } from './accounting.controller';
import { DraftActionsController } from './draft-actions.controller';
import { HrController } from './hr.controller';
import { CrmController } from './crm.controller';
import { NotificationsController } from './notifications.controller';

@Injectable()
class DatabaseHealthService {
  private readonly pool: Pool;
  private readonly logger = new Logger(DatabaseHealthService.name);

  constructor() {
    this.pool = createPool('smart-business-inventory');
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
  controllers: [
    HealthController,
    InventoryController,
    PeopleController,
    FinanceController,
    WorkshopController,
    ProductionController,
    DocumentsController,
    VerticalsController,
    AccountingController,
    DraftActionsController,
    HrController,
    CrmController,
    NotificationsController,
  ],
  providers: [DatabaseHealthService, InventoryDatabase, InventoryController, FinanceController],
})
export class AppModule {}
