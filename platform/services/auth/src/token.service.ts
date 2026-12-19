import { Injectable, OnModuleInit } from '@nestjs/common';
import { createPublicKey, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import type { BusinessType, TenantRole } from './permissions';
import { ROLE_PERMISSIONS } from './permissions';

export interface AuthenticatedUser {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: TenantRole;
  businessType: BusinessType;
  subscriptionStatus: 'trialing' | 'active' | 'expired' | 'suspended' | 'unconfigured';
  billingAccessUntil: number | null;
  entitlements: string[];
  maxUsers: number;
  activeUserCount: number;
}

@Injectable()
export class TokenService implements OnModuleInit {
  private readonly issuer = 'smart-business-nepal-auth';
  private readonly audience = 'smart-business-nepal-api';
  private readonly signingKey: ReturnType<typeof importPKCS8>;
  private readonly verificationKey: ReturnType<typeof importSPKI>;

  constructor() {
    const keyPath = process.env.AUTH_JWT_PRIVATE_KEY_PATH;
    if (!keyPath) {
      throw new Error('AUTH_JWT_PRIVATE_KEY_PATH is required');
    }

    const privateKey = readFileSync(keyPath, 'utf8');
    const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
    this.signingKey = importPKCS8(privateKey, 'RS256');
    this.verificationKey = importSPKI(publicKey, 'RS256');
  }

  async onModuleInit(): Promise<void> {
    await Promise.all([this.signingKey, this.verificationKey]);
  }

  async createAccessToken(user: AuthenticatedUser): Promise<string> {
    const permissions = ROLE_PERMISSIONS[user.role];
    return new SignJWT({
      tid: user.tenantId,
      role: user.role,
      permissions,
      businessType: user.businessType,
      subscriptionStatus: user.subscriptionStatus,
      billingAccessUntil: user.billingAccessUntil,
      entitlements: user.entitlements,
      maxUsers: user.maxUsers,
      activeUserCount: user.activeUserCount,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'auth-key-1', typ: 'JWT' })
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setSubject(user.id)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(await this.signingKey);
  }

  async createPlatformAdminAccessToken(adminId: string): Promise<string> {
    return new SignJWT({ role: 'platform_admin', tokenType: 'platform_admin' })
      .setProtectedHeader({ alg: 'RS256', kid: 'auth-key-1', typ: 'JWT' })
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setSubject(adminId)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(await this.signingKey);
  }

  async verifyAccessToken(token: string): Promise<Record<string, unknown>> {
    const { payload } = await jwtVerify(token, await this.verificationKey, {
      algorithms: ['RS256'],
      issuer: this.issuer,
      audience: this.audience,
      requiredClaims: ['sub', 'iat', 'exp', 'jti'],
      maxTokenAge: '15m',
      clockTolerance: 5,
    });
    return payload;
  }
}
