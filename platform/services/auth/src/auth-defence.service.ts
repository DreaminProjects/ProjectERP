import { HttpException, Injectable, OnApplicationShutdown } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AuthDefence,
  LoginDefenceError,
  PostgresAuthDefenceStore,
} from './auth-defence';
import { DatabaseService } from './database.service';

/**
 * Nest wrapper around the framework-free AuthDefence policy
 * (auth-defence.ts), backed by Postgres. See docs/AUTH-DEFENCE.md.
 */
@Injectable()
export class AuthDefenceService implements OnApplicationShutdown {
  readonly defence: AuthDefence;
  private readonly store: PostgresAuthDefenceStore;
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(database: DatabaseService) {
    this.store = new PostgresAuthDefenceStore(database.pool);
    this.defence = new AuthDefence(this.store);
    this.cleanupTimer = setInterval(() => {
      void this.store.cleanup().catch((error: unknown) => {
        console.error('Auth defence cleanup failed:', error instanceof Error ? error.message : 'unknown error');
      });
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.cleanupTimer);
  }
}

/** Client IP as forwarded by the gateway (it overwrites this header). */
export function clientIpFromRequest(request: Request): string {
  const clientIp = request.headers['x-gateway-client-ip'];
  return typeof clientIp === 'string' && clientIp.trim()
    ? clientIp.trim()
    : request.socket.remoteAddress ?? 'unknown';
}

/**
 * Translates a LoginDefenceError into the HTTP response: generic message,
 * machine-readable code, captchaRequired flag for the web client, and a
 * Retry-After header whenever a wait applies. Rethrows anything else.
 */
export function rethrowDefenceError(error: unknown, response: Response): never {
  if (error instanceof LoginDefenceError) {
    if (error.retryAfterSeconds !== undefined) {
      response.setHeader('retry-after', String(error.retryAfterSeconds));
    }
    throw new HttpException(
      {
        statusCode: error.statusCode,
        message: error.message,
        code: error.code,
        captchaRequired: error.captchaRequired,
        ...(error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      },
      error.statusCode,
    );
  }
  throw error;
}
