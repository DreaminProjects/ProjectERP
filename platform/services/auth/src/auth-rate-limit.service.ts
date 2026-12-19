import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from './database.service';

@Injectable()
export class AuthRateLimitService implements OnApplicationShutdown {
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(private readonly database: DatabaseService) {
    this.cleanupTimer = setInterval(() => {
      void this.database.pool
        .query(`DELETE FROM auth_rate_limits WHERE window_started_at < now() - interval '1 day'`)
        .catch((error: unknown) => {
          console.error('Auth rate-limit cleanup failed:', error);
        });
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  async consume(
    scope: string,
    key: string,
    windowSeconds: number,
    maximumHits: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const keyHash = createHash('sha256').update(key, 'utf8').digest();
    const result = await this.database.pool.query<{
      hit_count: number;
      window_started_at: Date;
    }>(
      `INSERT INTO auth_rate_limits (scope, key_hash, window_started_at, hit_count)
       VALUES ($1, $2, now(), 1)
       ON CONFLICT (scope, key_hash) DO UPDATE SET
         window_started_at = CASE
           WHEN auth_rate_limits.window_started_at <= now() - ($3 * interval '1 second')
           THEN now()
           ELSE auth_rate_limits.window_started_at
         END,
         hit_count = CASE
           WHEN auth_rate_limits.window_started_at <= now() - ($3 * interval '1 second')
           THEN 1
           ELSE LEAST(auth_rate_limits.hit_count + 1, $4 + 1)
         END
       RETURNING hit_count, window_started_at`,
      [scope, keyHash, windowSeconds, maximumHits],
    );
    const bucket = result.rows[0];
    const allowed = bucket.hit_count <= maximumHits;
    const ageSeconds = (Date.now() - bucket.window_started_at.getTime()) / 1000;

    return {
      allowed,
      retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds - ageSeconds)),
    };
  }

  onApplicationShutdown(): void {
    clearInterval(this.cleanupTimer);
  }
}
