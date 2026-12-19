import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { createDatabasePool } from './database';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  readonly pool: Pool = createDatabasePool();

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
