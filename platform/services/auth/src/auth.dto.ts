import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  tenantSlug!: string;

  // Cloudflare Turnstile token, required only after repeated failures and
  // only when Turnstile is configured. See docs/AUTH-DEFENCE.md.
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;
}
