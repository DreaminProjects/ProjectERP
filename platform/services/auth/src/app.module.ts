import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthDefenceService } from './auth-defence.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthRateLimitService } from './auth-rate-limit.service';
import { AuthService } from './auth.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { DatabaseService } from './database.service';
import { EmailService } from './email';
import { HealthController } from './health.controller';
import { TokenService } from './token.service';

@Module({
  controllers: [AuthController, BillingController, HealthController],
  providers: [
    AuthDefenceService,
    AuthService,
    AuthRateLimitGuard,
    AuthRateLimitService,
    BillingService,
    DatabaseService,
    EmailService,
    TokenService,
  ],
})
export class AppModule {}
