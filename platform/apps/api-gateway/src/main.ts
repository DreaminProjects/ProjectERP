import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { importSPKI, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { getAccessFailure, getRequiredFeatures, getSeatLimitFailure, type SubscriptionStatus } from './access-policy';
import { rewriteServicePath } from './proxy-path';
import { readJwtKey } from './jwt-key';
import { emitNotification, notificationFor } from './notifications';

export async function bootstrap(port = Number(process.env.PORT ?? 3000)): Promise<void> {
  const verificationKey = await importSPKI(readJwtKey('GATEWAY_JWT_PUBLIC_KEY', 'GATEWAY_JWT_PUBLIC_KEY_PATH'), 'RS256');
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const server = app.getHttpAdapter().getInstance();
  server.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 0));

  server.use((request: Request, response: Response, next: NextFunction) => {
    const requestId = randomUUID();
    request.headers['x-request-id'] = requestId;
    response.setHeader('x-request-id', requestId);
    next();
  });

  const authenticate = async (
    request: Request,
    response: Response,
    next: NextFunction,
    service: string,
  ): Promise<void> => {
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' && /^Bearer ([^\s]+)$/.exec(authorization);
    if (!match) {
      response.setHeader('www-authenticate', 'Bearer');
      response.status(401).json({ error: 'authentication_required', message: 'Authentication required' });
      return;
    }

    try {
      const { payload } = await jwtVerify(match[1], verificationKey, {
        algorithms: ['RS256'],
        issuer: 'smart-business-nepal-auth',
        audience: 'smart-business-nepal-api',
        requiredClaims: ['sub', 'tid', 'role', 'permissions', 'iat', 'exp', 'jti'],
        maxTokenAge: '15m',
        clockTolerance: 5,
      });
      const businessType = payload.businessType;
      const subscriptionStatus = payload.subscriptionStatus;
      const billingAccessUntil = payload.billingAccessUntil;
      const entitlements = payload.entitlements;
      const maxUsers = payload.maxUsers;
      const activeUserCount = payload.activeUserCount;
      if (
        typeof payload.sub !== 'string' ||
        !isUuid(payload.sub) ||
        typeof payload.tid !== 'string' ||
        !isUuid(payload.tid) ||
        typeof payload.role !== 'string' ||
        (businessType !== 'furniture' && businessType !== 'tiles_marble' && businessType !== 'hardware') ||
        !Array.isArray(payload.permissions) ||
        payload.permissions.length > 100 ||
        !payload.permissions.every((permission) => typeof permission === 'string') ||
        !isSubscriptionStatus(subscriptionStatus) ||
        (billingAccessUntil !== null &&
          (typeof billingAccessUntil !== 'number' || !Number.isSafeInteger(billingAccessUntil))) ||
        !Array.isArray(entitlements) ||
        entitlements.length > 100 ||
        !entitlements.every((feature) => typeof feature === 'string') ||
        typeof maxUsers !== 'number' ||
        !Number.isSafeInteger(maxUsers) ||
        maxUsers < 0 ||
        maxUsers > 500 ||
        typeof activeUserCount !== 'number' ||
        !Number.isSafeInteger(activeUserCount) ||
        activeUserCount < 0 ||
        activeUserCount > 1_000_000
      ) {
        throw new Error('Invalid access-token claims');
      }

      const path = request.originalUrl.split('?', 1)[0];
      const requiredFeatures = getRequiredFeatures(service, path, request.method);
      const failure = requiredFeatures
        .map((feature) => getAccessFailure(
          subscriptionStatus,
          typeof billingAccessUntil === 'number' ? billingAccessUntil : null,
          entitlements,
          feature,
        ))
        .find((accessFailure) => accessFailure !== undefined);
      if (failure) {
        response.status(failure.statusCode).json({ error: failure.code, message: failure.message });
        return;
      }
      const seatFailure = getSeatLimitFailure(payload.role, activeUserCount, maxUsers);
      if (seatFailure) {
        response.status(seatFailure.statusCode).json({ error: seatFailure.code, message: seatFailure.message });
        return;
      }

      (request as Request & { authContext?: { tenantId: string; actorId: string } }).authContext = {
        tenantId: payload.tid, actorId: payload.sub,
      };
      request.headers['x-user-id'] = payload.sub;
      request.headers['x-tenant-id'] = payload.tid;
      request.headers['x-user-role'] = payload.role;
      request.headers['x-user-permissions'] = JSON.stringify(payload.permissions);
      request.headers['x-tenant-business-type'] = businessType;
      request.headers['x-gateway-client-ip'] = request.ip;
      next();
    } catch {
      response.setHeader('www-authenticate', 'Bearer error="invalid_token"');
      response.status(401).json({ error: 'invalid_token', message: 'Invalid or expired access token' });
    }
  };

  // SSE notifications stream: no proxy timeout, or the 30s bound below cuts
  // every stream and browsers reconnect in a churn loop. Registered before
  // the generic inventory proxy so it wins for this exact path.
  const inventoryTarget = process.env.INVENTORY_SERVICE_URL;
  if (inventoryTarget) {
    server.use('/api/v1/inventory/notifications/stream', (request: Request, response: Response, next: NextFunction) => {
      void authenticate(request, response, next, 'inventory');
    });
    server.use('/api/v1/inventory/notifications/stream', createProxyMiddleware({
      target: inventoryTarget,
      changeOrigin: true,
      timeout: 0,
      proxyTimeout: 0,
      pathRewrite: () => '/inventory/notifications/stream',
    }));
  }

  for (const [service, environmentVariable] of Object.entries({
    auth: 'AUTH_SERVICE_URL',
    catalog: 'CATALOG_SERVICE_URL',
    inventory: 'INVENTORY_SERVICE_URL',
    sales: 'SALES_SERVICE_URL',
  })) {
    const target = process.env[environmentVariable];
    if (!target) {
      throw new Error(`${environmentVariable} is required`);
    }

    if (service !== 'auth') {
      server.use(`/api/v1/${service}`, (request: Request, response: Response, next: NextFunction) => {
        void authenticate(request, response, next, service);
      });
    } else {
      server.use(`/api/v1/${service}`, (request: Request, _response: Response, next: NextFunction) => {
        delete request.headers['x-user-id'];
        delete request.headers['x-tenant-id'];
        delete request.headers['x-user-role'];
        delete request.headers['x-user-permissions'];
        delete request.headers['x-tenant-business-type'];
        request.headers['x-gateway-client-ip'] = request.ip;
        next();
      });
    }

    server.use(
      `/api/v1/${service}`,
      createProxyMiddleware({
        target,
        changeOrigin: true,
        // Bounded upstream wait: a hung downstream must surface as a
        // retryable 503, not an endless spinner (Payments, 2026-12-29).
        timeout: 30000,
        proxyTimeout: 30000,
        pathRewrite: (path) => rewriteServicePath(service, path),
        on: {
          proxyRes: (proxyResponse, request) => {
            const status = proxyResponse.statusCode ?? 0;
            const path = (request as Request).originalUrl.split('?', 1)[0];
            const event = status >= 200 && status < 300
              ? notificationFor((request as Request).method, path)
              : null;
            const inventoryUrl = process.env.INVENTORY_SERVICE_URL;
            if (event && inventoryUrl) {
              const auth = (request as Request & { authContext?: { tenantId: string; actorId: string } }).authContext;
              void emitNotification(inventoryUrl, event, {
                tenantId: auth?.tenantId,
                actorId: auth?.actorId,
                requestId: request.headers['x-request-id'] as string | undefined,
              });
            }
          },
          proxyReq: (proxyRequest, request) => {
            const requestId = request.headers['x-request-id'];
            if (typeof requestId === 'string') {
              proxyRequest.setHeader('x-request-id', requestId);
            }
          },
          error: (error, _request, response) => {
            console.error(`Gateway upstream error for ${service}:`, error.message);
            if ('headersSent' in response && !response.headersSent) {
              response.writeHead(503, { 'content-type': 'application/json' });
              response.end(JSON.stringify({ error: 'Upstream service unavailable' }));
            }
          },
        },
      }),
    );
  }

  await app.listen(port, '0.0.0.0');
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return value === 'trialing' ||
    value === 'active' ||
    value === 'expired' ||
    value === 'suspended' ||
    value === 'unconfigured';
}

if (require.main === module) void bootstrap().catch((error: unknown) => {
  console.error('API gateway failed to start:', error);
  process.exitCode = 1;
});
