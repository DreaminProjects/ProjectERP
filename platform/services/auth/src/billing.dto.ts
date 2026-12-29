import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const decimalPattern = /^\d{1,10}(?:\.\d{1,2})?$/;
const businessTypes = ['furniture', 'tiles_marble', 'hardware'] as const;
const receiptTypes = ['image/jpeg', 'image/png', 'application/pdf'] as const;

export class TrialRequestDto {
  @IsString()
  @MinLength(2, { message: 'Enter your business name (at least 2 characters), e.g. Daunne Furniture.' })
  @MaxLength(160, { message: 'Business name is too long (160 characters maximum).' })
  companyName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(253, { message: 'Enter a valid company domain or leave it blank.' })
  companyDomain?: string;

  @IsIn(businessTypes, { message: 'Choose your business type.' })
  businessType!: typeof businessTypes[number];

  @IsString()
  @MinLength(1, { message: 'Enter your location, e.g. Kawasoti-4.' })
  @MaxLength(160, { message: 'Location is too long (160 characters maximum).' })
  location!: string;

  @IsOptional()
  @Matches(decimalPattern, { message: 'Enter numbers only, e.g. 500000 — or leave it blank.' })
  expectedMonthlySalesNpr?: string;

  @IsEmail({}, { message: 'Enter a valid email address, e.g. owner@business.com.' })
  @MaxLength(254, { message: 'Email address is too long.' })
  ownerEmail!: string;

  @IsString()
  @MinLength(1, { message: 'Enter the owner’s full name, e.g. Ram Gaire.' })
  @MaxLength(160, { message: 'Owner name is too long (160 characters maximum).' })
  ownerName!: string;

  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,31}$/, { message: 'Choose a plan to continue.' })
  planCode!: string;
}

export class PlatformAdminLoginDto {
  @IsEmail({}, { message: 'Enter a valid email address, e.g. admin@business.com.' })
  @MaxLength(254, { message: 'Email address is too long.' })
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;

  // Cloudflare Turnstile token, required only after repeated failures and
  // only when Turnstile is configured. See docs/AUTH-DEFENCE.md.
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;
}

export class ActivateOwnerDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  token!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(256)
  password!: string;
}

export class UpdatePlanDto {
  @Matches(decimalPattern, { message: 'Enter the monthly price as numbers only, e.g. 1900.' })
  monthlyPriceNpr!: string;

  @IsInt()
  @Min(1)
  @Max(500)
  maxUsers!: number;

  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  enabledFeatures!: string[];
}

export class TrialRejectionDto {
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason!: string;
}

export class PaymentDecisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ApplyDiscountDto {
  @IsOptional()
  @IsIn(['fixed', 'percentage'])
  discountType!: 'fixed' | 'percentage' | null;

  @IsOptional()
  @Matches(decimalPattern, { message: 'Enter the discount as numbers only, e.g. 500.' })
  discountValue!: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(500)
  note!: string;
}

export class SubmitPaymentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  transactionReference!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  discountCode?: string;

  @IsIn(receiptTypes)
  receiptContentType!: typeof receiptTypes[number];

  @IsString()
  @MinLength(1)
  @MaxLength(180)
  receiptFileName!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(6990508)
  receiptBase64!: string;
}

export class AdminForgotPasswordDto {
  @IsEmail({}, { message: 'Enter a valid email address, e.g. admin@business.com.' })
  @MaxLength(254, { message: 'Email address is too long.' })
  email!: string;
}

export class AdminResetPasswordDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  token!: string;

  @IsString()
  @MinLength(12, { message: 'Use at least 12 characters with upper, lower, number, and symbol.' })
  @MaxLength(256)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, {
    message: 'Use at least 12 characters with upper, lower, number, and symbol.',
  })
  password!: string;
}


export class OwnerForgotPasswordDto {
  @IsString() @MinLength(3) @MaxLength(64) tenantSlug!: string;
  @IsEmail({}, { message: 'Enter a valid email address, e.g. owner@business.com.' }) @MaxLength(254) email!: string;
}
export class OwnerResetPasswordDto extends AdminResetPasswordDto {}

export class CreateClientDto {
  @IsString() @MinLength(2) @MaxLength(160) companyName!: string;
  @IsIn(businessTypes) businessType!: typeof businessTypes[number];
  @IsOptional() @IsString() @MaxLength(160) location?: string;
  @IsString() @MinLength(1) @MaxLength(160) ownerName!: string;
  @IsEmail({}, { message: 'Enter a valid owner email, e.g. owner@business.com.' }) @MaxLength(254) ownerEmail!: string;
  @IsString() @Matches(/^[a-z][a-z0-9_]{1,31}$/) planCode!: string;
}

export class ChangePlanDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{1,31}$/) planCode!: string;
}

export class ExtendTrialDto {
  @IsInt() @Min(1) @Max(90) days!: number;
}

export class ConvertPaidDto {
  @IsInt() @Min(1) @Max(24) months!: number;
}

export class DiscountCodeDto {
  @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/, { message: 'Code must be 3–32 letters, numbers or hyphens, e.g. NEWYEAR50.' }) code!: string;
  @IsIn(['fixed', 'percentage']) discountType!: 'fixed' | 'percentage';
  @Matches(decimalPattern, { message: 'Enter the discount value as numbers only, e.g. 50.' }) discountValue!: string;
  @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_]{1,31}$/) planCode?: string | null;
  @IsOptional() @IsString() @MaxLength(40) startsAt?: string | null;
  @IsOptional() @IsString() @MaxLength(40) endsAt?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(100000) maxUses?: number | null;
  @IsOptional() active?: boolean;
}

export class PlatformSettingsDto {
  @IsString() @MinLength(1) @MaxLength(80) platformName!: string;
  @IsOptional() @IsString() @MaxLength(254) supportEmail!: string;
  @IsInt() @Min(1) @Max(90) trialDays!: number;
  @IsInt() @Min(1) @Max(336) activationExpiryHours!: number;
}
