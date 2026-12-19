import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthRateLimitService } from './auth-rate-limit.service';

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(private readonly limits: AuthRateLimitService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const clientIp = request.headers['x-gateway-client-ip'];
    const source = typeof clientIp === 'string' ? clientIp : request.socket.remoteAddress ?? 'unknown';
    const ipLimit = await this.limits.consume('auth-ip', source, 60, 60);
    if (!ipLimit.allowed) {
      response.setHeader('retry-after', String(ipLimit.retryAfterSeconds));
      throw new HttpException('Too many authentication requests', HttpStatus.TOO_MANY_REQUESTS);
    }

    if (request.path.endsWith('/login')) {
      const email = request.body?.email;
      const tenantSlug = request.body?.tenantSlug;
      const accountKey = `${String(tenantSlug ?? '').trim().toLowerCase()}:${String(email ?? '').trim().toLowerCase()}`;
      const accountLimit = await this.limits.consume('auth-account', accountKey, 900, 10);
      if (!accountLimit.allowed) {
        response.setHeader('retry-after', String(accountLimit.retryAfterSeconds));
        throw new HttpException('Too many authentication requests', HttpStatus.TOO_MANY_REQUESTS);
      }
    }

    return true;
  }
}
