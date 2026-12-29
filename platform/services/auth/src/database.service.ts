import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { createDatabasePool } from './database';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  readonly pool: Pool = createDatabasePool(process.env.AUTH_PGDATABASE || 'auth');

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
