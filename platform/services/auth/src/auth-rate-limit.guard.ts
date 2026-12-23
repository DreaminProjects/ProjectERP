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

    // Per-account login throttling (token bucket + exponential backoff +
    // Turnstile step-up) lives in AuthDefence and subsumes the old fixed
    // 10-per-15-minutes account window, which could hard-block a legitimate
    // user who had just solved the captcha. This guard keeps the outer
    // per-IP fixed window for every auth route (login, refresh, logout,
    // activation, admin login). See docs/AUTH-DEFENCE.md.
    return true;
  }
}
