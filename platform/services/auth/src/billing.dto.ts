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
  @MinLength(2)
  @MaxLength(160)
  companyName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(253)
  companyDomain?: string;

  @IsIn(businessTypes)
  businessType!: typeof businessTypes[number];

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  location!: string;

  @IsOptional()
  @Matches(decimalPattern)
  expectedMonthlySalesNpr?: string;

  @IsEmail()
  @MaxLength(254)
  ownerEmail!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  ownerName!: string;

  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,31}$/)
  planCode!: string;
}

export class PlatformAdminLoginDto {
  @IsEmail()
  @MaxLength(254)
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
  @Matches(decimalPattern)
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
  @Matches(decimalPattern)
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
