import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AuthDefenceService,
  clientIpFromRequest,
  rethrowDefenceError,
} from './auth-defence.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { LoginDto } from './auth.dto';
import { AuthService } from './auth.service';

const REFRESH_COOKIE = 'sb_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';
const REFRESH_TTL_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly defence: AuthDefenceService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async login(
    @Body() input: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{
    accessToken: string;
    tokenType: 'Bearer';
    expiresIn: number;
    user: {
      id: string;
      tenantId: string;
      email: string;
      displayName: string;
      role: string;
      businessType: string;
    };
  }> {
    let result: Awaited<ReturnType<AuthService['login']>>;
    try {
      result = await this.defence.defence.attemptLogin(
        {
          scope: 'login',
          identifier: `${input.tenantSlug.trim().toLowerCase()}:${input.email.trim().toLowerCase()}`,
          email: input.email,
          ip: clientIpFromRequest(request),
          captchaToken: input.turnstileToken,
        },
        async () => {
          try {
            const value = await this.authService.login(input.tenantSlug, input.email, input.password);
            return { ok: true as const, value };
          } catch (error) {
            if (error instanceof UnauthorizedException) return { ok: false as const };
            throw error;
          }
        },
      );
    } catch (error) {
      rethrowDefenceError(error, response);
    }
    setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      tokenType: result.tokenType,
      expiresIn: result.expiresIn,
      user: result.user,
    };
  }

  @Post('refresh')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{
    accessToken: string;
    tokenType: 'Bearer';
    expiresIn: number;
    user: {
      id: string;
      tenantId: string;
      email: string;
      displayName: string;
      role: string;
      businessType: string;
    };
  }> {
    const refreshToken = request.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken !== 'string' || refreshToken.length < 40 || refreshToken.length > 100) {
      clearRefreshCookie(response);
      throw new UnauthorizedException('Invalid refresh token');
    }

    const result = await this.authService.refresh(refreshToken);
    setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      tokenType: result.tokenType,
      expiresIn: result.expiresIn,
      user: result.user,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthRateLimitGuard)
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    const refreshToken = request.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken === 'string' && refreshToken.length <= 100) {
      await this.authService.logout(refreshToken);
    }
    clearRefreshCookie(response);
    response.status(204).end();
  }
}

function setRefreshCookie(response: Response, token: string): void {
  response.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TTL_MILLISECONDS,
  });
}

function clearRefreshCookie(response: Response): void {
  response.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}
