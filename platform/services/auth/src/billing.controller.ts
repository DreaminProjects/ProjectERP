import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AuthDefenceService,
  clientIpFromRequest,
  rethrowDefenceError,
} from './auth-defence.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthRateLimitService } from './auth-rate-limit.service';
import {
  ActivateOwnerDto,
  AdminForgotPasswordDto,
  AdminResetPasswordDto,
  ApplyDiscountDto,
  ChangePlanDto,
  ConvertPaidDto,
  CreateClientDto,
  DiscountCodeDto,
  ExtendTrialDto,
  PlatformSettingsDto,
  OwnerForgotPasswordDto,
  OwnerResetPasswordDto,
  PaymentDecisionDto,
  PlatformAdminLoginDto,
  SubmitPaymentDto,
  TrialRejectionDto,
  TrialRequestDto,
  UpdatePlanDto,
} from './billing.dto';
import { BillingService } from './billing.service';

const ADMIN_REFRESH_COOKIE = 'sb_admin_refresh';
const ADMIN_REFRESH_COOKIE_PATH = '/api/v1/auth/billing/admin';
const REFRESH_TTL_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

@Controller('auth/billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly rateLimits: AuthRateLimitService,
    private readonly defence: AuthDefenceService,
  ) {}

  @Get('plans')
  listPlans(): Promise<unknown[]> {
    return this.billing.listPlans();
  }

  @Post('trial-requests')
  @HttpCode(202)
  async submitTrialRequest(
    @Body() input: TrialRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ id: string; status: 'pending' }> {
    const clientIp = request.headers['x-gateway-client-ip'];
    const source = typeof clientIp === 'string' ? clientIp : request.socket.remoteAddress ?? 'unknown';
    const ipLimit = await this.rateLimits.consume('trial-request-ip', source, 3600, 10);
    if (!ipLimit.allowed) {
      response.setHeader('retry-after', String(ipLimit.retryAfterSeconds));
      throw new HttpException('Too many trial requests. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const emailLimit = await this.rateLimits.consume(
      'trial-request-email',
      input.ownerEmail.trim().toLowerCase(),
      24 * 60 * 60,
      2,
    );
    if (!emailLimit.allowed) {
      response.setHeader('retry-after', String(emailLimit.retryAfterSeconds));
      throw new HttpException('Too many trial requests for this email address.', HttpStatus.TOO_MANY_REQUESTS);
    }
    return this.billing.submitTrialRequest(input);
  }

  @Post('activate')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async activateOwner(
    @Body() input: ActivateOwnerDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ tenantSlug: string }> {
    const clientIp = request.headers['x-gateway-client-ip'];
    const source = typeof clientIp === 'string' ? clientIp : request.socket.remoteAddress ?? 'unknown';
    const limit = await this.rateLimits.consume('owner-activation-ip', source, 3600, 10);
    if (!limit.allowed) {
      response.setHeader('retry-after', String(limit.retryAfterSeconds));
      throw new HttpException('Too many activation attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const tenantSlug = await this.billing.activateOwner(input.token, input.password);
    return { tenantSlug };
  }

  @Post('admin/login')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async loginAdmin(
    @Body() input: PlatformAdminLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{
    accessToken: string;
    expiresIn: number;
    admin: { id: string; email: string; displayName: string };
  }> {
    let session: Awaited<ReturnType<BillingService['loginPlatformAdmin']>>;
    try {
      session = await this.defence.defence.attemptLogin(
        {
          scope: 'admin-login',
          identifier: input.email.trim().toLowerCase(),
          email: input.email,
          ip: clientIpFromRequest(request),
          captchaToken: input.turnstileToken,
        },
        async () => {
          try {
            const value = await this.billing.loginPlatformAdmin(input.email, input.password);
            return { ok: true as const, value };
          } catch (error) {
            if (error instanceof HttpException && error.getStatus() === HttpStatus.UNAUTHORIZED) {
              return { ok: false as const };
            }
            throw error;
          }
        },
      );
    } catch (error) {
      rethrowDefenceError(error, response);
    }
    setAdminRefreshCookie(response, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      admin: session.admin,
    };
  }

  @Post('admin/forgot-password')
  @HttpCode(202)
  async forgotAdminPassword(
    @Body() input: AdminForgotPasswordDto,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    const clientIp = request.headers['x-gateway-client-ip'];
    const source = typeof clientIp === 'string' ? clientIp : request.socket.remoteAddress ?? 'unknown';
    const limit = await this.rateLimits.consume('admin-forgot-ip', source, 3600, 5);
    if (limit.allowed) {
      const emailLimit = await this.rateLimits.consume(
        'admin-forgot-email', input.email.trim().toLowerCase(), 3600, 3,
      );
      if (emailLimit.allowed) await this.billing.requestAdminPasswordReset(input.email);
    }
    // Always generic: never reveal whether this email is an administrator.
    return { message: 'If that email is a platform administrator, a reset link is on its way.' };
  }

  @Post('admin/reset-password')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async resetAdminPassword(
    @Body() input: AdminResetPasswordDto,
  ): Promise<{ message: string }> {
    await this.billing.resetAdminPassword(input.token, input.password);
    return { message: 'Password updated. Sign in with your new password.' };
  }

  @Post('owner/forgot-password')
  @HttpCode(202)
  async forgotOwnerPassword(@Body() input: OwnerForgotPasswordDto, @Req() request: Request): Promise<{ message: string }> {
    const clientIp = request.headers['x-gateway-client-ip'];
    const source = typeof clientIp === 'string' ? clientIp : request.socket.remoteAddress ?? 'unknown';
    const limit = await this.rateLimits.consume('owner-forgot-ip', source, 3600, 5);
    if (limit.allowed) {
      const emailLimit = await this.rateLimits.consume('owner-forgot-email', `${input.tenantSlug.trim().toLowerCase()}:${input.email.trim().toLowerCase()}`, 3600, 3);
      if (emailLimit.allowed) await this.billing.requestOwnerPasswordReset(input.tenantSlug, input.email);
    }
    return { message: 'If that workspace and email match an account, a reset link is on its way.' };
  }

  @Post('owner/reset-password')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async resetOwnerPassword(@Body() input: OwnerResetPasswordDto): Promise<{ message: string }> {
    await this.billing.resetOwnerPassword(input.token, input.password);
    return { message: 'Password updated. Sign in with your new password.' };
  }

  @Post('admin/refresh')
  @HttpCode(200)
  async refreshAdmin(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{
    accessToken: string;
    expiresIn: number;
    admin: { id: string; email: string; displayName: string };
  }> {
    const refreshToken = request.cookies?.[ADMIN_REFRESH_COOKIE];
    if (typeof refreshToken !== 'string' || refreshToken.length < 40 || refreshToken.length > 100) {
      clearAdminRefreshCookie(response);
      throw new HttpException('Invalid administrator refresh token.', HttpStatus.UNAUTHORIZED);
    }
    const session = await this.billing.refreshPlatformAdmin(refreshToken);
    setAdminRefreshCookie(response, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      admin: session.admin,
    };
  }

  @Post('admin/logout')
  @HttpCode(204)
  async logoutAdmin(@Req() request: Request, @Res() response: Response): Promise<void> {
    const refreshToken = request.cookies?.[ADMIN_REFRESH_COOKIE];
    if (typeof refreshToken === 'string' && refreshToken.length <= 100) {
      await this.billing.logoutPlatformAdmin(refreshToken);
    }
    clearAdminRefreshCookie(response);
    response.status(204).end();
  }

  @Get('admin/email-status')
  async emailStatus(@Req() request: Request): Promise<unknown> {
    await this.requireAdmin(request);
    return this.billing.emailStatus();
  }

  @Post('admin/email-test')
  @HttpCode(200)
  async emailTest(@Req() request: Request): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.sendAdminEmailTest(adminId);
  }

  @Get('admin/dashboard')
  async adminDashboard(@Req() request: Request): Promise<unknown> {
    await this.requireAdmin(request);
    return this.billing.getAdminDashboard();
  }

  @Get('admin/plans')
  async adminPlans(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listAdminPlans();
  }

  @Patch('admin/plans/:code')
  async updatePlan(
    @Param('code') code: string,
    @Body() input: UpdatePlanDto,
    @Req() request: Request,
  ): Promise<{ status: 'updated' }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.updatePlan(code, input, adminId);
    return { status: 'updated' };
  }

  @Get('admin/trial-requests')
  async trialRequests(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listTrialRequests();
  }

  @Post('admin/trial-requests/:id/approve')
  async approveTrial(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: Request,
  ): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.decideTrialRequest(id, 'approve', undefined, adminId);
  }

  @Post('admin/trial-requests/:id/reject')
  async rejectTrial(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: TrialRejectionDto,
    @Req() request: Request,
  ): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.decideTrialRequest(id, 'reject', input.reason, adminId);
  }

  @Get('admin/clients')
  async clients(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listClients();
  }

  @Post('admin/clients/:tenantId/owner-invite')
  async issueOwnerInvite(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Req() request: Request,
  ): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.issueOwnerInvite(tenantId, adminId);
  }

  @Patch('admin/clients/:tenantId/discount')
  async discount(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() input: ApplyDiscountDto,
    @Req() request: Request,
  ): Promise<{ status: 'updated' }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.applyDiscount(
      tenantId,
      {
        discountType: input.discountType ?? null,
        discountValue: input.discountValue ?? null,
        note: input.note,
      },
      adminId,
    );
    return { status: 'updated' };
  }

  @Get('admin/payments')
  async payments(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listPayments();
  }

  @Get('admin/payments/:paymentId/receipt')
  async paymentReceipt(
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.requireAdmin(request);
    const receipt = await this.billing.readPaymentReceipt(paymentId);
    const safeFileName = receipt.fileName.replace(/[^A-Za-z0-9._ -]/g, '_');
    response.set({
      'content-type': receipt.contentType,
      'content-disposition': `attachment; filename="${safeFileName}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.send(receipt.bytes);
  }

  @Post('admin/payments/:paymentId/verify')
  async verifyPayment(
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() input: PaymentDecisionDto,
    @Req() request: Request,
  ): Promise<{ status: 'verified'; deliveryStatus: string }> {
    const adminId = await this.requireAdmin(request);
    const result = await this.billing.decidePayment(paymentId, 'verify', input.note, adminId);
    return { status: 'verified', deliveryStatus: result.deliveryStatus };
  }

  @Post('admin/payments/:paymentId/reject')
  async rejectPayment(
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() input: PaymentDecisionDto,
    @Req() request: Request,
  ): Promise<{ status: 'rejected'; deliveryStatus: string }> {
    const adminId = await this.requireAdmin(request);
    const result = await this.billing.decidePayment(paymentId, 'reject', input.note, adminId);
    return { status: 'rejected', deliveryStatus: result.deliveryStatus };
  }


  @Get('admin/overview')
  async adminOverview(@Query('days') days: string | undefined, @Req() request: Request): Promise<unknown> {
    await this.requireAdmin(request);
    return this.billing.getAdminOverview(Number(days) || 30);
  }

  @Get('admin/settings')
  async platformSettings(@Req() request: Request): Promise<unknown> {
    await this.requireAdmin(request);
    return this.billing.getPlatformSettings();
  }

  @Patch('admin/settings')
  async updatePlatformSettings(@Body() input: PlatformSettingsDto, @Req() request: Request): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.updatePlatformSettings(
      { platformName: input.platformName, supportEmail: input.supportEmail ?? '', trialDays: input.trialDays, activationExpiryHours: input.activationExpiryHours },
      adminId,
    );
  }

  @Post('admin/clients')
  @HttpCode(201)
  async createClient(@Body() input: CreateClientDto, @Req() request: Request): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.createClient(input, adminId);
  }

  @Get('admin/clients/:tenantId')
  async clientDetail(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Req() request: Request): Promise<unknown> {
    await this.requireAdmin(request);
    return this.billing.getClientDetail(tenantId);
  }

  @Post('admin/clients/:tenantId/suspend')
  async suspendClient(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.setClientSuspended(tenantId, true, adminId);
    return { status: 'suspended' };
  }

  @Post('admin/clients/:tenantId/reactivate')
  async reactivateClient(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.setClientSuspended(tenantId, false, adminId);
    return { status: 'active' };
  }

  @Patch('admin/clients/:tenantId/plan')
  async changeClientPlan(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Body() input: ChangePlanDto, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.changeClientPlan(tenantId, input.planCode, adminId);
    return { status: 'updated' };
  }

  @Post('admin/clients/:tenantId/extend-trial')
  async extendTrial(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Body() input: ExtendTrialDto, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.extendTrial(tenantId, input.days, adminId);
    return { status: 'extended' };
  }

  @Post('admin/clients/:tenantId/convert-paid')
  async convertPaid(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Body() input: ConvertPaidDto, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.convertToPaid(tenantId, input.months, adminId);
    return { status: 'active' };
  }

  @Get('admin/activations')
  async activations(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listActivations();
  }

  @Post('admin/activations/:id/revoke')
  async revokeActivation(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.revokeActivation(id, adminId);
    return { status: 'revoked' };
  }

  @Get('admin/discount-codes')
  async discountCodes(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listDiscountCodes();
  }

  @Post('admin/discount-codes')
  @HttpCode(201)
  async createDiscountCode(@Body() input: DiscountCodeDto, @Req() request: Request): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.saveDiscountCode(input, adminId);
  }

  @Patch('admin/discount-codes/:id')
  async updateDiscountCode(@Param('id', new ParseUUIDPipe()) id: string, @Body() input: DiscountCodeDto, @Req() request: Request): Promise<unknown> {
    const adminId = await this.requireAdmin(request);
    return this.billing.saveDiscountCode(input, adminId, id);
  }

  @Delete('admin/discount-codes/:id')
  async deleteDiscountCode(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Request): Promise<{ status: string }> {
    const adminId = await this.requireAdmin(request);
    await this.billing.deleteDiscountCode(id, adminId);
    return { status: 'deleted' };
  }

  @Get('admin/email-log')
  async emailLog(@Req() request: Request): Promise<unknown[]> {
    await this.requireAdmin(request);
    return this.billing.listEmailLog();
  }

  @Get('me')
  async myBilling(@Req() request: Request): Promise<unknown> {
    const actor = await this.billing.requireTenantOwnerBilling(request.headers.authorization);
    return this.billing.getTenantBilling(actor);
  }

  @Post('me/payments')
  @HttpCode(201)
  async submitPayment(
    @Body() input: SubmitPaymentDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ id: string; payableAmountNpr: string }> {
    const actor = await this.billing.requireTenantOwnerBilling(request.headers.authorization);
    const limit = await this.rateLimits.consume('payment-submission', actor.userId, 3600, 5);
    if (!limit.allowed) {
      response.setHeader('retry-after', String(limit.retryAfterSeconds));
      throw new HttpException('Too many payment submissions. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    return this.billing.submitPayment(actor, input);
  }

  private requireAdmin(request: Request): Promise<string> {
    return this.billing.requirePlatformAdmin(request.headers.authorization);
  }
}

function setAdminRefreshCookie(response: Response, token: string): void {
  response.cookie(ADMIN_REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: ADMIN_REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TTL_MILLISECONDS,
  });
}

function clearAdminRefreshCookie(response: Response): void {
  response.clearCookie(ADMIN_REFRESH_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: ADMIN_REFRESH_COOKIE_PATH,
  });
}
